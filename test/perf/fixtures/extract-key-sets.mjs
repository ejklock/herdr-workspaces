/**
 * Writes key-sets.json: for each line type of the transcripts the agents harness captured, the key sets the
 * generator's tests compare against (a line's keys, its message's, its usage's and its attachment's). Only key names
 * are kept: no text, id, path or usage value of a transcript enters the file.
 *
 *   sh test/agents/run.sh claude && sh test/agents/run.sh pi     # captures claude.jsonl and pi.jsonl
 *   node test/perf/fixtures/extract-key-sets.mjs [<folder holding claude.jsonl and pi.jsonl>]
 *
 * The folder defaults to `$AGENTS_OUT/transcripts`, then `/tmp/claude-<uid>/chat-s0b/transcripts`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The line type a Claude Code line belongs to: its type, refined by what it carries.
 *
 * @param {object} line - One parsed Claude Code transcript line.
 * @returns {string} For example `assistant:thinking+tool_use` or `user:tool-result`.
 */
export function claudeShape(line) {
  const parts = [line.type];
  if (line.type === "user") parts.push(line.toolUseResult ? "tool-result" : "prompt");
  if (line.type === "assistant") parts.push(line.message.content.map((block) => block.type).join("+"));
  if (line.type === "attachment") parts.push(line.attachment.type);
  if (line.type === "queue-operation") parts.push(line.operation);
  return parts.join(":");
}

/**
 * The line type a Pi line belongs to: its type, refined by a message's role and content blocks.
 *
 * @param {object} line - One parsed Pi session line.
 * @returns {string} For example `session` or `message:assistant:text`.
 */
export function piShape(line) {
  const parts = [line.type];
  if (line.type === "message") parts.push(line.message.role, line.message.content.map((block) => block.type).join("+"));
  return parts.join(":");
}

/**
 * The key names a line carries, at the four places the generator must match.
 *
 * @param {object} line - One parsed transcript line.
 * @returns {string} The sorted key names of the line, its message, its usage and its attachment, joined.
 */
export function keySet(line) {
  const keys = (value) => (value && typeof value === "object" ? Object.keys(value).toSorted().join(",") : "");
  return [keys(line), keys(line.message), keys(line.message?.usage), keys(line.attachment)].join("|");
}

/**
 * Groups a transcript's lines by line type, each with the distinct key sets it was seen with.
 *
 * @param {object[]} lines - Parsed transcript lines.
 * @param {(line: object) => string} shapeOf - The line type of a line.
 * @returns {Record<string, string[]>} Key sets by line type, both sorted.
 */
export function keySetsByShape(lines, shapeOf) {
  const families = new Map();
  for (const line of lines) {
    const shape = shapeOf(line);
    if (!families.has(shape)) families.set(shape, new Set());
    families.get(shape).add(keySet(line));
  }
  return Object.fromEntries(
    [...families].toSorted(([a], [b]) => (a < b ? -1 : 1)).map(([shape, sets]) => [shape, [...sets].toSorted()]),
  );
}

function parseLines(path) {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const folder =
    process.argv[2] ?? join(process.env.AGENTS_OUT ?? `/tmp/claude-${process.getuid()}/chat-s0b`, "transcripts");
  const fixture = {
    source:
      "claude.jsonl and pi.jsonl, the transcripts Claude Code 2.1.351 and Pi 0.73.1 wrote in the agents harness " +
      "(sh test/agents/run.sh claude, sh test/agents/run.sh pi), reduced to key names by fixtures/extract-key-sets.mjs",
    claude: keySetsByShape(parseLines(join(folder, "claude.jsonl")), claudeShape),
    pi: keySetsByShape(parseLines(join(folder, "pi.jsonl")), piShape),
  };
  writeFileSync(
    join(dirname(fileURLToPath(import.meta.url)), "key-sets.json"),
    `${JSON.stringify(fixture, null, 2)}\n`,
  );
}
