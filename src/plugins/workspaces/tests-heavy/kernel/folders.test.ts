import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { folderListArgs, parseFolderList } from "#kernel/folders.ts";

const folderListRun = (folder, hidden, cwd) => {
  const [flag, script, ...rest] = folderListArgs(folder, hidden);
  return spawnSync("sh", [flag, script, ...rest], { cwd, encoding: "utf8" });
};

test("folder list script: lists the folders of a real directory, marks a git one and keeps odd names exact", () => {
  const root = mkdtempSync(join(tmpdir(), "folder-list-"));
  try {
    const names = ["plain", "sp ace", "q'uote", 'dq"x', "dol$HOME", "-dash", "nl\nx", "Beta", "alpha"];
    for (const name of names) mkdirSync(join(root, name));
    mkdirSync(join(root, "repo", ".git"), { recursive: true });
    mkdirSync(join(root, ".hid"));
    writeFileSync(join(root, "file.txt"), "x");
    const shown = folderListRun(root, false, tmpdir());
    assert.equal(shown.status, 0);
    const parsed = parseFolderList(shown.stdout);
    assert.equal(parsed.folder, realpathSync(root));
    assert.deepEqual(
      parsed.rows.map((r) => r.name),
      ["-dash", "alpha", "Beta", "dol$HOME", 'dq"x', "nl\nx", "plain", "q'uote", "repo", "sp ace"],
    );
    assert.deepEqual(
      parsed.rows.filter((r) => r.git).map((r) => r.name),
      ["repo"],
    );
    const withHidden = parseFolderList(folderListRun(root, true, tmpdir()).stdout);
    assert.equal(
      withHidden.rows.some((r) => r.name === ".hid"),
      true,
    );
    assert.equal(
      parsed.rows.some((r) => r.name === ".hid"),
      false,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("folder list script: a folder named like an option or a command is only a folder", () => {
  const root = mkdtempSync(join(tmpdir(), "folder-list-"));
  try {
    mkdirSync(join(root, "-dash"));
    mkdirSync(join(root, "$(touch pwned)"));
    mkdirSync(join(root, "inner"));
    writeFileSync(join(root, "inner", "keep"), "");
    const dash = folderListRun("-dash", false, root);
    assert.equal(dash.status, 0);
    assert.equal(parseFolderList(dash.stdout).folder, realpathSync(join(root, "-dash")));
    const dollar = folderListRun("$(touch pwned)", false, root);
    assert.equal(dollar.status, 0);
    assert.equal(existsSync(join(root, "pwned")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("folder list script: a path that is not a folder exits 3 and lists nothing", () => {
  const root = mkdtempSync(join(tmpdir(), "folder-list-"));
  try {
    writeFileSync(join(root, "file.txt"), "x");
    for (const target of [join(root, "file.txt"), join(root, "missing")]) {
      const out = folderListRun(target, false, tmpdir());
      assert.equal(out.status, 3);
      assert.equal(out.stdout, "");
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("folder list script: ~ is the home folder and ~/name is a folder under it", () => {
  const home = mkdtempSync(join(tmpdir(), "folder-home-"));
  try {
    mkdirSync(join(home, "work"));
    const run = (folder) =>
      spawnSync("sh", folderListArgs(folder, false), { env: { ...process.env, HOME: home }, encoding: "utf8" });
    assert.equal(parseFolderList(run("~").stdout).folder, realpathSync(home));
    assert.equal(parseFolderList(run("~/work").stdout).folder, realpathSync(join(home, "work")));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
