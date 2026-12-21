import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative, sep } from "node:path";

// The import rules the repository's dependency cruiser (`npm run arch`) does not report for the browser plugin: a kernel
// file importing only kernel siblings and the shared kernel, a pane file importing only pane siblings, kernel files and the
// shared kernel, a role file importing only the host's modules and the packages its `package.json` declares, a mod entry
// importing only through the `#` imports map, and a file in a folder this test does not know. The cruiser reports the rest:
// the layers of the programs under `ui/`, adapters wired only by entries, entries imported by nothing, and the kit and
// Herdr kept out of the kernel's and the programs' logic, so this test leaves `ui/` and `adapters/` to it. The kernel and
// entry allowlists here refuse the kit and Herdr in the kernel too, and a relative import across folders, which the
// cruiser refuses as well; both stay here as a second check.

type Source = { path: string; text: string };

// The folders of the plugin's `src` the rules know; a file in any other folder is a violation until it is added on purpose.
const KNOWN_FOLDERS: ReadonlySet<string> = new Set(["adapters", "kernel", "mods", "pane", "roles", "ui"]);

// The shared kernel package, the one module outside the plugin that a kernel or a pane file imports.
const SHARED_KERNEL = "@herdr-ade/kernel";

// The modules Herdr's runtime provides, which a role file may import beside the packages the plugin declares.
const HOST_MODULES: ReadonlySet<string> = new Set([
  "herdr",
  "gpui-kit",
  "gpui-base",
  "websocket",
  "fs/promises",
  "buffer",
]);

// The packages a role file may import beside the host's modules: those the plugin's `package.json` declares.
const DECLARED_PACKAGES: ReadonlySet<string> = declaredPackages(
  readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8"),
);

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
 * The packages a `package.json` text declares as dependencies.
 *
 * @param {string} manifest - The text of a `package.json`.
 * @returns {Set<string>} The declared package names.
 */
