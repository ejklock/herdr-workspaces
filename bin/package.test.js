import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");

// Scripts are skipped so the listing never builds the editor; the built output is checked by packing for real.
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
    "LICENSE",
    "README.md",
  ]) {
    assert.ok(paths.includes(path), path);
  }
});

test("the npm package carries no tests, type files, editor sources or leftover mods", () => {
  const unwanted = /\.test\.[jt]s$|\.d\.ts$|(^|\/)jsconfig\.json$|(^|\/)\.|^plugins\/editor\/(src|tests|types|coverage)\/|\/my-[a-z]+\/|^docs\/|^preview\.png$/;
  assert.deepEqual(packedPaths().filter(path => unwanted.test(path)), []);
});
