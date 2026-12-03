import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";

type Source = { path: string; text: string };

/**
 * Every module specifier a source imports or re-exports, in static, type-only, `export … from` and dynamic
 * `import("…")` form; comments and strings that are not imports contribute nothing.
 *
 * @param {string} text - The source text.
 * @returns {string[]} The specifiers, in order of appearance.
 */
function specifiersOf(text: string): string[] {
  const comment = String.raw`(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)`;
  const quoted = String.raw`(?:"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')`;
  const template = String.raw`(?:\x60(?:\\.|[^\x60\\])*\x60)`;
  const braces = String.raw`\{(?:[^}"'\/]|${comment}|${quoted})*\}`;
  const clause = String.raw`(?:[\w$*\s,]|${comment}|${braces})*?`;
  // One left-to-right pass: a comment or a string is consumed whole, so an import-looking text inside one never matches.
  const token = new RegExp(
    [
      comment,
      String.raw`\b(?:import|export)\b${clause}\bfrom\s*(["'])([^"']+)\1`,
      String.raw`\bimport\s*(["'])([^"']+)\3`,
      String.raw`\bimport\s*\(\s*(["'\x60])([^"'\x60$]+)\5\s*\)`,
      quoted,
      template,
    ].join("|"),
    "g",
  );
  const found: string[] = [];
  for (const match of text.matchAll(token)) {
    const specifier = match[2] ?? match[4] ?? match[6];
    if (specifier !== undefined) found.push(specifier);
  }
  return found;
}

/**
 * The imports of a kernel source that leave the kernel: a bare specifier, or a relative path that resolves outside `kernel/`.
 *
 * @param {string} path - The importing file, relative to `src`, slash-separated.
 * @param {string} text - The source text.
 * @returns {string[]} One message per import that is not another file of the kernel.
 */
function violations(path: string, text: string): string[] {
  return specifiersOf(text).flatMap((specifier) => {
    const target = specifier.startsWith(".") ? posix.normalize(posix.join(posix.dirname(path), specifier)) : undefined;
    return target !== undefined && target.startsWith("kernel/") ? [] : [`${path}: "${specifier}" is outside the kernel`];
  });
}

/**
 * Every `.ts` file under a folder, read with its text.
 *
 * @param {string} base - The `src` folder the paths are relative to.
 * @param {string} folder - The folder to walk; the base on the first call.
 * @returns {Source[]} Each file with its source-relative, slash-separated path.
 */
function readSources(base: string, folder = base): Source[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const full = join(folder, entry.name);
    if (entry.isDirectory()) return readSources(base, full);
    return entry.name.endsWith(".ts") ? [{ path: relative(base, full).split(sep).join("/"), text: readFileSync(full, "utf8") }] : [];
  });
}

describe("kernel import rule", () => {
  it("flags a bare specifier, a node builtin and a path leaving the kernel", () => {
    assert.deepEqual(violations("kernel/x.ts", 'import { a } from "herdr";'), ['kernel/x.ts: "herdr" is outside the kernel']);
    assert.deepEqual(violations("kernel/x.ts", 'import { a } from "node:fs";'), ['kernel/x.ts: "node:fs" is outside the kernel']);
    assert.deepEqual(violations("kernel/x.ts", 'export { a } from "../other/y.ts";'), ['kernel/x.ts: "../other/y.ts" is outside the kernel']);
    assert.deepEqual(violations("kernel/x.ts", 'const m = await import("../../escape.ts");'), ['kernel/x.ts: "../../escape.ts" is outside the kernel']);
  });

  it("allows a kernel sibling and ignores comments and strings", () => {
    assert.deepEqual(violations("kernel/x.ts", 'import type { Exec } from "./exec.ts";'), []);
    assert.deepEqual(violations("kernel/x.ts", '// import { a } from "herdr";\nconst s = \'import { a } from "herdr"\';'), []);
  });
});

describe("source tree", () => {
  it("holds a kernel that imports nothing outside itself, and no source outside the kernel", () => {
    const sources = readSources(join(import.meta.dirname, "..", "src"));
    assert.deepEqual(sources.filter((source) => !source.path.startsWith("kernel/")).map((source) => source.path), []);
    assert.deepEqual(sources.flatMap((source) => violations(source.path, source.text)), []);
  });
});
