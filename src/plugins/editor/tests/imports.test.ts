import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";

type Source = { path: string; text: string };

// The only files that may import "herdr": each one is a screen the host draws.
const VIEW_FILES = new Set([
  "editor/main.ts", // the editor pane's screen
  "files/main.ts", // the file tree pane's screen
  "changes/pane.ts", // the diff pane's screen
  "list/main.ts", // the changes list pane's screen
  "list/dialogs.ts", // the list's overlay dialogs
  "search/main.ts", // the search view's screen
]);

// The modules the host provides: only a view file imports them, and the list's row drawing files import the two UI kits.
const HOST_MODULES = ["herdr", "gpui-kit", "gpui-base"];
const ROW_DRAWING_FOLDER = "list/sections/";

/**
 * Whether a source file may import a host module.
 *
 * @param {string} path - The importing file, relative to `src`.
 * @param {string} specifier - One of HOST_MODULES.
 * @returns {boolean} True for a view file, and for a row drawing file importing a UI kit rather than "herdr".
 */
function mayImportHost(path: string, specifier: string): boolean {
  return VIEW_FILES.has(path) || (path.startsWith(ROW_DRAWING_FOLDER) && specifier !== "herdr");
}

// The arm each source folder belongs to; a folder missing here is a violation until it is added on purpose.
const ARM_OF: Record<string, string> = {
  editor: "editor",
  format: "editor",
  files: "editor",
  search: "editor",
  list: "version-control",
  changes: "version-control",
};

// The arm that owns each vendored file; only that arm may import it.
const VENDOR_ARM: Record<string, string> = {
  "vendor/vscode-scm-history.ts": "version-control",
};

// The folder of the mod entries: each file only re-exports a view class through the package's `#` imports map.
const ENTRY_FOLDER = "mods";

// The one vendored typing that imports a module outside the vendor folder: the type it describes.
const VENDOR_TYPING = { file: "vendor/highlight.d.ts", target: "changes/syntax.ts" };

const UNKNOWN_FOLDER = "is in a folder the import rule does not know";

/**
 * Every module specifier a source imports or re-exports, in static, type-only, `export … from` and dynamic
 * `import("…")` form, with comments and quoted bindings allowed inside the clause; comments and strings that
 * are not imports contribute nothing.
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
 * The first folder of a source-relative path.
 *
 * @param {string} path - A path relative to `src`, slash-separated.
 * @returns {string} Its first segment; the whole name for a file at the root.
 */
function folderOf(path: string): string {
  return path.split("/")[0] ?? "";
}

/**
 * Whether the rule has a place for a folder: the kernel, the vendor code or an arm's folder.
 *
 * @param {string} folder - A first segment from `folderOf`.
 * @returns {boolean} True when the folder is known.
 */
function isKnownFolder(folder: string): boolean {
  return folder === "kernel" || folder === "vendor" || Object.hasOwn(ARM_OF, folder);
}

/**
 * The arm that owns a source file, if it has one.
 *
 * @param {string} path - A path relative to `src`, slash-separated.
 * @returns {string | undefined} The arm, or undefined for the kernel, an unowned vendor file or an unknown folder.
 */
function armOf(path: string): string | undefined {
  const [owners, key] = folderOf(path) === "vendor" ? [VENDOR_ARM, path] : [ARM_OF, folderOf(path)];
  return Object.hasOwn(owners, key) ? owners[key] : undefined;
}

/**
 * The rule an import breaks in the vendor folder, if any: vendor code imports only vendor code, bare modules, and the one type its typing describes.
 *
 * @param {string} path - The importing vendor file, relative to `src`.
 * @param {string | undefined} target - The resolved relative target, undefined for a bare specifier.
 * @returns {string | undefined} What is wrong with the import, or undefined when it is allowed.
 */
function vendorBreach(path: string, target: string | undefined): string | undefined {
  const typing = path === VENDOR_TYPING.file && target === VENDOR_TYPING.target;
  return target === undefined || folderOf(target) === "vendor" || typing ? undefined : "is outside the vendor code";
}

/** The arms that decode bytes with the host's `buffer`: search reads rg's output, the editor an image fetched from another machine. */
const BUFFER_ARMS: readonly string[] = ["search", "editor"];

/**
 * The rule a bare specifier breaks outside the kernel (which rejects every one), if any: a host module outside the files that may import it, or `buffer` outside the search and editor arms.
 *
 * @param {string} path - The importing file, relative to `src`.
 * @param {string} specifier - The module specifier it imports.
 * @returns {string | undefined} What is wrong with the import, or undefined when it is allowed.
 */
