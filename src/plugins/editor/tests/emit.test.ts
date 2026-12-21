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
const compilerBin = resolve(source, "..", "..", "..", "node_modules", ".bin");
const helpers = resolve(source, "..", "..", "..", "bin", "plugin");
const configs = [
  "tsconfig.json",
  "tsconfig.files.json",
  "tsconfig.diff.json",
  "tsconfig.list.json",
  "tsconfig.search.json",
];
const entries = [
  "editor/editor/main.js",
  "editor-files/files/main.js",
  "editor-changes/list/main.js",
  "editor-diff/changes/pane.js",
  "editor-search/search/main.js",
  "editor-search/kernel/diff-pane.js",
];

let root: string;
let plugin: string;

const types = (name = "") => join(plugin, "types", name);
const emit = () =>
  spawnSync("sh", [join(plugin, "bin", "emit")], {
    encoding: "utf8",
    env: { PATH: `${compilerBin}:${process.env["PATH"] ?? ""}`, HOME: root },
  });

// A copy of the plugin's sources and build configs, with no Herdr type files, as on a CI runner, at the place a
// checkout holds it, beside the repository's shared plugin scripts.
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "emit-")));
  plugin = join(root, "src", "plugins", "editor");
  cpSync(helpers, join(root, "bin", "plugin"), { recursive: true });
  cpSync(join(source, "src"), join(plugin, "src"), { recursive: true });
  cpSync(join(source, "bin"), join(plugin, "bin"), { recursive: true });
  for (const config of configs) cpSync(join(source, config), join(plugin, config));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("emitting the plugin without Herdr's type files", () => {
  it("writes every mod's JavaScript and leaves no stand-in type file behind", () => {
    const run = emit();
    assert.equal(run.status, 0, run.stderr);
    for (const entry of entries) assert.ok(existsSync(join(root, "build", "editor", "mods", entry)), entry);
    assert.ok(!existsSync(types()));
  });

  it("ships the search engine's license beside its built files", () => {
    const run = emit();
    assert.equal(run.status, 0, run.stderr);
    assert.equal(
      readFileSync(join(root, "build", "editor", "mods", "editor-search", "search", "LICENSE-vscode.txt"), "utf8"),
      readFileSync(join(source, "src", "search", "LICENSE-vscode.txt"), "utf8"),
    );
  });

  it("keeps real type files in place and unchanged", () => {
    mkdirSync(types());
    writeFileSync(types("herdr.d.ts"), "export declare const real: 1;\n");
    writeFileSync(types("gpui-kit.d.ts"), "declare const kit: 1;\n");
    const run = emit();
    assert.equal(run.status, 0, run.stderr);
    assert.equal(readFileSync(types("herdr.d.ts"), "utf8"), "export declare const real: 1;\n");
    assert.equal(readFileSync(types("gpui-kit.d.ts"), "utf8"), "declare const kit: 1;\n");
  });

  it("fills in only the missing type file and removes only that one", () => {
    mkdirSync(types());
    writeFileSync(types("herdr.d.ts"), "export declare const real: 1;\n");
    const run = emit();
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(readdirSync(types()), ["herdr.d.ts"]);
  });

  it("refuses a types folder that is a link and writes nothing through it", () => {
    const outside = join(root, "outside");
    mkdirSync(outside);
    symlinkSync(outside, types());
    const run = emit();
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /symlink/);
    assert.deepEqual(readdirSync(outside), []);
    assert.ok(!existsSync(join(root, "build")));
  });

  it("stops at a compile error and still removes the stand-in type files", () => {
    writeFileSync(join(plugin, "src", "editor", "broken.ts"), "export const x = ;\n");
    const run = emit();
    assert.notEqual(run.status, 0);
    assert.ok(!existsSync(types()));
  });
});
