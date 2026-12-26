import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..", "..");
const script = join(repo, "bin", "install");
const repoLayout = readFileSync(join(repo, "layouts", "Workspaces.json"), "utf8");
const scratch = [];

// The layout without any block named "search", written the way the file is (two-space JSON and a final newline).
function withoutSearch(text) {
  const prune = (node) => {
    if (Array.isArray(node)) return node.filter((child) => child?.id !== "search").map(prune);
    if (node !== null && typeof node === "object")
      return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, prune(value)]));
    return node;
  };
  return `${JSON.stringify(prune(JSON.parse(text)), null, 2)}\n`;
}
const shippedLayout = withoutSearch(repoLayout);

const agentMods = ["chat", "chat-view", "usage", "pane-header", "tab-bar"];
// The agents plugin's mods that the layout names in a block of its own; the chat-view block is the hidden host copy, and the panes are split off at run time.
const agentBlocks = ["chat", "chat-view", "usage"];

// The layout text as an install with the agents plugin writes it: the tab bar and the panes' header on the plugin's clones
// of Herdr's, which show an agent shown as a chat as itself and add the chat button.
const withAgentsMods = (text) =>
  text.replace('"mod": "tabs"', '"mod": "tab-bar"').replace('"mod": "pane"', '"mod": "pane-header"');

// The pane header mod the layout's main area names.
const headerMod = (text) => nodeById(text, "main").content.pane.header.content.mod;

// The layout without the blocks whose content names one of the mods, written the way the file is.
function withoutMods(text, mods) {
  const prune = (node) => {
    if (Array.isArray(node)) return node.filter((child) => !mods.includes(child?.content?.mod)).map(prune);
    if (node !== null && typeof node === "object")
      return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, prune(value)]));
    return node;
  };
  return `${JSON.stringify(prune(JSON.parse(text)), null, 2)}\n`;
}

// The Settings > Look options of the layout that only the agents plugin's mods read.
const agentOptions = ["conversation_look", "chat_width", "subagents_view", "tool_calls", "enter_while_working"];

// The layout as an install without the agents plugin writes it: no block of its mods, none of its options, and no
// options object left empty.
function withoutAgents(text) {
  const layout = JSON.parse(withoutMods(text, agentMods));
  const options = Object.fromEntries(
    Object.entries(layout.options ?? {}).filter(([key]) => !agentOptions.includes(key)),
  );
  const { options: _dropped, ...rest } = layout;
  const pruned = Object.keys(options).length === 0 ? rest : { ...layout, options };
  return `${JSON.stringify(pruned, null, 2)}\n`;
}

// The layout text as a full install writes it: the sidebar's Files, Changes and Search blocks on the editor's mods.
const withEditorMods = (text) =>
  text
    .replace('"mod": "files"', '"mod": "editor-files"')
    .replace('"mod": "changes"', '"mod": "editor-changes"')
    .replace('"mod": "search"', '"mod": "editor-search"');

// The node with the id, anywhere in the layout.
function nodeById(text, id) {
  const find = (node) => {
    if (Array.isArray(node)) return node.map(find).find(Boolean);
    if (node === null || typeof node !== "object") return undefined;
    return node.id === id ? node : Object.values(node).map(find).find(Boolean);
  };
  return find(JSON.parse(text));
}

// The ids and mods of the children of the sidebar's views stack.
function sidebarViews(text) {
  const find = (node) => {
    if (Array.isArray(node)) return node.map(find).find(Boolean);
    if (node === null || typeof node !== "object") return undefined;
    return node.id === "sidebar-views" ? node : Object.values(node).map(find).find(Boolean);
  };
  return find(JSON.parse(text)).children.map((child) => [child.id, child.content?.mod]);
}

function scratchDir(prefix) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  scratch.push(dir);
  return dir;
}

const freshHome = () => scratchDir("install-test-");

function install(home, { args = [], installScript = script, env = {} } = {}) {
  return spawnSync("sh", [installScript, ...args, home], { encoding: "utf8", env: { ...process.env, ...env } });
}

// The stub builds run the real assembly of the plugin's tracked mod files into the repository's build folder, which
// empties each mod's folder first, and then write each mod's bundle as the folder's main.js, as the plugin's own build
// does.
const buildScript = `
import { mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
if (process.env.STUB_BUILD_FAILS) process.exit(1);
writeFileSync("build-ran", "yes");
const out = "../../../build/editor/mods/";
execFileSync("sh", ["../../../bin/plugin/assemble", ".", "editor", "editor-files icons", "editor-changes", "editor-diff", "editor-search"]);
for (const f of ["editor/main.js", "editor-files/main.js", "editor-changes/main.js", "editor-diff/main.js", "editor-search/main.js"]) {
  mkdirSync(out + f.split("/").slice(0, -1).join("/"), { recursive: true });
  writeFileSync(out + f, "built " + f);
}
`;

// The workspaces plugin's stub bundles nothing: it assembles the hand-written files, which empties the mod's build
// folder first, then writes bundle.js as the mod's main.js, as the real build's one bundle holds the mod's code.
const workspacesBuildScript = `
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
if (process.env.STUB_BUILD_FAILS) process.exit(1);
writeFileSync("build-ran", "yes");
const out = "../../../build/workspaces/mods/workspaces";
execFileSync("sh", ["../../../bin/plugin/assemble", ".", "workspaces"]);
mkdirSync(out, { recursive: true });
writeFileSync(out + "/main.js", readFileSync("bundle.js", "utf8"));
`;

const agentsBuildScript = `
import { mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
if (process.env.STUB_BUILD_FAILS) process.exit(1);
writeFileSync("build-ran", "yes");
const out = "../../../build/agents/mods/";
execFileSync("sh", ["../../../bin/plugin/assemble", ".", "chat", "chat-view", "usage", "pane-header", "tab-bar"]);
for (const f of ["chat/main.js", "chat-view/main.js", "usage/main.js", "pane-header/main.js", "tab-bar/main.js"]) {
  mkdirSync(out + f.split("/").slice(0, -1).join("/"), { recursive: true });
  writeFileSync(out + f, "built " + f);
}
`;

const browserBuildScript = `
import { mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
if (process.env.STUB_BUILD_FAILS) process.exit(1);
writeFileSync("build-ran", "yes");
const out = "../../../build/browser/mods/";
execFileSync("sh", ["../../../bin/plugin/assemble", ".", "browser"]);
for (const f of ["browser/main.js"]) {
  mkdirSync(out + f.split("/").slice(0, -1).join("/"), { recursive: true });
  writeFileSync(out + f, "built " + f);
}
`;

// The workspaces plugin of a stub repository: its build, its bundle text, and a mods folder holding the files the real
// assembly copies and the ones it leaves out.
function stubWorkspacesPlugin(copy, build, sources) {
  const workspaces = join(copy, "src", "plugins", "workspaces");
  mkdirSync(workspaces, { recursive: true });
  writeFileSync(join(workspaces, "package.json"), JSON.stringify({ name: "stub-workspaces", scripts: { build } }));
  writeFileSync(join(workspaces, "build.mjs"), workspacesBuildScript);
  writeFileSync(join(workspaces, "bundle.js"), "export {};");
  if (sources) mkdirSync(join(workspaces, "src"));
  for (const [path, text] of [
    ["mods/workspaces/mod.json", "{}"],
    ["mods/workspaces/plus.svg", "<svg/>"],
    ["mods/workspaces/jsconfig.json", "{}"],
    ["mods/workspaces/gpui-kit.d.ts", "declare const x: number;"],
    ["mods/workspaces/lib.js", "not a mod file"],
  ]) {
    mkdirSync(join(workspaces, path, ".."), { recursive: true });
    writeFileSync(join(workspaces, path), text);
  }
  return workspaces;
}

// A copy of the repository with plugins whose builds write small files, so a test can alter the
// source layout or the builds before installing without compiling the real plugins.
function stubRepo({ layoutText = repoLayout, build = "node build.mjs", sources = true } = {}) {
  const copy = scratchDir("install-repo-");
  for (const dir of ["bin", "layouts"]) cpSync(join(repo, dir), join(copy, dir), { recursive: true });
  if (layoutText === null) rmSync(join(copy, "layouts", "Workspaces.json"));
  else writeFileSync(join(copy, "layouts", "Workspaces.json"), layoutText);
  const workspaces = stubWorkspacesPlugin(copy, build, sources);
  const plugin = join(copy, "src", "plugins", "editor");
  cpSync(join(repo, "src", "plugins", "editor", "bin"), join(plugin, "bin"), { recursive: true });
  writeFileSync(join(plugin, "package.json"), JSON.stringify({ name: "stub", scripts: { build } }));
  writeFileSync(join(plugin, "build.mjs"), buildScript);
  if (sources) mkdirSync(join(plugin, "src"));
  for (const [path, text] of [
    ["mods/editor/mod.json", "{}"],
    ["mods/editor-files/mod.json", "{}"],
    ["mods/editor-files/icons/a.svg", "<svg/>"],
    ["mods/editor-changes/mod.json", "{}"],
    ["mods/editor-diff/mod.json", "{}"],
    ["mods/editor-search/mod.json", "{}"],
  ]) {
    mkdirSync(join(plugin, path, ".."), { recursive: true });
    writeFileSync(join(plugin, path), text);
  }
  const agents = join(copy, "src", "plugins", "agents");
  cpSync(join(repo, "src", "plugins", "agents", "bin"), join(agents, "bin"), { recursive: true });
  writeFileSync(join(agents, "package.json"), JSON.stringify({ name: "stub-agents", scripts: { build } }));
  writeFileSync(join(agents, "build.mjs"), agentsBuildScript);
  if (sources) mkdirSync(join(agents, "src"));
  for (const [path, text] of [
    ["mods/chat/mod.json", "{}"],
    ["mods/chat/message-square.svg", "<svg/>"],
    ["mods/chat-view/mod.json", "{}"],
    ["mods/chat-view/bot.svg", "<svg/>"],
    ["mods/usage/mod.json", "{}"],
    ["mods/pane-header/mod.json", "{}"],
    ["mods/pane-header/split-right.svg", "<svg/>"],
    ["mods/tab-bar/mod.json", "{}"],
  ]) {
    mkdirSync(join(agents, path, ".."), { recursive: true });
    writeFileSync(join(agents, path), text);
  }
  const browser = join(copy, "src", "plugins", "browser");
  cpSync(join(repo, "src", "plugins", "browser", "bin"), join(browser, "bin"), { recursive: true });
  writeFileSync(join(browser, "package.json"), JSON.stringify({ name: "stub-browser", scripts: { build } }));
  writeFileSync(join(browser, "build.mjs"), browserBuildScript);
  if (sources) mkdirSync(join(browser, "src"));
  for (const [path, text] of [["mods/browser/mod.json", '{"place":"none","title":"Browser","focusable":true}']]) {
    mkdirSync(join(browser, path, ".."), { recursive: true });
    writeFileSync(join(browser, path), text);
  }
  return {
    copy,
    plugin,
    agents,
    browser,
    workspaces,
    build: join(copy, "build"),
    helper: join(copy, "build", "agents", "helper"),
    script: join(copy, "bin", "install"),
  };
}

