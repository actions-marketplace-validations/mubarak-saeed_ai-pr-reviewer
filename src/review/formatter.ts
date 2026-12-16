import type { Finding, ReviewResult } from "../types";
import { sortFindings } from "../types";
import { SUMMARY_MARKER, EXPLAIN_MARKER, fingerprintMarker, fingerprint } from "./deduplicate";

export interface SummaryMeta {
  headSha: string;
  provider: string;
  model: string;
  filesReviewed: number;
  filesSkipped: number;
  partial: boolean;
  language: string;
  reviewedAt?: string;
  secretWarnings?: string[];
  usageTokens?: number;
}

const SEVERITY_LABEL: Record<string, string> = {
  critical: "🔴 Critical",
  high: "🟠 High",
  medium: "🟡 Medium",
  low: "🔵 Low",
  info: "⚪ Info",
};

export function formatSummary(result: ReviewResult, meta: SummaryMeta): string {
  const findings = sortFindings(result.findings);
  const ar = meta.language === "ar";
  const lines: string[] = [
    SUMMARY_MARKER,
    "## 🤖 AI PR Review",
    "",
    `**${ar ? "مستوى المخاطرة" : "Overall risk"}:** ${result.riskLevel}  `,
    `**${ar ? "الكوميت المراجَع" : "Reviewed commit"}:** \`${meta.headSha.slice(0, 7)}\`  `,
    `**Provider / Model:** ${meta.provider} / ${meta.model}  `,
    `**${ar ? "الملفات المراجعة" : "Files reviewed"}:** ${meta.filesReviewed} · **${ar ? "المستثناة" : "Skipped"}:** ${meta.filesSkipped}` +
      (meta.usageTokens ? ` · **Tokens:** ${meta.usageTokens}` : ""),
    ...(meta.reviewedAt ? [`**${ar ? "وقت المراجعة" : "Reviewed at"}:** ${meta.reviewedAt}`] : []),
    "",
    `### ${ar ? "الملخص" : "Summary"}`,
    result.summary,
    "",
  ];
  for (const warning of meta.secretWarnings ?? []) {
    lines.push(`> 🔐 ${warning}`, "");
  }
  if (meta.partial) {
    lines.push(
      ar
        ? "> ⚠️ هذه مراجعة جزئية: تم تخطي بعض الملفات بسبب حدود الحجم."
        : "> ⚠️ Partial review: some files were skipped due to size limits.",
      ""
    );
  }
  lines.push(`### ${ar ? "الملاحظات" : "Findings"} (${findings.length})`, "");
  if (findings.length === 0) {
    lines.push(ar ? "لم يتم العثور على مشكلات. ✅" : "No issues found. ✅", "");
  } else {
    lines.push("| Severity | Category | Location | Finding |", "|---|---|---|---|");
    for (const f of findings) {
      const title = f.title.replace(/\|/g, "\\|");
      lines.push(
        `| ${SEVERITY_LABEL[f.severity] ?? f.severity} | ${f.category} | \`${f.file}:${f.line}\` | ${title} |`
      );
    }
    lines.push("");
    for (const f of findings) {
      lines.push(`#### ${SEVERITY_LABEL[f.severity] ?? f.severity} — ${f.title}`);
      lines.push(`\`${f.file}:${f.line}\` · ${f.category} · confidence ${f.confidence.toFixed(2)}`, "");
      if (f.description) lines.push(f.description, "");
      if (f.impact) lines.push(`**Impact:** ${f.impact}`, "");
      if (f.suggestion) lines.push(`**Suggestion:** ${f.suggestion}`, "");
    }
  }
  lines.push(
    "---",
    ar
      ? "> مراجعة آلية بالذكاء الاصطناعي. يرجى التحقق من الملاحظات قبل تطبيق أي تغيير. أعد التشغيل بتعليق `/ai-review` أو اطلب شرحًا بـ`/ai-explain`."
      : "> AI-generated review. Please verify findings before applying changes. Re-run with `/ai-review` or ask for `/ai-explain`.",
    ""
  );
  return lines.join("\n");
}

export function formatInlineComment(finding: Finding): string {
  const lines = [
    fingerprintMarker(finding),
    `**${SEVERITY_LABEL[finding.severity] ?? finding.severity} · ${finding.category}** — ${finding.title}`,
    "",
  ];
  if (finding.description) lines.push(finding.description, "");
  if (finding.impact) lines.push(`**Impact:** ${finding.impact}`, "");
  if (finding.suggestion) lines.push(`**Suggestion:** ${finding.suggestion}`, "");
  if (finding.suggestedCode) {
    lines.push("```suggestion", finding.suggestedCode.replace(/\n+$/, ""), "```", "");
  }
  lines.push(
    `_confidence ${finding.confidence.toFixed(2)} · AI PR Reviewer · ignore with \`/ai-ignore ${fingerprint(finding)}\`_`
  );
  return lines.join("\n");
}

export function formatExplain(summary: string, headSha: string, language: string): string {
  return [
    EXPLAIN_MARKER,
    language === "ar" ? "## 🤖 شرح التغييرات" : "## 🤖 Change Explanation",
    "",
    `**Commit:** \`${headSha.slice(0, 7)}\``,
    "",
    summary,
    "",
    "---",
    language === "ar" ? "> شرح آلي بالذكاء الاصطناعي." : "> AI-generated explanation.",
    "",
  ].join("\n");
}
