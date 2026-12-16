export type Severity = "critical" | "high" | "medium" | "low" | "info";
export type RiskLevel = "low" | "medium" | "high" | "critical";
export type ReviewMode = "summary" | "inline" | "both";
export type ProviderName = "gemini" | "openai" | "anthropic";

export interface Finding {
  file: string;
  line: number;
  severity: Severity;
  category: string;
  confidence: number;
  title: string;
  description: string;
  impact?: string;
  suggestion?: string;
  /** Exact replacement code for a GitHub ```suggestion block (v2.0). */
  suggestedCode?: string;
  /** Last line of a multi-line finding, when applicable. */
  endLine?: number;
}

export interface ReviewResult {
  summary: string;
  riskLevel: RiskLevel;
  findings: Finding[];
  usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number };
}

export interface ChangedFile {
  filename: string;
  status: string;
  additions: number;
  deletions: number;
  changes: number;
  patch?: string;
  previousFilename?: string;
}

export const SEVERITY_ORDER: Record<Severity, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

export function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort(
    (a, b) =>
      SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity] ||
      b.confidence - a.confidence
  );
}
