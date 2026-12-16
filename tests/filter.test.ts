import { test } from "node:test";
import assert from "node:assert/strict";
import { filterFiles, prioritize } from "../src/review/filter";
import type { ChangedFile } from "../src/types";

const file = (filename: string, patch = "@@ -1 +1 @@\n+x", status = "modified"): ChangedFile => ({
  filename, status, additions: 1, deletions: 0, changes: 1, patch,
});

test("excludes lock, binary, generated, minified, deleted files", () => {
  const { included, skipped } = filterFiles(
    [
      file("src/app.ts"),
      file("package-lock.json"),
      file("yarn.lock"),
      file("assets/logo.png"),
      file("dist/index.js"),
      file("src/app.min.js"),
      file("src/old.ts", "@@ -1 +0 @@\n-x", "removed"),
      { ...file("src/no-patch.ts"), patch: undefined },
    ],
    []
  );
  assert.deepEqual(included.map((f) => f.filename), ["src/app.ts"]);
  assert.equal(skipped.length, 7);
});

test("applies user EXCLUDE_FILES globs", () => {
  const { included } = filterFiles([file("src/a.ts"), file("docs/generated/x.ts")], ["docs/generated/**"]);
  assert.deepEqual(included.map((f) => f.filename), ["src/a.ts"]);
});

test("prioritizes sensitive source files over docs", () => {
  const ordered = prioritize([file("README.md"), file("src/auth/session.ts")]);
  assert.equal(ordered[0].filename, "src/auth/session.ts");
});
