import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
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

// Each mod with the folder inside it that holds the bundle its tracked main.js re-exports.
const bundles: Record<string, string> = {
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
  it("writes each mod's tracked main.js and one bundle main.js, and no stand-in type file", () => {
    const run = emit();
    assert.equal(run.status, 0, run.stderr);
    for (const [mod, folder] of Object.entries(bundles)) {
      const scripts = filesUnder(built(mod)).filter((file) => file.endsWith(".js"));
      assert.deepEqual(scripts, ["main.js", `${folder}/main.js`].sort(), mod);
      assert.equal(readFileSync(built(mod, "main.js"), "utf8"), `export { default } from "./${folder}/main.js";\n`);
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
    for (const [mod, folder] of Object.entries(bundles)) {
      const imports = importedModules(readFileSync(built(mod, folder, "main.js"), "utf8"));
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
    const bundle = readFileSync(built("editor-diff", "changes", "main.js"), "utf8");
    assert.match(bundle, /registerLanguage/);
    assert.equal(
      readFileSync(built("editor-diff", "changes", "LICENSE-highlight.js.txt"), "utf8"),
      readFileSync(join(repository, "node_modules", "@highlightjs", "cdn-assets", "LICENSE"), "utf8"),
    );
  });

  it("ships the VS Code license beside the bundles that hold code ported from it", () => {
    const run = emit();
    assert.equal(run.status, 0, run.stderr);
    const license = readFileSync(join(source, "src", "search", "LICENSE-vscode.txt"), "utf8");
    assert.equal(readFileSync(built("editor-search", "search", "LICENSE-vscode.txt"), "utf8"), license);
    assert.equal(readFileSync(built("editor-changes", "list", "LICENSE-vscode.txt"), "utf8"), license);
    assert.equal(readFileSync(built("editor-diff", "changes", "LICENSE-vscode.txt"), "utf8"), license);
  });

  it("empties a mod's build folder first, so no file of an earlier build stays beside the bundle", () => {
    assert.equal(emit().status, 0);
    writeFileSync(built("editor-diff", "changes", "stale.js"), "export {};\n");
    const run = emit();
    assert.equal(run.status, 0, run.stderr);
    assert.ok(!existsSync(built("editor-diff", "changes", "stale.js")));
  });

  it("stops at a syntax error in a source", () => {
    writeFileSync(join(plugin, "src", "editor", "broken.ts"), "export const x = ;\n");
    writeFileSync(
      join(plugin, "src", "editor", "main.ts"),
      `${readFileSync(join(plugin, "src", "editor", "main.ts"), "utf8")}\nexport { x } from "./broken.ts";\n`,
    );
    const run = emit();
    assert.notEqual(run.status, 0);
    assert.ok(!existsSync(built("editor", "editor", "main.js")));
  });
});