const replaceableMarkers = [
  ["the project name", () => "herdr-workspaces"],
  ["another absolute path", () => "/some/other/repo"],
  ["the checkout path with a suffix", (stub) => `${stub.copy}-old`],
  ["an absolute path with a space", () => "/some/other repo/herdr-workspaces"],
];

// Each writer puts a marker that is not the project's at the given path.
const foreignMarkers = [
  ["nothing (no marker file)", () => {}],
  ["an empty marker", (path) => writeFileSync(path, "")],
  ["the project name with a suffix", (path) => writeFileSync(path, "herdr-workspaces-fork")],
  ["the project name after a space", (path) => writeFileSync(path, " herdr-workspaces")],
  ["the project name in another case", (path) => writeFileSync(path, "Herdr-Workspaces")],
  ["a relative path", (path) => writeFileSync(path, "some/repo")],
  [
    "a link to a file holding the project name",
    (path) => {
      const outside = join(scratchDir("install-outside-"), "marker");
      writeFileSync(outside, "herdr-workspaces");
      symlinkSync(outside, path);
    },
  ],
  ["a folder", (path) => mkdirSync(path)],
];

function tree(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? tree(join(dir, e.name)).map((f) => `${e.name}/${f}`) : [e.name]))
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

test("with no flag the workspaces, chat, chat-view, usage, pane-header, tab-bar, browser, editor, editor-files, editor-changes, editor-diff and editor-search mods are copied as real folders each carrying its marker", () => {
  const home = freshHome();
  const stub = stubRepo();
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  for (const mod of [
    "workspaces",
    "chat",
    "chat-view",
    "usage",
    "pane-header",
    "tab-bar",
    "browser",
    "editor",
    "editor-files",
    "editor-changes",
    "editor-diff",
    "editor-search",
  ]) {
    const dir = join(home, "mods", mod);
    assert.equal(lstatSync(dir).isSymbolicLink(), false);
    assert.equal(readFileSync(join(dir, ".installed-from"), "utf8"), "herdr-workspaces");
  }
  assert.ok(existsSync(join(home, "mods", "workspaces", "main.js")));
  assert.equal(readFileSync(join(home, "mods", "browser", "main.js"), "utf8"), "built browser/main.js");
  assert.ok(existsSync(join(home, "mods", "browser", "mod.json")));
  assert.equal(readFileSync(join(home, "mods", "editor", "main.js"), "utf8"), "built editor/main.js");
  assert.equal(readFileSync(join(home, "mods", "editor-files", "main.js"), "utf8"), "built editor-files/main.js");
  assert.ok(existsSync(join(home, "mods", "editor-files", "icons", "a.svg")));
  assert.equal(readFileSync(join(home, "mods", "editor-changes", "main.js"), "utf8"), "built editor-changes/main.js");
  assert.equal(readFileSync(join(home, "mods", "editor-diff", "main.js"), "utf8"), "built editor-diff/main.js");
  assert.ok(existsSync(join(home, "mods", "editor-changes", "mod.json")));
  assert.ok(existsSync(join(home, "mods", "editor-diff", "mod.json")));
  assert.equal(readFileSync(join(home, "mods", "editor-search", "main.js"), "utf8"), "built editor-search/main.js");
  assert.ok(existsSync(join(home, "mods", "editor-search", "mod.json")));
  assert.equal(readFileSync(join(home, "mods", "chat", "main.js"), "utf8"), "built chat/main.js");
  assert.equal(readFileSync(join(home, "mods", "chat-view", "main.js"), "utf8"), "built chat-view/main.js");
  assert.ok(existsSync(join(home, "mods", "chat", "message-square.svg")));
  assert.ok(existsSync(join(home, "mods", "chat-view", "bot.svg")));
  assert.ok(existsSync(join(home, "mods", "chat", "mod.json")));
  assert.ok(existsSync(join(home, "mods", "chat-view", "mod.json")));
  assert.equal(readFileSync(join(home, "mods", "usage", "main.js"), "utf8"), "built usage/main.js");
  assert.ok(existsSync(join(home, "mods", "usage", "mod.json")));
  for (const file of ["main.js", "mod.json", "split-right.svg"])
    assert.ok(existsSync(join(home, "mods", "pane-header", file)), file);
  for (const file of ["main.js", "mod.json"]) assert.ok(existsSync(join(home, "mods", "tab-bar", file)), file);
});

test("every installed mod folder holds one main.js and no sub-folder named for a mod's bundle", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  for (const mod of readdirSync(join(home, "mods"))) {
    const scripts = tree(join(home, "mods", mod)).filter((file) => file.endsWith("main.js"));
    assert.deepEqual(scripts, ["main.js"], mod);
  }
});

test("an install over an earlier layout leaves exactly the files a fresh install writes, nested ones included", () => {
  const home = freshHome();
  const stub = stubRepo();
  const earlier = {
    chat: "chat",
    "chat-view": "chat-view",
    usage: "usage",
    browser: "pane",
    editor: "editor",
    "editor-files": "files",
    "editor-changes": "list",
    "editor-diff": "changes",
    "editor-search": "search",
  };
  for (const [mod, folder] of Object.entries(earlier)) {
    mkdirSync(join(home, "mods", mod, folder), { recursive: true });
    writeFileSync(join(home, "mods", mod, ".installed-from"), "herdr-workspaces");
    writeFileSync(join(home, "mods", mod, "main.js"), "a loader");
    writeFileSync(join(home, "mods", mod, folder, "main.js"), "an earlier bundle");
    mkdirSync(join(home, "mods", mod, folder, "sections"), { recursive: true });
    writeFileSync(join(home, "mods", mod, folder, "sections", "old.js"), "an earlier section");
  }
  mkdirSync(join(home, "mods", "editor-files", "icons", "nested"), { recursive: true });
  writeFileSync(join(home, "mods", "editor-files", "icons", "nested", "old.js"), "an earlier nested file");
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  for (const [mod, folder] of Object.entries(earlier)) {
    assert.ok(!existsSync(join(home, "mods", mod, folder)), mod);
    assert.equal(readFileSync(join(home, "mods", mod, "main.js"), "utf8"), `built ${mod}/main.js`, mod);
  }
  const fresh = freshHome();
  assert.equal(install(fresh, { installScript: stub.script }).status, 0);
  assert.deepEqual(tree(join(home, "mods")), tree(join(fresh, "mods")));
});

test("an install removes a hidden file, a hidden folder and links left inside a copied sub-folder, and leaves what a link points at", () => {
  const home = freshHome();
  const stub = stubRepo();
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  const outside = scratchDir("install-outside-");
  writeFileSync(join(outside, "canary"), "kept");
  const icons = join(home, "mods", "editor-files", "icons");
  writeFileSync(join(icons, ".DS_Store"), "a hidden file");
  mkdirSync(join(icons, ".cache"));
  writeFileSync(join(icons, ".cache", "old"), "inside a hidden folder");
  symlinkSync(outside, join(icons, "link"));
  symlinkSync(outside, join(icons, ".hidden-link"));
  symlinkSync(join(outside, "missing"), join(icons, ".dangling-link"));
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(readdirSync(icons), ["a.svg"]);
  assert.deepEqual(readdirSync(outside), ["canary"]);
  assert.equal(readFileSync(join(outside, "canary"), "utf8"), "kept");
});

test("the installed layout puts the chat toggle, the usage and the chat host blocks, which take no room, right of the tabs, and the tab's panes alone in the main area", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  const bar = nodeById(installedLayout(home), "tab-bar");
  assert.equal(bar.type, "row");
  assert.deepEqual(bar.size, { px: 42 });
  assert.deepEqual(
    bar.children.map((child) => [child.id, child.content.mod, child.size]),
    [
      ["tabs", "tab-bar", { weight: 1 }],
      ["chat-toggle", "chat", { px: 0 }],
      ["usage", "usage", { px: 0 }],
      ["chat-host", "chat-view", { px: 0 }],
    ],
  );
  assert.equal(bar.children[0].window_drag, true);
  assert.equal(nodeById(installedLayout(home), "main-stack"), undefined);
  assert.deepEqual(
    nodeById(installedLayout(home), "work-body").children.map((child) => [
      child.id,
      child.type,
      child.content.mod,
      child.content.tab,
    ]),
    [["main", "block", undefined, "active"]],
  );
});

test("a full install writes the chat host block once, with the host role and no size", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  const text = installedLayout(home);
  assert.equal(text.split('"mod": "chat-view"').length - 1, 1);
  assert.equal(text.split('"role": "host"').length - 1, 1);
  const host = nodeById(text, "chat-host");
  assert.equal(host.type, "block");
  assert.deepEqual(host.content, { mod: "chat-view", props: { role: "host" } });
  assert.deepEqual(host.size, { px: 0 });
});

test("no layout has a chat button in the tab bar: the toggle's block takes no room, with and without the editor", () => {
  for (const args of [[], ["--without", "editor"]]) {
    const home = freshHome();
    const run = install(home, { args, installScript: stubRepo().script });
    assert.equal(run.status, 0, run.stderr);
    const text = installedLayout(home);
    assert.equal(nodeById(text, "chat-button"), undefined);
    assert.deepEqual(nodeById(text, "chat-toggle").size, { px: 0 });
    assert.ok(nodeById(text, "tab-bar").children.every((child) => child.id === "tabs" || child.size?.px === 0));
  }
});

test("with the agents plugin the panes' header is the plugin's pane-header, with and without the editor", () => {
  for (const args of [[], ["--without", "editor"], ["--without", "browser"]]) {
    const home = freshHome();
    const run = install(home, { args, installScript: stubRepo().script });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(headerMod(installedLayout(home)), "pane-header");
    assert.match(run.stdout, /Pane header: pane-header/);
  }
});

test("without the agents plugin the panes keep Herdr's own pane header, with and without the editor", () => {
  for (const args of [
    ["--without", "agents"],
    ["--without", "agents", "--without", "editor"],
  ]) {
    const home = freshHome();
    const run = install(home, { args, installScript: stubRepo().script });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(headerMod(installedLayout(home)), "pane");
    assert.ok(!existsSync(join(home, "mods", "pane-header")));
    assert.match(run.stdout, /Pane header: pane\b/);
  }
});

