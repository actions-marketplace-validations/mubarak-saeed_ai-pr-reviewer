process.env.AI_PR_REVIEWER_SKIP_MAIN = "true";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config";
import { runReview, runExplain, mapWithConcurrency } from "../src/index";
import type { AiProvider } from "../src/providers/types";
import type { PrInfo } from "../src/github/client";

const pr: PrInfo = {
  number: 7,
  title: "Add login",
  body: "Implements login",
  draft: false,
  headSha: "abcdef1234567890",
  baseSha: "1234567",
  isFork: false,
  labels: [],
};

function mockOctokit(files: any[], existingComments: any[] = []) {
  const calls: Record<string, any[]> = {
    createComment: [],
    updateComment: [],
    createReview: [],
    graphql: [],
  };
  const octokit: any = {
    paginate: async (fn: any, params: any) => fn(params),
    rest: {
      pulls: {
        listFiles: async () => files,
        listReviewComments: async () => [],
        createReview: async (params: any) => {
          calls.createReview.push(params);
          return { data: {} };
        },
      },
      issues: {
        listComments: async () => existingComments,
        createComment: async (params: any) => {
          calls.createComment.push(params);
          return { data: { id: 1 } };
        },
        updateComment: async (params: any) => {
          calls.updateComment.push(params);
          return { data: {} };
        },
      },
      reactions: { createForIssueComment: async () => ({ data: {} }) },
    },
    request: async () => ({ data: "" }),
    graphql: async (query: string, vars: any) => {
      calls.graphql.push({ query, vars });
      if (query.includes("reviewThreads")) {
        return {
          repository: {
            pullRequest: {
              reviewThreads: {
                nodes: [
                  {
                    id: "thread-old",
                    isResolved: false,
                    comments: {
                      nodes: [{ body: "<!-- ai-pr-reviewer:finding:aaaaaaaaaaaaaaaa --> old" }],
                    },
                  },
                ],
              },
            },
          },
        };
      }
      return { resolveReviewThread: { thread: { id: vars.id } } };
    },
  };
  return { octokit, calls };
}

const config = (extra: Record<string, string> = {}) =>
  loadConfig((n) => ({ GITHUB_TOKEN: "t", AI_API_KEY: "k", ...extra })[n] ?? "");

const provider: AiProvider = {
  name: "mock",
  async review() {
    return {
      summary: "One issue.",
      riskLevel: "high",
      usage: { totalTokens: 42 },
      findings: [
        {
          file: "src/auth.ts",
          line: 2,
          severity: "high",
          category: "security",
          confidence: 0.9,
          title: "Missing ownership check",
          description: "d",
          suggestion: "Check owner",
          suggestedCode: "if (order.userId !== user.id) throw new Error('forbidden');",
        },
        {
          file: "src/auth.ts",
          line: 999,
          severity: "low",
          category: "style",
          confidence: 0.9,
          title: "Not commentable line",
          description: "d",
        },
      ],
    };
  },
};

const files = [
  {
    filename: "src/auth.ts",
    status: "modified",
    additions: 2,
    deletions: 0,
    changes: 2,
    patch: "@@ -1,2 +1,3 @@\n const a = 1;\n+const order = getOrder(id);\n const b = 2;",
  },
  {
    filename: "package-lock.json",
    status: "modified",
    additions: 10,
    deletions: 0,
    changes: 10,
    patch: "@@ -1 +1 @@\n+x",
  },
];

test("full review: summary + inline suggestion, lock file skipped, report written", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ai-pr-reviewer-"));
  const reportPath = join(dir, "report.json");
  const { octokit, calls } = mockOctokit(files);
  const result = await runReview(
    { octokit, owner: "o", repo: "r", config: config({ REPORT_PATH: reportPath }), provider },
    pr
  );
  assert.equal(result.findings.length, 2);
  assert.equal(calls.createComment.length, 1);
  assert.ok(calls.createComment[0].body.includes("ai-pr-reviewer:summary"));
  assert.ok(calls.createComment[0].body.includes("Tokens:** 42"));
  assert.equal(calls.createReview.length, 1);
  const inline = calls.createReview[0].comments;
  assert.equal(inline.length, 1); // line 999 is not commentable
  assert.ok(inline[0].body.includes("```suggestion"));
  assert.ok(inline[0].body.includes("/ai-ignore "));
  const report = JSON.parse(await readFile(reportPath, "utf8"));
  assert.equal(report.findings.length, 2);
  assert.equal(report.tokensUsed, 42);
});

