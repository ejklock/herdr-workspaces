import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  FOLDER_LIST_SCRIPT,
  FOLDER_PICKER_BUTTON,
  folderChild,
  folderListArgs,
  folderListMessage,
  folderMoreLine,
  folderParent,
  folderToCreate,
  parseFolderList,
} from "#kernel/folders.ts";

test("folder picker button: the confirm button reads Create space", () => {
  assert.equal(FOLDER_PICKER_BUTTON, "Create space");
});

const folderListRun = (folder, hidden, cwd) => {
  const [flag, script, ...rest] = folderListArgs(folder, hidden);
  return spawnSync("sh", [flag, script, ...rest], { cwd, encoding: "utf8" });
};

test("folder list arguments: the folder is one positional argument and never part of the script", () => {
  assert.deepEqual(folderListArgs("~", false), ["-c", FOLDER_LIST_SCRIPT, "sh", "~", "0"]);
  assert.deepEqual(folderListArgs("~", true), ["-c", FOLDER_LIST_SCRIPT, "sh", "~", "1"]);
  for (const folder of ["~", "/a b", "x'y\"z", "$(id)", "-dash", "a\nb"]) {
    const args = folderListArgs(folder, false);
    assert.deepEqual(args, ["-c", FOLDER_LIST_SCRIPT, "sh", folder, "0"]);
    if (folder !== "~") assert.equal(FOLDER_LIST_SCRIPT.includes(folder), false);
  }
});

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

const record = (...parts) => parts.join("\0");

test("folder list parse: the first record is the folder and each next one a marked child", () => {
  assert.deepEqual(parseFolderList(record("/srv", "-a", "gb", "")), {
    folder: "/srv",
    rows: [
      { name: "a", git: false },
      { name: "b", git: true },
    ],
    more: 0,
  });
  assert.deepEqual(parseFolderList(record("/srv", "-a", "gb")), {
    folder: "/srv",
    rows: [
      { name: "a", git: false },
      { name: "b", git: true },
    ],
    more: 0,
  });
});

test("folder list parse: names with spaces, quotes, a dollar, a leading dash and a newline come back exactly", () => {
  const names = ["sp ace", "q'uote", 'dq"x', "dol$HOME", "-dash", "nl\nx", "g-leading"];
  const parsed = parseFolderList(record("/a b", ...names.map((n) => `-${n}`), ""));
  assert.equal(parsed.folder, "/a b");
  assert.deepEqual(parsed.rows.map((r) => r.name).sort(), [...names].sort());
});

test("folder list parse: an empty listing is the folder and no rows", () => {
  assert.deepEqual(parseFolderList("/srv\0"), { folder: "/srv", rows: [], more: 0 });
  assert.deepEqual(parseFolderList("/srv"), { folder: "/srv", rows: [], more: 0 });
});

test("folder list parse: rows sort by name ignoring case", () => {
  const parsed = parseFolderList(record("/", "-b", "-A", "-c", "-D", "-e", ""));
  assert.deepEqual(
    parsed.rows.map((r) => r.name),
    ["A", "b", "c", "D", "e"],
  );
});

test("folder list parse: more than 2,000 child folders shows the first 2,000 and counts the rest", () => {
  const listing = (n) =>
    parseFolderList(record("/big", ...Array.from({ length: n }, (_, i) => `-d${String(i).padStart(5, "0")}`), ""));
  assert.equal(listing(1999).rows.length, 1999);
  assert.equal(listing(1999).more, 0);
  assert.equal(listing(2000).rows.length, 2000);
  assert.equal(listing(2000).more, 0);
  const over = listing(2001);
  assert.equal(over.rows.length, 2000);
  assert.equal(over.more, 1);
  assert.equal(over.rows[0].name, "d00000");
  assert.equal(folderMoreLine(1), "and 1 more; type a path to narrow");
  assert.equal(folderMoreLine(1234), "and 1234 more; type a path to narrow");
});

test("folder list message: not a folder, no answer, another failure, and success", () => {
  assert.equal(
    folderListMessage({ code: 3, stdout: "", stderr: "" }, "remote", "/etc/hostname"),
    "Not a folder on remote: /etc/hostname",
  );
  assert.equal(
    folderListMessage(new Error("`herdr.exec`: sh took longer than 10 s on remote and was stopped"), "remote", "~"),
    "remote did not answer",
  );
  assert.equal(
    folderListMessage({ code: 255, stdout: "", stderr: "ssh: connect failed" }, "remote", "/srv"),
    "Could not list /srv on remote",
  );
  assert.equal(folderListMessage({ code: 0, stdout: "/srv\0", stderr: "" }, "remote", "/srv"), undefined);
});

test("folder list parent: the folder above a path, absent at the root", () => {
  assert.equal(folderParent("/a/b"), "/a");
  assert.equal(folderParent("/a"), "/");
  assert.equal(folderParent("/"), undefined);
});

test("folder list child: a name under a folder, with no doubled slash at the root", () => {
  assert.equal(folderChild("/a", "b c"), "/a/b c");
  assert.equal(folderChild("/", "b"), "/b");
});

const onScreen = { typed: "/srv/app", folder: "/srv/app", selected: undefined, pending: false, failed: false };

test("folder to create: nothing selected makes the space in the folder on screen", () => {
  assert.equal(folderToCreate(onScreen), "/srv/app");
  assert.equal(folderToCreate({ ...onScreen, typed: "  /srv/app  " }), "/srv/app");
});

test("folder to create: a selected row makes the space in that child folder, the up row in the folder above", () => {
  assert.equal(folderToCreate({ ...onScreen, selected: { name: "web app" } }), "/srv/app/web app");
  assert.equal(folderToCreate({ ...onScreen, selected: { up: true } }), "/srv");
  assert.equal(folderToCreate({ ...onScreen, folder: "/", typed: "/", selected: { name: "etc" } }), "/etc");
});

test("folder to create: text typed but not listed gives no folder, with or without a selected row", () => {
  assert.equal(folderToCreate({ ...onScreen, typed: "/srv/ap" }), undefined);
  assert.equal(folderToCreate({ ...onScreen, typed: "~", selected: { name: "x" } }), undefined);
  assert.equal(folderToCreate({ ...onScreen, typed: "/srv/app/" }), undefined);
});

test("folder to create: a pending listing, a failed one or no listing yet gives no folder", () => {
  assert.equal(folderToCreate({ ...onScreen, pending: true }), undefined);
  assert.equal(folderToCreate({ ...onScreen, failed: true }), undefined);
  assert.equal(folderToCreate({ ...onScreen, folder: undefined }), undefined);
});
