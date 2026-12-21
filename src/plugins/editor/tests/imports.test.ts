import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";

// The import rules the repository's dependency cruiser (`npm run arch`) does not report for the editor: an editor kernel
// file importing only kernel siblings and the shared kernel, a file in a folder this test does not know, a mod entry
// importing only through the `#` imports map, the host's `herdr` and the packages its `package.json` declares, where
// the host's modules may be imported from outside the programs' `ui/<view>/` folders, where `buffer` may, and which
// arms own a vendored file, a mod entry's included. The cruiser reports the rest: the shared kernel and the adapters
// importing no kit, a kernel file importing Herdr, a file reaching another folder through a relative path, and the
// layering of every program folder under `ui/<view>/`, so this test does not judge the kit and Herdr imports of a
// file under `ui/`; its other rules (unknown folder, vendor ownership, `buffer`) still apply there. Imports between
// the editor's own folders through a `#` alias are guarded by neither.

type Source = { path: string; text: string };

// The packages a mod entry may import beside the `#` imports map and `herdr`: those the editor's `package.json` declares.
const DECLARED_PACKAGES: ReadonlySet<string> = declaredPackages(
  readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"),
);

// The folder of the programs, whose layering the cruiser's rules own.
const PROGRAM_FOLDER = "ui";

// The files that draw a screen: only they and the row drawing files import the UI kits.
const VIEW_FILES = new Set([
  "editor/main.ts", // the editor pane's screen
  "files/main.ts", // the file tree pane's screen
  "changes/pane.ts", // the diff pane's screen
  "list/main.ts", // the changes list pane's screen
  "list/dialogs.ts", // the list's overlay dialogs
  "search/main.ts", // the search view's screen
]);
const KIT_MODULES = ["gpui-kit", "gpui-base"];
const ROW_DRAWING_FOLDER = "list/sections/";

// The folders that may import "herdr": the adapters run every host command, and a mod entry is where the host starts the code.
const HERDR_FOLDERS: ReadonlySet<string> = new Set(["adapters", "mods"]);

// Every folder under `src` the rules know; a file in any other folder is a violation until it is added on purpose.
const KNOWN_FOLDERS: ReadonlySet<string> = new Set([
  "adapters",
  "changes",
  "editor",
  "files",
  "format",
  "kernel",
  "list",
  "mods",
  "search",
  "ui",
  "vendor",
]);

// The shared kernel package, the one module outside the editor's own kernel folder that a kernel file imports.
const SHARED_KERNEL = "@herdr-ade/kernel";

// The folders that decode bytes with the host's `buffer`: search reads rg's output, the editor an image fetched from another machine.
const BUFFER_FOLDERS: ReadonlySet<string> = new Set(["search", "editor"]);

// The folders that may import each vendored file; a vendored file listed here belongs to those folders alone.
const VENDOR_OWNERS: Record<string, readonly string[]> = {
  "vendor/vscode-scm-history.ts": ["list", "changes"],
};

// The one vendored typing that imports a module outside the vendor folder: the type it describes.
const VENDOR_TYPING = { file: "vendor/highlight.d.ts", target: "changes/syntax.ts" };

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
 * The source file a specifier names inside the plugin, whether written as a relative path or through a `#` import.
 *
 * @param {string} path - The importing file, relative to `src`.
 * @param {string} specifier - The module specifier it imports.
 * @returns {string | undefined} The target relative to `src`, undefined for a bare module.
 */
function targetOf(path: string, specifier: string): string | undefined {
  if (specifier.startsWith(".")) return posix.normalize(posix.join(posix.dirname(path), specifier));
  return specifier.startsWith("#") ? specifier.slice(1) : undefined;
}

/**
 * The rule an import of a host module or of `buffer` breaks, if any.
 *
 * @param {string} path - The importing file, relative to `src`.
 * @param {string} specifier - The module specifier it imports.
 * @returns {string | undefined} What is wrong with the import, or undefined when it is allowed.
 */
