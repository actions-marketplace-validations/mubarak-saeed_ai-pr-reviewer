import { createHash } from "node:crypto";
import type { Finding } from "../types";

export const SUMMARY_MARKER = "<!-- ai-pr-reviewer:summary -->";
export const EXPLAIN_MARKER = "<!-- ai-pr-reviewer:explain -->";
export const IGNORED_MARKER = "<!-- ai-pr-reviewer:ignored -->";

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]+/g, " ").trim();
}

function hashBasis(basis: string): string {
  return createHash("sha256").update(basis).digest("hex").slice(0, 16);
}

/** Pre-v2.0.1 fingerprint: file + category + title. Kept for compatibility
 * with inline comments and /ai-ignore registries written by older versions. */
export function legacyFingerprint(finding: Finding): string {
  return hashBasis([finding.file, finding.category, normalize(finding.title)].join("|"));
}

/**
 * Stable fingerprint for a finding, independent of exact line drift and of
 * the model rewording its title/category/severity between runs. When the
 * finding carries an exact suggested fix, that fix is the identity: the
 * same bug re-reported with different wording produces the same suggested
 * code. Without suggested code, fall back to the legacy basis.
 */
/** Fingerprint derived from an exact suggested fix in a file. Also used to
 * recognize inline comments written before this fingerprint existed, by
 * hashing the suggestion block already present in the comment body. */
export function suggestedCodeFingerprint(file: string, suggestedCode: string): string {
  const normalizedCode = suggestedCode.trim().split("\n").map((l) => l.trim()).join("\n");
  return hashBasis([file, "suggested-code", normalizedCode].join("|"));
}

export function fingerprint(finding: Finding): string {
  const code = finding.suggestedCode?.trim();
  if (code) return suggestedCodeFingerprint(finding.file, code);
  return legacyFingerprint(finding);
}

export function fingerprintMarker(finding: Finding): string {
  const fp = fingerprint(finding);
  const legacy = legacyFingerprint(finding);
  const markers = [`<!-- ai-pr-reviewer:finding:${fp} -->`];
  if (legacy !== fp) markers.push(`<!-- ai-pr-reviewer:finding:${legacy} -->`);
  return markers.join("\n");
}

export function extractFingerprints(commentBodies: string[]): Set<string> {
  const found = new Set<string>();
  const re = /ai-pr-reviewer:finding:([0-9a-f]{16})/g;
  for (const body of commentBodies) {
    for (const match of body.matchAll(re)) found.add(match[1]);
  }
  return found;
}

export function deduplicateFindings(findings: Finding[], existing: Set<string> = new Set()): Finding[] {
  const seen = new Set<string>(existing);
  const out: Finding[] = [];
  for (const finding of findings) {
    const fp = fingerprint(finding);
    const legacy = legacyFingerprint(finding);
    if (seen.has(fp) || seen.has(legacy)) continue;
    seen.add(fp);
    seen.add(legacy);
    out.push(finding);
  }
  return out;
}

/** Body of the ignored-findings registry comment (stateless /ai-ignore store). */
export function formatIgnoredRegistry(fingerprints: Set<string>): string {
  const list = [...fingerprints].sort().map((fp) => `<!-- ai-pr-reviewer:ignored:${fp} -->`).join("\n");
  return [
    IGNORED_MARKER,
    "🤖 AI PR Reviewer — ignored findings registry. Findings listed here are suppressed in future runs. Remove a line to un-ignore it.",
    "",
    list,
    "",
  ].join("\n");
}

export function extractIgnoredFingerprints(commentBodies: string[]): Set<string> {
  const found = new Set<string>();
  const re = /ai-pr-reviewer:ignored:([0-9a-f]{16})/g;
  for (const body of commentBodies) {
    for (const match of body.matchAll(re)) found.add(match[1]);
  }
  return found;
}
