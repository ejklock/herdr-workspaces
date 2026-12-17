import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");
const script = join(repo, "bin", "install");
const repoLayout = readFileSync(join(repo, "layouts", "Workspaces.json"), "utf8");
const scratch = [];

// The layout without any block named "search", written the way the file is (two-space JSON and a final newline).
function withoutSearch(text) {
  const prune = node => {
    if (Array.isArray(node)) return node.filter(child => child?.id !== "search").map(prune);
    if (node !== null && typeof node === "object") return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, prune(value)]));
    return node;
  };
  return `${JSON.stringify(prune(JSON.parse(text)), null, 2)}\n`;
}
const shippedLayout = withoutSearch(repoLayout);

const chatMods = ["chat", "chat-view"];

// The layout without the blocks whose content names one of the mods, written the way the file is.
function withoutMods(text, mods) {
  const prune = node => {
    if (Array.isArray(node)) return node.filter(child => !mods.includes(child?.content?.mod)).map(prune);
    if (node !== null && typeof node === "object") return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, prune(value)]));
    return node;
  };
  return `${JSON.stringify(prune(JSON.parse(text)), null, 2)}\n`;
}

// The layout text as a full install writes it: the sidebar's Files, Changes and Search blocks on the editor's mods.
const withEditorMods = text => text.replace('"mod": "files"', '"mod": "editor-files"').replace('"mod": "changes"', '"mod": "editor-changes"').replace('"mod": "search"', '"mod": "editor-search"');

// The node with the id, anywhere in the layout.
function nodeById(text, id) {
  const find = node => {
    if (Array.isArray(node)) return node.map(find).find(Boolean);
    if (node === null || typeof node !== "object") return undefined;
    return node.id === id ? node : Object.values(node).map(find).find(Boolean);
  };
  return find(JSON.parse(text));
}

// The ids and mods of the children of the sidebar's views stack.
function sidebarViews(text) {
  const find = node => {
    if (Array.isArray(node)) return node.map(find).find(Boolean);
    if (node === null || typeof node !== "object") return undefined;
    return node.id === "sidebar-views" ? node : Object.values(node).map(find).find(Boolean);
  };
  return find(JSON.parse(text)).children.map(child => [child.id, child.content?.mod]);
}

function scratchDir(prefix) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  scratch.push(dir);
  return dir;
}

const freshHome = () => scratchDir("install-test-");

function install(home, { args = [], installScript = script } = {}) {
  return spawnSync("sh", [installScript, ...args, home], { encoding: "utf8" });
}

const buildScript = `
import { mkdirSync, writeFileSync } from "node:fs";
if (process.env.STUB_BUILD_FAILS) process.exit(1);
writeFileSync("build-ran", "yes");
for (const f of ["editor/main.js", "format/run.js", "kernel/machines.js", "kernel/unsaved.js"]) {
  mkdirSync("mods/editor/" + f.split("/")[0], { recursive: true });
  writeFileSync("mods/editor/" + f, "built " + f);
}
mkdirSync("mods/editor-files/files", { recursive: true });
writeFileSync("mods/editor-files/files/main.js", "built files/main.js");
mkdirSync("mods/editor-changes/list", { recursive: true });
writeFileSync("mods/editor-changes/list/main.js", "built list/main.js");
mkdirSync("mods/editor-changes/list/sections", { recursive: true });
writeFileSync("mods/editor-changes/list/sections/commits.js", "built list/sections/commits.js");
mkdirSync("mods/editor-changes/vendor", { recursive: true });
writeFileSync("mods/editor-changes/vendor/vscode-scm-history.js", "built vendor/vscode-scm-history.js");
mkdirSync("mods/editor-changes/kernel", { recursive: true });
writeFileSync("mods/editor-changes/kernel/git.js", "built kernel/git.js");
mkdirSync("mods/editor-diff/changes", { recursive: true });
writeFileSync("mods/editor-diff/changes/pane.js", "built changes/pane.js");
mkdirSync("mods/editor-diff/kernel", { recursive: true });
writeFileSync("mods/editor-diff/kernel/view-targets.js", "built kernel/view-targets.js");
mkdirSync("mods/editor-diff/vendor", { recursive: true });
writeFileSync("mods/editor-diff/vendor/highlight.js", "vendored highlight.js");
mkdirSync("mods/editor-search/search", { recursive: true });
writeFileSync("mods/editor-search/search/main.js", "built search/main.js");
mkdirSync("mods/editor-search/kernel", { recursive: true });
writeFileSync("mods/editor-search/kernel/diff-pane.js", "built kernel/diff-pane.js");
`;

const chatBuildScript = `
import { mkdirSync, writeFileSync } from "node:fs";
if (process.env.STUB_BUILD_FAILS) process.exit(1);
writeFileSync("build-ran", "yes");
for (const f of ["chat/chat/main.js", "chat/chat/tab-memory.js", "chat/look/palette.js", "chat-view/chat-view/main.js", "chat-view/chat-view/state.js", "chat-view/look/palette.js"]) {
  mkdirSync("mods/" + f.split("/").slice(0, -1).join("/"), { recursive: true });
  writeFileSync("mods/" + f, "built " + f);
}
`;

const usageBuildScript = `
import { mkdirSync, writeFileSync } from "node:fs";
if (process.env.STUB_BUILD_FAILS) process.exit(1);
writeFileSync("build-ran", "yes");
for (const f of ["usage/usage/main.js", "usage/port/snapshot.js", "usage/reader/read.js"]) {
  mkdirSync("mods/" + f.split("/").slice(0, -1).join("/"), { recursive: true });
  writeFileSync("mods/" + f, "built " + f);
}
`;

