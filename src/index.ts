import * as core from "@actions/core";
import * as github from "@actions/github";
import { writeFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { loadConfig, type Config } from "./config";
import { createProvider } from "./providers";
import { reviewWithRepair, type AiProvider } from "./providers/types";
import { filterFiles, prioritize } from "./review/filter";
import { chunkFiles, commentableLines, renderFileDiff } from "./review/chunker";
import {
  buildSystemPrompt,
  buildUserPrompt,
  buildExplainPrompt,
  resolveLanguageCode,
} from "./review/prompt";
import { deduplicateFindings, fingerprint, legacyFingerprint } from "./review/deduplicate";
import { formatSummary, formatInlineComment, formatExplain } from "./review/formatter";
import { redactSecrets, type SecretHit } from "./review/redact";
import { policiesForFiles } from "./review/policies";
import { parseCommand, isAuthorizedCommenter, countRecentCommands, type Command } from "./commands";
import {
  fetchPullRequest,
  fetchChangedFiles,
  fetchRawDiffPatches,
  upsertSummaryComment,
  upsertExplainComment,
  fetchExistingFingerprints,
  fetchIgnoredFingerprints,
  addIgnoredFingerprint,
  fetchIssueComments,
  reactToComment,
  resolveOutdatedThreads,
  publishInlineReview,
  type Octokit,
  type PrInfo,
} from "./github/client";
import type { ChangedFile, Finding, ReviewResult } from "./types";
import { SEVERITY_ORDER, sortFindings } from "./types";

const CHUNK_CHARS = 60_000;
const COMMAND_RATE_LIMIT = 5;
const COMMAND_RATE_WINDOW_MS = 10 * 60 * 1000;

export interface PreparedDiff {
  files: ChangedFile[];
  skippedCount: number;
  partial: boolean;
  diffText: string;
  chunks: ReturnType<typeof chunkFiles>;
  secretHits: SecretHit[];
}

export function prepareDiff(allFiles: ChangedFile[], config: Config, onlyFile?: string): PreparedDiff {
  const scoped = onlyFile ? allFiles.filter((f) => f.filename === onlyFile) : allFiles;
  const { included, skipped } = filterFiles(scoped, config.excludePatterns, config.includePatterns);
  const prioritized = prioritize(included);
  let partial = false;
  let selected = prioritized;
  if (selected.length > config.maxFiles) {
    selected = selected.slice(0, config.maxFiles);
    partial = true;
  }
  // Redact secrets from patches before anything leaves the runner.
  const secretHits: SecretHit[] = [];
  selected = selected.map((file) => {
    if (!file.patch) return file;
    const { text, hits } = redactSecrets(file.patch, file.filename);
    secretHits.push(...hits);
    return { ...file, patch: text };
  });
  // Enforce total diff budget by dropping lowest-priority files.
  let total = selected.reduce((sum, f) => sum + renderFileDiff(f).length, 0);
  while (selected.length > 1 && total > config.maxDiffChars) {
    const dropped = selected.pop()!;
    total -= renderFileDiff(dropped).length;
    partial = true;
  }
  const chunks = chunkFiles(selected, Math.min(CHUNK_CHARS, config.maxDiffChars));
  return {
    files: selected,
    skippedCount: skipped.length + (prioritized.length - selected.length),
    partial,
    diffText: chunks.map((c) => c.text).join("\n\n"),
    chunks,
    secretHits,
  };
}

/** Run async tasks with a bounded concurrency, preserving order. */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<PromiseSettledResult<R>[]> {
  const results: PromiseSettledResult<R>[] = new Array(items.length);
  let next = 0;
  async function worker(): Promise<void> {
    while (next < items.length) {
      const index = next++;
      try {
        results[index] = { status: "fulfilled", value: await fn(items[index], index) };
      } catch (reason) {
        results[index] = { status: "rejected", reason };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

function secretFindings(hits: SecretHit[]): Finding[] {
  const seen = new Set<string>();
  const findings: Finding[] = [];
  for (const hit of hits) {
    const key = `${hit.file}|${hit.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    findings.push({
      file: hit.file,
      line: 1,
      severity: "critical",
      category: "security",
      confidence: 0.95,
      title: `Possible ${hit.kind} committed in this pull request`,
      description:
        "A credential-shaped value was detected in the diff and redacted before AI analysis. " +
        "Rotate the credential, remove it from the repository history, and store it in GitHub Secrets instead.",
      impact: "Anyone with repository access may be able to use this credential.",
      suggestion: "Revoke/rotate the credential now; do not rely on deleting the line alone.",
    });
  }
  return findings;
}

export interface RunDeps {
  octokit: Octokit;
  owner: string;
  repo: string;
  config: Config;
  provider?: AiProvider;
  now?: () => Date;
}

async function writeReport(config: Config, report: Record<string, unknown>): Promise<void> {
  if (!config.reportPath) return;
  try {
    await mkdir(dirname(config.reportPath) || ".", { recursive: true });
    await writeFile(config.reportPath, JSON.stringify(report, null, 2), "utf8");
    core.info(`Quality report written to ${config.reportPath}`);
  } catch (err) {
    core.warning(`Could not write report: ${err instanceof Error ? err.message : err}`);
  }
}

export async function runReview(
  deps: RunDeps,
  pr: PrInfo,
  focus?: string
): Promise<{ findings: Finding[]; riskLevel: string }> {
  const { octokit, owner, repo, config } = deps;
  const started = Date.now();
  let allFiles = await fetchChangedFiles(octokit, owner, repo, pr.number);
  // Fallback for files whose patch the API omitted (very large files).
  if (allFiles.some((f) => !f.patch && f.status !== "removed")) {
    try {
      const patches = await fetchRawDiffPatches(octokit, owner, repo, pr.number);
      allFiles = allFiles.map((f) =>
        !f.patch && patches.has(f.filename) ? { ...f, patch: patches.get(f.filename) } : f
      );
    } catch {
      core.warning("Raw diff fallback unavailable; files without a patch will be skipped.");
    }
  }
  const prepared = prepareDiff(allFiles, config);
  const language = resolveLanguageCode(config.language, pr.title, pr.body);
  const reviewedAt = (deps.now?.() ?? new Date()).toISOString();
  core.info(
    `Files: ${allFiles.length} changed, ${prepared.files.length} to review, ` +
      `${prepared.skippedCount} skipped, ${prepared.chunks.length} chunk(s), provider ${config.provider}/${config.model}`
  );

  if (prepared.files.length === 0) {
    const result: ReviewResult = {
      summary:
        language === "ar"
          ? "لا توجد ملفات برمجية قابلة للمراجعة في هذا الـPull Request بعد تصفية ملفات القفل والملفات الثنائية والمولّدة."
          : "No reviewable code files in this pull request after filtering lock, binary, and generated files.",
      riskLevel: "low",
      findings: [],
    };
    await upsertSummaryComment(octokit, owner, repo, pr.number, formatSummary(result, {
      headSha: pr.headSha, provider: config.provider, model: config.model,
      filesReviewed: 0, filesSkipped: prepared.skippedCount, partial: false, language, reviewedAt,
    }));
    core.setOutput("findings-count", "0");
    core.setOutput("risk-level", "low");
    core.setOutput("files-reviewed", "0");
    core.setOutput("partial-review", "false");
    return { findings: [], riskLevel: "low" };
  }

  const provider = deps.provider ?? createProvider(config.provider, config.aiApiKey);
  const systemPrompt = buildSystemPrompt(language, focus);

  const settled = await mapWithConcurrency(prepared.chunks, config.maxConcurrency, (chunk) =>
    reviewWithRepair(provider, {
      model: config.model,
      systemPrompt,
      userPrompt: buildUserPrompt(
        {
          prTitle: pr.title,
          prBody: pr.body,
          language: config.language,
          customPrompt: config.customPrompt,
          focus,
          policies: policiesForFiles(config.pathPolicies, chunk.files.map((f) => f.filename)),
        },
        chunk.text
      ),
      timeoutMs: config.timeoutMs,
    })
  );

  const merged: ReviewResult = { summary: "", riskLevel: "low", findings: [] };
  const summaries: string[] = [];
  let failedChunks = 0;
  let usageTokens = 0;
  for (const outcome of settled) {
    if (outcome.status === "rejected") {
      failedChunks++;
      core.warning(
        `Chunk review failed: ${outcome.reason instanceof Error ? outcome.reason.message : outcome.reason}`
      );
      continue;
    }
    const result = outcome.value;
    summaries.push(result.summary);
    merged.findings.push(...result.findings);
    usageTokens += result.usage?.totalTokens ?? 0;
    if (SEVERITY_ORDER[result.riskLevel] > SEVERITY_ORDER[merged.riskLevel]) {
      merged.riskLevel = result.riskLevel;
    }
  }
  if (failedChunks === settled.length) {
    throw new Error("AI provider failed for every chunk; no review could be produced. Check AI_API_KEY, MODEL, and provider rate limits.");
  }
  merged.summary = summaries.join("\n\n");
  const partial = prepared.partial || failedChunks > 0;

  // Local secret findings always surface, regardless of model output.
  merged.findings.push(...secretFindings(prepared.secretHits));
  if (prepared.secretHits.length) merged.riskLevel = "critical";

  const reviewedNames = new Set(prepared.files.map((f) => f.filename));
  const ignored = await fetchIgnoredFingerprints(octokit, owner, repo, pr.number).catch(
    () => new Set<string>()
  );
  let findings = merged.findings.filter(
    (f) =>
      reviewedNames.has(f.file) &&
      SEVERITY_ORDER[f.severity] >= SEVERITY_ORDER[config.minSeverity] &&
      (f.confidence >= config.minConfidence || f.severity === "critical")
  );
  findings = sortFindings(deduplicateFindings(findings, ignored));
  merged.findings = findings;

  let inlinePublished = 0;
  if (config.reviewMode !== "summary") {
    const lineMap = new Map(prepared.files.map((f) => [f.filename, commentableLines(f.patch)]));
    const existing = await fetchExistingFingerprints(octokit, owner, repo, pr.number).catch(
      () => new Set<string>()
    );
    const fresh = deduplicateFindings(findings, existing);
    const inline = fresh
      .filter((f) => lineMap.get(f.file)?.has(f.line))
      .slice(0, config.maxInlineComments)
      .map((f) => ({ path: f.file, line: f.line, body: formatInlineComment(f) }));
    try {
      inlinePublished = await publishInlineReview(octokit, owner, repo, pr.number, pr.headSha, inline);
    } catch (err) {
      core.warning(`Inline comments failed, findings remain in the summary: ${err instanceof Error ? err.message : err}`);
    }
  }

  if (config.resolveOutdated) {
    try {
      const current = new Set(findings.flatMap((f) => [fingerprint(f), legacyFingerprint(f)]));
      const resolved = await resolveOutdatedThreads(octokit, owner, repo, pr.number, current);
      if (resolved) core.info(`Resolved ${resolved} outdated inline thread(s).`);
    } catch (err) {
      core.warning(`Could not resolve outdated threads: ${err instanceof Error ? err.message : err}`);
    }
  }

  const secretWarnings = [...new Set(prepared.secretHits.map((h) => h.file))].map((file) =>
    language === "ar"
      ? `تم اكتشاف سر محتمل في \`${file}\` وإخفاؤه قبل التحليل. دوّر السر فورًا.`
      : `A possible secret in \`${file}\` was detected and redacted before analysis. Rotate it immediately.`
  );

  if (config.reviewMode !== "inline" || inlinePublished === 0) {
    const action = await upsertSummaryComment(octokit, owner, repo, pr.number, formatSummary(merged, {
      headSha: pr.headSha, provider: config.provider, model: config.model,
      filesReviewed: prepared.files.length, filesSkipped: prepared.skippedCount,
      partial, language, reviewedAt, secretWarnings,
      usageTokens: usageTokens || undefined,
    }));
    core.info(`Summary comment ${action}.`);
  }

  const bySeverity = findings.reduce<Record<string, number>>((acc, f) => {
    acc[f.severity] = (acc[f.severity] ?? 0) + 1;
    return acc;
  }, {});
  core.info(
    `Findings: ${findings.length} ${JSON.stringify(bySeverity)}, inline published: ${inlinePublished}, ` +
      `risk: ${merged.riskLevel}, tokens: ${usageTokens || "n/a"}, elapsed: ${Math.round((Date.now() - started) / 1000)}s`
  );
  core.setOutput("findings-count", String(findings.length));
  core.setOutput("risk-level", merged.riskLevel);
  core.setOutput("files-reviewed", String(prepared.files.length));
  core.setOutput("partial-review", String(partial));
  core.setOutput("tokens-used", String(usageTokens));

  await writeReport(config, {
    generatedAt: reviewedAt,
    repository: `${owner}/${repo}`,
    pullRequest: pr.number,
    headSha: pr.headSha,
    provider: config.provider,
    model: config.model,
    riskLevel: merged.riskLevel,
    partial,
    filesReviewed: prepared.files.length,
    filesSkipped: prepared.skippedCount,
    tokensUsed: usageTokens || null,
    findingsBySeverity: bySeverity,
    findings: findings.map((f) => ({
      file: f.file, line: f.line, severity: f.severity, category: f.category,
      confidence: f.confidence, title: f.title, fingerprint: fingerprint(f),
    })),
  });

  if (config.failOnSeverity) {
    const worst = findings[0];
    if (worst && SEVERITY_ORDER[worst.severity] >= SEVERITY_ORDER[config.failOnSeverity]) {
      core.setFailed(`AI review found a ${worst.severity} issue: ${worst.title} (${worst.file}:${worst.line})`);
    }
  }
  return { findings, riskLevel: merged.riskLevel };
}

export async function runExplain(
  deps: RunDeps,
  pr: PrInfo,
  file?: string,
  startLine?: number,
  endLine?: number
): Promise<void> {
  const { octokit, owner, repo, config } = deps;
  const allFiles = await fetchChangedFiles(octokit, owner, repo, pr.number);
  const prepared = prepareDiff(allFiles, config, file);
  const language = resolveLanguageCode(config.language, pr.title, pr.body);
  if (prepared.files.length === 0) {
    await upsertExplainComment(octokit, owner, repo, pr.number, formatExplain(
      file
        ? (language === "ar" ? `الملف \`${file}\` غير موجود في تغييرات هذا الـPull Request أو مستثنى من المراجعة.` : `File \`${file}\` is not part of this pull request's reviewable changes.`)
        : (language === "ar" ? "لا توجد تغييرات برمجية قابلة للشرح." : "No reviewable code changes to explain."),
      pr.headSha, language
    ));
    return;
  }
  const provider = deps.provider ?? createProvider(config.provider, config.aiApiKey);
  const rangeNote =
    startLine && endLine ? `\nFocus the explanation on new-file lines ${startLine}-${endLine}.` : "";
  const { system, user } = buildExplainPrompt(
    { prTitle: pr.title, prBody: pr.body, language: config.language, customPrompt: config.customPrompt },
    prepared.diffText.slice(0, config.maxDiffChars),
    file
  );
  const result = await reviewWithRepair(provider, {
    model: config.model,
    systemPrompt: system,
    userPrompt: user + rangeNote,
    timeoutMs: config.timeoutMs,
  });
  await upsertExplainComment(octokit, owner, repo, pr.number, formatExplain(result.summary, pr.headSha, language));
}

export async function run(): Promise<void> {
  const config = loadConfig();
  const octokit = github.getOctokit(config.githubToken);
  const { owner, repo } = github.context.repo;
  const eventName = github.context.eventName;
  const payload = github.context.payload as Record<string, any>;

  let prNumber: number | undefined;
  let command: Command | null = null;

  if (eventName === "pull_request" || eventName === "pull_request_target") {
    prNumber = payload.pull_request?.number;
  } else if (eventName === "issue_comment") {
    if (!payload.issue?.pull_request) {
      core.info("Comment is not on a pull request; skipping.");
      return;
    }
    command = parseCommand(payload.comment?.body ?? "");
    if (!command) {
      core.info("No /ai-review, /ai-explain, or /ai-ignore command found; skipping.");
      return;
    }
    if (!isAuthorizedCommenter(payload.comment?.author_association ?? "", payload.comment?.user?.type ?? "")) {
      core.warning("Command ignored: commenter is not an owner, member, or collaborator.");
      return;
    }
    prNumber = payload.issue.number;
    // Rate limit interactive commands per user (PRD FR-11).
    const login = payload.comment?.user?.login ?? "";
    const comments = await fetchIssueComments(octokit, owner, repo, prNumber as number).catch(() => []);
    if (countRecentCommands(comments, login, COMMAND_RATE_WINDOW_MS) > COMMAND_RATE_LIMIT) {
      core.warning(`Command rate limit reached for ${login}; ignoring.`);
      return;
    }
    if (payload.comment?.id) {
      await reactToComment(octokit, owner, repo, payload.comment.id).catch(() => undefined);
    }
  } else {
    core.info(`Unsupported event "${eventName}"; skipping.`);
    return;
  }

  if (!prNumber) throw new Error("Could not determine pull request number from event payload");
  const pr = await fetchPullRequest(octokit, owner, repo, prNumber);
  const deps: RunDeps = { octokit, owner, repo, config };

  if (command?.kind === "ignore") {
    await addIgnoredFingerprint(octokit, owner, repo, pr.number, command.fingerprint);
    core.info(`Finding ${command.fingerprint} added to the ignored registry.`);
    return;
  }
  if (!command && pr.labels.includes(config.ignoreLabel)) {
    core.info(`Pull request carries the "${config.ignoreLabel}" label; skipping review.`);
    return;
  }
  if (pr.draft && !config.includeDrafts && !command) {
    core.info("Draft pull request; skipping (set INCLUDE_DRAFTS=true to review drafts).");
    return;
  }

  if (command?.kind === "explain") {
    await runExplain(deps, pr, command.file, command.startLine, command.endLine);
  } else {
    await runReview(deps, pr, command?.kind === "review" ? command.focus : undefined);
  }
}

if (process.env.AI_PR_REVIEWER_SKIP_MAIN !== "true" && !process.env.NODE_TEST_CONTEXT) {
  run().catch((err) => {
    core.setFailed(err instanceof Error ? err.message : String(err));
  });
}