function hostBreach(path: string, specifier: string): string | undefined {
  const folder = folderOf(path);
  const judgedByCruiser = folder === PROGRAM_FOLDER;
  if (specifier === "herdr" && !judgedByCruiser && !HERDR_FOLDERS.has(folder))
    return "is imported outside the adapters";
  const drawing = VIEW_FILES.has(path) || path.startsWith(ROW_DRAWING_FOLDER);
  if (KIT_MODULES.includes(specifier) && !judgedByCruiser && !drawing) return "is imported outside a view file";
  if (specifier === "buffer" && !BUFFER_FOLDERS.has(folder)) return "is imported outside the search and editor arms";
  return undefined;
}

/**
 * The rule an import breaks inside the vendor folder, if any: vendor code imports only vendor code, bare modules,
 * and the one type its typing describes.
 *
 * @param {string} path - The importing vendor file, relative to `src`.
 * @param {string | undefined} target - The resolved target, undefined for a bare specifier.
 * @returns {string | undefined} What is wrong with the import, or undefined when it is allowed.
 */
function vendorBreach(path: string, target: string | undefined): string | undefined {
  const typing = path === VENDOR_TYPING.file && target === VENDOR_TYPING.target;
  return target === undefined || folderOf(target) === "vendor" || typing ? undefined : "is outside the vendor code";
}

/**
 * The rule an import breaks in the editor's kernel folder, if any: a kernel file imports only its kernel siblings,
 * through a relative path or `#kernel`, and the shared kernel package.
 *
 * @param {string | undefined} target - The resolved target inside the plugin, undefined for a bare module.
 * @param {string} specifier - The module specifier it imports.
 * @returns {string | undefined} What is wrong with the import, or undefined when it is allowed.
 */
function kernelBreach(target: string | undefined, specifier: string): string | undefined {
  const inside = target !== undefined && folderOf(target) === "kernel";
  return inside || specifier === SHARED_KERNEL ? undefined : "is outside the kernel";
}

/**
 * The packages a `package.json` text declares, in its `dependencies` and `devDependencies`.
 *
 * @param {string} manifest - The text of a `package.json`.
 * @returns {Set<string>} The declared package names.
 */
function declaredPackages(manifest: string): Set<string> {
  const parsed: { dependencies?: object; devDependencies?: object } = JSON.parse(manifest);
  return new Set([...Object.keys(parsed.dependencies ?? {}), ...Object.keys(parsed.devDependencies ?? {})]);
}

/**
 * The package a bare module specifier names, whichever subpath it reaches into.
 *
 * @param {string} specifier - A bare module specifier, such as `@scope/name/sub` or `name/sub`.
 * @returns {string} Its package name, scope included.
 */
function packageOf(specifier: string): string {
  const segments = specifier.split("/");
  return (specifier.startsWith("@") ? segments.slice(0, 2) : segments.slice(0, 1)).join("/");
}

/**
 * The rule an import breaks in a mod entry, if any: an entry imports only through the package's `#` imports map,
 * the host's `herdr`, and a package the editor's `package.json` declares, a subpath of one included.
 *
 * @param {string} specifier - The module specifier it imports.
 * @returns {string | undefined} What is wrong with the import, or undefined when it is allowed.
 */
function entryBreach(specifier: string): string | undefined {
  const allowed = specifier.startsWith("#") || specifier === "herdr" || DECLARED_PACKAGES.has(packageOf(specifier));
  return allowed ? undefined : "is outside the imports map";
}

/**
 * The rule a single import breaks, if any.
 *
 * @param {string} path - The importing file, relative to `src`, in a known folder.
 * @param {string} specifier - The module specifier it imports.
 * @returns {string | undefined} What is wrong with the import, or undefined when it is allowed.
 */
function breach(path: string, specifier: string): string | undefined {
  const host = hostBreach(path, specifier);
  if (host !== undefined) return host;
  const target = targetOf(path, specifier);
  if (folderOf(path) === "kernel") return kernelBreach(target, specifier);
  if (folderOf(path) === "vendor") return vendorBreach(path, target);
  const entry = folderOf(path) === "mods" ? entryBreach(specifier) : undefined;
  if (entry !== undefined) return entry;
  const owners = target === undefined ? undefined : VENDOR_OWNERS[target];
  return owners !== undefined && !owners.includes(folderOf(path)) ? "is vendor code another arm owns" : undefined;
}

