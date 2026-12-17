import * as github from "@actions/github";
import type { ChangedFile } from "../types";
import {
  SUMMARY_MARKER,
  EXPLAIN_MARKER,
  IGNORED_MARKER,
  extractFingerprints,
  extractIgnoredFingerprints,
  formatIgnoredRegistry,
  suggestedCodeFingerprint,
} from "../review/deduplicate";

export type Octokit = ReturnType<typeof github.getOctokit>;

export interface PrInfo {
  number: number;
  title: string;
  body: string;
  draft: boolean;
  headSha: string;
  baseSha: string;
  isFork: boolean;
  labels: string[];
}

export async function fetchPullRequest(
  octokit: Octokit,
  owner: string,
  repo: string,
  number: number
): Promise<PrInfo> {
  const { data } = await octokit.rest.pulls.get({ owner, repo, pull_number: number });
  return {
    number: data.number,
    title: data.title ?? "",
    body: data.body ?? "",
    draft: Boolean(data.draft),
    headSha: data.head.sha,
    baseSha: data.base.sha,
    isFork: data.head.repo?.full_name !== data.base.repo?.full_name,
    labels: (data.labels ?? []).map((l: any) => (typeof l === "string" ? l : l.name)),
  };
}

export async function fetchChangedFiles(
  octokit: Octokit,
  owner: string,
  repo: string,
  number: number
): Promise<ChangedFile[]> {
  const files = await octokit.paginate(octokit.rest.pulls.listFiles, {
    owner,
    repo,
    pull_number: number,
    per_page: 100,
  });
  return files.map((f: any) => ({
    filename: f.filename,
    status: f.status,
    additions: f.additions,
    deletions: f.deletions,
    changes: f.changes,
    patch: f.patch,
    previousFilename: f.previous_filename,
  }));
}

async function findMarkedComment(
  octokit: Octokit,
  owner: string,
  repo: string,
  number: number,
  marker: string
): Promise<number | null> {
  const comments = await octokit.paginate(octokit.rest.issues.listComments, {
    owner,
    repo,
    issue_number: number,
    per_page: 100,
  });
  const found = comments.find((c: any) => c.body?.includes(marker));
  return found ? found.id : null;
}

export async function upsertSummaryComment(
  octokit: Octokit,
  owner: string,
  repo: string,
  number: number,
  body: string
): Promise<"created" | "updated"> {
  const existing = await findMarkedComment(octokit, owner, repo, number, SUMMARY_MARKER);
  if (existing) {
    await octokit.rest.issues.updateComment({ owner, repo, comment_id: existing, body });
    return "updated";
  }
  await octokit.rest.issues.createComment({ owner, repo, issue_number: number, body });
  return "created";
}

export async function upsertExplainComment(
  octokit: Octokit,
  owner: string,
  repo: string,
  number: number,
  body: string
): Promise<"created" | "updated"> {
  const existing = await findMarkedComment(octokit, owner, repo, number, EXPLAIN_MARKER);
  if (existing) {
    await octokit.rest.issues.updateComment({ owner, repo, comment_id: existing, body });
    return "updated";
  }
  await octokit.rest.issues.createComment({ owner, repo, issue_number: number, body });
  return "created";
}

export async function fetchExistingFingerprints(
  octokit: Octokit,
  owner: string,
  repo: string,
  number: number
): Promise<Set<string>> {
  const comments = await octokit.paginate(octokit.rest.pulls.listReviewComments, {
    owner,
    repo,
    pull_number: number,
    per_page: 100,
  });
  const fingerprints = extractFingerprints(comments.map((c: any) => c.body ?? ""));
  // Transition compatibility: comments written before the suggested-code
  // fingerprint existed carry only a legacy marker, but their suggestion
  // block lets us derive the new fingerprint so the first post-upgrade
  // re-run does not duplicate them.
  for (const c of comments as any[]) {
    const suggestion = (c.body ?? "").match(/```suggestion\n([\s\S]*?)```/);
    if (suggestion && c.path) {
      fingerprints.add(suggestedCodeFingerprint(c.path, suggestion[1]));
    }
  }
  return fingerprints;
}

export interface InlineComment {
  path: string;
  line: number;
  body: string;
}

export async function publishInlineReview(
  octokit: Octokit,
  owner: string,
  repo: string,
  number: number,
  headSha: string,
  comments: InlineComment[]
): Promise<number> {
  if (comments.length === 0) return 0;
  await octokit.rest.pulls.createReview({
    owner,
    repo,
    pull_number: number,
    commit_id: headSha,
    event: "COMMENT",
    comments: comments.map((c: any) => ({ path: c.path, line: c.line, side: "RIGHT" as const, body: c.body })),
  });
  return comments.length;
}