// A copy of the repository with plugins whose builds write small files, so a test can alter the
// source layout or the builds before installing without compiling the real plugins.
function stubRepo({ layoutText = repoLayout, build = "node build.mjs", sources = true } = {}) {
  const copy = scratchDir("install-repo-");
  for (const dir of ["bin", "mods", "layouts"]) cpSync(join(repo, dir), join(copy, dir), { recursive: true });
  if (layoutText === null) rmSync(join(copy, "layouts", "Workspaces.json"));
  else writeFileSync(join(copy, "layouts", "Workspaces.json"), layoutText);
  const plugin = join(copy, "plugins", "editor");
  cpSync(join(repo, "plugins", "editor", "bin"), join(plugin, "bin"), { recursive: true });
  writeFileSync(join(plugin, "package.json"), JSON.stringify({ name: "stub", scripts: { build } }));
  writeFileSync(join(plugin, "build.mjs"), buildScript);
  if (sources) mkdirSync(join(plugin, "src"));
  for (const [path, text] of [
    ["mods/editor/main.js", "export { default } from './editor/main.js';"],
    ["mods/editor/mod.json", "{}"],
    ["mods/editor-files/main.js", "export {};"],
    ["mods/editor-files/mod.json", "{}"],
    ["mods/editor-files/icons/a.svg", "<svg/>"],
    ["mods/editor-changes/main.js", "export {};"],
    ["mods/editor-changes/mod.json", "{}"],
    ["mods/editor-diff/main.js", "export {};"],
    ["mods/editor-diff/mod.json", "{}"],
    ["mods/editor-search/main.js", "export {};"],
    ["mods/editor-search/mod.json", "{}"],
  ]) {
    mkdirSync(join(plugin, path, ".."), { recursive: true });
    writeFileSync(join(plugin, path), text);
  }
  const chat = join(copy, "plugins", "chat");
  cpSync(join(repo, "plugins", "chat", "bin"), join(chat, "bin"), { recursive: true });
  writeFileSync(join(chat, "package.json"), JSON.stringify({ name: "stub-chat", scripts: { build } }));
  writeFileSync(join(chat, "build.mjs"), chatBuildScript);
  if (sources) mkdirSync(join(chat, "src"));
  for (const [path, text] of [
    ["mods/chat/main.js", "export { default } from './chat/main.js';"],
    ["mods/chat/mod.json", "{}"],
    ["mods/chat/message-square.svg", "<svg/>"],
    ["mods/chat-view/main.js", "export { default } from './chat-view/main.js';"],
    ["mods/chat-view/mod.json", "{}"],
    ["mods/chat-view/bot.svg", "<svg/>"],
  ]) {
    mkdirSync(join(chat, path, ".."), { recursive: true });
    writeFileSync(join(chat, path), text);
  }
  const usage = join(copy, "plugins", "usage");
  cpSync(join(repo, "plugins", "usage", "bin"), join(usage, "bin"), { recursive: true });
  writeFileSync(join(usage, "package.json"), JSON.stringify({ name: "stub-usage", scripts: { build } }));
  writeFileSync(join(usage, "build.mjs"), usageBuildScript);
  if (sources) mkdirSync(join(usage, "src"));
  for (const [path, text] of [
    ["mods/usage/main.js", "export { default } from './usage/main.js';"],
    ["mods/usage/mod.json", "{}"],
  ]) {
    mkdirSync(join(usage, path, ".."), { recursive: true });
    writeFileSync(join(usage, path), text);
  }
  return { copy, plugin, chat, usage, script: join(copy, "bin", "install") };
}

const replaceableMarkers = [
  ["the project name", () => "herdr-workspaces"],
  ["another absolute path", () => "/some/other/repo"],
  ["the checkout path with a suffix", stub => `${stub.copy}-old`],
  ["an absolute path with a space", () => "/some/other repo/herdr-workspaces"],
];

// Each writer puts a marker that is not the project's at the given path.
const foreignMarkers = [
  ["nothing (no marker file)", () => {}],
  ["an empty marker", path => writeFileSync(path, "")],
  ["the project name with a suffix", path => writeFileSync(path, "herdr-workspaces-fork")],
  ["the project name after a space", path => writeFileSync(path, " herdr-workspaces")],
  ["the project name in another case", path => writeFileSync(path, "Herdr-Workspaces")],
  ["a relative path", path => writeFileSync(path, "some/repo")],
  ["a link to a file holding the project name", path => {
    const outside = join(scratchDir("install-outside-"), "marker");
    writeFileSync(outside, "herdr-workspaces");
    symlinkSync(outside, path);
  }],
  ["a folder", path => mkdirSync(path)],
];

function tree(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap(e => (e.isDirectory() ? tree(join(dir, e.name)).map(f => `${e.name}/${f}`) : [e.name]))
    .sort();
}

function assertNothingWritten(home) {
  assert.deepEqual(readdirSync(home), []);
}

function installedLayout(home) {
  return readFileSync(join(home, "layouts", "Workspaces.json"), "utf8");
}

function lineDiff(a, b) {
  const left = a.split("\n");
  const right = b.split("\n");
  assert.equal(left.length, right.length);
  return left.flatMap((line, i) => (line === right[i] ? [] : [[line, right[i]]]));
}

afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("with no flag the workspaces, chat, chat-view, usage, editor, editor-files, editor-changes, editor-diff and editor-search mods are copied as real folders each carrying its marker", () => {
  const home = freshHome();
  const stub = stubRepo();
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  for (const mod of ["workspaces", "chat", "chat-view", "usage", "editor", "editor-files", "editor-changes", "editor-diff", "editor-search"]) {
    const dir = join(home, "mods", mod);
    assert.equal(lstatSync(dir).isSymbolicLink(), false);
    assert.equal(readFileSync(join(dir, ".installed-from"), "utf8"), "herdr-workspaces");
  }
  assert.ok(existsSync(join(home, "mods", "workspaces", "main.js")));
  assert.equal(readFileSync(join(home, "mods", "editor", "editor", "main.js"), "utf8"), "built editor/main.js");
  assert.equal(readFileSync(join(home, "mods", "editor", "format", "run.js"), "utf8"), "built format/run.js");
  assert.ok(existsSync(join(home, "mods", "editor", "kernel", "machines.js")));
  assert.ok(existsSync(join(home, "mods", "editor", "kernel", "unsaved.js")));
  assert.equal(readFileSync(join(home, "mods", "editor", "kernel", "machines.js"), "utf8"), "built kernel/machines.js");
  assert.equal(readFileSync(join(home, "mods", "editor", "kernel", "unsaved.js"), "utf8"), "built kernel/unsaved.js");
  assert.equal(readFileSync(join(home, "mods", "editor-files", "files", "main.js"), "utf8"), "built files/main.js");
  assert.ok(existsSync(join(home, "mods", "editor-files", "icons", "a.svg")));
  assert.equal(readFileSync(join(home, "mods", "editor-changes", "list", "main.js"), "utf8"), "built list/main.js");
  assert.equal(readFileSync(join(home, "mods", "editor-changes", "list", "sections", "commits.js"), "utf8"), "built list/sections/commits.js");
  assert.equal(readFileSync(join(home, "mods", "editor-changes", "vendor", "vscode-scm-history.js"), "utf8"), "built vendor/vscode-scm-history.js");
  assert.equal(readFileSync(join(home, "mods", "editor-diff", "changes", "pane.js"), "utf8"), "built changes/pane.js");
  assert.ok(existsSync(join(home, "mods", "editor-changes", "mod.json")));
  assert.ok(existsSync(join(home, "mods", "editor-diff", "mod.json")));
  assert.equal(readFileSync(join(home, "mods", "editor-search", "search", "main.js"), "utf8"), "built search/main.js");
  assert.equal(readFileSync(join(home, "mods", "editor-search", "kernel", "diff-pane.js"), "utf8"), "built kernel/diff-pane.js");
  assert.ok(existsSync(join(home, "mods", "editor-search", "mod.json")));
  assert.equal(readFileSync(join(home, "mods", "chat", "chat", "main.js"), "utf8"), "built chat/chat/main.js");
  assert.equal(readFileSync(join(home, "mods", "chat", "look", "palette.js"), "utf8"), "built chat/look/palette.js");
  assert.equal(readFileSync(join(home, "mods", "chat-view", "chat-view", "state.js"), "utf8"), "built chat-view/chat-view/state.js");
  assert.ok(existsSync(join(home, "mods", "chat", "message-square.svg")));
  assert.ok(existsSync(join(home, "mods", "chat-view", "bot.svg")));
  assert.ok(existsSync(join(home, "mods", "chat", "mod.json")));
  assert.ok(existsSync(join(home, "mods", "chat-view", "mod.json")));
  assert.equal(readFileSync(join(home, "mods", "usage", "usage", "main.js"), "utf8"), "built usage/usage/main.js");
  assert.equal(readFileSync(join(home, "mods", "usage", "port", "snapshot.js"), "utf8"), "built usage/port/snapshot.js");
  assert.equal(readFileSync(join(home, "mods", "usage", "reader", "read.js"), "utf8"), "built usage/reader/read.js");
  assert.ok(existsSync(join(home, "mods", "usage", "mod.json")));
});

test("the installed layout puts the chat button and the usage block, which takes no room, right of the tabs and a main stack of the terminals and the chat view", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  const bar = nodeById(installedLayout(home), "tab-bar");
  assert.equal(bar.type, "row");
  assert.deepEqual(bar.size, { px: 42 });
  assert.deepEqual(bar.children.map(child => [child.id, child.content.mod, child.size]), [
    ["tabs", "tabs", { weight: 1 }],
    ["chat-button", "chat", { px: 42 }],
    ["usage", "usage", { px: 0 }],
  ]);
  assert.equal(bar.children[0].window_drag, true);
  const stack = nodeById(installedLayout(home), "main-stack");
  assert.equal(stack.type, "stack");
  assert.equal(stack.active, "main");
  assert.deepEqual(stack.children.map(child => [child.id, child.content.mod, child.content.tab]), [
    ["main", undefined, "active"],
    ["chat", "chat-view", undefined],
  ]);
});

test("the installed layout swaps only the Files, Changes and Search mods to editor-files, editor-changes and editor-search", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  const diff = lineDiff(repoLayout, installedLayout(home));
  assert.deepEqual(diff.map(([from, to]) => [from.trim(), to.trim()]), [
    ['"mod": "files"', '"mod": "editor-files"'],
    ['"mod": "changes"', '"mod": "editor-changes"'],
    ['"mod": "search"', '"mod": "editor-search"'],
  ]);
  assert.deepEqual(sidebarViews(installedLayout(home)), [["sidebar-spaces", undefined], ["files", "editor-files"], ["changes", "editor-changes"], ["search", "editor-search"]]);
  assert.match(run.stdout, /editor-files/);
  assert.match(run.stdout, /editor-changes/);
  assert.match(run.stdout, /editor-search/);
  assert.match(installedLayout(home), /"id": "files"/);
  assert.match(installedLayout(home), /"active": "sidebar-spaces"/);
});

function makeAutoTabs(home) {
  const dir = join(home, "mods", "auto-tabs");
  mkdirSync(join(dir, "lib"), { recursive: true });
  writeFileSync(join(dir, "main.js"), "export {};\n");
  writeFileSync(join(dir, "lib", "x.js"), "x");
  writeFileSync(join(dir, ".installed-from"), "herdr-auto-tabs");
  return dir;
}

function snapshot(dir) {
  return tree(dir).map(f => [f, readFileSync(join(dir, f), "utf8")]);
}

const tabsDiff = home => lineDiff(shippedLayout, installedLayout(home)).map(([from, to]) => [from.trim(), to.trim()]);
const tabsSwap = ['"mod": "tabs"', '"mod": "auto-tabs"'];

test("the tab bar uses auto-tabs when the app home has a mods/auto-tabs folder and nothing else in the layout changes", () => {
  const home = freshHome();
  const stub = stubRepo();
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  const defaultLayout = installedLayout(home);
  const folder = makeAutoTabs(home);
  const before = snapshot(folder);
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(lineDiff(defaultLayout, installedLayout(home)).map(([from, to]) => [from.trim(), to.trim()]), [tabsSwap]);
  assert.match(run.stdout, /Tabs mod: auto-tabs/);
  assert.deepEqual(snapshot(folder), before);
});

