import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";

type Source = { path: string; text: string };

const VIEW_FILE = "pane/main.ts";
const HOST_MODULES = new Set(["herdr", "gpui-kit", "gpui-base", "websocket", "fs/promises", "buffer"]);
const KNOWN_FOLDERS = new Set(["kernel", "pane"]);
const UNKNOWN_FOLDER = "is in a folder the import rule does not know";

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

/** First path segment of a source-relative, slash-separated path. */
function folderOf(path: string): string {
  return path.split("/")[0] ?? "";
}

/** Whether a single relative or bare import breaks the kernel / pure-pane / view-only boundary. */
function breach(path: string, specifier: string): string | undefined {
  const folder = folderOf(path);
  if (!specifier.startsWith(".")) {
    if (folder === "kernel") return "is outside the kernel";
    if (path !== VIEW_FILE) return "is imported outside the view file";
    return HOST_MODULES.has(specifier) ? undefined : "is not an allowed host module";
  }
  const target = posix.normalize(posix.join(posix.dirname(path), specifier));
  const targetFolder = folderOf(target);
  if (folder === "kernel") return targetFolder === "kernel" ? undefined : "is outside the kernel";
  return KNOWN_FOLDERS.has(targetFolder) ? undefined : UNKNOWN_FOLDER;
}

/** The folder of the mod entries: each file only re-exports the view class through the package's `#` imports map. */
const ENTRY_FOLDER = "mods";

/** One message per import of a mod entry that does not go through the package's `#` imports map. */
function entryViolations(path: string, text: string): string[] {
  return specifiersOf(text)
    .filter((specifier) => !specifier.startsWith("#"))
    .map((specifier) => `${path}: "${specifier}" is not through the imports map`);
}

/** All boundary violations across the given source files. */
function importViolations(sources: Source[]): string[] {
  return sources.flatMap(({ path, text }) => {
    if (folderOf(path) === ENTRY_FOLDER) return entryViolations(path, text);
    if (!KNOWN_FOLDERS.has(folderOf(path))) return [`${path}: ${UNKNOWN_FOLDER}`];
    return specifiersOf(text).flatMap((specifier) => {
      const broken = breach(path, specifier);
      return broken === undefined ? [] : [`${path}: "${specifier}" ${broken}`];
    });
  });
}

const violations = (path: string, text: string): string[] => importViolations([{ path, text }]);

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
    return entry.name.endsWith(".ts")
      ? [{ path: relative(base, full).split(sep).join("/"), text: readFileSync(full, "utf8") }]
      : [];
  });
}

describe("import boundaries", () => {
  it("keeps the kernel pure: rejects bare specifiers and relative imports leaving kernel", () => {
    assert.deepEqual(violations("kernel/x.ts", 'import { a } from "herdr";'), [
      'kernel/x.ts: "herdr" is outside the kernel',
    ]);
    assert.deepEqual(violations("kernel/x.ts", 'import { a } from "node:fs";'), [
      'kernel/x.ts: "node:fs" is outside the kernel',
    ]);
    assert.deepEqual(violations("kernel/x.ts", 'export { a } from "../pane/controller.ts";'), [
      'kernel/x.ts: "../pane/controller.ts" is outside the kernel',
    ]);
    assert.deepEqual(violations("kernel/x.ts", 'const m = await import("../../escape.ts");'), [
      'kernel/x.ts: "../../escape.ts" is outside the kernel',
    ]);
    assert.deepEqual(violations("kernel/x.ts", 'import type { Exec } from "./exec.ts";'), []);
  });

  it("forbids host modules and bare specifiers in pure pane files while allowing kernel and pane siblings", () => {
    for (const host of HOST_MODULES) {
      assert.deepEqual(violations("pane/controller.ts", `import { a } from "${host}";`), [
        `pane/controller.ts: "${host}" is imported outside the view file`,
      ]);
      assert.deepEqual(violations("pane/input-map.ts", `import { a } from "${host}";`), [
        `pane/input-map.ts: "${host}" is imported outside the view file`,
      ]);
    }
    assert.deepEqual(violations("pane/controller.ts", 'import { readFile } from "node:fs/promises";'), [
      'pane/controller.ts: "node:fs/promises" is imported outside the view file',
    ]);
    assert.deepEqual(
      violations(
        "pane/controller.ts",
        'import { Cdp } from "../kernel/cdp.ts";\nimport { mapMouse } from "./input-map.ts";',
      ),
      [],
    );
  });

  it("allows only declared host modules in the view file and flags unknown folders", () => {
    for (const host of HOST_MODULES) {
      assert.deepEqual(violations("pane/main.ts", `import { a } from "${host}";`), []);
    }
    assert.deepEqual(violations("pane/main.ts", 'import { x } from "node:child_process";'), [
      'pane/main.ts: "node:child_process" is not an allowed host module',
    ]);
    assert.deepEqual(violations("other/x.ts", "export const x = 1;"), [`other/x.ts: ${UNKNOWN_FOLDER}`]);
    assert.deepEqual(violations("pane/x.ts", 'import { y } from "../other/y.ts";'), [
      `pane/x.ts: "../other/y.ts" ${UNKNOWN_FOLDER}`,
    ]);
  });

  it("lets a mod entry import the view through the imports map and nothing else", () => {
    assert.deepEqual(violations("mods/browser/main.ts", 'export { default } from "#pane/main.ts";'), []);
    assert.deepEqual(violations("mods/browser/main.ts", 'export { default } from "../../pane/main.ts";'), [
      'mods/browser/main.ts: "../../pane/main.ts" is not through the imports map',
    ]);
    assert.deepEqual(violations("mods/browser/main.ts", 'export { default } from "herdr";'), [
      'mods/browser/main.ts: "herdr" is not through the imports map',
    ]);
  });

  it("ignores specifiers inside comments and non-import strings", () => {
    assert.deepEqual(
      violations("kernel/x.ts", '// import { a } from "herdr";\nconst s = \'import { a } from "herdr"\';'),
      [],
    );
    assert.deepEqual(violations("pane/controller.ts", '/* import "websocket"; */\nconst s = `import "herdr"`;'), []);
  });
});

describe("source tree", () => {
  it("satisfies every import boundary across src/", () => {
    const sources = readSources(join(import.meta.dirname, "..", "src"));
    assert.ok(sources.some((source) => source.path.startsWith("kernel/")));
    assert.deepEqual(importViolations(sources), []);
  });
});
