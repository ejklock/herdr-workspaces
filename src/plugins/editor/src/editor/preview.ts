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

/** A run of Markdown text, or the source of one fenced Mermaid diagram. */
export type Segment = { kind: "text"; text: string } | { kind: "mermaid"; source: string };

type Fence = { char: string; length: number; info: string };

const OPENING_FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;

/** The code fence a line opens, if any; an info string after a backtick fence cannot hold a backtick. */
function openingFence(line: string): Fence | undefined {
  const match = OPENING_FENCE.exec(line.replace(/\r?\n$/, ""));
  const marks = match?.[1];
  const info = match?.[2] ?? "";
  if (marks === undefined || (marks.startsWith("`") && info.includes("`"))) return undefined;
  return { char: marks.charAt(0), length: marks.length, info: info.trim() };
}

/** Whether a line closes the fence: only that fence's character, at least as many times, and nothing else. */
function closesFence(line: string, fence: Fence): boolean {
  const marks = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line.replace(/\r?\n$/, ""))?.[1];
  return marks !== undefined && marks.startsWith(fence.char) && marks.length >= fence.length;
}

/** The index of the line that closes the fence opened before `from`, or the line count when it is never closed. */
function closingIndex(lines: string[], from: number, fence: Fence): number {
  const found = lines.findIndex((line, i) => i >= from && closesFence(line, fence));
  return found === -1 ? lines.length : found;
}

/**
 * Splits a Markdown body into text and fenced `mermaid` diagrams by a fence scan, with no Markdown parse.
 * A fence of another language, or one inside an outer code block, stays text, and so does a
 * `mermaid` fence that is never closed; empty text segments are dropped.
 *
 * @param {string} body - The Markdown text to render, without frontmatter.
 * @returns {Segment[]} The segments in order; a diagram's source has LF line ends and ends with a newline when it has lines.
 */
export function splitMermaid(body: string): Segment[] {
  const lines = body.match(/[^\n]*\n|[^\n]+/g) ?? [];
  const segments: Segment[] = [];
  let text = "";
  const flush = (): void => {
    if (text !== "") segments.push({ kind: "text", text });
    text = "";
  };
  let index = 0;
  while (index < lines.length) {
    const start = index;
    const fence = openingFence(lines[index] ?? "");
    index += 1;
    if (fence === undefined) {
      text += lines[start];
      continue;
    }
    const end = closingIndex(lines, index, fence);
    const next = Math.min(end + 1, lines.length);
    if (end < lines.length && fence.info.toLowerCase() === "mermaid") {
      flush();
      segments.push({
        kind: "mermaid",
        source: lines
          .slice(index, end)
          .map((l) => l.replace(/\r?\n$/, "") + "\n")
          .join(""),
      });
    } else {
      // A fence never closed runs to the end of the text, so its lines are text, as Markdown treats them.
      text += lines.slice(start, next).join("");
    }
    index = next;
  }
  flush();
  return segments;
}

/**
 * The app-home-relative name of an image's copy: one per source path and machine, and only letters and digits, so no
 * source path can steer it elsewhere. A file on this computer keeps the name it always had.
 *
 * @param {string} path - The image's path on its machine.
 * @param {string | null} machine - The machine that holds it, or null for this computer.
 * @returns {string} The copy's name under the app home.
 */
export function previewName(path: string, machine: string | null = null): string {
  const source = machine === null ? path : `${machine}\0${path}`;
  const hash = String(createHash("sha256").update(source).digest("hex")).slice(0, 16);
  const ext = extensionOf(path);
  return `editor-preview/${hash}.${ext !== undefined && /^[a-z0-9]+$/.test(ext) ? ext : "img"}`;
}
