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
