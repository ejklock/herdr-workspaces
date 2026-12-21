import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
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
import { join } from "node:path";

const script = join(import.meta.dirname, "..", "..", "bin", "install-files");
const helper = join(import.meta.dirname, "..", "..", "..", "..", "..", "bin", "plugin", "install-files");
const svgs = ["chevron-down.svg", "chevron-right.svg", "file.svg", "folder.svg"];
const icons = ["icons/nodejs.svg", "icons/folder-src-open.svg"];

let root: string;
let repo: string;
let home: string;

const write = (path: string, text: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};
// The mods as a build leaves them: each mod's bundle, its only main.js, beside copies of the plugin's tracked files.
const buildMods = (...path: string[]) => join(root, "build", "editor", "mods", ...path);
const source = (name: string) => buildMods("editor-files", name);
const target = (name = "") => join(home, "mods", "editor-files", name);
const editorSource = (name: string) => buildMods("editor", name);
const editorTarget = (name = "") => join(home, "mods", "editor", name);
const install = (...args: string[]) =>
  spawnSync("sh", [join(repo, "bin", "install-files"), ...args], { encoding: "utf8" });
const tree = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? tree(join(dir, e.name)).map((f) => `${e.name}/${f}`) : [e.name]))
    .sort();

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "install-files-")));
  repo = join(root, "src", "plugins", "editor");
  home = join(root, "app home");
  mkdirSync(join(repo, "bin"), { recursive: true });
  copyFileSync(script, join(repo, "bin", "install-files"));
  chmodSync(join(repo, "bin", "install-files"), 0o755);
  mkdirSync(join(root, "bin", "plugin"), { recursive: true });
  copyFileSync(helper, join(root, "bin", "plugin", "install-files"));
  for (const name of ["main.js", "mod.json", ...svgs]) write(source(name), `src ${name}`);
  for (const name of icons) write(source(name), `icon ${name}`);
  for (const name of ["gpui-kit.d.ts", "jsconfig.json", "tree.d.ts", "tree.test.js"])
    write(source(name), "not shipped");
  write(editorSource("main.js"), "built editor main.js");
  write(editorSource("mod.json"), "{}");
  for (const name of ["main.d.ts", "jsconfig.json", "main.test.js"]) write(editorSource(name), "not shipped");
  for (const mod of ["editor-changes", "editor-diff", "editor-search"]) {
    write(buildMods(mod, "main.js"), `built ${mod} main.js`);
    write(buildMods(mod, "mod.json"), `src ${mod} mod.json`);
    write(buildMods(mod, "gpui-kit.d.ts"), "not shipped");
  }
  write(buildMods("editor-search", "LICENSE-vscode.txt"), "MIT");
  write(buildMods("editor-search", "panel.test.js"), "not shipped");
  write(buildMods("editor-search", "main.d.ts"), "not shipped");
  write(buildMods("editor-search", "jsconfig.json"), "not shipped");
  write(buildMods("editor-changes", "LICENSE-vscode.txt"), "MIT");
  write(buildMods("editor-diff", "main.test.js"), "not shipped");
  write(buildMods("editor-diff", "LICENSE-highlight.js.txt"), "BSD-3-Clause");
  write(buildMods("editor-diff", "LICENSE-vscode.txt"), "MIT");
  mkdirSync(home, { recursive: true });
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("installing editor-files", () => {
  it("copies the built mod into a new real folder and marks it with the project name", () => {
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(lstatSync(target()).isSymbolicLink(), false);
    assert.deepEqual(tree(target()), [".installed-from", ...svgs, ...icons, "main.js", "mod.json"].sort());
    assert.equal(readFileSync(target(".installed-from"), "utf8"), "herdr-workspaces");
    assert.equal(readFileSync(target("main.js"), "utf8"), "src main.js");
  });

  it("works for an app home path with spaces", () => {
    assert.equal(install(home).status, 0);
    assert.ok(existsSync(target("mod.json")));
  });

  it("replaces a link into the repo with a real folder and leaves the repo files untouched", () => {
    mkdirSync(join(home, "mods"));
    mkdirSync(join(repo, "mods", "editor-files"), { recursive: true });
    symlinkSync(join(repo, "mods", "editor-files"), target());
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(lstatSync(target()).isSymbolicLink(), false);
    assert.equal(readFileSync(source("main.js"), "utf8"), "src main.js");
    assert.equal(existsSync(source(".installed-from")), false);
    assert.ok(existsSync(source("gpui-kit.d.ts")));
    assert.ok(existsSync(source("tree.test.js")));
  });

  it("refuses a link pointing elsewhere and leaves it untouched", () => {
    const elsewhere = join(root, "elsewhere");
    mkdirSync(elsewhere);
    mkdirSync(join(home, "mods"));
    symlinkSync(elsewhere, target());
    const run = install(home);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /refusing/);
    assert.equal(lstatSync(target()).isSymbolicLink(), true);
    assert.deepEqual(readdirSync(elsewhere), []);
  });

  it("refuses a real folder without the marker and leaves it untouched", () => {
    write(target("mine.txt"), "keep");
    const run = install(home);
    assert.notEqual(run.status, 0);
    assert.deepEqual(tree(target()), ["mine.txt"]);
  });

  it("replaces a real folder marked by another checkout's path and re-marks it", () => {
    write(target(".installed-from"), "/some/other/repo");
    write(target("stale.txt"), "stale");
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(existsSync(target("stale.txt")), false);
    assert.equal(readFileSync(target(".installed-from"), "utf8"), "herdr-workspaces");
    assert.equal(readFileSync(target("main.js"), "utf8"), "src main.js");
  });

  it("removes from the copy a file that is gone from the source on a rerun", () => {
    assert.equal(install(home).status, 0);
    rmSync(source("folder.svg"));
    assert.equal(install(home).status, 0);
    assert.equal(existsSync(target("folder.svg")), false);
    assert.ok(existsSync(target("file.svg")));
  });

  it("updates a changed source file in place on a rerun", () => {
    assert.equal(install(home).status, 0);
    write(source("main.js"), "rebuilt");
    assert.equal(install(home).status, 0);
    assert.equal(readFileSync(target("main.js"), "utf8"), "rebuilt");
  });

  it("removes a link planted for a file inside the copy instead of writing through it", () => {
    assert.equal(install(home).status, 0);
    const outside = join(root, "outside.txt");
    writeFileSync(outside, "untouched");
    rmSync(target("main.js"));
    symlinkSync(outside, target("main.js"));
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(readFileSync(outside, "utf8"), "untouched");
    assert.equal(lstatSync(target("main.js")).isSymbolicLink(), false);
    assert.equal(readFileSync(target("main.js"), "utf8"), "src main.js");
  });

  it("removes the folder an earlier install put the bundle in, a link planted for it as a link", () => {
    assert.equal(install(home).status, 0);
    const outside = join(root, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "keep.txt"), "untouched");
    write(target("files/main.js"), "an earlier bundle");
    symlinkSync(outside, target("tree"));
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(readdirSync(outside), ["keep.txt"]);
    assert.equal(existsSync(target("files")), false);
    assert.equal(existsSync(target("tree")), false);
    assert.deepEqual(
      tree(target()).filter((file) => file.endsWith("main.js")),
      ["main.js"],
    );
  });

  it("copies the icons as real files and removes one gone from the source", () => {
    assert.equal(install(home).status, 0);
    assert.equal(readFileSync(target("icons/nodejs.svg"), "utf8"), "icon icons/nodejs.svg");
    assert.equal(lstatSync(target("icons/nodejs.svg")).isFile(), true);
    rmSync(source("icons/nodejs.svg"));
    assert.equal(install(home).status, 0);
    assert.equal(existsSync(target("icons/nodejs.svg")), false);
    assert.ok(existsSync(target("icons/folder-src-open.svg")));
  });

  it("removes a link planted for an icon instead of writing through it", () => {
    assert.equal(install(home).status, 0);
    const outside = join(root, "outside.txt");
    writeFileSync(outside, "untouched");
    rmSync(target("icons/nodejs.svg"));
    symlinkSync(outside, target("icons/nodejs.svg"));
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(readFileSync(outside, "utf8"), "untouched");
    assert.equal(lstatSync(target("icons/nodejs.svg")).isSymbolicLink(), false);
    assert.equal(readFileSync(target("icons/nodejs.svg"), "utf8"), "icon icons/nodejs.svg");
  });

  it("replaces an icons folder that is a link to elsewhere with a real folder instead of writing through it", () => {
    assert.equal(install(home).status, 0);
    const outside = join(root, "outside-icons");
    mkdirSync(outside);
    writeFileSync(join(outside, "keep.svg"), "untouched");
    rmSync(target("icons"), { recursive: true });
    symlinkSync(outside, target("icons"));
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.deepEqual(readdirSync(outside), ["keep.svg"]);
    assert.equal(lstatSync(target("icons")).isDirectory(), true);
    assert.equal(readFileSync(target("icons/nodejs.svg"), "utf8"), "icon icons/nodejs.svg");
  });

  it("leaves the icons identical on a second run", () => {
    assert.equal(install(home).status, 0);
    const first = tree(target("icons"));
    assert.equal(install(home).status, 0);
    assert.deepEqual(tree(target("icons")), first);
    assert.equal(readFileSync(target("icons/folder-src-open.svg"), "utf8"), "icon icons/folder-src-open.svg");
  });

  it("removes a link planted for the marker instead of writing through it", () => {
    assert.equal(install(home).status, 0);
    const outside = join(root, "outside.txt");
    writeFileSync(outside, "untouched");
    rmSync(target(".installed-from"));
    symlinkSync(outside, target(".installed-from"));
    const run = install(home);
    assert.notEqual(run.status, 0, "a marker that is a link does not prove ownership");
    assert.equal(readFileSync(outside, "utf8"), "untouched");
  });

  it("refuses a marker that is a link and leaves its target unchanged even when the target holds the repo path", () => {
    assert.equal(install(home).status, 0);
    const outside = join(root, "outside.txt");
    writeFileSync(outside, `${repo}\n`);
    rmSync(target(".installed-from"));
    symlinkSync(outside, target(".installed-from"));
    const run = install(home);
    assert.notEqual(run.status, 0, "a marker that is a link does not prove ownership");
    assert.equal(readFileSync(outside, "utf8"), `${repo}\n`);
    assert.equal(lstatSync(target(".installed-from")).isSymbolicLink(), true);
  });

  it("replaces a folder whose marker holds the repo path followed by more text", () => {
    mkdirSync(target(), { recursive: true });
    writeFileSync(target(".installed-from"), `${repo}-old`);
    writeFileSync(target("keep.txt"), "gone");
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(existsSync(target("keep.txt")), false);
    assert.equal(readFileSync(target(".installed-from"), "utf8"), "herdr-workspaces");
  });

  it("refuses a link into a sibling folder whose name begins with the repo's name and leaves it untouched", () => {
    const sibling = join(root, "src", "plugins", "editor-old");
    mkdirSync(join(sibling, "mods", "editor-files"), { recursive: true });
    writeFileSync(join(sibling, "mods", "editor-files", "keep.txt"), "kept");
    mkdirSync(join(home, "mods"));
    symlinkSync(join(sibling, "mods", "editor-files"), target());
    const run = install(home);
    assert.notEqual(run.status, 0);
    assert.equal(lstatSync(target()).isSymbolicLink(), true);
    assert.deepEqual(readdirSync(join(sibling, "mods", "editor-files")), ["keep.txt"]);
  });

  it("recognises its own copy on the next run after a copy that failed partway", () => {
    chmodSync(source("main.js"), 0o000);
    const failed = install(home);
    chmodSync(source("main.js"), 0o644);
    assert.notEqual(failed.status, 0, "the copy of an unreadable file fails");
    assert.equal(readFileSync(target(".installed-from"), "utf8"), "herdr-workspaces");
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(readFileSync(target("main.js"), "utf8"), "src main.js");
  });

  it("never copies declaration files, the jsconfig or test files", () => {
    assert.equal(install(home).status, 0);
    const copied = tree(target());
    assert.deepEqual(
      copied.filter((f) => /\.d\.ts$|jsconfig\.json$|\.test\.js$/.test(f)),
      [],
    );
  });

  it("removes a declaration file found in the copy", () => {
    assert.equal(install(home).status, 0);
    write(target("gpui-kit.d.ts"), "stale");
    assert.equal(install(home).status, 0);
    assert.equal(existsSync(target("gpui-kit.d.ts")), false);
  });

  it("refuses when the build output is missing, names npm run build and writes nothing", () => {
    rmSync(source("main.js"));
    const run = install(home);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /npm run build/);
    assert.equal(existsSync(join(home, "mods")), false);
  });

  it("copies the built editor mod into a new real folder with its own marker and no declaration or test files", () => {
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(lstatSync(editorTarget()).isSymbolicLink(), false);
    assert.deepEqual(tree(editorTarget()), [".installed-from", "main.js", "mod.json"].sort());
    assert.equal(readFileSync(editorTarget(".installed-from"), "utf8"), "herdr-workspaces");
    assert.equal(readFileSync(editorTarget("main.js"), "utf8"), "built editor main.js");
  });

  it("updates the editor copy on a rerun and removes a built file gone from the source", () => {
    write(editorSource("extra.js"), "extra");
    assert.equal(install(home).status, 0);
    assert.ok(existsSync(editorTarget("extra.js")));
    write(editorSource("main.js"), "rebuilt");
    rmSync(editorSource("extra.js"));
    assert.equal(install(home).status, 0);
    assert.equal(readFileSync(editorTarget("main.js"), "utf8"), "rebuilt");
    assert.equal(existsSync(editorTarget("extra.js")), false);
  });

  it("replaces an editor link into the repo with a real folder", () => {
    mkdirSync(join(home, "mods"));
    mkdirSync(join(repo, "mods", "editor"), { recursive: true });
    symlinkSync(join(repo, "mods", "editor"), editorTarget());
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(lstatSync(editorTarget()).isSymbolicLink(), false);
    assert.equal(existsSync(editorSource(".installed-from")), false);
  });

  it("refuses an editor link pointing elsewhere and writes neither mod", () => {
    const elsewhere = join(root, "elsewhere");
    mkdirSync(elsewhere);
    mkdirSync(join(home, "mods"));
    symlinkSync(elsewhere, editorTarget());
    const run = install(home);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /refusing/);
    assert.equal(lstatSync(editorTarget()).isSymbolicLink(), true);
    assert.deepEqual(readdirSync(elsewhere), []);
    assert.equal(existsSync(target()), false);
  });

  it("replaces an editor folder marked by another checkout's path and re-marks it", () => {
    write(editorTarget(".installed-from"), "/some/other/repo");
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(readFileSync(editorTarget(".installed-from"), "utf8"), "herdr-workspaces");
    assert.ok(existsSync(editorTarget("main.js")));
    assert.ok(existsSync(target("main.js")));
  });

  it("refuses an editor folder whose marker is a link and does not write through it", () => {
    const outside = join(root, "outside.txt");
    writeFileSync(outside, repo);
    mkdirSync(editorTarget(), { recursive: true });
    symlinkSync(outside, editorTarget(".installed-from"));
    const run = install(home);
    assert.notEqual(run.status, 0);
    assert.equal(readFileSync(outside, "utf8"), repo);
    assert.equal(existsSync(target()), false);
  });

  it("refuses when the editor build output is missing, names npm run build and writes nothing", () => {
    rmSync(editorSource("main.js"));
    const run = install(home);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /npm run build/);
    assert.equal(existsSync(join(home, "mods")), false);
  });

  it("replaces a link planted for the editor's bundle inside the copy instead of writing through it", () => {
    assert.equal(install(home).status, 0);
    const outside = join(root, "outside-bundle.txt");
    writeFileSync(outside, "untouched");
    rmSync(editorTarget("main.js"));
    symlinkSync(outside, editorTarget("main.js"));
    assert.equal(install(home).status, 0);
    assert.equal(readFileSync(outside, "utf8"), "untouched");
    assert.equal(lstatSync(editorTarget("main.js")).isSymbolicLink(), false);
    assert.equal(readFileSync(editorTarget("main.js"), "utf8"), "built editor main.js");
  });

  it("prints usage and exits 2 without an argument", () => {
    const run = install();
    assert.equal(run.status, 2);
    assert.match(run.stderr, /usage/);
  });

  it("prints usage and exits 2 for a missing app home and writes nothing", () => {
    const missing = join(root, "nope");
    const run = install(missing);
    assert.equal(run.status, 2);
    assert.match(run.stderr, /usage/);
    assert.equal(existsSync(missing), false);
  });
});

