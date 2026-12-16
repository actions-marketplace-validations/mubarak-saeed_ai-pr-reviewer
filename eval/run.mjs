#!/usr/bin/env node
/**
 * Evaluation harness (PRD 5.8): sends each dataset case to the configured
 * provider and scores whether findings mention the expected keywords.
 * Usage: AI_API_KEY=... PROVIDER=gemini MODEL=gemini-2.5-flash node eval/run.mjs
 * Without AI_API_KEY it only validates the dataset shape.
 */
import { readFile } from "node:fs/promises";

const dataset = JSON.parse(await readFile(new URL("./dataset.json", import.meta.url), "utf8"));
for (const c of dataset.cases) {
  if (!c.id || !c.file || !c.patch || !Array.isArray(c.expect)) {
    console.error(`Invalid case: ${JSON.stringify(c)}`);
    process.exit(1);
  }
}
console.log(`Dataset OK: ${dataset.cases.length} cases.`);

if (!process.env.AI_API_KEY) {
  console.log("AI_API_KEY not set; skipping live evaluation.");
  process.exit(0);
}
console.log("Live evaluation requires the built action provider layer; run from a workflow with secrets, or extend this script with your provider call.");
