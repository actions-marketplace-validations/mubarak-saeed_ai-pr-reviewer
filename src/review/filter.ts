import { minimatch } from "minimatch";
import type { ChangedFile } from "../types";

export const DEFAULT_EXCLUDE_PATTERNS: string[] = [
  // Lock files
  "**/package-lock.json", "**/yarn.lock", "**/pnpm-lock.yaml", "**/bun.lockb",
  "**/Cargo.lock", "**/poetry.lock", "**/Pipfile.lock", "**/composer.lock",
  "**/Gemfile.lock", "**/go.sum", "**/flake.lock",
  // Binary / media / fonts / archives
  "**/*.{png,jpg,jpeg,gif,webp,svg,ico,bmp,tiff,mp3,mp4,wav,ogg,webm,mov,avi}",
  "**/*.{woff,woff2,ttf,otf,eot}",
  "**/*.{zip,tar,gz,bz2,xz,7z,rar,pdf,exe,dll,so,dylib,bin,dat,class,jar,wasm}",
  // Generated / build output / minified / source maps
  "dist/**", "**/dist/**", "build/**", "**/build/**", "coverage/**", "**/coverage/**",
  "**/*.min.js", "**/*.min.css", "**/*.map",
  "**/*.snap",
  "vendor/**", "**/node_modules/**",
];

export interface FilterResult {
  included: ChangedFile[];
  skipped: { filename: string; reason: string }[];
}

function matchesAny(filename: string, patterns: string[]): string | null {
  for (const pattern of patterns) {
    try {
      if (minimatch(filename, pattern, { dot: true })) return pattern;
    } catch {
      // Invalid glob: ignore the pattern rather than failing the run.
    }
  }
  return null;
}

export function isBinaryPatch(patch: string | undefined): boolean {
  if (!patch) return false;
  return patch.includes("Binary files") || patch.includes("\0");
}

export function filterFiles(files: ChangedFile[], userPatterns: string[], includePatterns: string[] = []): FilterResult {
  const included: ChangedFile[] = [];
  const skipped: { filename: string; reason: string }[] = [];
  for (const file of files) {
    if (file.status === "removed") {
      skipped.push({ filename: file.filename, reason: "deleted" });
      continue;
    }
    const def = matchesAny(file.filename, DEFAULT_EXCLUDE_PATTERNS);
    if (def) {
      skipped.push({ filename: file.filename, reason: `default exclude (${def})` });
      continue;
    }
    if (includePatterns.length && !matchesAny(file.filename, includePatterns)) {
      skipped.push({ filename: file.filename, reason: "outside INCLUDE_FILES scope" });
      continue;
    }
    const user = matchesAny(file.filename, userPatterns);
    if (user) {
      skipped.push({ filename: file.filename, reason: `EXCLUDE_FILES (${user})` });
      continue;
    }
    if (!file.patch) {
      skipped.push({ filename: file.filename, reason: "no patch available (binary or too large)" });
      continue;
    }
    if (isBinaryPatch(file.patch)) {
      skipped.push({ filename: file.filename, reason: "binary" });
      continue;
    }
    included.push(file);
  }
  return { included, skipped };
}

const SENSITIVE_HINTS = [
  "auth", "session", "token", "password", "payment", "billing", "crypto",
  "security", "permission", "migration", "api/", "routes/", "controllers/",
];

export function priorityScore(file: ChangedFile): number {
  const name = file.filename.toLowerCase();
  let score = 0;
  if (/(^|\/)(src|app|lib)\//.test(name)) score += 30;
  for (const hint of SENSITIVE_HINTS) if (name.includes(hint)) score += 25;
  if (/\.(ts|tsx|js|jsx|py|go|rs|java|php|rb|cs|cpp|c)$/.test(name)) score += 20;
  if (/(test|spec)\./.test(name) || name.includes("__tests__")) score += 5;
  if (/\.(md|txt|json|ya?ml|toml)$/.test(name)) score -= 10;
  score += Math.min(20, Math.floor(file.changes / 25));
  return score;
}

export function prioritize(files: ChangedFile[]): ChangedFile[] {
  return [...files].sort((a, b) => priorityScore(b) - priorityScore(a));
}
