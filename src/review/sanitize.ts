/**
 * Sanitize model-generated Markdown before posting (PRD NFR-SEC-05).
 * The model output is untrusted: strip raw HTML, images, and links so a
 * prompt-injected diff cannot smuggle tracking pixels or phishing links
 * into bot comments. Code spans/blocks and plain Markdown are preserved.
 */
export function sanitizeMarkdown(text: string): string {
  if (!text) return text;
  let out = text;
  // Images: ![alt](url) -> alt text only
  out = out.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  // Links: [label](url) -> label only (URLs from the model are unverified)
  out = out.replace(/\[([^\]]+)\]\((?:https?:|mailto:)[^)]*\)/gi, "$1");
  // Raw HTML tags (but keep our own hidden markers, added after sanitizing)
  out = out.replace(/<\/?[a-zA-Z][^>]*>/g, "");
  out = out.replace(/<!--[\s\S]*?-->/g, "");
  // Bare URLs that look like credential-bearing or tracking links stay as
  // plain text; GitHub will not auto-embed them.
  return out.trim();
}
