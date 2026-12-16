import * as core from "@actions/core";
import type { ProviderName, ReviewMode, Severity } from "./types";
import { parsePathPolicies, type PathPolicy } from "./review/policies";

export interface Config {
  githubToken: string;
  aiApiKey: string;
  provider: ProviderName;
  model: string;
  language: string;
  excludePatterns: string[];
  customPrompt: string;
  reviewMode: ReviewMode;
  maxFiles: number;
  maxDiffChars: number;
  maxInlineComments: number;
  minSeverity: Severity;
  minConfidence: number;
  failOnSeverity: Severity | "";
  includeDrafts: boolean;
  timeoutMs: number;
  includePatterns: string[];
  pathPolicies: PathPolicy[];
  resolveOutdated: boolean;
  reportPath: string;
  ignoreLabel: string;
  maxConcurrency: number;
}

export const DEFAULT_MODELS: Record<ProviderName, string> = {
  gemini: "gemini-2.5-flash",
  openai: "gpt-4o-mini",
  anthropic: "claude-sonnet-4-5",
};

const PROVIDERS: ProviderName[] = ["gemini", "openai", "anthropic"];
const MODES: ReviewMode[] = ["summary", "inline", "both"];
const SEVERITIES: Severity[] = ["critical", "high", "medium", "low", "info"];

function positiveInt(raw: string, fallback: number, name: string): number {
  if (!raw.trim()) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer, got "${raw}"`);
  return n;
}

export function parseExcludePatterns(raw: string): string[] {
  return raw
    .split(/[\n,]/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export function loadConfig(getInput: (name: string) => string = (n) => core.getInput(n)): Config {
  const githubToken = getInput("GITHUB_TOKEN").trim();
  const aiApiKey = getInput("AI_API_KEY").trim();
  if (!githubToken) throw new Error("GITHUB_TOKEN is required");
  if (!aiApiKey) throw new Error("AI_API_KEY is required. Pass it from GitHub Secrets, e.g. AI_API_KEY: ${{ secrets.GEMINI_API_KEY }}");
  core.setSecret(aiApiKey);
  core.setSecret(githubToken);

  const providerRaw = (getInput("PROVIDER").trim() || "gemini").toLowerCase();
  if (!PROVIDERS.includes(providerRaw as ProviderName))
    throw new Error(`PROVIDER must be one of ${PROVIDERS.join(", ")}, got "${providerRaw}"`);
  const provider = providerRaw as ProviderName;

  const modeRaw = (getInput("REVIEW_MODE").trim() || "both").toLowerCase();
  if (!MODES.includes(modeRaw as ReviewMode))
    throw new Error(`REVIEW_MODE must be one of ${MODES.join(", ")}, got "${modeRaw}"`);

  const language = (getInput("LANGUAGE").trim() || "en").toLowerCase();
  if (!/^(auto|[a-z]{2,3}(-[a-z]{2})?)$/.test(language))
    throw new Error(`LANGUAGE must be a language code (en, ar, fr, es, ...) or auto, got "${language}"`);

  const minSeverityRaw = (getInput("MIN_SEVERITY").trim() || "low").toLowerCase();
  if (!SEVERITIES.includes(minSeverityRaw as Severity))
    throw new Error(`MIN_SEVERITY must be one of ${SEVERITIES.join(", ")}`);

  const failRaw = getInput("FAIL_ON_SEVERITY").trim().toLowerCase();
  if (failRaw && !SEVERITIES.includes(failRaw as Severity))
    throw new Error(`FAIL_ON_SEVERITY must be empty or one of ${SEVERITIES.join(", ")}`);

  const minConfidenceRaw = getInput("MIN_CONFIDENCE").trim();
  const minConfidence = minConfidenceRaw ? Number(minConfidenceRaw) : 0.6;
  if (Number.isNaN(minConfidence) || minConfidence < 0 || minConfidence > 1)
    throw new Error("MIN_CONFIDENCE must be a number between 0 and 1");

  return {
    githubToken,
    aiApiKey,
    provider,
    model: getInput("MODEL").trim() || DEFAULT_MODELS[provider],
    language,
    excludePatterns: parseExcludePatterns(getInput("EXCLUDE_FILES")),
    customPrompt: getInput("CUSTOM_PROMPT").slice(0, 4000),
    reviewMode: modeRaw as ReviewMode,
    maxFiles: Math.min(positiveInt(getInput("MAX_FILES"), 50, "MAX_FILES"), 300),
    maxDiffChars: positiveInt(getInput("MAX_DIFF_CHARS"), 200_000, "MAX_DIFF_CHARS"),
    maxInlineComments: Math.min(positiveInt(getInput("MAX_INLINE_COMMENTS"), 20, "MAX_INLINE_COMMENTS"), 100),
    minSeverity: minSeverityRaw as Severity,
    minConfidence,
    failOnSeverity: failRaw as Severity | "",
    includeDrafts: getInput("INCLUDE_DRAFTS").trim().toLowerCase() === "true",
    timeoutMs: Math.min(positiveInt(getInput("TIMEOUT_SECONDS"), 120, "TIMEOUT_SECONDS"), 900) * 1000,
    includePatterns: parseExcludePatterns(getInput("INCLUDE_FILES")),
    pathPolicies: parsePathPolicies(getInput("PATH_POLICIES")),
    resolveOutdated: getInput("RESOLVE_OUTDATED").trim().toLowerCase() === "true",
    reportPath: getInput("REPORT_PATH").trim(),
    ignoreLabel: getInput("IGNORE_LABEL").trim() || "ai-review-ignore",
    maxConcurrency: Math.min(positiveInt(getInput("MAX_CONCURRENCY"), 2, "MAX_CONCURRENCY"), 8),
  };
}
