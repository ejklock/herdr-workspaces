// The bare name, not node:crypto: Herdr's module host declares "crypto" only, and Node accepts both.
import { createHash } from "crypto";
import { baseName } from "./language.ts";

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "svg"]);

/** The extension of a file name, lowercased; a dotfile such as `.png` has none. */
function extensionOf(path: string): string | undefined {
  const name = baseName(path);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : undefined;
}

export function isImage(path: string): boolean {
  const ext = extensionOf(path);
  return ext !== undefined && IMAGE_EXTENSIONS.has(ext);
}

/** A Markdown text split into its leading frontmatter lines, when it has a block, and the text left to render. */
export type SplitMarkdown = { frontmatter: string[] | undefined; body: string };

/**
 * Splits a leading `---` fenced block off a Markdown text by a fence scan, with no YAML parse.
 * A BOM before the opening fence and trailing blanks on a fence are accepted; only `---` closes.
 *
 * @param text - The whole file text.
 * @returns The block's lines without line ends and the text after the closing fence's newline;
 *   no block (a missing or unclosed fence) gives `frontmatter` undefined and the whole text as the body.
 */
export function splitFrontmatter(text: string): SplitMarkdown {
  const none = { frontmatter: undefined, body: text };
  const start = text.startsWith("\uFEFF") ? 1 : 0;
  const isFence = (line: string): boolean => line.trimEnd() === "---";
  let lineStart = text.indexOf("\n", start) + 1;
  if (lineStart === 0 || !isFence(text.slice(start, lineStart - 1))) return none;
  const frontmatter: string[] = [];
  while (lineStart < text.length) {
    const newline = text.indexOf("\n", lineStart);
    const lineEnd = newline === -1 ? text.length : newline;
    const line = text.slice(lineStart, lineEnd);
    if (isFence(line)) return { frontmatter, body: text.slice(Math.min(lineEnd + 1, text.length)) };
    frontmatter.push(line.replace(/\r$/, ""));
    lineStart = lineEnd + 1;
  }
  return none;
}

/** The app-home-relative name of an image's copy: one per source path, and only letters and digits, so no source path can steer it elsewhere. */
export function previewName(path: string): string {
  const hash = String(createHash("sha256").update(path).digest("hex")).slice(0, 16);
  const ext = extensionOf(path);
  return `editor-preview/${hash}.${ext !== undefined && /^[a-z0-9]+$/.test(ext) ? ext : "img"}`;
}
