import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const source = resolve(import.meta.dirname, "..");
const repository = resolve(source, "..", "..", "..");

// Each mod, and the folder an earlier build put its bundle in.
const mods: Record<string, string> = {
  editor: "editor",
  "editor-files": "files",
  "editor-changes": "list",
  "editor-diff": "changes",
  "editor-search": "search",
};
// What Herdr's mod runtime provides: the only imports a bundle keeps.
const HOST_MODULES = new Set(["herdr", "gpui-kit", "gpui-base", "buffer", "crypto", "fs/promises"]);

let root: string;
let plugin: string;

const built = (...path: string[]) => join(root, "build", "editor", "mods", ...path);
const emit = () =>
  spawnSync("npm", ["run", "emit", "--silent"], {
    cwd: plugin,
    encoding: "utf8",
    env: { PATH: process.env["PATH"] ?? "", HOME: root },
  });
const filesUnder = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) =>
      entry.isDirectory() ? filesUnder(join(dir, entry.name)).map((file) => `${entry.name}/${file}`) : [entry.name],
    )
    .sort();
const importedModules = (text: string): string[] =>
  [...text.matchAll(/^(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']/gm)].map((match) => match[1] ?? "");

// A copy of the plugin's sources, tracked mod files and build scripts at the place a checkout holds them, beside the
// repository's shared plugin scripts and its installed packages, and with no Herdr type files anywhere, as on a CI
// runner.
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "emit-")));
  plugin = join(root, "src", "plugins", "editor");
  cpSync(join(repository, "bin", "plugin"), join(root, "bin", "plugin"), { recursive: true });
  for (const name of ["src", "bin", "mods"]) cpSync(join(source, name), join(plugin, name), { recursive: true });
  for (const name of ["package.json", "tsconfig.json"]) cpSync(join(source, name), join(plugin, name));
  cpSync(join(repository, "tsconfig.base.json"), join(root, "tsconfig.base.json"));
  symlinkSync(join(repository, "node_modules"), join(root, "node_modules"));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("emitting the plugin without Herdr's type files", () => {
  it("writes one main.js in each mod's folder, the bundle itself, and no stand-in type file", () => {
    const run = emit();
    assert.equal(run.status, 0, run.stderr);
    for (const mod of Object.keys(mods)) {
      const scripts = filesUnder(built(mod)).filter((file) => file.endsWith(".js"));
      assert.deepEqual(scripts, ["main.js"], mod);
      assert.doesNotMatch(readFileSync(built(mod, "main.js"), "utf8"), /^export \{ default \} from "\.\//, mod);
    }
    assert.ok(!existsSync(join(plugin, "types")));
    assert.ok(!existsSync(join(root, "types")));
    assert.deepEqual(
      filesUnder(join(root, "build")).filter((file) => file.endsWith(".d.ts")),
      [],
    );
  });

  it("keeps only the host's modules as imports of each bundle", () => {
    const run = emit();
    assert.equal(run.status, 0, run.stderr);
    for (const mod of Object.keys(mods)) {
      const imports = importedModules(readFileSync(built(mod, "main.js"), "utf8"));
      assert.deepEqual(
        imports.filter((specifier) => !HOST_MODULES.has(specifier)),
        [],
        mod,
      );
    }
  });

  it("inlines highlight.js into the diff pane's bundle and ships its license beside it", () => {
    const run = emit();
    assert.equal(run.status, 0, run.stderr);
    const bundle = readFileSync(built("editor-diff", "main.js"), "utf8");
    assert.match(bundle, /registerLanguage/);
    assert.equal(
      readFileSync(built("editor-diff", "LICENSE-highlight.js.txt"), "utf8"),
      readFileSync(join(repository, "node_modules", "@highlightjs", "cdn-assets", "LICENSE"), "utf8"),
    );
  });

  it("ships the VS Code license beside the bundles that hold code ported from it", () => {
    const run = emit();
    assert.equal(run.status, 0, run.stderr);
    const search = readFileSync(join(source, "src", "search", "LICENSE-vscode.txt"), "utf8");
    const vendor = readFileSync(join(source, "src", "vendor", "LICENSE-vscode.txt"), "utf8");
    assert.equal(readFileSync(built("editor-search", "LICENSE-vscode.txt"), "utf8"), search);
    assert.equal(readFileSync(built("editor-changes", "LICENSE-vscode.txt"), "utf8"), vendor);
    assert.equal(readFileSync(built("editor-diff", "LICENSE-vscode.txt"), "utf8"), search);
  });

  it("empties a mod's build folder first, so no file of an earlier build stays beside the bundle", () => {
    assert.equal(emit().status, 0);
    writeFileSync(built("editor-diff", "stale.js"), "export {};\n");
    const run = emit();
    assert.equal(run.status, 0, run.stderr);
    assert.ok(!existsSync(built("editor-diff", "stale.js")));
  });

  it("removes the folder an earlier build put each bundle in", () => {
    assert.equal(emit().status, 0);
    for (const [mod, folder] of Object.entries(mods)) {
      mkdirSync(built(mod, folder), { recursive: true });
      writeFileSync(built(mod, folder, "main.js"), "export {};\n");
    }
    const run = emit();
    assert.equal(run.status, 0, run.stderr);
    for (const [mod, folder] of Object.entries(mods)) assert.ok(!existsSync(built(mod, folder)), mod);
  });

  it("stops at a syntax error in a source", () => {
    writeFileSync(join(plugin, "src", "editor", "broken.ts"), "export const x = ;\n");
    writeFileSync(
      join(plugin, "src", "mods", "editor", "main.ts"),
      `${readFileSync(join(plugin, "src", "mods", "editor", "main.ts"), "utf8")}\nexport { x } from "#editor/broken.ts";\n`,
    );
    const run = emit();
    assert.notEqual(run.status, 0);
    assert.ok(!existsSync(built("editor", "main.js")));
  });
});
