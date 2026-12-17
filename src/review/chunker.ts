import type { ChangedFile } from "../types";

export interface Chunk {
  files: ChangedFile[];
  text: string;
  chars: number;
}

/**
 * Annotate a unified diff with explicit new-file line numbers (L<n>:) on
 * context and added lines, so the model copies the line number instead of
 * counting from the hunk header — counting drifted by one in live testing
 * and produced suggestions anchored to the wrong line.
 */
export function annotatePatch(patch: string): string {
  let newLine = 0;
  let inHunk = false;
  return patch.split("\n").map((raw) => {
    const hunk = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      newLine = Number(hunk[1]);
      inHunk = true;
      return raw;
    }
    if (!inHunk) return raw;
    if (raw.startsWith("+") && !raw.startsWith("+++")) {
      return `L${newLine++}: ${raw}`;
    }
    if (raw.startsWith("-") && !raw.startsWith("---")) return raw;
    if (raw.startsWith("\\")) return raw;
    return `L${newLine++}: ${raw}`;
  }).join("\n");
}

export function renderFileDiff(file: ChangedFile): string {
  const header = `### File: ${file.filename} (${file.status}, +${file.additions}/-${file.deletions})`;
  return `${header}\n\`\`\`diff\n${annotatePatch(file.patch ?? "")}\n\`\`\``;
}

/**
 * Greedy chunking: pack whole files into chunks up to maxCharsPerChunk.
 * A single file larger than the budget is split at hunk boundaries (@@),
 * keeping the file header on every part so line numbers stay meaningful.
 */
export function chunkFiles(files: ChangedFile[], maxCharsPerChunk: number): Chunk[] {
  const chunks: Chunk[] = [];
  let current: ChangedFile[] = [];
  let currentText = "";

  const flush = () => {
    if (current.length) chunks.push({ files: current, text: currentText, chars: currentText.length });
    current = [];
    currentText = "";
  };

  for (const file of files) {
    const rendered = renderFileDiff(file);
    if (rendered.length > maxCharsPerChunk) {
      flush();
      for (const part of splitLargeFile(file, maxCharsPerChunk)) {
        chunks.push({ files: [file], text: part, chars: part.length });
      }
      continue;
    }
    if (currentText.length + rendered.length + 2 > maxCharsPerChunk) flush();
    current.push(file);
    currentText += (currentText ? "\n\n" : "") + rendered;
  }
  flush();
  return chunks;
}

function splitLargeFile(file: ChangedFile, maxChars: number): string[] {
  const patch = annotatePatch(file.patch ?? "");
  const hunks = patch.split(/(?=^@@ )/m).filter(Boolean);
  const parts: string[] = [];
  let buf = "";
  const header = `### File: ${file.filename} (${file.status}, +${file.additions}/-${file.deletions}) [partial]\n\`\`\`diff\n`;
  const footer = "\n```";
  for (const hunk of hunks) {
    if (header.length + buf.length + hunk.length + footer.length > maxChars && buf) {
      parts.push(header + buf + footer);
      buf = "";
    }
    if (header.length + hunk.length + footer.length > maxChars) {
      // Single hunk still too large: hard-truncate with a marker.
      const room = Math.max(0, maxChars - header.length - footer.length - 40);
      parts.push(header + hunk.slice(0, room) + "\n... [truncated]" + footer);
      continue;
    }
    buf += hunk;
  }
  if (buf) parts.push(header + buf + footer);
  return parts.length ? parts : [header + patch.slice(0, maxChars) + footer];
}

/** Commentable new-file line numbers parsed from a unified diff patch. */
export function commentableLines(patch: string | undefined): Set<number> {
  const lines = new Set<number>();
  if (!patch) return lines;
  let newLine = 0;
  for (const raw of patch.split("\n")) {
    const hunk = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) {
      newLine = Number(hunk[1]);
      continue;
    }
    if (raw.startsWith("+") && !raw.startsWith("+++")) {
      lines.add(newLine);
      newLine++;
    } else if (raw.startsWith("-") && !raw.startsWith("---")) {
      // deleted line: does not advance new-file counter
    } else if (raw.startsWith("\\")) {
      // "\ No newline at end of file"
    } else {
      lines.add(newLine);
      newLine++;
    }
  }
  return lines;
}