/** Acknowledge an interactive command with an 👀 reaction (PRD FR-11). */
export async function reactToComment(
  octokit: Octokit,
  owner: string,
  repo: string,
  commentId: number
): Promise<void> {
  await octokit.rest.reactions.createForIssueComment({
    owner,
    repo,
    comment_id: commentId,
    content: "eyes",
  });
}

export async function fetchIssueComments(
  octokit: Octokit,
  owner: string,
  repo: string,
  number: number
): Promise<any[]> {
  return octokit.paginate(octokit.rest.issues.listComments, {
    owner,
    repo,
    issue_number: number,
    per_page: 100,
  });
}

/** Read the /ai-ignore registry (stateless, stored in one marked comment). */
export async function fetchIgnoredFingerprints(
  octokit: Octokit,
  owner: string,
  repo: string,
  number: number
): Promise<Set<string>> {
  const comments = await fetchIssueComments(octokit, owner, repo, number);
  return extractIgnoredFingerprints(
    comments.filter((c: any) => c.body?.includes(IGNORED_MARKER)).map((c: any) => c.body ?? "")
  );
}

export async function addIgnoredFingerprint(
  octokit: Octokit,
  owner: string,
  repo: string,
  number: number,
  fp: string
): Promise<Set<string>> {
  const existing = await findMarkedComment(octokit, owner, repo, number, IGNORED_MARKER);
  const current = await fetchIgnoredFingerprints(octokit, owner, repo, number);
  current.add(fp);
  const body = formatIgnoredRegistry(current);
  if (existing) {
    await octokit.rest.issues.updateComment({ owner, repo, comment_id: existing, body });
  } else {
    await octokit.rest.issues.createComment({ owner, repo, issue_number: number, body });
  }
  return current;
}

/**
 * Resolve outdated inline threads (PRD v2.0): threads carrying our
 * fingerprint marker whose finding is no longer reported. Never deletes
 * anything; resolution is reversible in the GitHub UI.
 */
export async function resolveOutdatedThreads(
  octokit: Octokit,
  owner: string,
  repo: string,
  number: number,
  currentFingerprints: Set<string>
): Promise<number> {
  const query = `
    query($owner: String!, $repo: String!, $number: Int!) {
      repository(owner: $owner, name: $repo) {
        pullRequest(number: $number) {
          reviewThreads(first: 100) {
            nodes {
              id
              isResolved
              comments(first: 1) { nodes { body } }
            }
          }
        }
      }
    }`;
  const data: any = await octokit.graphql(query, { owner, repo, number });
  const threads = data?.repository?.pullRequest?.reviewThreads?.nodes ?? [];
  let resolved = 0;
  for (const thread of threads) {
    if (!thread || thread.isResolved) continue;
    const body = thread.comments?.nodes?.[0]?.body ?? "";
    const fps = extractFingerprints([body]);
    if (fps.size === 0) continue;
    const stillPresent = [...fps].some((fp) => currentFingerprints.has(fp));
    if (stillPresent) continue;
    await octokit.graphql(
      `mutation($id: ID!) { resolveReviewThread(input: { threadId: $id }) { thread { id } } }`,
      { id: thread.id }
    );
    resolved++;
  }
  return resolved;
}

/**
 * Fallback when listFiles omits `patch` (large files): fetch the raw PR diff
 * and split it per file (PRD edge case 6.3). Returns filename -> patch.
 */
export function parseRawDiff(diff: string): Map<string, string> {
  const patches = new Map<string, string>();
  const sections = diff.split(/(?=^diff --git )/m).filter(Boolean);
  for (const section of sections) {
    const header = section.match(/^diff --git a\/(.+?) b\/(.+)$/m);
    if (!header) continue;
    const filename = header[2].trim();
    const hunkStart = section.indexOf("\n@@ ");
    if (hunkStart === -1) continue;
    patches.set(filename, section.slice(hunkStart + 1).trimEnd());
  }
  return patches;
}

export async function fetchRawDiffPatches(
  octokit: Octokit,
  owner: string,
  repo: string,
  number: number
): Promise<Map<string, string>> {
  const res: any = await octokit.request("GET /repos/{owner}/{repo}/pulls/{pull_number}", {
    owner,
    repo,
    pull_number: number,
    headers: { accept: "application/vnd.github.v3.diff" },
  });
  return parseRawDiff(typeof res.data === "string" ? res.data : "");
}