const modTarget =
  (mod: string) =>
  (name = "") =>
    join(home, "mods", mod, name);

describe("installing editor-changes and editor-diff", () => {
  it("copies each mod's files, the bundle's licenses among them, as real folders marked with the project name", () => {
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    for (const mod of ["editor-changes", "editor-diff"])
      assert.equal(lstatSync(modTarget(mod)()).isSymbolicLink(), false);
    assert.deepEqual(
      tree(modTarget("editor-changes")()),
      [".installed-from", "LICENSE-vscode.txt", "main.js", "mod.json"].sort(),
    );
    assert.deepEqual(
      tree(modTarget("editor-diff")()),
      [".installed-from", "LICENSE-highlight.js.txt", "LICENSE-vscode.txt", "main.js", "mod.json"].sort(),
    );
    assert.equal(readFileSync(modTarget("editor-changes")(".installed-from"), "utf8"), "herdr-workspaces");
    assert.equal(readFileSync(modTarget("editor-diff")(".installed-from"), "utf8"), "herdr-workspaces");
  });

  it("replaces them on a rerun and removes a file gone from the source", () => {
    write(buildMods("editor-diff", "extra.js"), "extra");
    assert.equal(install(home).status, 0);
    assert.ok(existsSync(modTarget("editor-diff")("extra.js")));
    write(buildMods("editor-changes", "main.js"), "rebuilt");
    rmSync(buildMods("editor-diff", "extra.js"));
    assert.equal(install(home).status, 0);
    assert.equal(readFileSync(modTarget("editor-changes")("main.js"), "utf8"), "rebuilt");
    assert.equal(existsSync(modTarget("editor-diff")("extra.js")), false);
  });

  it("refuses when any build output is missing and writes nothing", () => {
    for (const missing of [
      buildMods("editor-changes", "main.js"),
      buildMods("editor-diff", "main.js"),
      buildMods("editor-search", "main.js"),
    ]) {
      const saved = readFileSync(missing, "utf8");
      rmSync(missing);
      const run = install(home);
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /npm run build/);
      assert.equal(existsSync(join(home, "mods")), false);
      write(missing, saved);
    }
  });
});

