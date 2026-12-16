import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommand, isAuthorizedCommenter } from "../src/commands";
import { loadConfig, parseExcludePatterns } from "../src/config";
import { formatSummary } from "../src/review/formatter";

test("parses /ai-review and /ai-explain commands", () => {
  assert.deepEqual(parseCommand("/ai-review"), { kind: "review", focus: undefined });
  assert.deepEqual(parseCommand("/ai-review security"), { kind: "review", focus: "security" });
  assert.deepEqual(parseCommand("/ai-explain src/app.ts"), { kind: "explain", file: "src/app.ts" });
  assert.equal(parseCommand("please /ai-review"), null);
  assert.equal(parseCommand("/ai-review; rm -rf /"), null);
});

test("only owners/members/collaborators may run commands, never bots", () => {
  assert.equal(isAuthorizedCommenter("OWNER", "User"), true);
  assert.equal(isAuthorizedCommenter("NONE", "User"), false);
  assert.equal(isAuthorizedCommenter("MEMBER", "Bot"), false);
});

test("loadConfig applies defaults and validates", () => {
  const inputs: Record<string, string> = { GITHUB_TOKEN: "t", AI_API_KEY: "k" };
  const config = loadConfig((n) => inputs[n] ?? "");
  assert.equal(config.provider, "gemini");
  assert.equal(config.model, "gemini-2.5-flash");
  assert.equal(config.reviewMode, "both");
  assert.throws(() => loadConfig((n) => (n === "GITHUB_TOKEN" ? "t" : "")), /AI_API_KEY/);
  assert.throws(
    () => loadConfig((n) => ({ GITHUB_TOKEN: "t", AI_API_KEY: "k", PROVIDER: "nope" })[n] ?? ""),
    /PROVIDER/
  );
});

test("parseExcludePatterns splits lines and commas", () => {
  assert.deepEqual(parseExcludePatterns("a/**\n b/**, c/**\n"), ["a/**", "b/**", "c/**"]);
});

test("summary contains marker, sha, and findings table", () => {
  const body = formatSummary(
    {
      summary: "Looks risky.",
      riskLevel: "high",
      findings: [{ file: "a.ts", line: 1, severity: "high", category: "security", confidence: 0.9, title: "Bug | pipe", description: "d" }],
    },
    { headSha: "abcdef123456", provider: "gemini", model: "gemini-2.5-flash", filesReviewed: 2, filesSkipped: 1, partial: false, language: "en" }
  );
  assert.ok(body.includes("ai-pr-reviewer:summary"));
  assert.ok(body.includes("abcdef1"));
  assert.ok(body.includes("Bug \\| pipe"));
});