test("a rerun without the agents plugin puts the panes' header back on Herdr's own pane and leaves the pane-header copy on disk", () => {
  const home = freshHome();
  const stub = stubRepo();
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  assert.equal(headerMod(installedLayout(home)), "pane-header");
  const run = install(home, { args: ["--without", "agents"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(headerMod(installedLayout(home)), "pane");
  assert.ok(existsSync(join(home, "mods", "pane-header", "main.js")));
});

test("a source layout naming the pane header mod twice is refused before anything is written", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo({ layoutText: repoLayout + '"mod": "pane"\n' }).script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /"mod": "pane" exactly once/);
  assertNothingWritten(home);
});

test("a source layout without the pane header mod is refused before anything is written", () => {
  const home = freshHome();
  const run = install(home, {
    installScript: stubRepo({ layoutText: repoLayout.replace('"mod": "pane"', '"mod": "other"') }).script,
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /"mod": "pane" exactly once/);
  assertNothingWritten(home);
});

test("the installed layout swaps only the Files, Changes and Search mods to editor-files, editor-changes and editor-search, and the tab bar and the pane header to the agents plugin's tab-bar and pane-header", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  const diff = lineDiff(repoLayout, installedLayout(home));
  assert.deepEqual(
    diff.map(([from, to]) => [from.trim(), to.trim()]),
    [
      ['"mod": "files"', '"mod": "editor-files"'],
      ['"mod": "changes"', '"mod": "editor-changes"'],
      ['"mod": "search"', '"mod": "editor-search"'],
      ['"mod": "tabs"', '"mod": "tab-bar"'],
      ['"mod": "pane"', '"mod": "pane-header"'],
    ],
  );
  assert.deepEqual(sidebarViews(installedLayout(home)), [
    ["sidebar-spaces", undefined],
    ["files", "editor-files"],
    ["changes", "editor-changes"],
    ["search", "editor-search"],
  ]);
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
  return tree(dir).map((f) => [f, readFileSync(join(dir, f), "utf8")]);
}

const tabsDiff = (home) =>
  lineDiff(withAgentsMods(shippedLayout), installedLayout(home)).map(([from, to]) => [from.trim(), to.trim()]);
const tabsSwap = ['"mod": "tab-bar"', '"mod": "auto-tabs"'];

test("the tab bar uses auto-tabs when the app home has a mods/auto-tabs folder and nothing else in the layout changes", () => {
  const home = freshHome();
  const stub = stubRepo();
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  const defaultLayout = installedLayout(home);
  const folder = makeAutoTabs(home);
  const before = snapshot(folder);
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(
    lineDiff(defaultLayout, installedLayout(home)).map(([from, to]) => [from.trim(), to.trim()]),
    [tabsSwap],
  );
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

test("the tab bar is the agents plugin's tab-bar when the app home has no mods/auto-tabs, with and without the editor", () => {
  for (const args of [[], ["--without", "editor"]]) {
    const home = freshHome();
    const run = install(home, { args, installScript: stubRepo().script });
    assert.equal(run.status, 0, run.stderr);
    assert.match(installedLayout(home), /"mod": "tab-bar"/);
    assert.match(run.stdout, /Tabs mod: tab-bar/);
  }
});

test("without the agents plugin the tab bar is Herdr's own tabs, or auto-tabs when the app home has it", () => {
  const args = ["--without", "agents"];
  const home = freshHome();
  const stub = stubRepo();
  const run = install(home, { args, installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.match(installedLayout(home), /"mod": "tabs"/);
  assert.match(run.stdout, /Tabs mod: tabs/);
  assert.ok(!existsSync(join(home, "mods", "tab-bar")));
  makeAutoTabs(home);
  assert.equal(install(home, { args, installScript: stub.script }).status, 0);
  assert.match(installedLayout(home), /"mod": "auto-tabs"/);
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

test("the tab bar stays the agents plugin's when mods/auto-tabs is a regular file", () => {
  const home = freshHome();
  mkdirSync(join(home, "mods"));
  writeFileSync(join(home, "mods", "auto-tabs"), "not a folder");
  const run = install(home, { args: ["--without", "editor"], installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(tabsDiff(home), []);
  assert.equal(readFileSync(join(home, "mods", "auto-tabs"), "utf8"), "not a folder");
});

test("the tab bar goes back to the agents plugin's on a rerun after the auto-tabs folder is removed", () => {
  const home = freshHome();
  const stub = stubRepo();
  const folder = makeAutoTabs(home);
  assert.equal(install(home, { args: ["--without", "editor"], installScript: stub.script }).status, 0);
  assert.match(installedLayout(home), /"mod": "auto-tabs"/);
  rmSync(folder, { recursive: true });
  const run = install(home, { args: ["--without", "editor"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(tabsDiff(home), []);
  assert.match(run.stdout, /Tabs mod: tab-bar/);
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
  const run = install(home, {
    installScript: stubRepo({ layoutText: repoLayout.replace('"mod": "tabs"', '"mod": "other"') }).script,
  });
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
  writeFileSync(join(stub.workspaces, "mods", "workspaces", "extra.svg"), "<svg/>");
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  assert.ok(existsSync(join(home, "mods", "workspaces", "extra.svg")));
  rmSync(join(stub.workspaces, "mods", "workspaces", "extra.svg"));
  rmSync(join(stub.plugin, "mods", "editor-files", "icons", "a.svg"));
  writeFileSync(join(stub.plugin, "mods", "editor-files", "mod.json"), "changed");
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(!existsSync(join(home, "mods", "workspaces", "extra.svg")));
  assert.ok(!existsSync(join(home, "mods", "editor-files", "icons", "a.svg")));
  assert.equal(readFileSync(join(home, "mods", "editor-files", "mod.json"), "utf8"), "changed");
  assert.equal(installedLayout(home), first);
});

test("the workspaces mod is installed from the plugin's build: the bundle, the SVGs and mod.json, and no source module, declaration file or jsconfig.json", () => {
  const home = freshHome();
  const stub = stubRepo();
  const run = install(home, { args: ["--without", "editor"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  const mod = join(home, "mods", "workspaces");
  assert.deepEqual(readdirSync(mod).sort(), [".installed-from", "main.js", "mod.json", "plus.svg"]);
  assert.equal(readFileSync(join(mod, "main.js"), "utf8"), "export {};");
});

test("the workspaces plugin is built before any other plugin", () => {
  const home = freshHome();
  const stub = stubRepo();
  const order = join(stub.copy, "order");
  for (const [name, dir] of [
    ["workspaces", stub.workspaces],
    ["editor", stub.plugin],
    ["agents", stub.agents],
    ["browser", stub.browser],
  ]) {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ name: "stub", scripts: { build: `echo ${name} >> ${order} && node build.mjs` } }),
    );
  }
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(readFileSync(order, "utf8").split("\n")[0], "workspaces");
});

test("a failed workspaces build refuses the install before anything is written", () => {
  const home = freshHome();
  const stub = stubRepo();
  const run = install(home, { installScript: stub.script, env: { STUB_BUILD_FAILS: "1" } });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /the workspaces plugin build failed/);
  assertNothingWritten(home);
});

test("a copy without the workspaces sources whose built main.js is missing is refused before any copy, naming it", () => {
  const home = freshHome();
  const stub = stubRepo({ sources: false });
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 1);
  assert.ok(
    run.stderr.includes(
      `the build output ${join(stub.build, "workspaces", "mods", "workspaces", "main.js")} is missing: run npm run build first`,
    ),
    run.stderr,
  );
  assertNothingWritten(home);
});

test("without editor installs only the workspaces, chat, usage and browser mods and the layout on the shipped Files and Changes mods with no search block, building no editor", () => {
  const home = freshHome();
  const stub = stubRepo();
  const run = install(home, { args: ["--without", "editor"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(readdirSync(join(home, "mods")), [
    "browser",
    "chat",
    "chat-view",
    "pane-header",
    "tab-bar",
    "usage",
    "workspaces",
  ]);
  assert.equal(readFileSync(join(home, "mods", "workspaces", ".installed-from"), "utf8"), "herdr-workspaces");
  assert.equal(installedLayout(home), withAgentsMods(shippedLayout));
  assert.deepEqual(sidebarViews(installedLayout(home)), [
    ["sidebar-spaces", undefined],
    ["files", "files"],
    ["changes", "changes"],
  ]);
  assert.ok(!installedLayout(home).includes("search"));
  assert.ok(!existsSync(join(stub.plugin, "build-ran")));
  assert.ok(existsSync(join(stub.browser, "build-ran")));
});

test("a rerun over its own copy keeps every marker as the project name", () => {
  const home = freshHome();
  const stub = stubRepo();
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  for (const mod of [
    "workspaces",
    "chat",
    "chat-view",
    "usage",
    "browser",
    "editor",
    "editor-files",
    "editor-changes",
    "editor-diff",
    "editor-search",
  ]) {
    assert.equal(readFileSync(join(home, "mods", mod, ".installed-from"), "utf8"), "herdr-workspaces");
  }
});

test("without editor leaves the editor, editor-files, editor-changes, editor-diff and editor-search copies of an earlier full install on disk and puts the layout back on files and changes with no search block", () => {
  const home = freshHome();
  const stub = stubRepo();
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  rmSync(join(stub.plugin, "build-ran"));
  writeFileSync(join(stub.plugin, "mods", "editor", "mod.json"), "changed after the first install");
  const run = install(home, { args: ["--without", "editor"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(readdirSync(join(home, "mods")).sort(), [
    "browser",
    "chat",
    "chat-view",
    "editor",
    "editor-changes",
    "editor-diff",
    "editor-files",
    "editor-search",
    "pane-header",
    "tab-bar",
    "usage",
    "workspaces",
  ]);
  assert.equal(readFileSync(join(home, "mods", "editor", "main.js"), "utf8"), "built editor/main.js");
  assert.equal(readFileSync(join(home, "mods", "editor", "mod.json"), "utf8"), "{}");
  for (const mod of ["editor-files", "editor-changes", "editor-diff", "editor-search"])
    assert.ok(existsSync(join(home, "mods", mod, "main.js")), mod);
  assert.equal(installedLayout(home), withAgentsMods(shippedLayout));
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
  assert.equal(installedLayout(home), withAgentsMods(withEditorMods(repoLayout + "\n")));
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
  const run = install(home, {
    installScript: stubRepo({ layoutText: repoLayout.replace('"mod": "files"', '"mod": "other"') }).script,
  });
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
  const run = install(home, {
    installScript: stubRepo({ layoutText: repoLayout.replace('"mod": "changes"', '"mod": "other"') }).script,
  });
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
  const run = install(home, {
    installScript: stubRepo({ layoutText: repoLayout.replace('"mod": "search"', '"mod": "other"') }).script,
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /"mod": "search" exactly once/);
  assertNothingWritten(home);
});

test("without editor the installed layout is valid JSON that differs from the source only by the removed search block", () => {
  const home = freshHome();
  const run = install(home, { args: ["--without", "editor"], installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(installedLayout(home)), JSON.parse(withAgentsMods(shippedLayout)));
  assert.deepEqual(
    sidebarViews(repoLayout)
      .map(([id]) => id)
      .filter((id) => id !== "search"),
    sidebarViews(installedLayout(home)).map(([id]) => id),
  );
  assert.equal(repoLayout.split("\n").length - installedLayout(home).split("\n").length, 7);
});

for (const mod of agentBlocks) {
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
    const run = install(home, {
      installScript: stubRepo({ layoutText: repoLayout.replace(anchor, '"mod": "other"') }).script,
    });
    assert.equal(run.status, 1);
    assert.match(run.stderr, new RegExp(`${anchor} exactly once`));
    assertNothingWritten(home);
  });
}

test("without agents builds nothing of the agents plugin, copies no chat, chat-view or usage mod and writes a valid layout with neither chat block nor the usage block", () => {
  const home = freshHome();
  const stub = stubRepo();
  const run = install(home, { args: ["--without", "agents"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(!existsSync(join(stub.agents, "build-ran")));
  assert.ok(existsSync(join(stub.plugin, "build-ran")));
  assert.deepEqual(readdirSync(join(home, "mods")).sort(), [
    "browser",
    "editor",
    "editor-changes",
    "editor-diff",
    "editor-files",
    "editor-search",
    "workspaces",
  ]);
  assert.equal(installedLayout(home), withEditorMods(withoutAgents(repoLayout)));
  assert.equal(nodeById(installedLayout(home), "chat-toggle"), undefined);
  assert.equal(nodeById(installedLayout(home), "usage"), undefined);
  assert.deepEqual(
    nodeById(installedLayout(home), "tab-bar").children.map((child) => child.id),
    ["tabs"],
  );
  assert.deepEqual(
    nodeById(installedLayout(home), "work-body").children.map((child) => child.id),
    ["main"],
  );
});

test("without agents the installed layout has no chat host, chat or usage block and is still valid JSON", () => {
  const home = freshHome();
  const run = install(home, { args: ["--without", "agents"], installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  const text = installedLayout(home);
  assert.doesNotThrow(() => JSON.parse(text));
  for (const id of ["chat-host", "chat-toggle", "usage"]) assert.equal(nodeById(text, id), undefined);
  assert.doesNotMatch(text, /"mod": "chat-view"/);
  assert.doesNotMatch(text, /"role": "host"/);
});

test("a full install offers the conversation's look in Settings > Look: Terminal by default, or Cards", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  const option = JSON.parse(installedLayout(home)).options?.conversation_look;
  assert.equal(option?.kind, "choice");
  assert.equal(option?.label, "Conversation look");
  assert.equal(option?.default, "terminal");
  assert.deepEqual(
    option?.choices.map((choice) => [choice.value, choice.label]),
    [
      ["terminal", "Terminal"],
      ["cards", "Cards"],
    ],
  );
});

test("a full install offers the chat's width in Settings > Look: Medium by default, or Small or Full", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  const option = JSON.parse(installedLayout(home)).options?.chat_width;
  assert.equal(option?.kind, "choice");
  assert.equal(option?.label, "Chat width");
  assert.equal(option?.default, "medium");
  assert.deepEqual(
    option?.choices.map((choice) => [choice.value, choice.label]),
    [
      ["small", "Small"],
      ["medium", "Medium"],
      ["full", "Full"],
    ],
  );
});

test("a full install offers where a sub-agent shows in Settings > Look: in the chat by default, or in place of the pane", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  const option = JSON.parse(installedLayout(home)).options?.subagents_view;
  assert.equal(option?.kind, "choice");
  assert.equal(option?.label, "Sub-agents");
  assert.equal(option?.default, "chat");
  assert.deepEqual(
    option?.choices.map((choice) => [choice.value, choice.label]),
    [
      ["chat", "In the chat"],
      ["pane", "In place of the pane"],
    ],
  );
});

test("a source layout without the sub-agents option is refused before anything is written", () => {
  const home = freshHome();
  const run = install(home, {
    installScript: stubRepo({ layoutText: repoLayout.replace('"subagents_view": {', '"other_view": {') }).script,
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /"subagents_view": \{ exactly once/);
  assertNothingWritten(home);
});

test("a full install offers how the tool calls show in Settings > Look: Automatic by default, Open or Closed", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  const option = JSON.parse(installedLayout(home)).options?.tool_calls;
  assert.equal(option?.kind, "choice");
  assert.equal(option?.label, "Tool calls");
  assert.equal(option?.default, "automatic");
  assert.deepEqual(
    option?.choices.map((choice) => [choice.value, choice.label]),
    [
      ["automatic", "Automatic"],
      ["open", "Open"],
      ["closed", "Closed"],
    ],
  );
});

test("a full install offers what Enter does while the agent works in Settings > Look: Steer by default, or Queue", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  const option = JSON.parse(installedLayout(home)).options?.enter_while_working;
  assert.equal(option?.kind, "choice");
  assert.equal(option?.label, "Enter while the agent works");
  assert.equal(option?.default, "steer");
  assert.deepEqual(
    option?.choices.map((choice) => [choice.value, choice.label]),
    [
      ["steer", "Steer"],
      ["queue", "Queue"],
    ],
  );
});

test("a source layout without the tool calls option is refused before anything is written", () => {
  const home = freshHome();
  const run = install(home, {
    installScript: stubRepo({ layoutText: repoLayout.replace('"tool_calls": {', '"other_calls": {') }).script,
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /"tool_calls": \{ exactly once/);
  assertNothingWritten(home);
});

test("without agents the installed layout offers neither the conversation look, the chat width nor where a sub-agent shows, which nothing would read", () => {
  const home = freshHome();
  const run = install(home, { args: ["--without", "agents"], installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  const layout = JSON.parse(installedLayout(home));
  assert.equal(layout.options?.conversation_look, undefined);
  assert.equal(layout.options?.chat_width, undefined);
  assert.equal(layout.options?.subagents_view, undefined);
  assert.equal(layout.options?.tool_calls, undefined);
  assert.equal(layout.options?.enter_while_working, undefined);
});

test("without agents a layout whose only options are the chat's keeps no empty options object", () => {
  const home = freshHome();
  const layout = JSON.parse(repoLayout);
  const { agent_cards: _cards, ...chatOnly } = layout.options;
  const run = install(home, {
    args: ["--without", "agents"],
    installScript: stubRepo({ layoutText: `${JSON.stringify({ ...layout, options: chatOnly }, null, 2)}\n` }).script,
  });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(JSON.parse(installedLayout(home)).options, undefined);
});

test("a full install offers the agent cards' style in Settings > Look, after the chat's options: Task and live line by default, or Activity cards", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  const options = JSON.parse(installedLayout(home)).options;
  assert.deepEqual(Object.keys(options), [
    "conversation_look",
    "chat_width",
    "subagents_view",
    "tool_calls",
    "enter_while_working",
    "agent_cards",
  ]);
  assert.equal(options.agent_cards.kind, "choice");
  assert.equal(options.agent_cards.label, "Agent cards");
  assert.equal(options.agent_cards.default, "task");
  assert.deepEqual(
    options.agent_cards.choices.map((choice) => [choice.value, choice.label]),
    [
      ["task", "Task and live line"],
      ["activity", "Activity cards"],
    ],
  );
});

test("without agents the installed layout keeps the agent cards' style, which the sidebar reads, as its only option", () => {
  const home = freshHome();
  const run = install(home, { args: ["--without", "agents"], installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  const installed = JSON.parse(installedLayout(home));
  assert.deepEqual(Object.keys(installed.options), ["agent_cards"]);
  assert.deepEqual(installed.options.agent_cards, JSON.parse(repoLayout).options.agent_cards);
});

for (const option of agentOptions) {
  const anchor = `"${option}": {`;

  test(`a source layout without the ${option} option is refused before anything is written`, () => {
    const home = freshHome();
    const run = install(home, {
      installScript: stubRepo({ layoutText: repoLayout.replace(anchor, '"renamed_option": {') }).script,
    });
    assert.equal(run.status, 1);
    assert.match(run.stderr, new RegExp(`${anchor} exactly once`));
    assertNothingWritten(home);
  });
}

test("without agents a layout whose last options are the chat's drops them with the comma before them, so the layout stays valid JSON", () => {
  const home = freshHome();
  const layout = JSON.parse(repoLayout);
  const { conversation_look, chat_width, ...others } = layout.options;
  const reordered = {
    ...layout,
    options: {
      compact: { kind: "switch", label: "Compact", default: false },
      ...others,
      conversation_look,
      chat_width,
    },
  };
  const run = install(home, {
    args: ["--without", "agents"],
    installScript: stubRepo({ layoutText: `${JSON.stringify(reordered, null, 2)}\n` }).script,
  });
  assert.equal(run.status, 0, run.stderr);
  const installed = JSON.parse(installedLayout(home));
  assert.deepEqual(Object.keys(installed.options), ["compact", "agent_cards"]);
});

test("without editor and without agents together install only the workspaces and browser mods on the shipped layout with neither the search, the chat nor the usage blocks", () => {
  const home = freshHome();
  const stub = stubRepo();
  const run = install(home, { args: ["--without", "editor", "--without", "agents"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(readdirSync(join(home, "mods")), ["browser", "workspaces"]);
  assert.equal(installedLayout(home), withoutAgents(shippedLayout));
  assert.ok(!existsSync(join(stub.plugin, "build-ran")));
  assert.ok(!existsSync(join(stub.agents, "build-ran")));
  assert.ok(existsSync(join(stub.browser, "build-ran")));
});

test("without browser builds nothing of the browser plugin and copies no browser mod while every other mod and the layout are installed", () => {
  const home = freshHome();
  const stub = stubRepo();
  const run = install(home, { args: ["--without", "browser"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(!existsSync(join(stub.browser, "build-ran")));
  assert.ok(existsSync(join(stub.plugin, "build-ran")));
  assert.ok(existsSync(join(stub.agents, "build-ran")));
  assert.deepEqual(readdirSync(join(home, "mods")).sort(), [
    "chat",
    "chat-view",
    "editor",
    "editor-changes",
    "editor-diff",
    "editor-files",
    "editor-search",
    "pane-header",
    "tab-bar",
    "usage",
    "workspaces",
  ]);
  assert.equal(installedLayout(home), withAgentsMods(withEditorMods(repoLayout)));
});

test("without browser leaves the browser copy of an earlier full install on disk", () => {
  const home = freshHome();
  const stub = stubRepo();
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  rmSync(join(stub.browser, "build-ran"));
  const run = install(home, { args: ["--without", "browser"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(readFileSync(join(home, "mods", "browser", "main.js"), "utf8"), "built browser/main.js");
  assert.ok(!existsSync(join(stub.browser, "build-ran")));
});

test("without editor, without agents and without browser install only the workspaces mod and build nothing", () => {
  const home = freshHome();
  const stub = stubRepo();
  const run = install(home, {
    args: ["--without", "editor", "--without", "agents", "--without", "browser"],
    installScript: stub.script,
  });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(readdirSync(join(home, "mods")), ["workspaces"]);
  for (const cwd of [stub.plugin, stub.agents, stub.browser]) assert.ok(!existsSync(join(cwd, "build-ran")));
});

test("without agents leaves the chat, chat-view and usage copies of an earlier full install on disk and puts the layout back without their blocks", () => {
  const home = freshHome();
  const stub = stubRepo();
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  rmSync(join(stub.agents, "build-ran"));
  const run = install(home, { args: ["--without", "agents"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(readFileSync(join(home, "mods", "chat", "main.js"), "utf8"), "built chat/main.js");
  assert.equal(readFileSync(join(home, "mods", "chat-view", "main.js"), "utf8"), "built chat-view/main.js");
  assert.equal(readFileSync(join(home, "mods", "usage", "main.js"), "utf8"), "built usage/main.js");
  assert.equal(installedLayout(home), withEditorMods(withoutAgents(repoLayout)));
  assert.ok(!existsSync(join(stub.agents, "build-ran")));
});

test("a plugin named twice is accepted and an unknown plugin after a known one is refused with status 2 naming it", () => {
  const home = freshHome();
  assert.equal(
    install(home, { args: ["--without", "agents", "--without", "agents"], installScript: stubRepo().script }).status,
    0,
  );
  const other = freshHome();
  const run = install(other, { args: ["--without", "agents", "--without", "other"], installScript: stubRepo().script });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /unknown plugin: other/);
  assertNothingWritten(other);
});

for (const name of ["chat", "usage"]) {
  test(`the mod name ${name} is not a plugin name: --without ${name} is refused with status 2 and nothing is built or written`, () => {
    const home = freshHome();
    const stub = stubRepo();
    const run = install(home, { args: ["--without", name], installScript: stub.script });
    assert.equal(run.status, 2);
    assert.match(run.stderr, new RegExp(`unknown plugin: ${name}`));
    assert.match(run.stderr, /--without agents/);
    assertNothingWritten(home);
    assert.ok(!existsSync(join(stub.agents, "build-ran")));
  });
}

test("a plugin build that fails in the agents plugin stops the install before any copy", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeFileSync(join(stub.agents, "build.mjs"), "process.exit(1);\n");
  const run = install(home, { installScript: stub.script });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /agents plugin build failed/);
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

test("a workspaces link pointing outside the repository is refused before the workspaces build writes anything", () => {
  const home = freshHome();
  const stub = stubRepo();
  const elsewhere = scratchDir("install-elsewhere-");
  mkdirSync(join(home, "mods"));
  symlinkSync(elsewhere, join(home, "mods", "workspaces"));
  const run = install(home, { installScript: stub.script });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /refusing/);
  assert.ok(!existsSync(join(stub.workspaces, "build-ran")));
  assert.equal(lstatSync(join(home, "mods", "workspaces")).isSymbolicLink(), true);
  assert.deepEqual(readdirSync(elsewhere), []);
  assert.deepEqual(readdirSync(join(home, "mods")), ["workspaces"]);
  assert.ok(!existsSync(join(home, "layouts")));
});

for (const mod of [
  "chat",
  "chat-view",
  "usage",
  "browser",
  "editor",
  "editor-files",
  "editor-changes",
  "editor-diff",
  "editor-search",
]) {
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
    assert.equal(installedLayout(home), withAgentsMods(shippedLayout));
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

// The text in each mod's marker is the one installs under the project's earlier name wrote, so the home holds what they
// left on a person's machine.
test("a home installed by the package's earlier name is updated with no refusal", () => {
  const home = freshHome();
  const mods = [
    "workspaces",
    "chat",
    "chat-view",
    "usage",
    "pane-header",
    "tab-bar",
    "browser",
    "editor",
    "editor-files",
    "editor-changes",
    "editor-diff",
    "editor-search",
  ];
  for (const mod of mods) {
    mkdirSync(join(home, "mods", mod), { recursive: true });
    writeFileSync(join(home, "mods", mod, ".installed-from"), "herdr-workspaces");
    writeFileSync(join(home, "mods", mod, "main.js"), "from the earlier package");
  }
  mkdirSync(join(home, "layouts"));
  writeFileSync(join(home, "layouts", "Workspaces.json"), "from the earlier package");
  const run = install(home, { installScript: stubRepo().script });
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stderr, /refusing/);
  for (const mod of mods) {
    assert.equal(readFileSync(join(home, "mods", mod, ".installed-from"), "utf8"), "herdr-workspaces", mod);
    assert.notEqual(readFileSync(join(home, "mods", mod, "main.js"), "utf8"), "from the earlier package", mod);
  }
  assert.notEqual(installedLayout(home), "from the earlier package");
});

test("an install from a second checkout replaces the copy made from the first and its files win", () => {
  const home = freshHome();
  const first = stubRepo();
  const second = stubRepo();
  writeFileSync(join(first.workspaces, "mods", "workspaces", "only-first.svg"), "<svg/>");
  writeFileSync(join(second.workspaces, "bundle.js"), "from second");
  writeFileSync(join(second.plugin, "mods", "editor-files", "mod.json"), "from second");
  writeFileSync(join(second.plugin, "mods", "editor-changes", "mod.json"), "from second");
  assert.equal(install(home, { installScript: first.script }).status, 0);
  const run = install(home, { installScript: second.script });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(!existsSync(join(home, "mods", "workspaces", "only-first.svg")));
  assert.equal(readFileSync(join(home, "mods", "workspaces", "main.js"), "utf8"), "from second");
  assert.equal(readFileSync(join(home, "mods", "editor-files", "mod.json"), "utf8"), "from second");
  assert.equal(readFileSync(join(home, "mods", "editor-changes", "mod.json"), "utf8"), "from second");
  for (const mod of [
    "workspaces",
    "chat",
    "chat-view",
    "usage",
    "browser",
    "editor",
    "editor-files",
    "editor-changes",
    "editor-diff",
    "editor-search",
  ]) {
    assert.equal(readFileSync(join(home, "mods", mod, ".installed-from"), "utf8"), "herdr-workspaces");
  }
});

test("a plugin build that fails stops the install before any copy", () => {
  const home = freshHome();
  const run = install(home, { installScript: stubRepo({ build: "exit 1" }).script });
  assert.notEqual(run.status, 0);
  assertNothingWritten(home);
});

test("a build that fails in the browser plugin alone stops the install before any copy", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeFileSync(join(stub.browser, "build.mjs"), "process.exit(1);\n");
  const run = install(home, { installScript: stub.script });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /browser plugin build failed/);
  assertNothingWritten(home);
});

test("a copy without the editor sources installs the editor's built output and runs no build", () => {
  const home = freshHome();
  const stub = stubRepo({ sources: false });
  for (const cwd of [stub.workspaces, stub.plugin, stub.agents, stub.browser]) {
    assert.equal(spawnSync("node", ["build.mjs"], { cwd }).status, 0);
    rmSync(join(cwd, "build-ran"));
  }
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(!existsSync(join(stub.plugin, "build-ran")));
  assert.ok(!existsSync(join(stub.agents, "build-ran")));
  assert.equal(readFileSync(join(home, "mods", "chat", "main.js"), "utf8"), "built chat/main.js");
  assert.equal(readFileSync(join(home, "mods", "usage", "main.js"), "utf8"), "built usage/main.js");
  assert.equal(readFileSync(join(home, "mods", "editor", "main.js"), "utf8"), "built editor/main.js");
  assert.equal(readFileSync(join(home, "mods", "editor-diff", "main.js"), "utf8"), "built editor-diff/main.js");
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

// The build output the agents plugin's mods load: each mod's bundle, which holds every module the mod imports.
const agentsBuildOutput = [
  "chat/main.js",
  "chat-view/main.js",
  "usage/main.js",
  "pane-header/main.js",
  "tab-bar/main.js",
];

for (const missing of agentsBuildOutput) {
  test(`a copy without the agents sources whose built ${missing} is missing is refused before any copy, naming it`, () => {
    const home = freshHome();
    const stub = stubRepo({ sources: false });
    for (const cwd of [stub.workspaces, stub.plugin, stub.agents, stub.browser]) {
      assert.equal(spawnSync("node", ["build.mjs"], { cwd }).status, 0);
      rmSync(join(cwd, "build-ran"));
    }
    rmSync(join(stub.build, "agents", "mods", missing));
    const run = install(home, { installScript: stub.script });
    assert.equal(run.status, 1);
    assert.ok(
      run.stderr.includes(
        `the build output ${join(stub.build, "agents", "mods", missing)} is missing: run npm run build first`,
      ),
      run.stderr,
    );
    assertNothingWritten(home);
  });
}

// Sets the modification time of every file under the folder, in seconds since the epoch.
function setModificationTime(dir, seconds) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) setModificationTime(path, seconds);
    else utimesSync(path, seconds, seconds);
  }
}

// Builds every stub plugin into the stub's build folder, as a package ships them, so an install of a copy with no
// sources reads only that folder.
function buildStubPlugins(stub) {
  for (const cwd of [stub.workspaces, stub.plugin, stub.agents, stub.browser]) {
    assert.equal(spawnSync("node", ["build.mjs"], { cwd }).status, 0);
    rmSync(join(cwd, "build-ran"));
  }
}

// A stub repository whose plugins are built, with every file under their sources and mods folders, and the lockfile,
// dated before the build. An earlier file of the agents sources is there, so a test can remove it.
function stubWithFreshBuilds() {
  const stub = stubRepo();
  writeFileSync(join(stub.copy, "package-lock.json"), "{}");
  writeFileSync(join(stub.agents, "src", "earlier.js"), "export {};");
  buildStubPlugins(stub);
  utimesSync(join(stub.copy, "package-lock.json"), 1_000_000_000, 1_000_000_000);
  for (const plugin of [stub.workspaces, stub.plugin, stub.agents, stub.browser]) {
    setModificationTime(join(plugin, "src"), 1_000_000_000);
    setModificationTime(join(plugin, "mods"), 1_000_000_000);
  }
  return stub;
}

const stubBuildRan = (stub) =>
  [stub.workspaces, stub.plugin, stub.agents, stub.browser].filter((dir) => existsSync(join(dir, "build-ran")));

test("an install keeps a plugin's build when its build output is newer than everything it is built from, and runs no build", () => {
  const home = freshHome();
  const stub = stubWithFreshBuilds();
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(stubBuildRan(stub), []);
  assert.equal(readFileSync(join(home, "mods", "workspaces", "main.js"), "utf8"), "export {};");
});

test("an install builds only the plugin that has a source file changed after its build", () => {
  const home = freshHome();
  const stub = stubWithFreshBuilds();
  writeFileSync(join(stub.agents, "src", "chat.js"), "export {};");
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(stubBuildRan(stub), [stub.agents]);
});

// Sets the modification time of one file ten seconds after the stub builds ran.
function touchAfterBuild(path) {
  const later = Date.now() / 1000 + 10;
  utimesSync(path, later, later);
}

test("an install builds only the plugin that has a source file removed after its build", () => {
  const home = freshHome();
  const stub = stubWithFreshBuilds();
  rmSync(join(stub.agents, "src", "earlier.js"));
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(stubBuildRan(stub), [stub.agents]);
});

test("an install builds the plugin whose own bin folder changed after its build, and no other", () => {
  const home = freshHome();
  const stub = stubWithFreshBuilds();
  touchAfterBuild(join(stub.agents, "bin", "emit"));
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(stubBuildRan(stub), [stub.agents]);
});

test("an install builds every plugin when the lockfile changed after their builds", () => {
  const home = freshHome();
  const stub = stubWithFreshBuilds();
  touchAfterBuild(join(stub.copy, "package-lock.json"));
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(stubBuildRan(stub), [stub.workspaces, stub.plugin, stub.agents, stub.browser]);
});

test("an install builds the plugin whose package.json changed after its build, and no other", () => {
  const home = freshHome();
  const stub = stubWithFreshBuilds();
  touchAfterBuild(join(stub.browser, "package.json"));
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(stubBuildRan(stub), [stub.browser]);
});

test("an install builds the plugin whose tsconfig file changed after its build, and no other", () => {
  const home = freshHome();
  const stub = stubWithFreshBuilds();
  writeFileSync(join(stub.agents, "tsconfig.view.json"), "{}");
  touchAfterBuild(join(stub.agents, "tsconfig.view.json"));
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(stubBuildRan(stub), [stub.agents]);
});

test("an install builds every plugin when a file of the shared bin/plugin scripts changed after their builds", () => {
  const home = freshHome();
  const stub = stubWithFreshBuilds();
  touchAfterBuild(join(stub.copy, "bin", "plugin", "bundle.mjs"));
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(stubBuildRan(stub), [stub.workspaces, stub.plugin, stub.agents, stub.browser]);
});

test("an install builds the plugin whose build output is missing, and no other", () => {
  const home = freshHome();
  const stub = stubWithFreshBuilds();
  rmSync(join(stub.build, "workspaces"), { recursive: true });
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(stubBuildRan(stub), [stub.workspaces]);
});

test("a mod's tracked files and compiled output are installed from the build folder and the plugin's own mods folder is never read", () => {
  const home = freshHome();
  const stub = stubRepo({ sources: false });
  buildStubPlugins(stub);
  writeFileSync(join(stub.plugin, "mods", "editor", "mod.json"), '{"changed":"after the build"}');
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(readFileSync(join(home, "mods", "editor", "mod.json"), "utf8"), "{}");
  assert.equal(readFileSync(join(home, "mods", "editor", "main.js"), "utf8"), "built editor/main.js");
  assert.equal(readFileSync(join(home, "mods", "chat", "message-square.svg"), "utf8"), "<svg/>");
  assert.equal(readFileSync(join(home, "mods", "editor-files", "icons", "a.svg"), "utf8"), "<svg/>");
});

test("a compiled file an old build left under a plugin's mods folder is never assembled into the build folder or installed", () => {
  const home = freshHome();
  const stub = stubRepo();
  for (const path of [
    join(stub.plugin, "mods", "editor", "editor", "old.js"),
    join(stub.plugin, "mods", "editor", "stale.js"),
    join(stub.agents, "mods", "chat", "chat", "old.js"),
    join(stub.agents, "mods", "usage", "old.d.ts"),
  ]) {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, "stale");
  }
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  for (const path of ["editor/editor/old.js", "editor/stale.js", "chat/chat/old.js", "usage/old.d.ts"]) {
    assert.ok(!existsSync(join(home, "mods", path)), path);
    assert.ok(!existsSync(join(stub.build, path.startsWith("editor") ? "editor" : "agents", "mods", path)), path);
  }
  assert.ok(existsSync(join(home, "mods", "editor", "main.js")));
  assert.ok(!existsSync(join(home, "mods", "editor", "editor")));
});

for (const [plugin, mod] of [
  ["plugin", "editor-files"],
  ["agents", "chat-view"],
]) {
  test(`a copy whose build folder lacks the ${mod} mod's manifest is refused before any copy, naming it`, () => {
    const home = freshHome();
    const stub = stubRepo({ sources: false });
    buildStubPlugins(stub);
    const manifest = join(stub.build, plugin === "plugin" ? "editor" : "agents", "mods", mod, "mod.json");
    rmSync(manifest);
    const run = install(home, { installScript: stub.script });
    assert.equal(run.status, 1);
    assert.ok(run.stderr.includes(`the build output ${manifest} is missing: run npm run build first`), run.stderr);
    assertNothingWritten(home);
  });
}

// A built stub of the agents plugin and an app home whose chat-view mod is an earlier install of this project's, holding
// folders the build no longer lists: the sub-folder an earlier build put the bundle in, a plain one, a link to a folder
// outside the home, a hidden one and a hidden link to that folder (sync_folder passes over hidden names, so only the
// install's own removal can take it away).
function homeWithDroppedFolders({ marker = "herdr-workspaces" } = {}) {
  const home = freshHome();
  const stub = stubRepo({ sources: false });
  buildStubPlugins(stub);
  const outside = scratchDir("install-outside-");
  writeFileSync(join(outside, "keep.txt"), "not ours");
  const installed = join(home, "mods", "chat-view");
  for (const dir of ["look", "chat-view", ".cache"]) mkdirSync(join(installed, dir), { recursive: true });
  writeFileSync(join(installed, ".installed-from"), marker);
  writeFileSync(join(installed, "look", "old.js"), "old");
  writeFileSync(join(installed, ".cache", "old.js"), "old");
  writeFileSync(join(installed, "chat-view", "main.js"), "an earlier build");
  writeFileSync(join(installed, "chat-view", "stale.js"), "gone from the build");
  symlinkSync(outside, join(installed, "port"));
  symlinkSync(outside, join(installed, ".port"));
  return { home, stub, outside, installed };
}

test("an install removes the mod's folders the build no longer lists, a link as a link, and refreshes the mod's main.js", () => {
  const { home, stub, outside, installed } = homeWithDroppedFolders();
  const run = spawnSync("sh", [join(stub.agents, "bin", "install-files"), home], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  for (const name of ["look", "chat-view", "port", ".port", ".cache"])
    assert.throws(() => lstatSync(join(installed, name)), { code: "ENOENT" }, name);
  assert.deepEqual(readdirSync(outside), ["keep.txt"], "the link's target is never followed");
  assert.equal(readFileSync(join(outside, "keep.txt"), "utf8"), "not ours");
  assert.equal(readFileSync(join(installed, "main.js"), "utf8"), "built chat-view/main.js");
  assert.equal(readFileSync(join(installed, ".installed-from"), "utf8"), "herdr-workspaces");
});

test("an install leaves a folder the build holds even when the mod's list does not name it", () => {
  const { home, stub, installed } = homeWithDroppedFolders();
  mkdirSync(join(stub.build, "agents", "mods", "chat-view", "extra"));
  mkdirSync(join(installed, "extra"));
  writeFileSync(join(installed, "extra", "kept.js"), "kept");
  const run = spawnSync("sh", [join(stub.agents, "bin", "install-files"), home], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(readFileSync(join(installed, "extra", "kept.js"), "utf8"), "kept");
  assert.ok(!existsSync(join(installed, "look")));
});

test("an install into a mod folder without this project's marker is refused and removes nothing", () => {
  const { home, stub, outside, installed } = homeWithDroppedFolders({ marker: "herdr-workspaces-fork" });
  const before = tree(installed);
  const run = spawnSync("sh", [join(stub.agents, "bin", "install-files"), home], { encoding: "utf8" });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /not a copy made by Herdr ADE$/m);
  assert.deepEqual(tree(installed), before);
  assert.ok(lstatSync(join(installed, "port")).isSymbolicLink());
  assert.equal(readFileSync(join(outside, "keep.txt"), "utf8"), "not ours");
});

test("an install with --check removes nothing", () => {
  const { home, stub, installed } = homeWithDroppedFolders();
  const before = tree(installed);
  const run = spawnSync("sh", [join(stub.agents, "bin", "install-files"), "--check", home], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(tree(installed), before);
  assert.ok(lstatSync(join(installed, "port")).isSymbolicLink());
});

// The shared installer every plugin's bin/install-files runs, driven as a plugin script drives it.
const pluginInstaller = join(repo, "bin", "plugin", "install-files");

test("the shared plugin installer reads a build output name with a glob character as that name, never as a match in its folder", () => {
  const cwd = scratchDir("install-cwd-");
  writeFileSync(join(cwd, "stray.js"), "x");
  const plugin = scratchDir("install-plugin-");
  const mods = join(scratchDir("install-build-"), "mods");
  mkdirSync(mods);
  const run = spawnSync(
    "sh",
    [pluginInstaller, plugin, "--from", mods, "--built", "*.js", "--mod", "chat", "--", freshHome()],
    { cwd, encoding: "utf8" },
  );
  assert.equal(run.status, 1);
  assert.ok(run.stderr.includes(`the build output ${join(mods, "*.js")} is missing`), run.stderr);
  assert.ok(!run.stderr.includes("stray"), run.stderr);
});

for (const option of ["--from", "--built", "--mod", "--earlier"]) {
  test(`the shared plugin installer given ${option} with no value prints its usage and exits 2, writing nothing`, () => {
    const home = freshHome();
    const run = spawnSync("sh", [pluginInstaller, scratchDir("install-plugin-"), option], { encoding: "utf8" });
    assert.equal(run.status, 2);
    assert.match(run.stderr, new RegExp(`bin/plugin/install-files: ${option} needs a value`));
    assert.match(run.stderr, /usage: bin\/plugin\/install-files <plugin folder>/);
    assertNothingWritten(home);
  });
}

const helperVersion = "9.8.7";
const helperBinary = (target) => Buffer.from(`binary for ${target}`);
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

const windowsTarget = "x86_64-pc-windows-msvc";
// The binary's file name in a target's folder: a Windows build is an .exe, every other target's has no extension.
const helperFile = (target) => (target === windowsTarget ? "reader-helper.exe" : "reader-helper");

// Writes the agents plugin's helper dist into a stub repository: a binary for each target, and a manifest that lists
// the targets given (the dist's own by default), each with the digest of the bytes written unless overridden.
function writeHelperDist(stub, targets, { listed = targets, digests = {}, sizes = {} } = {}) {
  const dist = stub.helper;
  mkdirSync(dist, { recursive: true });
  for (const target of targets) {
    mkdirSync(join(dist, target), { recursive: true });
    writeFileSync(join(dist, target, helperFile(target)), helperBinary(target));
  }
  const binaries = Object.fromEntries(
    listed.map((target) => [
      target,
      { sha256: digests[target] ?? sha256(helperBinary(target)), size: sizes[target] ?? helperBinary(target).length },
    ]),
  );
  const manifest = `${JSON.stringify({ version: helperVersion, binaries }, null, 2)}\n`;
  writeFileSync(join(dist, "manifest.json"), manifest);
  return manifest;
}

const helperTargets = ["x86_64-unknown-linux-musl", "aarch64-apple-darwin"];
const installedHelper = (home) => join(home, "helpers", "reader-helper", helperVersion);

test("the reader helper's binaries are installed under the app home's helpers folder, each executable, with the manifest beside them", () => {
  const home = freshHome();
  const stub = stubRepo();
  const manifest = writeHelperDist(stub, helperTargets);
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  for (const target of helperTargets) {
    const path = join(installedHelper(home), target, "reader-helper");
    assert.deepEqual(readFileSync(path), helperBinary(target), target);
    assert.equal(statSync(path).mode & 0o777, 0o755, target);
  }
  assert.equal(readFileSync(join(installedHelper(home), "manifest.json"), "utf8"), manifest);
  assert.ok(!readdirSync(join(home, "mods")).some((name) => /helper/.test(name)));
});

test("the reader helper is read from the build folder and a dist an earlier build left under the plugin is ignored", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, helperTargets);
  const old = join(stub.agents, "helper", "dist");
  mkdirSync(join(old, helperTargets[0]), { recursive: true });
  writeFileSync(join(old, helperTargets[0], "reader-helper"), "an earlier build's bytes");
  writeFileSync(
    join(old, "manifest.json"),
    JSON.stringify({
      version: "0.0.1",
      binaries: { [helperTargets[0]]: { sha256: sha256("an earlier build's bytes"), size: 24 } },
    }),
  );
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(readdirSync(join(home, "helpers", "reader-helper")), [helperVersion]);
  assert.deepEqual(
    readFileSync(join(installedHelper(home), helperTargets[0], "reader-helper")),
    helperBinary(helperTargets[0]),
  );
});

test("installing again replaces an installed helper binary with the dist's new bytes", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, helperTargets);
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  const target = helperTargets[0];
  const dist = stub.helper;
  writeFileSync(join(dist, target, "reader-helper"), "newer");
  writeFileSync(
    join(dist, "manifest.json"),
    JSON.stringify({ version: helperVersion, binaries: { [target]: { sha256: sha256("newer"), size: 5 } } }),
  );
  rmSync(join(dist, helperTargets[1]), { recursive: true });
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  const path = join(installedHelper(home), target, "reader-helper");
  assert.equal(readFileSync(path, "utf8"), "newer");
  assert.equal(statSync(path).mode & 0o777, 0o755);
});

test("a helper binary whose sha256 differs from the manifest is refused and nothing is written", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, helperTargets, { digests: { [helperTargets[1]]: sha256("other bytes") } });
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, new RegExp(`refusing .*${helperTargets[1]}.*sha256`));
  assertNothingWritten(home);
});

test("a manifest that names a target the dist lacks is refused and nothing is written", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, [helperTargets[0]], { listed: helperTargets });
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, new RegExp(`refusing .*${helperTargets[1]}`));
  assertNothingWritten(home);
});

test("a dist binary the manifest does not list is refused and nothing is written", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, helperTargets, { listed: [helperTargets[0]] });
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, new RegExp(`refusing .*${helperTargets[1]}`));
  assertNothingWritten(home);
});

test("a manifest naming a target with a path in it is refused and nothing is written", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, [], { listed: [] });
  writeFileSync(
    join(stub.helper, "manifest.json"),
    JSON.stringify({ version: helperVersion, binaries: { "../../escape": { sha256: sha256("x"), size: 1 } } }),
  );
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /refusing .*manifest\.json: its target "\.\.\/\.\.\/escape" is not a target name/);
  assertNothingWritten(home);
});

const targetsWithWindows = [...helperTargets, windowsTarget];

test("a Windows target's reader-helper.exe is verified against the manifest and installed under its own name beside the other targets, which stay executable", () => {
  const home = freshHome();
  const stub = stubRepo();
  const manifest = writeHelperDist(stub, targetsWithWindows);
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  for (const target of targetsWithWindows)
    assert.deepEqual(
      readFileSync(join(installedHelper(home), target, helperFile(target))),
      helperBinary(target),
      target,
    );
  assert.deepEqual(readdirSync(join(installedHelper(home), windowsTarget)), ["reader-helper.exe"]);
  for (const target of helperTargets)
    assert.equal(statSync(join(installedHelper(home), target, "reader-helper")).mode & 0o777, 0o755, target);
  assert.equal(readFileSync(join(installedHelper(home), "manifest.json"), "utf8"), manifest);
});

test("a reader-helper.exe whose sha256 differs from the manifest is refused and nothing is written", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, targetsWithWindows, { digests: { [windowsTarget]: sha256("other bytes") } });
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, new RegExp(`refusing .*${windowsTarget}/reader-helper\\.exe.*sha256`));
  assertNothingWritten(home);
});

test("a reader-helper.exe whose size differs from the manifest is refused and nothing is written", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, targetsWithWindows, { sizes: { [windowsTarget]: 1 } });
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, new RegExp(`refusing .*${windowsTarget}/reader-helper\\.exe.*size`));
  assertNothingWritten(home);
});

test("a manifest that lists the Windows target when its folder holds neither reader-helper nor reader-helper.exe is refused and nothing is written", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, helperTargets, { listed: targetsWithWindows });
  mkdirSync(join(stub.helper, windowsTarget));
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 1);
  assert.match(
    run.stderr,
    new RegExp(`refusing .*${windowsTarget} holds neither reader-helper nor reader-helper\\.exe`),
  );
  assertNothingWritten(home);
});

test("a target folder holding both reader-helper and reader-helper.exe is refused, naming the folder, even when the first matches the manifest, and nothing is written", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, targetsWithWindows);
  writeFileSync(join(stub.helper, helperTargets[0], "reader-helper.exe"), "tampered");
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 1);
  assert.match(
    run.stderr,
    new RegExp(`refusing .*${helperTargets[0]}: it holds both reader-helper and reader-helper\\.exe`),
  );
  assertNothingWritten(home);
});

// The reader helper's build script placed in a stub repository with a crate version, so it writes the manifest of the
// stub's dist; the script's own repository root is the stub.
function stubWithBuildScript() {
  const stub = stubRepo();
  const crate = join(stub.copy, "src", "plugins", "agents", "helper");
  mkdirSync(join(crate, "bin"), { recursive: true });
  cpSync(join(repo, "src", "plugins", "agents", "helper", "bin", "build"), join(crate, "bin", "build"));
  writeFileSync(join(crate, "Cargo.toml"), `[package]\nname = "reader-helper"\nversion = "${helperVersion}"\n`);
  return {
    stub,
    buildManifest: () => spawnSync("sh", [join(crate, "bin", "build"), "--manifest"], { encoding: "utf8" }),
  };
}

test("the manifest the build script writes lists a Windows target's reader-helper.exe by its target with the sha256 and size of the file", () => {
  const { stub, buildManifest } = stubWithBuildScript();
  writeHelperDist(stub, targetsWithWindows);
  const run = buildManifest();
  assert.equal(run.status, 0, run.stderr);
  const { version, binaries } = JSON.parse(readFileSync(join(stub.helper, "manifest.json"), "utf8"));
  assert.equal(version, helperVersion);
  assert.deepEqual(Object.keys(binaries).sort(), [...targetsWithWindows].sort());
  assert.deepEqual(binaries[windowsTarget], {
    sha256: sha256(helperBinary(windowsTarget)),
    size: helperBinary(windowsTarget).length,
  });
});

test("the build script refuses a target folder holding both reader-helper and reader-helper.exe and keeps the manifest it found", () => {
  const { stub, buildManifest } = stubWithBuildScript();
  writeHelperDist(stub, targetsWithWindows);
  writeFileSync(join(stub.helper, helperTargets[0], "reader-helper.exe"), "second binary");
  writeFileSync(join(stub.helper, "manifest.json"), "the earlier manifest");
  const run = buildManifest();
  assert.equal(run.status, 1);
  assert.match(run.stderr, new RegExp(`${helperTargets[0]} holds both reader-helper and reader-helper\\.exe`));
  assert.equal(readFileSync(join(stub.helper, "manifest.json"), "utf8"), "the earlier manifest");
});

test("a reader-helper.exe the manifest does not list is refused and nothing is written", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, targetsWithWindows, { listed: helperTargets });
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, new RegExp(`refusing .*${windowsTarget}`));
  assertNothingWritten(home);
});

test("a reader-helper.exe that changes while it is copied is refused after the copy and the earlier version folder stays", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, targetsWithWindows);
  const dir = scratchDir("install-shim-");
  const realCp = spawnSync("sh", ["-c", "command -v cp"], { encoding: "utf8" }).stdout.trim();
  writeFileSync(
    join(dir, "cp"),
    `#!/bin/sh\n${realCp} "$@" || exit 1\ncase "$*" in *reader-helper.exe*) for last; do :; done; printf 'tampered' > "$last" ;; esac\n`,
    { mode: 0o755 },
  );
  const run = install(home, { installScript: stub.script, env: { PATH: `${dir}:${process.env.PATH}` } });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /refusing .*reader-helper\.exe: it changed while it was copied/);
  assert.deepEqual(readdirSync(join(home, "helpers", "reader-helper")), []);
});