function bareBreach(path: string, specifier: string): string | undefined {
  if (HOST_MODULES.includes(specifier) && !mayImportHost(path, specifier)) return "is imported outside a view file";
  if (specifier === "buffer" && !BUFFER_ARMS.includes(folderOf(path)))
    return "is imported outside the search and editor arms";
  return undefined;
}

/**
 * The rule a single import breaks, if any.
 *
 * @param {string} path - The importing file, relative to `src`, in a known folder.
 * @param {string} specifier - The module specifier it imports.
 * @returns {string | undefined} What is wrong with the import, or undefined when it is allowed.
 */
function breach(path: string, specifier: string): string | undefined {
  const folder = folderOf(path);
  const target = specifier.startsWith(".") ? posix.normalize(posix.join(posix.dirname(path), specifier)) : undefined;
  const bare = folder === "kernel" ? undefined : bareBreach(path, specifier);
  if (bare !== undefined) return bare;
  if (folder === "kernel")
    return target !== undefined && folderOf(target) === "kernel" ? undefined : "is outside the kernel";
  if (folder === "vendor") return vendorBreach(path, target);
  return armBreach(path, target);
}

/**
 * The rule a relative import breaks in an arm's folder, if any: it may reach the kernel and its own arm, nothing else.
 *
 * @param {string} path - The importing file, relative to `src`.
 * @param {string | undefined} target - The resolved relative target, undefined for a bare specifier.
 * @returns {string | undefined} What is wrong with the import, or undefined when it is allowed.
 */
function armBreach(path: string, target: string | undefined): string | undefined {
  if (target === undefined || folderOf(target) === "kernel") return undefined;
  if (!isKnownFolder(folderOf(target))) return UNKNOWN_FOLDER;
  const owner = armOf(target);
  if (owner === undefined) return "is vendor code no arm owns";
  return owner === armOf(path) ? undefined : "is another arm";
}

/**
 * The rule a mod entry breaks, if any: it imports only through the package's `#` imports map, which names a view's folder.
 *
 * @param {string} path - The entry file, relative to `src`.
 * @param {string} text - Its source text.
 * @returns {string[]} One message per import that does not go through the map.
 */
function entryViolations(path: string, text: string): string[] {
  return specifiersOf(text)
    .filter((specifier) => !specifier.startsWith("#"))
    .map((specifier) => `${path}: "${specifier}" is not through the imports map`);
}

/**
 * The import rules over a set of sources: an arm imports the kernel and never another arm, only a view file
 * imports "herdr", the kernel imports nothing outside itself, and every file and import target sits in a
 * folder the rule knows.
 *
 * @param {Source[]} sources - Each source with its path relative to `src`, slash-separated.
 * @returns {string[]} One message per violation, naming the file and, for an import, the offending specifier.
 */
function importViolations(sources: Source[]): string[] {
  return sources.flatMap(({ path, text }) => {
    if (folderOf(path) === ENTRY_FOLDER) return entryViolations(path, text);
    if (!isKnownFolder(folderOf(path))) return [`${path}: ${UNKNOWN_FOLDER}`];
    return specifiersOf(text).flatMap((specifier) => {
      const broken = breach(path, specifier);
      return broken === undefined ? [] : [`${path}: "${specifier}" ${broken}`];
    });
  });
}

const violations = (path: string, text: string) => importViolations([{ path, text }]);