test("secret in diff is redacted before provider and reported critical", async () => {
  const secretFiles = [
    {
      filename: "src/config.ts",
      status: "modified",
      additions: 1,
      deletions: 0,
      changes: 1,
      patch: '@@ -1 +1,2 @@\n const a = 1;\n+const k = "AKIAIOSFODNN7EXAMPLE";',
    },
  ];
  let seenPrompt = "";
  const spy: AiProvider = {
    name: "mock",
    async review(request) {
      seenPrompt = request.userPrompt;
      return { summary: "ok", riskLevel: "low", findings: [] };
    },
  };
  const { octokit, calls } = mockOctokit(secretFiles);
  const result = await runReview({ octokit, owner: "o", repo: "r", config: config(), provider: spy }, pr);
  assert.ok(!seenPrompt.includes("AKIAIOSFODNN7EXAMPLE"));
  assert.equal(result.riskLevel, "critical");
  assert.ok(result.findings.some((f) => f.severity === "critical" && f.category === "security"));
  assert.ok(calls.createComment[0].body.includes("redacted before analysis"));
  assert.ok(!calls.createComment[0].body.includes("AKIAIOSFODNN7EXAMPLE"));
});

test("ignored findings are suppressed; outdated threads resolved when enabled", async () => {
  const { fingerprint } = await import("../src/review/deduplicate");
  const ignoredFp = fingerprint({
    file: "src/auth.ts", line: 2, severity: "high", category: "security",
    confidence: 0.9, title: "Missing ownership check", description: "d",
  });
  const existing = [
    {
      id: 5,
      body: `<!-- ai-pr-reviewer:ignored -->\n<!-- ai-pr-reviewer:ignored:${ignoredFp} -->`,
    },
  ];
  const { octokit, calls } = mockOctokit(files, existing);
  const result = await runReview(
    { octokit, owner: "o", repo: "r", config: config({ RESOLVE_OUTDATED: "true" }), provider },
    pr
  );
  assert.ok(!result.findings.some((f) => f.title === "Missing ownership check"));
  assert.ok(calls.graphql.some((c) => c.query.includes("resolveReviewThread")));
});

test("chunk failure degrades to partial review instead of failing", async () => {
  const manyFiles = Array.from({ length: 4 }, (_, i) => ({
    filename: `src/f${i}.ts`,
    status: "modified",
    additions: 1,
    deletions: 0,
    changes: 1,
    patch: `@@ -1 +1,2 @@\n const a = 1;\n+${"x".repeat(40000)}`,
  }));
  let calls = 0;
  const flaky: AiProvider = {
    name: "mock",
    async review() {
      calls++;
      if (calls === 1) throw new Error("provider 503");
      return { summary: "ok", riskLevel: "low", findings: [] };
    },
  };
  const { octokit } = mockOctokit(manyFiles);
  const result = await runReview(
    { octokit, owner: "o", repo: "r", config: config({ MAX_CONCURRENCY: "1" }), provider: flaky },
    pr
  );
  assert.equal(result.riskLevel, "low");
});

test("explain posts an explain comment; missing file is explained", async () => {
  const { octokit, calls } = mockOctokit(files);
  await runExplain({ octokit, owner: "o", repo: "r", config: config(), provider }, pr, "src/nope.ts");
  assert.ok(calls.createComment[0].body.includes("not part of this pull request"));
});

test("mapWithConcurrency bounds parallelism and keeps order", async () => {
  let active = 0;
  let peak = 0;
  const results = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((r) => setTimeout(r, 10));
    active--;
    return n * 2;
  });
  assert.equal(peak, 2);
  assert.deepEqual(
    results.map((r) => (r.status === "fulfilled" ? r.value : null)),
    [2, 4, 6, 8, 10]
  );
});