describe("installing editor-search", () => {
  it("copies the mod's files with the marker, and never a declaration, jsconfig or test file", () => {
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(lstatSync(modTarget("editor-search")()).isSymbolicLink(), false);
    assert.deepEqual(
      tree(modTarget("editor-search")()),
      [".installed-from", "LICENSE-vscode.txt", "main.js", "mod.json"].sort(),
    );
    assert.equal(readFileSync(modTarget("editor-search")("LICENSE-vscode.txt"), "utf8"), "MIT");
    assert.equal(readFileSync(modTarget("editor-search")(".installed-from"), "utf8"), "herdr-workspaces");
    assert.equal(readFileSync(modTarget("editor-search")("main.js"), "utf8"), "built editor-search main.js");
  });

  it("refuses the whole install when the search build output is missing, names npm run build and writes nothing", () => {
    rmSync(buildMods("editor-search", "main.js"));
    const run = install(home);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /editor-search\/main\.js/);
    assert.match(run.stderr, /npm run build/);
    assert.equal(existsSync(join(home, "mods")), false);
  });

  it("refuses a search folder not made by this project and writes no other mod", () => {
    write(modTarget("editor-search")("keep.txt"), "kept");
    const run = install(home);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /refusing/);
    assert.deepEqual(tree(modTarget("editor-search")()), ["keep.txt"]);
    assert.equal(existsSync(modTarget("editor-diff")()), false);
  });
});

