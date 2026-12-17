import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");

// Scripts are skipped so the listing never builds a plugin; the built output is checked by packing for real.
function packedPaths(cwd = repo) {
  const run = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout)[0].files.map(file => file.path);
}

// A folder holding this package's manifest and a helper crate with a dist for the given targets, so the listing shows
// what ships from a build without one being made in the checkout.
function packageWithHelperDist(targets) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "package-test-")));
  writeFileSync(join(dir, "package.json"), readFileSync(join(repo, "package.json")));
  const helper = join(dir, "plugins", "agents", "helper");
  for (const path of ["src/main.rs", "tests/cli.rs", "target/release/reader-helper", "Cargo.toml", "Cargo.lock", "README.md", "bin/build"]) {
    mkdirSync(join(helper, path, ".."), { recursive: true });
    writeFileSync(join(helper, path), "x");
  }
  for (const target of targets) {
    mkdirSync(join(helper, "dist", target), { recursive: true });
    writeFileSync(join(helper, "dist", target, "reader-helper"), "binary");
  }
  writeFileSync(join(helper, "dist", "manifest.json"), "{}");
  return dir;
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

test("the npm package carries the reader helper's built binaries and manifest and none of the crate's files", () => {
  const targets = ["x86_64-unknown-linux-musl", "aarch64-apple-darwin"];
  const dir = packageWithHelperDist(targets);
  try {
    const paths = packedPaths(dir).filter(path => path.startsWith("plugins/agents/helper/"));
    assert.deepEqual(paths.sort(), [
      "plugins/agents/helper/dist/aarch64-apple-darwin/reader-helper",
      "plugins/agents/helper/dist/manifest.json",
      "plugins/agents/helper/dist/x86_64-unknown-linux-musl/reader-helper",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the npm package carries nothing of the reader helper crate but its dist folder", () => {
  assert.deepEqual(packedPaths().filter(path => /^plugins\/agents\/helper\/(?!dist\/)/.test(path)), []);
});

test("the agents plugin's local install builds the reader helper when cargo is present and says so when it is not", () => {
  const script = JSON.parse(readFileSync(join(repo, "plugins", "agents", "package.json"), "utf8")).scripts["install:files"];
  assert.match(script, /command -v cargo/);
  assert.match(script, /sh helper\/bin\/build/);
  assert.match(script, /installing without the reader helper/);
});

test("the npm package carries the chat and usage mods only under the agents plugin", () => {
  assert.deepEqual(packedPaths().filter(path => /^plugins\/(chat|usage)\//.test(path)), []);
});

test("packing builds every plugin", () => {
  const prepack = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).scripts.prepack;
  assert.match(prepack, /npm run build --workspace plugins\/editor/);
  assert.match(prepack, /npm run build --workspace plugins\/agents/);
});