function declaredPackages(manifest: string): Set<string> {
  const parsed: { dependencies?: object } = JSON.parse(manifest);
  return new Set(Object.keys(parsed.dependencies ?? {}));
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
 * The rule an import breaks in the kernel folder, if any: a kernel file imports only its kernel siblings, through a relative
 * path or `#kernel`, and the shared kernel package.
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
 * The rule an import breaks in the pane folder, if any: a pane file imports only its pane siblings, the kernel's files and
 * the shared kernel package, so the host's modules never reach it.
 *
 * @param {string | undefined} target - The resolved target inside the plugin, undefined for a bare module.
 * @param {string} specifier - The module specifier it imports.
 * @returns {string | undefined} What is wrong with the import, or undefined when it is allowed.
 */
function paneBreach(target: string | undefined, specifier: string): string | undefined {
  const inside = target !== undefined && ["pane", "kernel"].includes(folderOf(target));
  return inside || specifier === SHARED_KERNEL ? undefined : "is outside the pane's own files and the kernel";
}

/**
 * The rule an import breaks in the roles folder, if any: a role file imports plugin files through a relative path or a `#`
 * alias, and of the bare modules only the host's and the packages the plugin declares.
 *
 * @param {string | undefined} target - The resolved target inside the plugin, undefined for a bare module.
 * @param {string} specifier - The module specifier it imports.
 * @returns {string | undefined} What is wrong with the import, or undefined when it is allowed.
 */
function roleBreach(target: string | undefined, specifier: string): string | undefined {
  const allowed = target !== undefined || HOST_MODULES.has(specifier) || DECLARED_PACKAGES.has(packageOf(specifier));
  return allowed ? undefined : "is neither a host module nor a declared package";
}

/**
 * The rule an import breaks in a mod entry, if any: an entry imports only through the package's `#` imports map.
 *
 * @param {string} specifier - The module specifier it imports.
 * @returns {string | undefined} What is wrong with the import, or undefined when it is allowed.
 */
function entryBreach(specifier: string): string | undefined {
  return specifier.startsWith("#") ? undefined : "is not through the imports map";
}

/**
 * The rule a single import breaks, if any.
 *
 * @param {string} path - The importing file, relative to `src`, in a known folder.
 * @param {string} specifier - The module specifier it imports.
 * @returns {string | undefined} What is wrong with the import, or undefined when it is allowed.
 */
function breach(path: string, specifier: string): string | undefined {
  const target = targetOf(path, specifier);
  switch (folderOf(path)) {
    case "kernel":
      return kernelBreach(target, specifier);
    case "pane":
      return paneBreach(target, specifier);
    case "roles":
      return roleBreach(target, specifier);
    case "mods":
      return entryBreach(specifier);
    default:
      return undefined;
  }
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
  it("flags a kernel file importing a host module, a runtime module or the pane", () => {
    for (const specifier of ["node:fs", "websocket", "buffer", "herdr", "gpui-kit", "#pane/controller.ts"])
      assert.deepEqual(
        violations("kernel/process.ts", `import { a } from "${specifier}";`),
        [`kernel/process.ts: "${specifier}" is outside the kernel`],
        specifier,
      );
    assert.deepEqual(violations("kernel/process.ts", 'export { a } from "../pane/controller.ts";'), [
      'kernel/process.ts: "../pane/controller.ts" is outside the kernel',
    ]);
  });

  it("lets a kernel file import a sibling, a #kernel alias and the shared kernel", () => {
    assert.deepEqual(violations("kernel/process.ts", 'import { a } from "./exec.ts";'), []);
    assert.deepEqual(violations("kernel/process.ts", 'import { a } from "#kernel/exec.ts";'), []);
    assert.deepEqual(violations("kernel/process.ts", 'import type { Exec } from "@herdr-ade/kernel";'), []);
  });

  it("flags a pane file importing a host module or a runtime module, in every form", () => {
    for (const specifier of ["herdr", "websocket", "fs/promises", "buffer", "gpui-kit", "node:fs/promises"]) {
      const flagged = [`pane/controller.ts: "${specifier}" is outside the pane's own files and the kernel`];
      assert.deepEqual(violations("pane/controller.ts", `import { a } from "${specifier}";`), flagged, specifier);
      assert.deepEqual(violations("pane/controller.ts", `import type { A } from "${specifier}";`), flagged, specifier);
      assert.deepEqual(violations("pane/controller.ts", `const m = await import("${specifier}");`), flagged, specifier);
    }
  });

  it("flags a pane file importing an adapter, a role or a program", () => {
    for (const specifier of ["#adapters/session.ts", "#roles/browser.ts", "#ui/browser/index.ts"])
      assert.deepEqual(
        violations("pane/controller.ts", `import { a } from "${specifier}";`),
        [`pane/controller.ts: "${specifier}" is outside the pane's own files and the kernel`],
        specifier,
      );
  });

  it("lets a pane file import a sibling, a kernel file and the shared kernel", () => {
    assert.deepEqual(violations("pane/controller.ts", 'import { a } from "./input-map.ts";'), []);
    assert.deepEqual(violations("pane/controller.ts", 'import { a } from "#pane/claims.ts";'), []);
    assert.deepEqual(violations("pane/controller.ts", 'import { a } from "#kernel/process.ts";'), []);
    assert.deepEqual(violations("pane/controller.ts", 'import type { Exec } from "@herdr-ade/kernel";'), []);
  });

  it("flags a role file importing a module that is neither the host's nor a declared package", () => {
    assert.deepEqual(violations("roles/browser.ts", 'import { spawn } from "node:child_process";'), [
      'roles/browser.ts: "node:child_process" is neither a host module nor a declared package',
    ]);
    assert.deepEqual(violations("roles/browser.ts", 'import { a } from "left-pad";'), [
      'roles/browser.ts: "left-pad" is neither a host module nor a declared package',
    ]);
  });

  it("lets a role file import the host's modules, the declared packages and the plugin's own files", () => {
    for (const specifier of ["herdr", "gpui-kit", "websocket", "@herdr-ade/kernel", "@herdr-ade/view-program"])
      assert.deepEqual(violations("roles/browser.ts", `import { a } from "${specifier}";`), [], specifier);
    assert.deepEqual(violations("roles/browser.ts", 'import { a } from "#pane/controller.ts";'), []);
    assert.deepEqual(violations("roles/browser.ts", 'import { a } from "./assemble.ts";'), []);
  });

  it("flags a mod entry importing anything but through the imports map", () => {
    assert.deepEqual(violations("mods/browser/main.ts", 'export { exec } from "herdr";'), [
      'mods/browser/main.ts: "herdr" is not through the imports map',
    ]);
    assert.deepEqual(violations("mods/browser/main.ts", 'export { default } from "../../roles/browser.ts";'), [
      'mods/browser/main.ts: "../../roles/browser.ts" is not through the imports map',
    ]);
  });

  it("lets a mod entry export the role through the imports map", () => {
    assert.deepEqual(violations("mods/browser/main.ts", 'export { default } from "#roles/browser.ts";'), []);
  });

  it("ignores specifiers in comments and in strings that are not imports", () => {
    const text = [
      '// import { a } from "herdr";',
      '/* import { a } from "herdr"; */',
      "const s = 'import { a } from \"herdr\"';",
      'const t = `export { a } from "herdr"`;',
    ].join("\n");
    assert.deepEqual(violations("kernel/x.ts", text), []);
    assert.deepEqual(violations("pane/x.ts", text), []);
  });

  it("flags a file in a folder the rule does not know, with or without imports", () => {
    const unknown = (path: string) => [`${path}: is in a folder the import rule does not know`];
    assert.deepEqual(violations("other/x.ts", 'import { a } from "./y.ts";'), unknown("other/x.ts"));
    assert.deepEqual(violations("other/x.ts", "export const a = 1;"), unknown("other/x.ts"));
    assert.deepEqual(violations("util.ts", "export const a = 1;"), unknown("util.ts"));
  });

  it("lets every folder the plugin has hold files", () => {
    for (const folder of ["adapters", "kernel", "mods", "pane", "roles", "ui"])
      assert.deepEqual(violations(`${folder}/x.ts`, "export const a = 1;"), [], folder);
  });

  it("leaves the adapters and the programs' ui folder to the cruiser", () => {
    const text = 'import { a } from "herdr";\nimport { b } from "gpui-kit";\nimport { c } from "websocket";';
    for (const path of ["adapters/session.ts", "ui/browser/view.ts", "ui/browser/model.ts"])
      assert.deepEqual(violations(path, text), [], path);
  });

  it("finds imports written with comments or string bindings in the clause", () => {
    const flagged = ['pane/x.ts: "herdr" is outside the pane\'s own files and the kernel'];
    assert.deepEqual(violations("pane/x.ts", 'import {\n  a, // keep\n  b,\n} from "herdr";'), flagged);
    assert.deepEqual(violations("pane/x.ts", 'import { a /* x */ } from "herdr";'), flagged);
    assert.deepEqual(violations("pane/x.ts", 'import { "a-b" as c } from "herdr";'), flagged);
  });

  it("finds a dynamic import whatever quote it uses and ignores a mismatched pair", () => {
    const flagged = ['pane/x.ts: "herdr" is outside the pane\'s own files and the kernel'];
    assert.deepEqual(violations("pane/x.ts", "const m = await import('herdr');"), flagged);
    assert.deepEqual(violations("pane/x.ts", "const m = await import(`herdr`);"), flagged);
    assert.deepEqual(specifiersOf("import('../x.ts\")"), []);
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

  it("reads the plugin's kernel, pane and role sources", () => {
    for (const folder of ["kernel", "pane", "roles", "mods"])
      assert.ok(
        sources.some((source) => folderOf(source.path) === folder),
        folder,
      );
  });

  it("holds no import-rule violation", () => {
    assert.deepEqual(importViolations(sources), []);
  });
});
