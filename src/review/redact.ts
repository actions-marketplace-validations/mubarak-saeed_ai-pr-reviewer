/**
 * Secret redaction for diffs (PRD NFR-SEC-06 / edge case 6.13).
 * Detects common credential patterns and replaces the value before the diff
 * is sent to the AI provider. The secret value itself is never reported;
 * only the kind and file are surfaced so the summary can warn the author.
 */

export interface SecretHit {
  file: string;
  kind: string;
}

interface Pattern {
  kind: string;
  re: RegExp;
  /** Replacement using capture groups; default redacts the whole match. */
  replace?: string;
}

const PATTERNS: Pattern[] = [
  { kind: "private-key", re: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/g },
  { kind: "aws-access-key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { kind: "github-token", re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9_]{36,}\b/g },
  { kind: "github-fine-grained-token", re: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/g },
  { kind: "google-api-key", re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { kind: "openai-api-key", re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g },
  { kind: "anthropic-api-key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g },
  { kind: "slack-token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { kind: "stripe-key", re: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { kind: "jwt", re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g },
  {
    kind: "credential-assignment",
    re: /\b(api[_-]?key|secret|password|passwd|token|auth[_-]?token|access[_-]?key)\b(\s*[:=]\s*)(["'])([^"'\s]{8,})\3/gi,
    replace: "$1$2$3[REDACTED]$3",
  },
  {
    kind: "bearer-token",
    re: /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/g,
    replace: "$1[REDACTED]",
  },
];

export function redactSecrets(text: string, file: string): { text: string; hits: SecretHit[] } {
  let out = text;
  const hits: SecretHit[] = [];
  for (const { kind, re, replace } of PATTERNS) {
    re.lastIndex = 0;
    if (re.test(out)) {
      hits.push({ file, kind });
      re.lastIndex = 0;
      out = out.replace(re, replace ?? "[REDACTED]");
    }
  }
  return { text: out, hits };
}
