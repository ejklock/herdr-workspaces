import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");

// Scripts are skipped so the listing never builds the plugins; the built output is checked by packing for real.
function packedPaths() {
  const run = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: repo, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout)[0].files.map(file => file.path);
}

test("the npm package carries both installers, the launcher, the layout and every mod", () => {
  const paths = packedPaths();
  for (const path of [
    "bin/install",
    "bin/herdr-workspaces.js",
    "layouts/Workspaces.json",
    "mods/workspaces/main.js",
    "mods/workspaces/mod.json",
    "mods/workspaces/plus.svg",
    "plugins/editor/bin/install-files",
    "plugins/editor/mods/editor/mod.json",
    "plugins/editor/mods/editor-files/mod.json",
    "plugins/editor/mods/editor-files/LICENSE-herdr-file-icons.txt",
    "plugins/editor/mods/editor-changes/mod.json",
    "plugins/editor/mods/editor-diff/mod.json",
    "plugins/editor/mods/editor-search/mod.json",
    "plugins/editor/mods/editor-search/main.js",
    "plugins/browser/bin/install-files",
    "plugins/browser/mods/browser/mod.json",
    "plugins/browser/mods/browser/main.js",
    "LICENSE",
    "README.md",
  ]) {
    assert.ok(paths.includes(path), path);
  }
  for (const built of ["plugins/browser/mods/browser/pane/main.js", "plugins/browser/mods/browser/kernel/cdp.js"]) {
    if (existsSync(join(repo, built))) assert.ok(paths.includes(built), built);
  }
});

test("the npm package carries no tests, type files, plugin sources or leftover mods", () => {
  const unwanted = /\.test\.[jt]s$|\.d\.ts$|(^|\/)jsconfig\.json$|(^|\/)\.|^plugins\/(?:editor|browser)\/(src|tests|types|coverage)\/|\/my-[a-z]+\/|^docs\/|^preview\.png$/;
  assert.deepEqual(packedPaths().filter(path => unwanted.test(path)), []);
});