test("a helper binary whose size differs from the manifest is refused and nothing is written", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, helperTargets, { sizes: { [helperTargets[0]]: 1 } });
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, new RegExp(`refusing .*${helperTargets[0]}.*size`));
  assertNothingWritten(home);
});

test("a dist holding binaries and no manifest is refused and nothing is written", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, helperTargets);
  rmSync(join(stub.helper, "manifest.json"));
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /refusing .*: it holds binaries but no manifest\.json/);
  assertNothingWritten(home);
});

const badManifests = [
  ["is not JSON", "{ not json", /it is not valid JSON/],
  ["is an array", "[]", /it has no usable version/],
  ["has a version with a path in it", JSON.stringify({ version: "../1", binaries: {} }), /it has no usable version/],
  ["has no binaries object", JSON.stringify({ version: helperVersion }), /it has no binaries object/],
  [
    "has binaries that is a list",
    JSON.stringify({ version: helperVersion, binaries: [] }),
    /it has no binaries object/,
  ],
  [
    "has a sha256 that is not hex",
    JSON.stringify({ version: helperVersion, binaries: { [helperTargets[0]]: { sha256: "ABC", size: 1 } } }),
    /its sha256 for .* is not 64 lower-case hex digits/,
  ],
  [
    "has a size that is not a whole number",
    JSON.stringify({ version: helperVersion, binaries: { [helperTargets[0]]: { sha256: sha256("x"), size: 1.5 } } }),
    /its size for .* is not a whole number of bytes/,
  ],
];

