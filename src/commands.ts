export type Command =
  | { kind: "review"; focus?: string }
  | { kind: "explain"; file?: string; startLine?: number; endLine?: number }
  | { kind: "ignore"; fingerprint: string };

const FOCUS_WORDS = new Set(["security", "performance", "correctness", "tests", "reliability"]);

/**
 * Parse interactive commands from a PR comment body (PRD FR-11, v2.0):
 *   /ai-review [focus]
 *   /ai-explain [path]  or  /ai-explain path:start-end
 *   /ai-ignore <fingerprint>   (suppress one finding in future runs)
 */
export function parseCommand(body: string): Command | null {
  const firstLine = body.trim().split("\n")[0]?.trim() ?? "";
  const match = firstLine.match(/^\/ai-(review|explain|ignore)(?:\s+(\S+))?\s*$/i);
  if (!match) return null;
  const arg = match[2]?.trim();
  const verb = match[1].toLowerCase();
  if (verb === "review") {
    return { kind: "review", focus: arg && FOCUS_WORDS.has(arg.toLowerCase()) ? arg.toLowerCase() : undefined };
  }
  if (verb === "ignore") {
    if (!arg || !/^[0-9a-f]{16}$/i.test(arg)) return null;
    return { kind: "ignore", fingerprint: arg.toLowerCase() };
  }
  // File path argument: reject anything that looks like a flag or URL.
  if (!arg || arg.startsWith("-") || arg.includes("://") || arg.length > 300) {
    return { kind: "explain", file: undefined };
  }
  const range = arg.match(/^(.+):(\d+)-(\d+)$/);
  if (range) {
    return {
      kind: "explain",
      file: range[1],
      startLine: Number(range[2]),
      endLine: Number(range[3]),
    };
  }
  return { kind: "explain", file: arg };
}

const ALLOWED_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

export function isAuthorizedCommenter(authorAssociation: string, authorType: string): boolean {
  if (authorType === "Bot") return false;
  return ALLOWED_ASSOCIATIONS.has(authorAssociation);
}

/** Count recent /ai-* commands by one user inside a window (rate limiting). */
export function countRecentCommands(
  comments: { body?: string | null; created_at?: string; user?: { login?: string } | null }[],
  login: string,
  windowMs: number,
  now: number = Date.now()
): number {
  return comments.filter((c) => {
    if (c.user?.login !== login) return false;
    if (!/^\/ai-(review|explain|ignore)\b/im.test(c.body ?? "")) return false;
    const at = c.created_at ? Date.parse(c.created_at) : NaN;
    return Number.isFinite(at) && now - at <= windowMs;
  }).length;
}
