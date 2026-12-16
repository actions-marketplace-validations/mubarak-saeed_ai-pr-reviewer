import { minimatch } from "minimatch";

/**
 * Path-based review policies (PRD v2.0: multiple policies by path/file type).
 * Input format, one rule per line:  <glob> :: <instruction>
 * Example:
 *   src/auth/** :: Treat every authorization change as high risk.
 *   **\/*.sql :: Check migrations for locking and rollback safety.
 */
export interface PathPolicy {
  glob: string;
  instruction: string;
}

export function parsePathPolicies(raw: string): PathPolicy[] {
  const policies: PathPolicy[] = [];
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const sep = trimmed.indexOf("::");
    if (sep === -1) continue;
    const glob = trimmed.slice(0, sep).trim();
    const instruction = trimmed.slice(sep + 2).trim().slice(0, 1000);
    if (glob && instruction) policies.push({ glob, instruction });
  }
  return policies.slice(0, 20);
}

/** Instructions whose glob matches at least one of the given files. */
export function policiesForFiles(policies: PathPolicy[], filenames: string[]): string[] {
  const out: string[] = [];
  for (const policy of policies) {
    const hit = filenames.some((name) => {
      try {
        return minimatch(name, policy.glob, { dot: true });
      } catch {
        return false;
      }
    });
    if (hit) out.push(`For files matching \`${policy.glob}\`: ${policy.instruction}`);
  }
  return out;
}