for (const [title, text, reason] of badManifests) {
  test(`a manifest that ${title} is refused with its reason and nothing is written`, () => {
    const home = freshHome();
    const stub = stubRepo();
    writeHelperDist(stub, helperTargets);
    writeFileSync(join(stub.helper, "manifest.json"), text);
    const run = install(home, { installScript: stub.script });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /refusing .*manifest\.json: /);
    assert.match(run.stderr, reason);
    assertNothingWritten(home);
  });
}

test("a manifest that lists nothing beside a dist with no binary installs no helper and makes no helpers folder", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, [], { listed: [] });
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /no reader helper was installed/);
  assert.ok(!existsSync(join(home, "helpers")));
});

test("a symlinked helpers folder is refused and nothing is written through it", () => {
  const home = freshHome();
  const outside = scratchDir("install-outside-");
  symlinkSync(outside, join(home, "helpers"));
  const stub = stubRepo();
  writeHelperDist(stub, helperTargets);
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /refusing .*helpers: a symlink/);
  assert.deepEqual(readdirSync(outside), []);
  assert.deepEqual(readdirSync(home), ["helpers"]);
});

for (const [name, plant] of [
  ["a target's folder", (version, outside) => symlinkSync(outside, join(version, helperTargets[0]))],
  ["its manifest", (version, outside) => symlinkSync(join(outside, "victim"), join(version, "manifest.json"))],
]) {
  test(`${name} in an installed version folder that is a symlink is refused and nothing is written through it`, () => {
    const home = freshHome();
    const outside = scratchDir("install-outside-");
    writeFileSync(join(outside, "victim"), "untouched");
    const version = installedHelper(home);
    mkdirSync(version, { recursive: true });
    plant(version, outside);
    const stub = stubRepo();
    writeHelperDist(stub, helperTargets);
    const run = install(home, { installScript: stub.script });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /refusing .*: a symlink/);
    assert.deepEqual(readdirSync(outside), ["victim"]);
    assert.equal(readFileSync(join(outside, "victim"), "utf8"), "untouched");
    assert.deepEqual(readdirSync(home), ["helpers"]);
  });
}