describe("which marker counts as the project's", () => {
  const mods: [string, (name?: string) => string][] = [
    ["editor-files", target],
    ["editor", editorTarget],
    ["editor-changes", modTarget("editor-changes")],
    ["editor-diff", modTarget("editor-diff")],
    ["editor-search", modTarget("editor-search")],
  ];
  const replaceable: [string, () => string][] = [
    ["the project name", () => "herdr-workspaces"],
    ["another absolute path", () => "/some/other/repo"],
    ["the plugin path with a suffix", () => `${repo}-old`],
    ["an absolute path with a space", () => "/some/other repo/plugins/editor"],
  ];
  const foreign: [string, (path: string) => void][] = [
    ["nothing", () => {}],
    ["an empty marker", (path) => writeFileSync(path, "")],
    ["the project name with a suffix", (path) => writeFileSync(path, "herdr-workspaces-fork")],
    ["the project name after a space", (path) => writeFileSync(path, " herdr-workspaces")],
    ["the project name in another case", (path) => writeFileSync(path, "Herdr-Workspaces")],
    ["a relative path", (path) => writeFileSync(path, "some/repo")],
    [
      "a link to a file holding the project name",
      (path) => {
        const outside = join(root, "outside.txt");
        writeFileSync(outside, "herdr-workspaces");
        symlinkSync(outside, path);
      },
    ],
    ["a folder", (path) => mkdirSync(path)],
  ];

  for (const [mod, where] of mods) {
    for (const [label, text] of replaceable) {
      it(`replaces a ${mod} folder whose marker holds ${label} and refreshes its files`, () => {
        write(where(".installed-from"), text());
        write(where("stale.txt"), "stale");
        write(where("main.js"), "old");
        const run = install(home);
        assert.equal(run.status, 0, run.stderr);
        assert.equal(readFileSync(where(".installed-from"), "utf8"), "herdr-workspaces");
        assert.equal(existsSync(where("stale.txt")), false);
        assert.notEqual(readFileSync(where("main.js"), "utf8"), "old");
      });
    }

    for (const [label, put] of foreign) {
      it(`refuses a ${mod} folder whose marker holds ${label} and writes neither mod`, () => {
        mkdirSync(where(), { recursive: true });
        put(where(".installed-from"));
        write(where("keep.txt"), "kept");
        const before = tree(where());
        const run = install(home);
        assert.notEqual(run.status, 0);
        assert.match(run.stderr, /refusing/);
        assert.deepEqual(tree(where()), before);
        assert.equal(readFileSync(where("keep.txt"), "utf8"), "kept");
        for (const other of ["editor", "editor-files", "editor-changes", "editor-diff", "editor-search"].filter(
          (m) => m !== mod,
        )) {
          assert.equal(existsSync(join(home, "mods", other)), false, other);
        }
      });
    }
  }

  it("writes the project name to every marker on a rerun over its own copies", () => {
    assert.equal(install(home).status, 0);
    assert.equal(install(home).status, 0);
    assert.equal(readFileSync(editorTarget(".installed-from"), "utf8"), "herdr-workspaces");
    assert.equal(readFileSync(target(".installed-from"), "utf8"), "herdr-workspaces");
    assert.equal(readFileSync(modTarget("editor-changes")(".installed-from"), "utf8"), "herdr-workspaces");
    assert.equal(readFileSync(modTarget("editor-diff")(".installed-from"), "utf8"), "herdr-workspaces");
    assert.equal(readFileSync(modTarget("editor-search")(".installed-from"), "utf8"), "herdr-workspaces");
  });

  it("replaces the copies made from one checkout when installing from another", () => {
    assert.equal(install(home).status, 0);
    const secondCheckout = join(root, "second");
    const second = join(secondCheckout, "src", "plugins", "editor");
    mkdirSync(join(second, "bin"), { recursive: true });
    copyFileSync(script, join(second, "bin", "install-files"));
    mkdirSync(join(secondCheckout, "bin", "plugin"), { recursive: true });
    copyFileSync(helper, join(secondCheckout, "bin", "plugin", "install-files"));
    for (const mod of ["editor-files", "editor", "editor-changes", "editor-diff", "editor-search"])
      for (const name of ["main.js", "mod.json"])
        write(join(secondCheckout, "build", "editor", "mods", mod, name), "second");
    const run = spawnSync("sh", [join(second, "bin", "install-files"), home], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(readFileSync(target("main.js"), "utf8"), "second");
    assert.equal(readFileSync(editorTarget("main.js"), "utf8"), "second");
    assert.deepEqual(tree(target("icons")), []);
  });
});

describe("installing over earlier my- folders", () => {
  const earlier = (name: string) => join(home, "mods", name);
  const outside = () => {
    const dir = join(root, "elsewhere");
    write(join(dir, "keep.txt"), "keep");
    return dir;
  };

  it("removes an earlier my-diff folder with the project marker and installs editor-diff", () => {
    write(join(earlier("my-diff"), ".installed-from"), "herdr-workspaces");
    write(join(earlier("my-diff"), "main.js"), "old");
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(existsSync(earlier("my-diff")), false);
    assert.ok(existsSync(join(earlier("editor-diff"), "mod.json")));
    assert.match(run.stdout, /removed .*my-diff/);
  });

  it("removes an earlier my-files folder whose marker is an absolute path", () => {
    write(join(earlier("my-files"), ".installed-from"), "/some/checkout/plugins/editor");
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(existsSync(earlier("my-files")), false);
  });

  it("removes an earlier my-changes link into the repository and leaves its target untouched", () => {
    mkdirSync(join(home, "mods"), { recursive: true });
    write(join(repo, "mods", "my-changes", "mod.json"), "old source");
    symlinkSync(join(repo, "mods", "my-changes"), earlier("my-changes"));
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.throws(() => lstatSync(earlier("my-changes")));
    assert.equal(readFileSync(join(repo, "mods", "my-changes", "mod.json"), "utf8"), "old source");
  });

  it("keeps an earlier my-diff folder without a marker, names it on stderr and exits 0", () => {
    write(join(earlier("my-diff"), "main.js"), "someone else's");
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(readFileSync(join(earlier("my-diff"), "main.js"), "utf8"), "someone else's");
    assert.match(run.stderr, /my-diff/);
  });

  it("keeps an earlier my-files folder whose marker is a link and leaves the link's target untouched", () => {
    const dir = outside();
    write(join(dir, "marker"), "herdr-workspaces");
    mkdirSync(earlier("my-files"), { recursive: true });
    symlinkSync(join(dir, "marker"), join(earlier("my-files"), ".installed-from"));
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.ok(existsSync(earlier("my-files")));
    assert.equal(readFileSync(join(dir, "marker"), "utf8"), "herdr-workspaces");
    assert.match(run.stderr, /my-files/);
  });

  it("keeps an earlier my-changes link pointing outside the repository and exits 0", () => {
    const dir = outside();
    mkdirSync(join(home, "mods"), { recursive: true });
    symlinkSync(dir, earlier("my-changes"));
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.equal(lstatSync(earlier("my-changes")).isSymbolicLink(), true);
    assert.equal(readFileSync(join(dir, "keep.txt"), "utf8"), "keep");
    assert.match(run.stderr, /my-changes/);
  });

  it("exits 0 with no note when there are no earlier folders", () => {
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    assert.doesNotMatch(run.stderr, /my-/);
    assert.doesNotMatch(run.stdout, /removed/);
  });

  it("leaves the earlier my-diff copy in place when the install refuses its own target", () => {
    write(join(earlier("editor-diff"), "main.js"), "not ours");
    write(join(earlier("my-diff"), ".installed-from"), "herdr-workspaces");
    const run = install(home);
    assert.notEqual(run.status, 0);
    assert.ok(existsSync(earlier("my-diff")));
  });
});

describe("installing over the layout of an earlier build", () => {
  const earlierFolders: [string, string[]][] = [
    ["editor", ["editor", "format", "kernel"]],
    ["editor-files", ["files"]],
    ["editor-changes", ["list", "kernel", "vendor"]],
    ["editor-diff", ["changes", "kernel", "vendor"]],
    ["editor-search", ["search", "kernel"]],
  ];

  it("removes the folders an earlier install copied that the mod's one main.js no longer needs, the bundle's own among them", () => {
    assert.equal(install(home).status, 0);
    for (const [mod, folders] of earlierFolders)
      for (const folder of folders) write(modTarget(mod)(`${folder}/old.js`), "old");
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    for (const [mod, folders] of earlierFolders)
      for (const folder of folders) assert.equal(existsSync(modTarget(mod)(folder)), false, `${mod}/${folder}`);
    assert.ok(existsSync(modTarget("editor-changes")("main.js")));
    for (const [mod] of earlierFolders)
      assert.deepEqual(
        tree(modTarget(mod)()).filter((file) => file.endsWith("main.js")),
        ["main.js"],
        mod,
      );
  });
});
