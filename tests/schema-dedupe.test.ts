import { test } from "node:test";
import assert from "node:assert/strict";
import { parseReviewResponse } from "../src/review/schema";
import { deduplicateFindings, fingerprint, extractFingerprints, fingerprintMarker } from "../src/review/deduplicate";
import type { Finding } from "../src/types";

test("parses fenced JSON and drops invalid findings", () => {
  const result = parseReviewResponse(
    '```json\n{"summary":"ok","riskLevel":"high","findings":[' +
      '{"file":"a.ts","line":3,"severity":"high","category":"security","confidence":0.9,"title":"X","description":"d"},' +
      '{"file":"","line":0,"title":"bad"}]}\n```'
  );
  assert.equal(result.riskLevel, "high");
  assert.equal(result.findings.length, 1);
});

const finding = (title: string, line = 10): Finding => ({
  file: "a.ts", line, severity: "high", category: "security", confidence: 0.9, title, description: "d",
});

test("fingerprint is stable across line drift and deduplicates", () => {
  assert.equal(fingerprint(finding("SQL Injection!")), fingerprint(finding("sql injection", 99)));
  assert.equal(deduplicateFindings([finding("A"), finding("a", 20), finding("B")]).length, 2);
});

test("extracts fingerprints from prior comments", () => {
  const body = `text ${fingerprintMarker(finding("A"))} more`;
  const found = extractFingerprints([body]);
  assert.ok(found.has(fingerprint(finding("A"))));
  assert.equal(deduplicateFindings([finding("A")], found).length, 0);
});

test("fingerprint survives model rewording when suggested code is the same", () => {
  const first: Finding = {
    file: "src/fixture.ts", line: 19, severity: "critical", category: "security",
    confidence: 1, title: "Incorrect authorization logic granting admin access to regular users",
    description: "d", suggestedCode: '  return role === "admin";',
  };
  const reworded: Finding = {
    file: "src/fixture.ts", line: 20, severity: "critical", category: "security",
    confidence: 1, title: "Broken Access Control in canAccessAdmin",
    description: "d2", suggestedCode: 'return role === "admin";',
  };
  assert.equal(fingerprint(first), fingerprint(reworded));
  // Existing inline comment from the first run suppresses the reworded rerun.
  const existing = extractFingerprints([fingerprintMarker(first)]);
  assert.equal(deduplicateFindings([reworded], existing).length, 0);
  // A legacy (pre-fix) marker also suppresses it via the legacy fingerprint.
  const legacyOnly: Finding = { ...reworded, suggestedCode: undefined };
  const legacyExisting = extractFingerprints([fingerprintMarker(legacyOnly)]);
  assert.equal(deduplicateFindings([reworded], legacyExisting).length, 0);
});

test("suggestedCodeFingerprint matches fingerprint for transition dedup", async () => {
  const { suggestedCodeFingerprint } = await import("../src/review/deduplicate");
  const finding: Finding = {
    file: "src/fixture.ts", line: 3, severity: "high", category: "correctness",
    confidence: 1, title: "Any wording", description: "d",
    suggestedCode: "  return value % 2 === 0;",
  };
  assert.equal(
    suggestedCodeFingerprint("src/fixture.ts", "return value % 2 === 0;\n"),
    fingerprint(finding)
  );
});