test("the tab bar uses auto-tabs with --without editor and the sidebar's Files and Changes views keep the shipped mods", () => {
  const home = freshHome();
  const folder = makeAutoTabs(home);
  const before = snapshot(folder);
  const run = install(home, { args: ["--without", "editor"], installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(tabsDiff(home), [tabsSwap]);
  assert.match(run.stdout, /Tabs mod: auto-tabs/);
  assert.deepEqual(snapshot(folder), before);
});

test("the tab bar keeps the shipped tabs mod when the app home has no mods/auto-tabs, with and without the editor", () => {
  for (const args of [[], ["--without", "editor"]]) {
    const home = freshHome();
    const run = install(home, { args, installScript: stubRepo().script });
    assert.equal(run.status, 0, run.stderr);
    assert.ok(!installedLayout(home).includes("auto-tabs"));
    assert.match(installedLayout(home), /"mod": "tabs"/);
    assert.match(run.stdout, /Tabs mod: tabs/);
  }
});

test("the tab bar uses auto-tabs when mods/auto-tabs is a link to a folder outside the app home", () => {
  const home = freshHome();
  const outside = makeAutoTabs(scratchDir("install-outside-"));
  mkdirSync(join(home, "mods"));
  symlinkSync(outside, join(home, "mods", "auto-tabs"));
  const before = snapshot(outside);
  const run = install(home, { args: ["--without", "editor"], installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(tabsDiff(home), [tabsSwap]);
  assert.deepEqual(snapshot(outside), before);
});

test("the tab bar keeps the shipped tabs mod when mods/auto-tabs is a regular file", () => {
  const home = freshHome();
  mkdirSync(join(home, "mods"));
  writeFileSync(join(home, "mods", "auto-tabs"), "not a folder");
  const run = install(home, { args: ["--without", "editor"], installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(tabsDiff(home), []);
  assert.equal(readFileSync(join(home, "mods", "auto-tabs"), "utf8"), "not a folder");
});

test("the tab bar goes back to the shipped tabs mod on a rerun after the auto-tabs folder is removed", () => {
  const home = freshHome();
  const stub = stubRepo();
  const folder = makeAutoTabs(home);
  assert.equal(install(home, { args: ["--without", "editor"], installScript: stub.script }).status, 0);
  assert.match(installedLayout(home), /"mod": "auto-tabs"/);
  rmSync(folder, { recursive: true });
  const run = install(home, { args: ["--without", "editor"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(tabsDiff(home), []);
  assert.match(run.stdout, /Tabs mod: tabs/);
});

test("a source layout naming the Tabs mod twice is refused before anything is written", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo({ layoutText: repoLayout + '"mod": "tabs"\n' }).script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /"mod": "tabs" exactly once/);
  assertNothingWritten(home);
});

test("a source layout without the Tabs mod is refused before anything is written", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo({ layoutText: repoLayout.replace('"mod": "tabs"', '"mod": "other"') }).script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /"mod": "tabs" exactly once/);
  assertNothingWritten(home);
});

test("a source layout without exactly one Tabs mod leaves a home holding only an auto-tabs folder unchanged", () => {
  for (const layoutText of [repoLayout + '"mod": "tabs"\n', repoLayout.replace('"mod": "tabs"', '"mod": "other"')]) {
    const home = freshHome();
    makeAutoTabs(home);
    const before = snapshot(home);
    const run = install(home, { installScript: stubRepo({ layoutText }).script });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /"mod": "tabs" exactly once/);
    assert.deepEqual(snapshot(home), before);
  }
});

test("rerunning updates a copy in place and removes a file gone from the source", () => {
  const home = freshHome();
  const stub = stubRepo();
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  const first = installedLayout(home);
  writeFileSync(join(stub.copy, "mods", "workspaces", "extra.js"), "x");
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  assert.ok(existsSync(join(home, "mods", "workspaces", "extra.js")));
  rmSync(join(stub.copy, "mods", "workspaces", "extra.js"));
  rmSync(join(stub.plugin, "mods", "editor-files", "icons", "a.svg"));
  writeFileSync(join(stub.plugin, "mods", "editor-files", "main.js"), "changed");
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(!existsSync(join(home, "mods", "workspaces", "extra.js")));
  assert.ok(!existsSync(join(home, "mods", "editor-files", "icons", "a.svg")));
  assert.equal(readFileSync(join(home, "mods", "editor-files", "main.js"), "utf8"), "changed");
  assert.equal(installedLayout(home), first);
});

test("the workspaces mod is copied without test files", () => {
  const home = freshHome();
  install(home, { args: ["--without", "editor"], installScript: stubRepo().script });
  const mod = join(home, "mods", "workspaces");
  assert.ok(existsSync(join(mod, "main.js")));
  assert.ok(!existsSync(join(mod, "lib.test.js")));
});

test("without editor installs only the workspaces, chat and usage mods and the layout on the shipped Files and Changes mods with no search block, building no editor", () => {
  const home = freshHome();
  const stub = stubRepo();
  const run = install(home, { args: ["--without", "editor"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(readdirSync(join(home, "mods")), ["chat", "chat-view", "usage", "workspaces"]);
  assert.equal(readFileSync(join(home, "mods", "workspaces", ".installed-from"), "utf8"), "herdr-workspaces");
  assert.equal(installedLayout(home), shippedLayout);
  assert.deepEqual(sidebarViews(installedLayout(home)), [["sidebar-spaces", undefined], ["files", "files"], ["changes", "changes"]]);
  assert.ok(!installedLayout(home).includes("search"));
  assert.ok(!existsSync(join(stub.plugin, "build-ran")));
});

test("a rerun over its own copy keeps every marker as the project name", () => {
  const home = freshHome();
  const stub = stubRepo();
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  for (const mod of ["workspaces", "chat", "chat-view", "usage", "editor", "editor-files", "editor-changes", "editor-diff", "editor-search"]) {
    assert.equal(readFileSync(join(home, "mods", mod, ".installed-from"), "utf8"), "herdr-workspaces");
  }
});

test("without editor leaves the editor, editor-files, editor-changes, editor-diff and editor-search copies of an earlier full install on disk and puts the layout back on files and changes with no search block", () => {
  const home = freshHome();
  const stub = stubRepo();
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  rmSync(join(stub.plugin, "build-ran"));
  writeFileSync(join(stub.plugin, "mods", "editor", "main.js"), "changed after the first install");
  const run = install(home, { args: ["--without", "editor"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(readdirSync(join(home, "mods")).sort(), ["chat", "chat-view", "editor", "editor-changes", "editor-diff", "editor-files", "editor-search", "usage", "workspaces"]);
  assert.equal(readFileSync(join(home, "mods", "editor", "main.js"), "utf8"), "export { default } from './editor/main.js';");
  assert.ok(existsSync(join(home, "mods", "editor-files", "files", "main.js")));
  assert.ok(existsSync(join(home, "mods", "editor-changes", "list", "main.js")));
  assert.ok(existsSync(join(home, "mods", "editor-diff", "changes", "pane.js")));
  assert.ok(existsSync(join(home, "mods", "editor-search", "search", "main.js")));
  assert.equal(installedLayout(home), shippedLayout);
  assert.ok(!existsSync(join(stub.plugin, "build-ran")));
});

test("a foreign layout file makes the script refuse and write nothing", () => {
  const home = freshHome();
  mkdirSync(join(home, "layouts"), { recursive: true });
  writeFileSync(join(home, "layouts", "workspaces.json"), "foreign");
  const run = install(home, { installScript: stubRepo().script });
  assert.equal(run.status, 1);
  assert.equal(readFileSync(join(home, "layouts", "workspaces.json"), "utf8"), "foreign");
  assert.deepEqual(readdirSync(home), ["layouts"]);
  assert.deepEqual(readdirSync(join(home, "layouts")), ["workspaces.json"]);
});

test("a fresh home lists the layout as Workspaces.json only", () => {
  const home = freshHome();
  assert.equal(install(home, { installScript: stubRepo().script }).status, 0);
  assert.deepEqual(readdirSync(join(home, "layouts")), ["Workspaces.json"]);
});

test("an earlier workspaces.json made by this script is replaced by Workspaces.json", () => {
  const home = freshHome();
  const stub = stubRepo();
  mkdirSync(join(home, "mods", "workspaces"), { recursive: true });
  writeFileSync(join(home, "mods", "workspaces", ".installed-from"), stub.copy);
  mkdirSync(join(home, "layouts"));
  writeFileSync(join(home, "layouts", "workspaces.json"), "earlier content");
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(readdirSync(join(home, "layouts")), ["Workspaces.json"]);
  assert.equal(installedLayout(home).includes("earlier content"), false);
  assert.match(installedLayout(home), /"mod": "editor-files"/);
});

test("a second install writes Workspaces.json in place: same inode, new content", () => {
  const home = freshHome();
  const stub = stubRepo();
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  const file = join(home, "layouts", "Workspaces.json");
  const inode = statSync(file).ino;
  writeFileSync(join(stub.copy, "layouts", "Workspaces.json"), repoLayout + "\n");
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(readdirSync(join(home, "layouts")), ["Workspaces.json"]);
  assert.equal(statSync(file).ino, inode);
  assert.equal(installedLayout(home), withEditorMods(repoLayout + "\n"));
});

test("a Workspaces.json symlink into this repository is replaced by a plain file", () => {
  const home = freshHome();
  const stub = stubRepo();
  mkdirSync(join(home, "layouts"));
  const file = join(home, "layouts", "Workspaces.json");
  symlinkSync(join(stub.copy, "layouts", "Workspaces.json"), file);
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(readdirSync(join(home, "layouts")), ["Workspaces.json"]);
  assert.equal(lstatSync(file).isSymbolicLink(), false);
  assert.match(installedLayout(home), /"mod": "editor-files"/);
  assert.equal(readFileSync(join(stub.copy, "layouts", "Workspaces.json"), "utf8"), repoLayout);
});

test("a Workspaces.json symlink pointing elsewhere makes the script refuse and write nothing", () => {
  const home = freshHome();
  const elsewhere = scratchDir("install-elsewhere-");
  mkdirSync(join(home, "layouts"));
  symlinkSync(join(elsewhere, "target.json"), join(home, "layouts", "Workspaces.json"));
  const run = install(home, { installScript: stubRepo().script });
  assert.equal(run.status, 1);
  assert.deepEqual(readdirSync(home), ["layouts"]);
  assert.deepEqual(readdirSync(join(home, "layouts")), ["Workspaces.json"]);
  assert.equal(existsSync(join(elsewhere, "target.json")), false);
});

test("installing twice leaves one Workspaces.json with the same content", () => {
  const home = freshHome();
  const stub = stubRepo();
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  const first = installedLayout(home);
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  assert.deepEqual(readdirSync(join(home, "layouts")), ["Workspaces.json"]);
  assert.equal(installedLayout(home), first);
});

test("a source layout naming the Files mod twice is refused before anything is written", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo({ layoutText: repoLayout + '"mod": "files"\n' }).script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /exactly once/);
  assertNothingWritten(home);
});

test("a source layout without the Files mod is refused before anything is written", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo({ layoutText: repoLayout.replace('"mod": "files"', '"mod": "other"') }).script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /exactly once/);
  assertNothingWritten(home);
});

test("a source layout naming the Changes mod twice is refused before anything is written", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo({ layoutText: repoLayout + '"mod": "changes"\n' }).script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /"mod": "changes" exactly once/);
  assertNothingWritten(home);
});

test("a source layout without the Changes mod is refused before anything is written", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo({ layoutText: repoLayout.replace('"mod": "changes"', '"mod": "other"') }).script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /"mod": "changes" exactly once/);
  assertNothingWritten(home);
});

test("a source layout naming the Search mod twice is refused before anything is written", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo({ layoutText: repoLayout + '"mod": "search"\n' }).script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /"mod": "search" exactly once/);
  assertNothingWritten(home);
});

