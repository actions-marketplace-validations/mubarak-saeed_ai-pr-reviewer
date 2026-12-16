import type { Finding, ReviewResult, RiskLevel, Severity } from "../types";
import { sanitizeMarkdown } from "./sanitize";

const SEVERITIES: Severity[] = ["critical", "high", "medium", "low", "info"];
const RISKS: RiskLevel[] = ["low", "medium", "high", "critical"];

/** Extract the first JSON object from model output, tolerating code fences. */
export function extractJson(text: string): unknown {
  const cleaned = text.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("Model response contains no JSON object");
  return JSON.parse(cleaned.slice(start, end + 1));
}

function asString(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

export function validateReview(raw: unknown): ReviewResult {
  if (!raw || typeof raw !== "object") throw new Error("Model response is not an object");
  const obj = raw as Record<string, unknown>;
  const summary = sanitizeMarkdown(asString(obj.summary, "No summary provided."));
  const riskLevel = RISKS.includes(obj.riskLevel as RiskLevel) ? (obj.riskLevel as RiskLevel) : "low";
  const findings: Finding[] = [];
  const rawFindings = Array.isArray(obj.findings) ? obj.findings : [];
  for (const item of rawFindings) {
    if (!item || typeof item !== "object") continue;
    const f = item as Record<string, unknown>;
    const file = asString(f.file);
    const line = Number(f.line);
    const title = asString(f.title);
    if (!file || !title || !Number.isInteger(line) || line <= 0) continue;
    const severity = SEVERITIES.includes(f.severity as Severity) ? (f.severity as Severity) : "low";
    let confidence = Number(f.confidence);
    if (Number.isNaN(confidence)) confidence = 0.5;
    confidence = Math.min(1, Math.max(0, confidence));
    findings.push({
      file,
      line,
      severity,
      category: asString(f.category, "general").toLowerCase(),
      confidence,
      title: sanitizeMarkdown(title),
      description: sanitizeMarkdown(asString(f.description)),
      impact: sanitizeMarkdown(asString(f.impact)) || undefined,
      suggestion: sanitizeMarkdown(asString(f.suggestion)) || undefined,
      suggestedCode:
        typeof f.suggestedCode === "string" && f.suggestedCode.trim() && f.suggestedCode.length <= 4000
          ? f.suggestedCode.replace(/```/g, "")
          : undefined,
      endLine:
        Number.isInteger(Number(f.endLine)) && Number(f.endLine) > line ? Number(f.endLine) : undefined,
    });
  }
  return { summary, riskLevel, findings };
}

export function parseReviewResponse(text: string): ReviewResult {
  return validateReview(extractJson(text));
}