describe("import rule", () => {
  it("flags an arm importing another arm", () => {
    assert.deepEqual(violations("list/x.ts", 'import { y } from "../editor/y.ts";'), [
      'list/x.ts: "../editor/y.ts" is another arm',
    ]);
  });

  it("allows imports inside one arm", () => {
    assert.deepEqual(violations("editor/x.ts", 'import { y } from "../format/y.ts";'), []);
    assert.deepEqual(violations("files/x.ts", 'import { y } from "../editor/y.ts";'), []);
    assert.deepEqual(violations("changes/x.ts", 'import { y } from "../list/y.ts";'), []);
  });

  it("resolves a nested folder to its arm", () => {
    assert.deepEqual(violations("list/sections/x.ts", 'import { y } from "../../editor/y.ts";'), [
      'list/sections/x.ts: "../../editor/y.ts" is another arm',
    ]);
  });

  it("lets every arm import the kernel and the arm's vendor code", () => {
    for (const arm of ["editor", "format", "files", "list", "changes"])
      assert.deepEqual(violations(`${arm}/x.ts`, 'import type { Exec } from "../kernel/exec.ts";'), []);
    assert.deepEqual(violations("list/x.ts", 'import { y } from "../vendor/vscode-scm-history.ts";'), []);
  });

  it("flags a re-export from another arm", () => {
    assert.deepEqual(violations("list/x.ts", 'export { a } from "../editor/y.ts";'), [
      'list/x.ts: "../editor/y.ts" is another arm',
    ]);
  });

  it("flags herdr imported outside a view file in every form", () => {
    const flagged = ['list/sections/x.ts: "herdr" is imported outside a view file'];
    assert.deepEqual(violations("list/sections/x.ts", 'import { a } from "herdr";'), flagged);
    assert.deepEqual(violations("list/sections/x.ts", 'import type { A } from "herdr";'), flagged);
    assert.deepEqual(violations("list/sections/x.ts", 'const m = await import("herdr");'), flagged);
  });

  it("flags herdr, gpui-kit and gpui-base imported outside a view file in every arm", () => {
    for (const path of ["search/panel.ts", "editor/x.ts", "files/x.ts", "list/x.ts", "changes/x.ts", "format/x.ts"]) {
      for (const host of ["herdr", "gpui-kit", "gpui-base"]) {
        assert.deepEqual(
          violations(path, `import { a } from "${host}";`),
          [`${path}: "${host}" is imported outside a view file`],
          `${path} ${host}`,
        );
      }
    }
  });

  it("lets the list's row drawing files import the UI kits but not herdr", () => {
    assert.deepEqual(
      violations("list/sections/files.ts", 'import { div } from "gpui-kit";\nimport { h_flex } from "gpui-base";'),
      [],
    );
    assert.deepEqual(violations("list/sections/files.ts", 'import { spaces } from "herdr";'), [
      'list/sections/files.ts: "herdr" is imported outside a view file',
    ]);
  });

  it("allows gpui-kit and gpui-base in a view file", () => {
    assert.deepEqual(
      violations("search/main.ts", 'import { div } from "gpui-kit";\nimport { h_flex } from "gpui-base";'),
      [],
    );
  });

  it("allows buffer under search and the editor and nowhere else", () => {
    assert.deepEqual(violations("search/rg-parser.ts", 'import { Buffer } from "buffer";'), []);
    assert.deepEqual(violations("search/main.ts", 'import { Buffer } from "buffer";'), []);
    assert.deepEqual(violations("editor/remote-image.ts", 'import { Buffer } from "buffer";'), []);
    for (const path of ["files/x.ts", "list/x.ts", "changes/x.ts", "format/x.ts", "vendor/x.ts"]) {
      assert.deepEqual(
        violations(path, 'import { Buffer } from "buffer";'),
        [`${path}: "buffer" is imported outside the search and editor arms`],
        path,
      );
    }
    assert.deepEqual(violations("kernel/x.ts", 'import { Buffer } from "buffer";'), [
      'kernel/x.ts: "buffer" is outside the kernel',
    ]);
  });

  it("allows herdr in a view file", () => {
    assert.deepEqual(violations("list/main.ts", 'import { exec } from "herdr";'), []);
  });

  it("flags a kernel file importing outside the kernel", () => {
    assert.deepEqual(violations("kernel/x.ts", 'import { a } from "herdr";'), [
      'kernel/x.ts: "herdr" is outside the kernel',
    ]);
    assert.deepEqual(violations("kernel/x.ts", 'import { a } from "gpui-kit";'), [
      'kernel/x.ts: "gpui-kit" is outside the kernel',
    ]);
    assert.deepEqual(violations("kernel/x.ts", 'import { a } from "../list/y.ts";'), [
      'kernel/x.ts: "../list/y.ts" is outside the kernel',
    ]);
  });

  it("allows a kernel file importing a kernel sibling", () => {
    assert.deepEqual(violations("kernel/git.ts", 'import type { Exec } from "./exec.ts";'), []);
  });

  it("ignores specifiers in comments and in strings that are not imports", () => {
    const text = [
      '// import { a } from "../editor/y.ts";',
      '/* import { a } from "herdr"; */',
      "const s = 'import { a } from \"../editor/y.ts\"';",
      'const t = `export { a } from "herdr"`;',
    ].join("\n");
    assert.deepEqual(violations("list/sections/x.ts", text), []);
  });

  it("allows the vendor typing to import the type it describes and nothing else", () => {
    assert.deepEqual(
      violations("vendor/highlight.d.ts", 'import type { Highlighter } from "../changes/syntax.ts";'),
      [],
    );
    assert.deepEqual(violations("vendor/z.d.ts", 'import type { A } from "../changes/pane.ts";'), [
      'vendor/z.d.ts: "../changes/pane.ts" is outside the vendor code',
    ]);
    assert.deepEqual(violations("vendor/highlight.d.ts", 'import type { A } from "../changes/pane.ts";'), [
      'vendor/highlight.d.ts: "../changes/pane.ts" is outside the vendor code',
    ]);
  });

  it("finds imports written with comments or string bindings in the clause", () => {
    const flagged = ['list/x.ts: "../editor/y.ts" is another arm'];
    assert.deepEqual(violations("list/x.ts", 'import {\n  a, // keep\n  b,\n} from "../editor/y.ts";'), flagged);
    assert.deepEqual(violations("list/x.ts", 'import { a /* x */ } from "../editor/y.ts";'), flagged);
    assert.deepEqual(violations("list/x.ts", 'import { "a-b" as c } from "../editor/y.ts";'), flagged);
    assert.deepEqual(violations("list/x.ts", 'export { "from" as c } from "../editor/y.ts";'), flagged);
  });

  it("finds a dynamic import written with a template literal", () => {
    assert.deepEqual(violations("list/sections/x.ts", "const m = await import(`herdr`);"), [
      'list/sections/x.ts: "herdr" is imported outside a view file',
    ]);
    assert.deepEqual(violations("list/x.ts", 'const s = `from "../editor/y.ts"`;'), []);
  });

  it("finds a dynamic import whatever quote it uses and ignores a mismatched pair", () => {
    const flagged = ['list/x.ts: "../editor/y.ts" is another arm'];
    assert.deepEqual(violations("list/x.ts", "const m = await import('../editor/y.ts');"), flagged);
    assert.deepEqual(violations("list/x.ts", 'const m = await import("../editor/y.ts");'), flagged);
    assert.deepEqual(violations("list/x.ts", "const m = await import(`../editor/y.ts`);"), flagged);
    assert.deepEqual(specifiersOf("import('../x.ts\")"), []);
    assert.deepEqual(specifiersOf("// import('../x.ts')\nconst s = \"import('../x.ts')\";"), []);
  });

  it("lets a mod entry import a view through the imports map and nothing else", () => {
    assert.deepEqual(violations("mods/editor/main.ts", 'export { default } from "#editor/main.ts";'), []);
    assert.deepEqual(violations("mods/editor/main.ts", 'export { default } from "../../editor/main.ts";'), [
      'mods/editor/main.ts: "../../editor/main.ts" is not through the imports map',
    ]);
    assert.deepEqual(violations("mods/editor/main.ts", 'export { default } from "herdr";'), [
      'mods/editor/main.ts: "herdr" is not through the imports map',
    ]);
  });

  it("flags a file in a folder the rule does not know", () => {
    const unknown = (path: string) => `${path}: is in a folder the import rule does not know`;
    assert.deepEqual(violations("browser/x.ts", 'import { a } from "../kernel/y.ts";'), [unknown("browser/x.ts")]);
    assert.deepEqual(violations("browser/x.ts", "export const a = 1;"), [unknown("browser/x.ts")]);
    assert.deepEqual(violations("util.ts", 'import { a } from "./kernel/y.ts";'), [unknown("util.ts")]);
  });

  it("flags an import into a folder the rule does not know", () => {
    assert.deepEqual(violations("list/x.ts", 'import { a } from "../browser/y.ts";'), [
      'list/x.ts: "../browser/y.ts" is in a folder the import rule does not know',
    ]);
  });

  it("keeps each vendor file with the arm that owns it", () => {
    assert.deepEqual(violations("editor/x.ts", 'import a from "../vendor/vscode-scm-history.ts";'), [
      'editor/x.ts: "../vendor/vscode-scm-history.ts" is another arm',
    ]);
    assert.deepEqual(violations("list/x.ts", 'import a from "../vendor/vscode-scm-history.ts";'), []);
  });
});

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

describe("source tree", () => {
  const sources = readSources(join(import.meta.dirname, "..", "src"));

  it("reads the plugin's sources and finds every view file importing herdr", () => {
    const importing = sources
      .filter((source) => specifiersOf(source.text).includes("herdr"))
      .map((source) => source.path);
    assert.deepEqual(importing.sort(), [...VIEW_FILES].sort());
  });

  it("types the editor, format and diff command runners with the kernel's result, not a copy of its shape", () => {
    const shape = /code:\s*number;\s*stdout:\s*string;\s*stderr:\s*string/;
    const adopted = ["editor/", "format/", "changes/"];
    const copies = sources
      .filter((source) => adopted.some((folder) => source.path.startsWith(folder)) && shape.test(source.text))
      .map((source) => source.path);
    assert.deepEqual(copies, []);
  });

  it("holds no import-rule violation", () => {
    assert.deepEqual(importViolations(sources), []);
  });
});
