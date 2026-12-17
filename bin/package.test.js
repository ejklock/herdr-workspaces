import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");

// Scripts are skipped so the listing never builds a plugin; the built output is checked by packing for real.
function packedPaths() {
  const run = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: repo, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout)[0].files.map(file => file.path);
}

test("the npm package carries every installer, the launcher, the layout and every mod", () => {
  const paths = packedPaths();
  for (const path of [
    "bin/install",
    "bin/herdr-workspaces.js",
    "bin/plugin/install-files",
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
    "plugins/agents/bin/install-files",
    "plugins/agents/mods/chat/mod.json",
    "plugins/agents/mods/chat/main.js",
    "plugins/agents/mods/chat/message-square.svg",
    "plugins/agents/mods/chat/LICENSE-lucide.txt",
    "plugins/agents/mods/chat-view/mod.json",
    "plugins/agents/mods/chat-view/main.js",
    "plugins/agents/mods/chat-view/bot.svg",
    "plugins/agents/mods/chat-view/square-terminal.svg",
    "plugins/agents/mods/chat-view/LICENSE-lucide.txt",
    "plugins/agents/mods/usage/mod.json",
    "plugins/agents/mods/usage/main.js",
    "LICENSE",
    "README.md",
  ]) {
    assert.ok(paths.includes(path), path);
  }
});

test("the npm package carries no tests, type files, plugin sources or leftover mods", () => {
  const unwanted = /\.test\.[jt]s$|\.d\.ts$|(^|\/)jsconfig\.json$|(^|\/)\.|^plugins\/(editor|agents)\/(src|tests|types|coverage)\/|\/my-[a-z]+\/|^docs\/|^preview\.png$/;
  assert.deepEqual(packedPaths().filter(path => unwanted.test(path)), []);
});

test("the npm package carries the chat and usage mods only under the agents plugin", () => {
  assert.deepEqual(packedPaths().filter(path => /^plugins\/(chat|usage)\//.test(path)), []);
});

test("packing builds every plugin", () => {
  const prepack = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).scripts.prepack;
  assert.match(prepack, /npm run build --workspace plugins\/editor/);
  assert.match(prepack, /npm run build --workspace plugins\/agents/);
});
