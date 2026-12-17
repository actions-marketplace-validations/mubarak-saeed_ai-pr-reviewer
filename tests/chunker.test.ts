import { test } from "node:test";
import assert from "node:assert/strict";
import { annotatePatch, chunkFiles, commentableLines, renderFileDiff } from "../src/review/chunker";
import type { ChangedFile } from "../src/types";

const file = (filename: string, patch: string): ChangedFile => ({
  filename, status: "modified", additions: 1, deletions: 0, changes: 1, patch,
});

test("packs small files and splits oversized files at hunks", () => {
  const small = file("a.ts", "@@ -1 +1 @@\n+x");
  const bigPatch = Array.from({ length: 20 }, (_, i) => `@@ -${i * 10 + 1} +${i * 10 + 1} @@\n+${"x".repeat(200)}`).join("\n");
  const chunks = chunkFiles([small, file("big.ts", bigPatch)], 1000);
  assert.ok(chunks.length > 2);
  for (const chunk of chunks) assert.ok(chunk.chars <= 1100, `chunk too large: ${chunk.chars}`);
  assert.ok(chunks[0].text.includes("a.ts"));
});

test("commentableLines tracks new-file line numbers", () => {
  const patch = ["@@ -10,3 +10,4 @@", " context", "-removed", "+added", "+added2", " tail"].join("\n");
  const lines = commentableLines(patch);
  assert.deepEqual([...lines].sort((a, b) => a - b), [10, 11, 12, 13]);
});

test("annotatePatch labels new-file line numbers for the model", () => {
  const patch = ["@@ -10,3 +10,4 @@", " context", "-removed", "+added", "+added2", " tail"].join("\n");
  const annotated = annotatePatch(patch);
  assert.ok(annotated.includes("L10:  context"));
  assert.ok(annotated.includes("\n-removed"));
  assert.ok(annotated.includes("L11: +added"));
  assert.ok(annotated.includes("L12: +added2"));
  assert.ok(annotated.includes("L13:  tail"));
  assert.ok(renderFileDiff(file("a.ts", patch)).includes("L11: +added"));
});
