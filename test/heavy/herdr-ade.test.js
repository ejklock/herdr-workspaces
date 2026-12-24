import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..", "..");
const launcher = join(repo, "bin", "herdr-ade.js");
const scratch = [];

function scratchDir(prefix) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  scratch.push(dir);
  return dir;
}

// A folder shaped like the npm package: the scripts and the layout package.json's `files` publishes, and the workspaces
// mod already built, with no plugin sources, so the install builds nothing, as from the package, whatever this
// checkout's build or Herdr's types hold.
function packageFolder() {
  const folder = scratchDir("launcher-package-");
  for (const path of ["bin/install", "bin/herdr-ade.js", "bin/plugin/install-files", "layouts/Workspaces.json"]) {
    cpSync(join(repo, path), join(folder, path), { recursive: true });
  }
  const mod = join(folder, "build", "workspaces", "mods", "workspaces");
  mkdirSync(mod, { recursive: true });
  writeFileSync(join(mod, "main.js"), "export {};");
  writeFileSync(join(mod, "mod.json"), "{}");
  return folder;
}

// npm installs a bin as a link in another folder's node_modules/.bin, so the tests run it the same way.
function linkedLauncher(target = launcher) {
  const bin = join(scratchDir("launcher-"), "node_modules", ".bin");
  mkdirSync(bin, { recursive: true });
  const link = join(bin, "herdr-ade");
  symlinkSync(target, link);
  return link;
}

afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("the launcher run through an npm bin link installs from the package folder", () => {
  const home = scratchDir("launcher-home-");
  const folder = packageFolder();
  const run = spawnSync(
    linkedLauncher(join(folder, "bin", "herdr-ade.js")),
    ["--without", "editor", "--without", "agents", "--without", "browser", home],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
  assert.equal(readFileSync(join(home, "mods", "workspaces", "main.js"), "utf8"), "export {};");
  assert.ok(existsSync(join(home, "layouts", "Workspaces.json")));
});

const refusedRuns = [
  ["no argument", () => [], /^the app home must be an existing folder$/m],
  ["--help", () => ["--help"], /^unknown option: --help$/m],
  ["an unknown option", () => ["--bogus", scratchDir("launcher-home-")], /^unknown option: --bogus$/m],
];

for (const [label, args, reason] of refusedRuns) {
  test(`the launcher run with ${label} exits with the installer's status, says why and shows its usage as herdr-ade`, () => {
    const run = spawnSync(linkedLauncher(), args(), { encoding: "utf8" });
    assert.equal(run.status, 2, run.error?.message);
    assert.match(run.stderr, reason);
    assert.match(
      run.stderr,
      /^usage: herdr-ade \[--without editor\] \[--without agents\] \[--without browser\] <app home>$/m,
    );
  });
}