/**
 * The import rules over a set of sources.
 *
 * @param {Source[]} sources - Each source with its path relative to `src`, slash-separated.
 * @returns {string[]} One message per violation, naming the file and the offending specifier.
 */
function importViolations(sources: Source[]): string[] {
  return sources.flatMap(({ path, text }) => {
    if (!KNOWN_FOLDERS.has(folderOf(path))) return [`${path}: is in a folder the import rule does not know`];
    return specifiersOf(text).flatMap((specifier) => {
      const broken = breach(path, specifier);
      return broken === undefined ? [] : [`${path}: "${specifier}" ${broken}`];
    });
  });
}

const violations = (path: string, text: string) => importViolations([{ path, text }]);

describe("import rules the cruiser does not report", () => {
  it("flags herdr imported outside the adapters in every form", () => {
    const flagged = ['list/sections/x.ts: "herdr" is imported outside the adapters'];
    assert.deepEqual(violations("list/sections/x.ts", 'import { a } from "herdr";'), flagged);
    assert.deepEqual(violations("list/sections/x.ts", 'import type { A } from "herdr";'), flagged);
    assert.deepEqual(violations("list/sections/x.ts", 'const m = await import("herdr");'), flagged);
    assert.deepEqual(violations("list/sections/x.ts", "const m = await import(`herdr`);"), flagged);
  });

  it("flags herdr imported by a view file or any other folder", () => {
    for (const path of [
      "list/main.ts",
      "search/panel.ts",
      "editor/x.ts",
      "files/x.ts",
      "changes/x.ts",
      "format/x.ts",
    ]) {
      assert.deepEqual(
        violations(path, 'import { a } from "herdr";'),
        [`${path}: "herdr" is imported outside the adapters`],
        path,
      );
    }
  });

  it("lets the adapters and the mod entries import herdr", () => {
    assert.deepEqual(violations("adapters/host.ts", 'import { exec } from "herdr";'), []);
    assert.deepEqual(violations("mods/editor/main.ts", 'export { default } from "herdr";'), []);
  });

  it("flags the UI kits imported outside a view file in every folder", () => {
    for (const path of [
      "search/panel.ts",
      "editor/x.ts",
      "files/x.ts",
      "list/x.ts",
      "changes/x.ts",
      "format/x.ts",
      "adapters/x.ts",
    ]) {
      for (const kit of KIT_MODULES) {
        assert.deepEqual(
          violations(path, `import { a } from "${kit}";`),
          [`${path}: "${kit}" is imported outside a view file`],
          `${path} ${kit}`,
        );
      }
    }
  });

  it("lets a view file and the list's row drawing files import the UI kits", () => {
    const text = 'import { div } from "gpui-kit";\nimport { h_flex } from "gpui-base";';
    assert.deepEqual(violations("search/main.ts", text), []);
    assert.deepEqual(violations("list/sections/files.ts", text), []);
  });

  it("allows buffer under search and the editor and nowhere else", () => {
    assert.deepEqual(violations("search/rg-parser.ts", 'import { Buffer } from "buffer";'), []);
    assert.deepEqual(violations("editor/remote-image.ts", 'import { Buffer } from "buffer";'), []);
    for (const path of ["files/x.ts", "list/x.ts", "changes/x.ts", "format/x.ts", "kernel/x.ts", "vendor/x.ts"]) {
      assert.deepEqual(
        violations(path, 'import { Buffer } from "buffer";'),
        [`${path}: "buffer" is imported outside the search and editor arms`],
        path,
      );
    }
  });

  it("keeps each vendor file with the arm that owns it, however the import is written", () => {
    assert.deepEqual(violations("list/x.ts", 'import a from "../vendor/vscode-scm-history.ts";'), []);
    assert.deepEqual(violations("changes/x.ts", 'import a from "#vendor/vscode-scm-history.ts";'), []);
    const flagged = ['editor/x.ts: "../vendor/vscode-scm-history.ts" is vendor code another arm owns'];
    assert.deepEqual(violations("editor/x.ts", 'import a from "../vendor/vscode-scm-history.ts";'), flagged);
    assert.deepEqual(violations("search/x.ts", 'import a from "#vendor/vscode-scm-history.ts";'), [
      'search/x.ts: "#vendor/vscode-scm-history.ts" is vendor code another arm owns',
    ]);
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

  it("flags a kernel file importing anything but a kernel sibling or the shared kernel", () => {
    const outside = (specifier: string) => [`kernel/x.ts: "${specifier}" is outside the kernel`];
    assert.deepEqual(violations("kernel/x.ts", 'import { a } from "#list/ops.ts";'), outside("#list/ops.ts"));
    assert.deepEqual(violations("kernel/x.ts", 'import { a } from "node:fs";'), outside("node:fs"));
    assert.deepEqual(violations("kernel/x.ts", 'import { a } from "../list/ops.ts";'), outside("../list/ops.ts"));
    assert.deepEqual(violations("kernel/x.ts", 'import { a } from "@herdr-ade/kernel/exec";'), [
      'kernel/x.ts: "@herdr-ade/kernel/exec" is outside the kernel',
    ]);
    assert.deepEqual(violations("kernel/x.ts", 'import { a } from "@herdr-ade/look";'), [
      'kernel/x.ts: "@herdr-ade/look" is outside the kernel',
    ]);
  });

  it("lets a kernel file import a sibling, a #kernel alias and the shared kernel", () => {
    assert.deepEqual(violations("kernel/git.ts", 'import type { Exec } from "./view-targets.ts";'), []);
    assert.deepEqual(violations("kernel/git.ts", 'import type { Exec } from "#kernel/view-targets.ts";'), []);
    assert.deepEqual(violations("kernel/git.ts", 'import type { Exec } from "@herdr-ade/kernel";'), []);
  });

  it("flags a file in a folder the rule does not know, with or without imports", () => {
    const unknown = (path: string) => [`${path}: is in a folder the import rule does not know`];
    assert.deepEqual(
      violations("browser/planted.ts", 'import { a } from "../kernel/git.ts";'),
      unknown("browser/planted.ts"),
    );
    assert.deepEqual(violations("browser/planted.ts", "export const a = 1;"), unknown("browser/planted.ts"));
    assert.deepEqual(violations("util.ts", "export const a = 1;"), unknown("util.ts"));
  });

  it("lets every folder the editor has hold files", () => {
    for (const folder of [
      "adapters",
      "changes",
      "editor",
      "files",
      "format",
      "kernel",
      "list",
      "mods",
      "search",
      "vendor",
    ])
      assert.deepEqual(violations(`${folder}/x.ts`, "export const a = 1;"), [], folder);
  });

  it("lets a file under the programs' ui folder with no imports pass the unknown-folder rule", () => {
    assert.deepEqual(violations("ui/diff-pane/model.ts", "export const a = 1;"), []);
  });

  it("leaves the kit and herdr imports of the programs' ui folder to the cruiser", () => {
    const text = 'import { div } from "gpui-kit";\nimport { h_flex } from "gpui-base";\nimport { a } from "herdr";';
    for (const path of ["ui/x/view.ts", "ui/x/view/rows.ts", "ui/x/program.ts", "ui/x/model.ts"])
      assert.deepEqual(violations(path, text), [], path);
  });

  it("still flags buffer and another arm's vendor code under the programs' ui folder", () => {
    assert.deepEqual(violations("ui/x/view.ts", 'import { Buffer } from "buffer";'), [
      'ui/x/view.ts: "buffer" is imported outside the search and editor arms',
    ]);
    assert.deepEqual(violations("ui/x/model.ts", 'import a from "#vendor/vscode-scm-history.ts";'), [
      'ui/x/model.ts: "#vendor/vscode-scm-history.ts" is vendor code another arm owns',
    ]);
  });

  it("flags a mod entry importing outside the imports map", () => {
    const outside = (specifier: string) => [`mods/editor/planted.ts: "${specifier}" is outside the imports map`];
    assert.deepEqual(violations("mods/editor/planted.ts", 'import { a } from "node:fs";'), outside("node:fs"));
    assert.deepEqual(
      violations("mods/editor/planted.ts", 'export { default } from "../../editor/main.ts";'),
      outside("../../editor/main.ts"),
    );
    assert.deepEqual(violations("mods/editor/planted.ts", 'import { a } from "lodash";'), outside("lodash"));
  });

  it("lets a mod entry import through a # alias and the host's herdr", () => {
    assert.deepEqual(violations("mods/editor/main.ts", 'export { default } from "#editor/main.ts";'), []);
    assert.deepEqual(violations("mods/editor/main.ts", 'import { a } from "herdr";'), []);
  });

  it("lets a mod entry import the packages the editor's package.json declares, subpaths included", () => {
    for (const specifier of [
      "@herdr-ade/kernel",
      "@herdr-ade/kernel/sub",
      "@highlightjs/cdn-assets/es/highlight.js",
      "@highlightjs/cdn-assets",
    ])
      assert.deepEqual(violations("mods/editor-diff/main.ts", `import a from "${specifier}";`), [], specifier);
  });

  it("flags a mod entry importing a package the editor's package.json does not declare", () => {
    for (const specifier of ["left-pad", "left-pad/sub", "@herdr-ade/nope", "@herdr-ade", "node:fs", "fs", "herdr/sub"])
      assert.deepEqual(
        violations("mods/editor-diff/main.ts", `import a from "${specifier}";`),
        [`mods/editor-diff/main.ts: "${specifier}" is outside the imports map`],
        specifier,
      );
  });

  it("keeps vendor code with the arm that owns it for a mod entry too", () => {
    assert.deepEqual(violations("mods/editor/planted.ts", 'import a from "#vendor/vscode-scm-history.ts";'), [
      'mods/editor/planted.ts: "#vendor/vscode-scm-history.ts" is vendor code another arm owns',
    ]);
    assert.deepEqual(violations("mods/editor/planted.ts", 'import a from "node:fs";'), [
      'mods/editor/planted.ts: "node:fs" is outside the imports map',
    ]);
    assert.deepEqual(violations("mods/editor/planted.ts", 'import a from "#vendor/highlight.js";'), []);
    assert.deepEqual(violations("mods/editor/planted.ts", 'import a from "herdr";'), []);
  });

  it("ignores specifiers in comments and in strings that are not imports", () => {
    const text = [
      '// import { a } from "herdr";',
      '/* import { a } from "herdr"; */',
      "const s = 'import { a } from \"herdr\"';",
      'const t = `export { a } from "herdr"`;',
    ].join("\n");
    assert.deepEqual(violations("list/sections/x.ts", text), []);
  });

  it("finds imports written with comments or string bindings in the clause", () => {
    const flagged = ['list/x.ts: "herdr" is imported outside the adapters'];
    assert.deepEqual(violations("list/x.ts", 'import {\n  a, // keep\n  b,\n} from "herdr";'), flagged);
    assert.deepEqual(violations("list/x.ts", 'import { a /* x */ } from "herdr";'), flagged);
    assert.deepEqual(violations("list/x.ts", 'import { "a-b" as c } from "herdr";'), flagged);
    assert.deepEqual(violations("list/x.ts", 'export { "from" as c } from "herdr";'), flagged);
  });

  it("finds a dynamic import whatever quote it uses and ignores a mismatched pair", () => {
    const flagged = ['list/x.ts: "herdr" is imported outside the adapters'];
    assert.deepEqual(violations("list/x.ts", "const m = await import('herdr');"), flagged);
    assert.deepEqual(violations("list/x.ts", 'const m = await import("herdr");'), flagged);
    assert.deepEqual(violations("list/x.ts", "const m = await import(`herdr`);"), flagged);
    assert.deepEqual(specifiersOf("import('../x.ts\")"), []);
    assert.deepEqual(specifiersOf("// import('../x.ts')\nconst s = \"import('../x.ts')\";"), []);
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

  it("reads the plugin's sources and finds herdr imported by the adapters alone", () => {
    const importing = sources
      .filter((source) => specifiersOf(source.text).includes("herdr"))
      .map((source) => source.path);
    assert.deepEqual(importing, ["adapters/host.ts"]);
  });

  it("holds no import-rule violation", () => {
    assert.deepEqual(importViolations(sources), []);
  });
});