// A cp that fails when it copies the second target's binary, so the failure comes after the first was already copied.
function failingSecondCopy() {
  const dir = scratchDir("install-shim-");
  const realCp = spawnSync("sh", ["-c", "command -v cp"], { encoding: "utf8" }).stdout.trim();
  writeFileSync(
    join(dir, "cp"),
    `#!/bin/sh\ncase "$*" in *${helperTargets[1]}/reader-helper) echo "cp: injected failure" >&2; exit 1 ;; esac\nexec ${realCp} "$@"\n`,
    { mode: 0o755 },
  );
  return { PATH: `${dir}:${process.env.PATH}` };
}

test("a copy that fails partway leaves the earlier version folder intact and no staging folder", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, helperTargets);
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  const dist = stub.helper;
  const newer = Object.fromEntries(helperTargets.map((target) => [target, Buffer.from(`newer ${target}`)]));
  for (const target of helperTargets) writeFileSync(join(dist, target, "reader-helper"), newer[target]);
  writeFileSync(
    join(dist, "manifest.json"),
    JSON.stringify({
      version: helperVersion,
      binaries: Object.fromEntries(
        helperTargets.map((target) => [target, { sha256: sha256(newer[target]), size: newer[target].length }]),
      ),
    }),
  );
  const run = install(home, { installScript: stub.script, env: failingSecondCopy() });
  assert.notEqual(run.status, 0);
  assert.deepEqual(readdirSync(join(home, "helpers", "reader-helper")), [helperVersion]);
  for (const target of helperTargets)
    assert.deepEqual(readFileSync(join(installedHelper(home), target, "reader-helper")), helperBinary(target), target);
  assert.deepEqual(readdirSync(installedHelper(home)).sort(), [...helperTargets, "manifest.json"].sort());
});