test("a source layout without the Search mod is refused before anything is written", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo({ layoutText: repoLayout.replace('"mod": "search"', '"mod": "other"') }).script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /"mod": "search" exactly once/);
  assertNothingWritten(home);
});

test("without editor the installed layout is valid JSON that differs from the source only by the removed search block", () => {
  const home = freshHome();
  const run = install(home, { args: ["--without", "editor"], installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(installedLayout(home)), JSON.parse(shippedLayout));
  assert.deepEqual(sidebarViews(repoLayout).map(([id]) => id).filter(id => id !== "search"), sidebarViews(installedLayout(home)).map(([id]) => id));
  assert.equal(repoLayout.split("\n").length - installedLayout(home).split("\n").length, 7);
});

for (const mod of [...chatMods, "usage"]) {
  const anchor = `"mod": "${mod}"`;

  test(`a source layout naming the ${mod} mod twice is refused before anything is written`, () => {
    const home = freshHome();
    const run = install(home, { installScript: stubRepo({ layoutText: repoLayout + `${anchor}\n` }).script });
    assert.equal(run.status, 1);
    assert.match(run.stderr, new RegExp(`${anchor} exactly once`));
    assertNothingWritten(home);
  });

  test(`a source layout without the ${mod} mod is refused before anything is written`, () => {
    const home = freshHome();
    const run = install(home, { installScript: stubRepo({ layoutText: repoLayout.replace(anchor, '"mod": "other"') }).script });
    assert.equal(run.status, 1);
    assert.match(run.stderr, new RegExp(`${anchor} exactly once`));
    assertNothingWritten(home);
  });
}

test("without chat builds nothing of the chat, copies no chat mod and writes a valid layout with neither chat block", () => {
  const home = freshHome();
  const stub = stubRepo();
  const run = install(home, { args: ["--without", "chat"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(!existsSync(join(stub.chat, "build-ran")));
  assert.ok(existsSync(join(stub.plugin, "build-ran")));
  assert.deepEqual(readdirSync(join(home, "mods")).sort(), ["editor", "editor-changes", "editor-diff", "editor-files", "editor-search", "usage", "workspaces"]);
  assert.equal(installedLayout(home), withEditorMods(withoutMods(repoLayout, chatMods)));
  assert.equal(nodeById(installedLayout(home), "chat-button"), undefined);
  assert.equal(nodeById(installedLayout(home), "chat"), undefined);
  assert.deepEqual(nodeById(installedLayout(home), "tab-bar").children.map(child => child.id), ["tabs", "usage"]);
  assert.deepEqual(nodeById(installedLayout(home), "main-stack").children.map(child => child.id), ["main"]);
});

test("without editor and without chat together install only the workspaces and usage mods on the shipped layout with neither the search nor the chat blocks", () => {
  const home = freshHome();
  const stub = stubRepo();
  const run = install(home, { args: ["--without", "editor", "--without", "chat"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(readdirSync(join(home, "mods")), ["usage", "workspaces"]);
  assert.equal(installedLayout(home), withoutMods(shippedLayout, chatMods));
  assert.ok(!existsSync(join(stub.plugin, "build-ran")));
  assert.ok(!existsSync(join(stub.chat, "build-ran")));
});

test("without chat leaves the chat copies of an earlier full install on disk and puts the layout back without the chat blocks", () => {
  const home = freshHome();
  const stub = stubRepo();
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  rmSync(join(stub.chat, "build-ran"));
  const run = install(home, { args: ["--without", "chat"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(readFileSync(join(home, "mods", "chat", "chat", "main.js"), "utf8"), "built chat/chat/main.js");
  assert.equal(readFileSync(join(home, "mods", "chat-view", "chat-view", "state.js"), "utf8"), "built chat-view/chat-view/state.js");
  assert.equal(installedLayout(home), withEditorMods(withoutMods(repoLayout, chatMods)));
  assert.ok(!existsSync(join(stub.chat, "build-ran")));
});

test("a plugin named twice is accepted and an unknown plugin after a known one is refused with status 2 naming it", () => {
  const home = freshHome();
  assert.equal(install(home, { args: ["--without", "chat", "--without", "chat"], installScript: stubRepo().script }).status, 0);
  const other = freshHome();
  const run = install(other, { args: ["--without", "chat", "--without", "other"], installScript: stubRepo().script });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /unknown plugin: other/);
  assertNothingWritten(other);
});

test("a plugin build that fails in the chat stops the install before any copy", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeFileSync(join(stub.chat, "build.mjs"), "process.exit(1);\n");
  const run = install(home, { installScript: stub.script });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /chat plugin build failed/);
  assertNothingWritten(home);
});

test("without usage builds nothing of the usage plugin, copies no usage mod and writes a valid layout without its block", () => {
  const home = freshHome();
  const stub = stubRepo();
  const run = install(home, { args: ["--without", "usage"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(!existsSync(join(stub.usage, "build-ran")));
  assert.ok(existsSync(join(stub.chat, "build-ran")));
  assert.deepEqual(readdirSync(join(home, "mods")).sort(), ["chat", "chat-view", "editor", "editor-changes", "editor-diff", "editor-files", "editor-search", "workspaces"]);
  assert.equal(installedLayout(home), withEditorMods(withoutMods(repoLayout, ["usage"])));
  assert.equal(nodeById(installedLayout(home), "usage"), undefined);
  assert.deepEqual(nodeById(installedLayout(home), "tab-bar").children.map(child => child.id), ["tabs", "chat-button"]);
});

test("without chat and without usage together leave the tab bar with only the tabs, in a valid layout", () => {
  const home = freshHome();
  const stub = stubRepo();
  const run = install(home, { args: ["--without", "chat", "--without", "usage"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(readdirSync(join(home, "mods")).sort(), ["editor", "editor-changes", "editor-diff", "editor-files", "editor-search", "workspaces"]);
  assert.equal(installedLayout(home), withEditorMods(withoutMods(repoLayout, [...chatMods, "usage"])));
  assert.deepEqual(nodeById(installedLayout(home), "tab-bar").children.map(child => child.id), ["tabs"]);
});

test("without usage leaves the usage copy of an earlier full install on disk and puts the layout back without its block", () => {
  const home = freshHome();
  const stub = stubRepo();
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  rmSync(join(stub.usage, "build-ran"));
  const run = install(home, { args: ["--without", "usage"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(readFileSync(join(home, "mods", "usage", "usage", "main.js"), "utf8"), "built usage/usage/main.js");
  assert.equal(installedLayout(home), withEditorMods(withoutMods(repoLayout, ["usage"])));
  assert.ok(!existsSync(join(stub.usage, "build-ran")));
});

test("a plugin build that fails in the usage plugin stops the install before any copy", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeFileSync(join(stub.usage, "build.mjs"), "process.exit(1);\n");
  const run = install(home, { installScript: stub.script });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /usage plugin build failed/);
  assertNothingWritten(home);
});

test("a missing source layout is refused before anything is written", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo({ layoutText: null }).script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /exactly once/);
  assertNothingWritten(home);
});

test("an unknown plugin name is refused with a message and nothing is written", () => {
  const home = freshHome();
  const stub = stubRepo();
  const run = install(home, { args: ["--without", "nope"], installScript: stub.script });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /nope/);
  assertNothingWritten(home);
  assert.ok(!existsSync(join(stub.plugin, "build-ran")));
});

test("--without with no value is refused and nothing is written", () => {
  const home = freshHome();
  const run = spawnSync("sh", [stubRepo().script, home, "--without"], { encoding: "utf8" });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /--without/);
  assertNothingWritten(home);
});

test("no app home, two app homes and an app home that is not a folder are refused", () => {
  const stub = stubRepo();
  const home = freshHome();
  const other = freshHome();
  const file = join(home, "plain");
  writeFileSync(file, "x");
  for (const args of [[], [home, other], [file], [join(home, "missing")]]) {
    const run = spawnSync("sh", [stub.script, ...args], { encoding: "utf8" });
    assert.notEqual(run.status, 0, args.join(" "));
    assert.match(run.stderr, /usage/);
  }
  assert.deepEqual(readdirSync(home), ["plain"]);
  assertNothingWritten(other);
});

for (const mod of ["chat", "chat-view", "usage", "editor", "editor-files", "editor-changes", "editor-diff", "editor-search"]) {
  test(`a ${mod} link pointing outside the repository is refused and nothing is written`, () => {
    const home = freshHome();
    const elsewhere = scratchDir("install-elsewhere-");
    mkdirSync(join(home, "mods"));
    symlinkSync(elsewhere, join(home, "mods", mod));
    const run = install(home, { installScript: stubRepo().script });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /refusing/);
    assert.equal(lstatSync(join(home, "mods", mod)).isSymbolicLink(), true);
    assert.deepEqual(readdirSync(elsewhere), []);
    assert.deepEqual(readdirSync(join(home, "mods")), [mod]);
    assert.ok(!existsSync(join(home, "layouts")));
  });

  for (const [label, marker] of replaceableMarkers) {
    test(`a ${mod} folder whose marker holds ${label} is replaced and re-marked`, () => {
      const home = freshHome();
      const stub = stubRepo();
      mkdirSync(join(home, "mods", mod), { recursive: true });
      writeFileSync(join(home, "mods", mod, ".installed-from"), marker(stub));
      writeFileSync(join(home, "mods", mod, "stale.js"), "stale");
      writeFileSync(join(home, "mods", mod, "main.js"), "old");
      const run = install(home, { installScript: stub.script });
      assert.equal(run.status, 0, run.stderr);
      assert.equal(readFileSync(join(home, "mods", mod, ".installed-from"), "utf8"), "herdr-workspaces");
      assert.ok(!existsSync(join(home, "mods", mod, "stale.js")));
      assert.notEqual(readFileSync(join(home, "mods", mod, "main.js"), "utf8"), "old");
    });
  }

  for (const [label, marker] of foreignMarkers) {
    test(`a ${mod} folder whose marker holds ${label} is refused and nothing is written`, () => {
      const home = freshHome();
      mkdirSync(join(home, "mods", mod), { recursive: true });
      marker(join(home, "mods", mod, ".installed-from"));
      const before = tree(home);
      const run = install(home, { installScript: stubRepo().script });
      assert.notEqual(run.status, 0);
      assert.match(run.stderr, /refusing/);
      assert.deepEqual(tree(home), before);
      assert.ok(!existsSync(join(home, "layouts")));
    });
  }

  test(`a ${mod} folder whose marker is a link is refused and not written through`, () => {
    const home = freshHome();
    const stub = stubRepo();
    const outside = join(scratchDir("install-outside-"), "marker");
    writeFileSync(outside, stub.plugin);
    mkdirSync(join(home, "mods", mod), { recursive: true });
    symlinkSync(outside, join(home, "mods", mod, ".installed-from"));
    const run = install(home, { installScript: stub.script });
    assert.notEqual(run.status, 0);
    assert.equal(readFileSync(outside, "utf8"), stub.plugin);
    assert.deepEqual(readdirSync(join(home, "mods")), [mod]);
    assert.ok(!existsSync(join(home, "layouts")));
  });
}

for (const [label, marker] of replaceableMarkers) {
  test(`a workspaces copy whose marker holds ${label} is replaced, with the layout files beside it`, () => {
    const home = freshHome();
    const stub = stubRepo();
    mkdirSync(join(home, "mods", "workspaces"), { recursive: true });
    mkdirSync(join(home, "layouts"));
    writeFileSync(join(home, "mods", "workspaces", ".installed-from"), marker(stub));
    writeFileSync(join(home, "mods", "workspaces", "stale.js"), "stale");
    writeFileSync(join(home, "layouts", "Workspaces.json"), "earlier content");
    writeFileSync(join(home, "layouts", "workspaces.json"), "earlier lower-case content");
    const run = install(home, { args: ["--without", "editor"], installScript: stub.script });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(readFileSync(join(home, "mods", "workspaces", ".installed-from"), "utf8"), "herdr-workspaces");
    assert.ok(!existsSync(join(home, "mods", "workspaces", "stale.js")));
    assert.deepEqual(readdirSync(join(home, "layouts")), ["Workspaces.json"]);
    assert.equal(installedLayout(home), shippedLayout);
  });
}

for (const [label, marker] of foreignMarkers.filter(([name]) => !name.startsWith("a link"))) {
  test(`a workspaces folder whose marker holds ${label} is refused with its layout file and nothing is written`, () => {
    const home = freshHome();
    mkdirSync(join(home, "mods", "workspaces"), { recursive: true });
    mkdirSync(join(home, "layouts"));
    marker(join(home, "mods", "workspaces", ".installed-from"));
    writeFileSync(join(home, "layouts", "Workspaces.json"), "kept");
    const before = tree(home);
    const run = install(home, { args: ["--without", "editor"], installScript: stubRepo().script });
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /refusing/);
    assert.deepEqual(tree(home), before);
    assert.equal(readFileSync(join(home, "layouts", "Workspaces.json"), "utf8"), "kept");
  });
}

test("an install from a second checkout replaces the copy made from the first and its files win", () => {
  const home = freshHome();
  const first = stubRepo();
  const second = stubRepo();
  writeFileSync(join(first.copy, "mods", "workspaces", "only-first.js"), "x");
  writeFileSync(join(second.copy, "mods", "workspaces", "main.js"), "from second");
  writeFileSync(join(second.plugin, "mods", "editor-files", "main.js"), "from second");
  writeFileSync(join(second.plugin, "mods", "editor-changes", "main.js"), "from second");
  assert.equal(install(home, { installScript: first.script }).status, 0);
  const run = install(home, { installScript: second.script });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(!existsSync(join(home, "mods", "workspaces", "only-first.js")));
  assert.equal(readFileSync(join(home, "mods", "workspaces", "main.js"), "utf8"), "from second");
  assert.equal(readFileSync(join(home, "mods", "editor-files", "main.js"), "utf8"), "from second");
  assert.equal(readFileSync(join(home, "mods", "editor-changes", "main.js"), "utf8"), "from second");
  for (const mod of ["workspaces", "chat", "chat-view", "usage", "editor", "editor-files", "editor-changes", "editor-diff", "editor-search"]) {
    assert.equal(readFileSync(join(home, "mods", mod, ".installed-from"), "utf8"), "herdr-workspaces");
  }
});

test("a plugin build that fails stops the install before any copy", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo({ build: "exit 1" }).script });
  assert.notEqual(run.status, 0);
  assertNothingWritten(home);
});

test("a copy without the editor sources installs the editor's built output and runs no build", () => {
  const home = freshHome();
  const stub = stubRepo({ sources: false });
  for (const cwd of [stub.plugin, stub.chat, stub.usage]) {
    assert.equal(spawnSync("node", ["build.mjs"], { cwd }).status, 0);
    rmSync(join(cwd, "build-ran"));
  }
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(!existsSync(join(stub.plugin, "build-ran")));
  assert.ok(!existsSync(join(stub.chat, "build-ran")));
  assert.equal(readFileSync(join(home, "mods", "chat", "chat", "main.js"), "utf8"), "built chat/chat/main.js");
  assert.ok(!existsSync(join(stub.usage, "build-ran")));
  assert.equal(readFileSync(join(home, "mods", "usage", "usage", "main.js"), "utf8"), "built usage/usage/main.js");
  assert.equal(readFileSync(join(home, "mods", "editor", "editor", "main.js"), "utf8"), "built editor/main.js");
  assert.ok(existsSync(join(home, "mods", "editor", "kernel", "machines.js")));
  assert.ok(existsSync(join(home, "mods", "editor", "kernel", "unsaved.js")));
  assert.equal(readFileSync(join(home, "mods", "editor", "kernel", "machines.js"), "utf8"), "built kernel/machines.js");
  assert.equal(readFileSync(join(home, "mods", "editor", "kernel", "unsaved.js"), "utf8"), "built kernel/unsaved.js");
  assert.equal(readFileSync(join(home, "mods", "editor-diff", "changes", "pane.js"), "utf8"), "built changes/pane.js");
  assert.match(installedLayout(home), /"mod": "editor-files"/);
});

test("a copy without the editor sources or its built output is refused before any copy", () => {
  const home = freshHome();
  const stub = stubRepo({ sources: false });
  const run = install(home, { installScript: stub.script });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /build output .* is missing/);
  assert.ok(!existsSync(join(stub.plugin, "build-ran")));
  assertNothingWritten(home);
});

// The real build reads Herdr's type files from the app home, which a machine without Herdr, such as a CI runner, lacks.
const appHome = process.env.HERDR_APP_HOME || join(homedir(), ".config", "herdr-app");
const herdrTypes = ["herdr.d.ts", "gpui-kit.d.ts"].every(name => existsSync(join(appHome, name)));

test("the real repository installs every mod with its built output", { skip: !herdrTypes && "needs Herdr's type files in the app home" }, () => {
  const home = freshHome();
  const run = install(home);
  assert.equal(run.status, 0, run.stderr);
  const mods = join(home, "mods");
  assert.deepEqual(readdirSync(mods).sort(), ["chat", "chat-view", "editor", "editor-changes", "editor-diff", "editor-files", "editor-search", "usage", "workspaces"]);
  for (const path of ["chat/chat/main.js", "chat/look/palette.js", "chat/message-square.svg", "chat/LICENSE-lucide.txt", "chat-view/chat-view/main.js", "chat-view/chat-view/state.js", "chat-view/bot.svg", "chat-view/square-terminal.svg", "chat-view/LICENSE-lucide.txt", "editor/editor/main.js", "editor/format/index.js", "editor/kernel/machines.js", "editor/kernel/unsaved.js", "editor-files/files/main.js", "editor-files/icons", "editor-changes/list/main.js", "editor-changes/list/sections/commits.js", "editor-changes/vendor/vscode-scm-history.js", "editor-changes/kernel/git.js", "editor-diff/changes/pane.js", "editor-search/search/main.js", "editor-search/kernel/diff-pane.js", "usage/usage/main.js", "usage/port/snapshot.js", "usage/reader/read.js", "workspaces/main.js"]) {
    assert.ok(existsSync(join(mods, path)), path);
  }
  assert.match(installedLayout(home), /"mod": "editor-files"/);
});
