import { test } from "node:test";
import assert from "node:assert/strict";
import { redactSecrets } from "../src/review/redact";
import { sanitizeMarkdown } from "../src/review/sanitize";
import { parsePathPolicies, policiesForFiles } from "../src/review/policies";
import { parseRawDiff } from "../src/github/client";
import { extractIgnoredFingerprints, formatIgnoredRegistry } from "../src/review/deduplicate";
import { parseCommand, countRecentCommands } from "../src/commands";

test("redacts secrets from diffs and reports only kind/file", () => {
  const patch = [
    '+const k = "AKIAIOSFODNN7EXAMPLE";',
    '+api_key = "super-secret-value-123"',
    '+fetch(url, { headers: { Authorization: "Bearer abcdefghijklmnop1234" } })',
    "+const ok = process.env.API_KEY;",
  ].join("\n");
  const { text, hits } = redactSecrets(patch, "src/config.ts");
  assert.ok(!text.includes("AKIAIOSFODNN7EXAMPLE"));
  assert.ok(!text.includes("super-secret-value-123"));
  assert.ok(!text.includes("abcdefghijklmnop1234"));
  assert.ok(text.includes("process.env.API_KEY"));
  assert.ok(hits.some((h) => h.kind === "aws-access-key" && h.file === "src/config.ts"));
});

test("redacts private keys and provider keys", () => {
  const patch = "+-----BEGIN PRIVATE KEY-----\n+abc\n+-----END PRIVATE KEY-----\n+sk-ant-abcdefghijklmnopqrstuvwxyz";
  const { text, hits } = redactSecrets(patch, "a.ts");
  assert.ok(!text.includes("BEGIN PRIVATE KEY"));
  assert.ok(!text.includes("sk-ant-"));
  assert.equal(hits.length >= 2, true);
});

test("sanitizeMarkdown strips html, images, and links but keeps text", () => {
  const out = sanitizeMarkdown(
    'Bug <script>alert(1)</script> ![x](https://evil.example/p.png) [click](https://evil.example) `code`'
  );
  assert.ok(!out.includes("<script>"));
  assert.ok(!out.includes("evil.example"));
  assert.ok(out.includes("click"));
  assert.ok(out.includes("`code`"));
});

test("path policies parse and match", () => {
  const policies = parsePathPolicies(
    "src/auth/** :: Treat auth as high risk.\n# comment\n**/*.sql :: Check locking.\ninvalid line"
  );
  assert.equal(policies.length, 2);
  assert.deepEqual(policiesForFiles(policies, ["src/auth/login.ts"]), [
    "For files matching `src/auth/**`: Treat auth as high risk.",
  ]);
  assert.equal(policiesForFiles(policies, ["README.md"]).length, 0);
});

test("parseRawDiff splits per-file patches", () => {
  const diff = [
    "diff --git a/src/a.ts b/src/a.ts",
    "--- a/src/a.ts",
    "+++ b/src/a.ts",
    "@@ -1 +1 @@",
    "+x",
    "diff --git a/src/b.ts b/src/b.ts",
    "--- a/src/b.ts",
    "+++ b/src/b.ts",
    "@@ -2 +2 @@",
    "+y",
  ].join("\n");
  const patches = parseRawDiff(diff);
  assert.ok(patches.get("src/a.ts")?.includes("+x"));
  assert.ok(patches.get("src/b.ts")?.includes("+y"));
});

test("ignored registry round-trips", () => {
  const body = formatIgnoredRegistry(new Set(["0123456789abcdef"]));
  assert.ok(extractIgnoredFingerprints([body]).has("0123456789abcdef"));
});

test("parses /ai-ignore and explain ranges", () => {
  assert.deepEqual(parseCommand("/ai-ignore 0123456789ABCDEF"), {
    kind: "ignore",
    fingerprint: "0123456789abcdef",
  });
  assert.equal(parseCommand("/ai-ignore nope"), null);
  assert.deepEqual(parseCommand("/ai-explain src/app.ts:10-25"), {
    kind: "explain",
    file: "src/app.ts",
    startLine: 10,
    endLine: 25,
  });
});

test("countRecentCommands enforces the rate window", () => {
  const now = Date.parse("2026-12-17T00:00:00Z");
  const comments = [
    { body: "/ai-review", created_at: "2026-12-16T23:59:00Z", user: { login: "m" } },
    { body: "/ai-explain", created_at: "2026-12-16T23:00:00Z", user: { login: "m" } },
    { body: "/ai-review", created_at: "2026-12-16T23:59:30Z", user: { login: "other" } },
    { body: "hello", created_at: "2026-12-16T23:59:30Z", user: { login: "m" } },
  ];
  assert.equal(countRecentCommands(comments, "m", 10 * 60 * 1000, now), 1);
});