test("a copy that fails partway on a first install leaves no version folder and no staging folder", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, helperTargets);
  const run = install(home, { installScript: stub.script, env: failingSecondCopy() });
  assert.notEqual(run.status, 0);
  assert.deepEqual(readdirSync(join(home, "helpers", "reader-helper")), []);
});

test("a dist with no binary installs the mods, says no helper was installed and writes no helpers folder", () => {
  const home = freshHome();
  const stub = stubRepo();
  mkdirSync(stub.helper, { recursive: true });
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /no reader helper was installed/);
  assert.ok(!existsSync(join(home, "helpers")));
  assert.ok(existsSync(join(home, "mods", "chat")));
});

test("without agents installs no helper", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, helperTargets);
  const run = install(home, { args: ["--without", "agents"], installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(!existsSync(join(home, "helpers")));
});

// An install of the stub's dist, then a dist of other bytes under the same version, so the next install replaces a
// folder that is already there.
function installThenChangeDist(home, stub) {
  assert.equal(install(home, { installScript: stub.script }).status, 0);
  const dist = stub.helper;
  const newer = Object.fromEntries(helperTargets.map((target) => [target, Buffer.from(`newer ${target}`)]));
  for (const target of helperTargets) writeFileSync(join(dist, target, "reader-helper"), newer[target]);
  writeFileSync(
    join(dist, "manifest.json"),
    JSON.stringify({
      version: helperVersion,
      binaries: Object.fromEntries(
        helperTargets.map((target) => [target, { sha256: sha256(newer[target]), size: newer[target].length }]),
      ),
    }),
  );
}

