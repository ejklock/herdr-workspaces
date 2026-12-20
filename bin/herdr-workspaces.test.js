import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");
const launcher = join(repo, "bin", "herdr-workspaces.js");
const scratch = [];

function scratchDir(prefix) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  scratch.push(dir);
  return dir;
}

// npm installs a bin as a link in another folder's node_modules/.bin, so the tests run it the same way.
function linkedLauncher() {
  const bin = join(scratchDir("launcher-"), "node_modules", ".bin");
  mkdirSync(bin, { recursive: true });
  const link = join(bin, "herdr-workspaces");
  symlinkSync(launcher, link);
  return link;
}

afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("the launcher run through an npm bin link installs from the package folder", () => {
  const home = scratchDir("launcher-home-");
  const run = spawnSync(linkedLauncher(), ["--without", "editor", "--without", "agents", "--without", "browser", home], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(existsSync(join(home, "mods", "workspaces", "main.js")));
  assert.ok(existsSync(join(home, "layouts", "Workspaces.json")));
});

test("the launcher exits with the installer's status and shows its usage", () => {
  const home = scratchDir("launcher-home-");
  const run = spawnSync(linkedLauncher(), ["--bogus", home], { encoding: "utf8" });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /unknown option: --bogus/);
  assert.match(run.stderr, /usage: /);
});