// A mv that first runs `body` (shell text), then the real mv; the body can end the call itself. `$real` is the real
// mv's path and `$last` the destination of the call.
function shimmedMv(body) {
  const dir = scratchDir("install-shim-");
  const realMv = spawnSync("sh", ["-c", "command -v mv"], { encoding: "utf8" }).stdout.trim();
  writeFileSync(join(dir, "mv"), `#!/bin/sh\nreal=${realMv}\nfor last; do :; done\n${body}\nexec "$real" "$@"\n`, {
    mode: 0o755,
  });
  return { PATH: `${dir}:${process.env.PATH}` };
}

function assertEarlierVersionIntact(home) {
  assert.deepEqual(readdirSync(join(home, "helpers", "reader-helper")), [helperVersion]);
  for (const target of helperTargets)
    assert.deepEqual(readFileSync(join(installedHelper(home), target, "reader-helper")), helperBinary(target), target);
  assert.deepEqual(readdirSync(installedHelper(home)).sort(), [...helperTargets, "manifest.json"].sort());
}

test("a refused move of the new folder into place puts the earlier version folder back and leaves no staging folder", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, helperTargets);
  installThenChangeDist(home, stub);
  const env = shimmedMv(
    'case "$last" in */' +
      helperVersion +
      ') case "$1" in *.staging.*) echo "mv: injected failure" >&2; exit 1 ;; esac ;; esac',
  );
  const run = install(home, { installScript: stub.script, env });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /could not be moved into place/);
  assertEarlierVersionIntact(home);
});

test("a termination signal between the two renames puts the earlier version folder back and leaves no staging folder", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, helperTargets);
  installThenChangeDist(home, stub);
  const env = shimmedMv('case "$last" in *.retired.*) "$real" "$@"; kill -TERM "$PPID"; exit 0 ;; esac');
  const run = install(home, { installScript: stub.script, env });
  assert.notEqual(run.status, 0);
  assertEarlierVersionIntact(home);
});

test("an install removes the staging and retired folders that an install killed outright left behind", () => {
  const home = freshHome();
  const stub = stubRepo();
  writeHelperDist(stub, helperTargets);
  const parent = join(home, "helpers", "reader-helper");
  for (const name of [`.${helperVersion}.staging.111`, `.${helperVersion}.retired.222`, ".1.0.0.staging.333"]) {
    mkdirSync(join(parent, name), { recursive: true });
    writeFileSync(join(parent, name, "left"), "x");
  }
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(readdirSync(parent), [helperVersion]);
});

// The real build reads Herdr's type files from the app home, which a machine without Herdr, such as a CI runner, lacks.
const appHome = process.env.HERDR_APP_HOME || join(homedir(), ".config", "herdr-app");
const herdrTypes = ["herdr.d.ts", "gpui-kit.d.ts"].every((name) => existsSync(join(appHome, name)));

test(
  "the real repository installs every mod with its built output",
  { skip: !herdrTypes && "needs Herdr's type files in the app home" },
  () => {
    const home = freshHome();
    const run = install(home);
    assert.equal(run.status, 0, run.stderr);
    const mods = join(home, "mods");
    assert.deepEqual(readdirSync(mods).sort(), [
      "browser",
      "chat",
      "chat-view",
      "editor",
      "editor-changes",
      "editor-diff",
      "editor-files",
      "editor-search",
      "pane-header",
      "tab-bar",
      "usage",
      "workspaces",
    ]);
    for (const path of [
      "browser/main.js",
      "browser/mod.json",
      "chat/main.js",
      "chat/message-square.svg",
      "chat/LICENSE-lucide.txt",
      "chat-view/main.js",
      "chat-view/bot.svg",
      "chat-view/square-terminal.svg",
      "chat-view/LICENSE-lucide.txt",
      "editor/main.js",
      "editor-files/main.js",
      "editor-files/icons",
      "editor-changes/main.js",
      "editor-changes/LICENSE-vscode.txt",
      "editor-diff/main.js",
      "editor-diff/LICENSE-highlight.js.txt",
      "editor-diff/LICENSE-vscode.txt",
      "editor-search/main.js",
      "editor-search/LICENSE-vscode.txt",
      "usage/main.js",
      "pane-header/main.js",
      "pane-header/mod.json",
      "tab-bar/main.js",
      "tab-bar/mod.json",
      "workspaces/main.js",
      "workspaces/mod.json",
      "workspaces/circle.svg",
    ]) {
      assert.ok(existsSync(join(mods, path)), path);
    }
    for (const mod of readdirSync(mods)) {
      const scripts = tree(join(mods, mod)).filter((file) => file.endsWith("main.js"));
      assert.deepEqual(scripts, ["main.js"], mod);
    }
    assert.match(installedLayout(home), /"mod": "editor-files"/);
  },
);

// A stub repository with fresh builds and, dated before them, the root tsconfig.base.json and one file of a core
// package, the way a checkout holds them.
function stubWithFreshBuildsAndCorePackage() {
  const stub = stubWithFreshBuilds();
  const core = join(stub.copy, "src", "core", "kernel", "src");
  mkdirSync(core, { recursive: true });
  writeFileSync(join(stub.copy, "tsconfig.base.json"), "{}");
  writeFileSync(join(core, "index.ts"), "export {};");
  for (const path of [
    join(stub.copy, "tsconfig.base.json"),
    join(core, "index.ts"),
    core,
    join(core, ".."),
    join(core, "..", ".."),
  ]) {
    utimesSync(path, 1_000_000_000, 1_000_000_000);
  }
  return { ...stub, core };
}

const everyStubPlugin = (stub) => [stub.workspaces, stub.plugin, stub.agents, stub.browser];

test("an install builds every plugin when the root tsconfig.base.json changed after their builds", () => {
  const home = freshHome();
  const stub = stubWithFreshBuildsAndCorePackage();
  touchAfterBuild(join(stub.copy, "tsconfig.base.json"));
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(stubBuildRan(stub), everyStubPlugin(stub));
});

test("an install builds every plugin when a file of a core package changed after their builds", () => {
  const home = freshHome();
  const stub = stubWithFreshBuildsAndCorePackage();
  touchAfterBuild(join(stub.core, "index.ts"));
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(stubBuildRan(stub), everyStubPlugin(stub));
});

test("an install keeps every build when the tsconfig.base.json and the core package files are older than the builds", () => {
  const home = freshHome();
  const stub = stubWithFreshBuildsAndCorePackage();
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(stubBuildRan(stub), []);
});

test("an install without a tsconfig.base.json or a core package folder, as in an npm package, keeps the builds and fails on neither", () => {
  const home = freshHome();
  const stub = stubWithFreshBuilds();
  assert.ok(!existsSync(join(stub.copy, "src", "core")));
  const run = install(home, { installScript: stub.script });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(stubBuildRan(stub), []);
});
