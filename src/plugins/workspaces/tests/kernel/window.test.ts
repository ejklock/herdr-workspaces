import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { storeHome } from "#kernel/store.ts";
import {
  OPTIONAL_WINDOW_SOURCES,
  SIDEBAR_VIEWS,
  beginOpen,
  endOpen,
  focusReady,
  isNewWindowRequest,
  nextSidebarView,
  nextWindowRequestSeq,
  openPlan,
  runOpen,
  shownSidebarView,
  sidebarViews,
  switcherPopupHeight,
  tabPanelsNeedReset,
  windowHome,
  windowShared,
} from "#kernel/window.ts";

test("window home: a workspace's folder is named by its id under the windows folder", () => {
  assert.equal(windowHome("/Users/x", "acme"), "/Users/x/.config/herdr-app-windows/acme");
});

test("window home: Default has a folder no workspace id can name", () => {
  const home = windowHome("/Users/x", undefined);
  assert.equal(home, "/Users/x/.config/herdr-app-windows/_default");
  assert.equal(windowHome("/Users/x", null), home);
  assert.equal(windowHome("/Users/x", "_default"), undefined);
});

test("window home: an id that is not a lowercase slug gets no path", () => {
  for (const id of ["a/b", "..", "../x", "a b", "Acme", "", "a.b", 7, {}]) {
    assert.equal(windowHome("/Users/x", id), undefined, JSON.stringify(id));
  }
});

test("window home: a trailing slash on the user's home builds no double slash", () => {
  assert.equal(windowHome("/Users/x/", "acme"), "/Users/x/.config/herdr-app-windows/acme");
});

test("window home: a space's folder has a name neither a workspace nor Default can take, without its machine", () => {
  assert.equal(windowHome("/Users/x", "acme", "sp4d"), "/Users/x/.config/herdr-app-windows/_sp4d");
  assert.equal(windowHome("/Users/x", undefined, "box/sp4d"), "/Users/x/.config/herdr-app-windows/_sp4d");
  for (const space of ["default", "../sp4d/..", "sp4d.x", "box/", ""]) {
    assert.equal(windowHome("/Users/x", "acme", space), undefined, space);
  }
});

test("window shared: a window for a space asks for that space and not for the workspace's first", () => {
  const shared = windowShared(null, "acme", "/h", null, { space: "box/sp4d" });
  assert.equal(shared["workspaces.active"], "acme");
  assert.equal(shared["workspaces.window-space"], "box/sp4d");
  assert.equal(shared["workspaces.focus-first"], null);
  const later = windowShared(JSON.stringify(shared), "acme", "/h", null);
  assert.equal(later["workspaces.window-space"], null);
  assert.equal(later["workspaces.focus-first"], true);
});

test("window shared: the chats and the last files the opening window knows join the ones the window knew", () => {
  const file = (path) => ({ path, on: null, pane: "p1" });
  const own = JSON.stringify({
    "chat.panes": [
      ["p1", "7"],
      ["p2", "8"],
    ],
    "editor.last-files": { a: file("/old"), b: file("/b") },
  });
  const known = { chats: [["p2", "9"], ["p3", "10"], "broken"], files: { a: file("/new") }, panes: ["p1"] };
  const shared = windowShared(own, "acme", "/h", null, { known });
  assert.deepEqual(shared["chat.panes"], [
    ["p1", "7"],
    ["p2", "9"],
    ["p3", "10"],
  ]);
  assert.deepEqual(shared["editor.last-files"], { a: file("/new"), b: file("/b") });
});

test("window shared: Herdr's own keys stay and the four window keys are set", () => {
  const text = JSON.stringify({ "sidebar.width": 268, "space.colors": { a: "ansi1" }, layout: "main" });
  assert.deepEqual(windowShared(text, "acme", "/Users/x/.config/herdr-app"), {
    "sidebar.width": 268,
    "space.colors": { a: "ansi1" },
    layout: "Workspaces",
    "workspaces.active": "acme",
    "workspaces.home": "/Users/x/.config/herdr-app",
    "workspaces.focus-first": true,
  });
});

test("window shared: an absent, malformed or non-object file gives just the window keys", () => {
  const only = {
    layout: "Workspaces",
    "workspaces.active": null,
    "workspaces.home": "/h",
    "workspaces.focus-first": true,
  };
  for (const text of [null, undefined, "", "{not json", "[1,2]", "7", "null", '"x"']) {
    assert.deepEqual(windowShared(text, undefined, "/h"), only, String(text));
  }
});

test("window shared: another workspace's active id is replaced, and Default is null", () => {
  const text = JSON.stringify({ "workspaces.active": "other", "workspaces.home": "/old" });
  assert.equal(windowShared(text, "acme", "/h")["workspaces.active"], "acme");
  assert.equal(windowShared(text, "acme", "/h")["workspaces.home"], "/h");
  assert.equal(windowShared(text, undefined, "/h")["workspaces.active"], null);
});

test("window shared: the main home's welcome state is carried and no other key of it is", () => {
  const main = (v) => JSON.stringify({ "frame.welcomed": v, "sidebar.width": 300, layout: "workspaces" });
  const own = { "sidebar.width": 268, layout: "main" };
  const win = (extra) => JSON.stringify({ ...own, ...extra });
  assert.equal(windowShared(win({}), "a", "/h", main("finished"))["frame.welcomed"], "finished");
  assert.equal(
    windowShared(win({ "frame.welcomed": "started" }), "a", "/h", main("finished"))["frame.welcomed"],
    "finished",
  );
  const result = windowShared(win({}), "a", "/h", main("finished"));
  assert.equal(result["sidebar.width"], 268);
  assert.equal(result.layout, "Workspaces");
  const bare = windowShared(
    null,
    "a",
    "/h",
    JSON.stringify({ "frame.welcomed": "finished", "sidebar.width": 300, "agents.sort": "x" }),
  );
  assert.equal(bare["frame.welcomed"], "finished");
  assert.ok(!("sidebar.width" in bare));
  assert.ok(!("agents.sort" in bare));
});

test("window shared: a main home without a usable welcome value leaves the window's own value", () => {
  const kept = JSON.stringify({ "frame.welcomed": "started" });
  for (const mainText of [null, undefined, "", "{not json", "[1,2]", "7", "{}", '{"frame.welcomed":null}']) {
    assert.equal(windowShared(kept, "a", "/h", mainText)["frame.welcomed"], "started", String(mainText));
    assert.ok(!("frame.welcomed" in windowShared(null, "a", "/h", mainText)), String(mainText));
  }
});

test("window shared: the four window keys win over the main home's text", () => {
  const main = JSON.stringify({
    layout: "x",
    "workspaces.active": "z",
    "workspaces.home": "/z",
    "frame.welcomed": "finished",
  });
  const result = windowShared(null, "a", "/h", main);
  assert.deepEqual(
    [result.layout, result["workspaces.active"], result["workspaces.home"], result["workspaces.focus-first"]],
    ["Workspaces", "a", "/h", true],
  );
});

const planInput = {
  userHome: "/Users/x",
  mainHome: "/Users/x/.config/herdr-app",
  id: "acme",
  appHome: "/Users/x/.config/herdr-app",
  present: [
    "mods/editor",
    "mods/editor-files",
    "mods/editor-changes",
    "mods/editor-diff",
    "mods/editor-search",
    "mods/chat",
    "mods/chat-view",
    "mods/usage",
    "mods/pane-header",
    "mods/auto-tabs",
    "mods/browser",
    "helpers/reader-helper",
    "layouts/.state",
    "themes",
    "keys.json",
    "settings.json",
  ],
};

const WIN = "/Users/x/.config/herdr-app-windows/acme";

const targetsOf = (step) => [step.paths, step.to, step.path].flat().filter((p) => typeof p === "string");

test("open plan: checks the window is not running, makes folders, mirrors, writes shared state, then launches", () => {
  const plan = openPlan(planInput);
  assert.deepEqual(
    plan.map((s) => s.kind),
    ["running", "folders", "removeFolders", "remove", ...Array(18).fill("mirror"), "shared", "launch"],
  );
  assert.equal(plan[0].socket, `${WIN}/herdr-app.sock`);
  assert.deepEqual(
    plan.filter((s) => s.kind === "mirror").map((s) => [s.from, s.to, s.dir]),
    [
      ["/Users/x/.config/herdr-app/mods/workspaces", `${WIN}/mods/workspaces`, true],
      ["/Users/x/.config/herdr-app/mods/editor", `${WIN}/mods/editor`, true],
      ["/Users/x/.config/herdr-app/mods/editor-files", `${WIN}/mods/editor-files`, true],
      ["/Users/x/.config/herdr-app/mods/editor-changes", `${WIN}/mods/editor-changes`, true],
      ["/Users/x/.config/herdr-app/mods/editor-diff", `${WIN}/mods/editor-diff`, true],
      ["/Users/x/.config/herdr-app/mods/editor-search", `${WIN}/mods/editor-search`, true],
      ["/Users/x/.config/herdr-app/mods/chat", `${WIN}/mods/chat`, true],
      ["/Users/x/.config/herdr-app/mods/chat-view", `${WIN}/mods/chat-view`, true],
      ["/Users/x/.config/herdr-app/mods/usage", `${WIN}/mods/usage`, true],
      ["/Users/x/.config/herdr-app/mods/pane-header", `${WIN}/mods/pane-header`, true],
      ["/Users/x/.config/herdr-app/mods/auto-tabs", `${WIN}/mods/auto-tabs`, true],
      ["/Users/x/.config/herdr-app/mods/browser", `${WIN}/mods/browser`, true],
      ["/Users/x/.config/herdr-app/helpers/reader-helper", `${WIN}/helpers/reader-helper`, true],
      ["/Users/x/.config/herdr-app/layouts/Workspaces.json", `${WIN}/layouts/Workspaces.json`, false],
      ["/Users/x/.config/herdr-app/layouts/.state", `${WIN}/layouts/.state`, true],
      ["/Users/x/.config/herdr-app/keys.json", `${WIN}/keys.json`, false],
      ["/Users/x/.config/herdr-app/settings.json", `${WIN}/settings.json`, false],
      ["/Users/x/.config/herdr-app/themes", `${WIN}/themes`, true],
    ],
  );
  assert.deepEqual(plan.at(-2), {
    kind: "shared",
    path: `${WIN}/shared.json`,
    id: "acme",
    mainHome: "/Users/x/.config/herdr-app",
  });
});

test("open plan: writes only inside the window home and never inside the main home", () => {
  for (const step of openPlan(planInput)) {
    for (const target of targetsOf(step)) {
      assert.ok(target === WIN || target.startsWith(`${WIN}/`), target);
      assert.ok(!target.startsWith("/Users/x/.config/herdr-app/"), target);
    }
  }
});

test("open plan: a source that is absent gets no step", () => {
  const plan = openPlan({ ...planInput, present: [] });
  assert.deepEqual(
    plan.filter((s) => s.kind === "mirror").map((s) => s.to),
    [`${WIN}/mods/workspaces`, `${WIN}/layouts/Workspaces.json`],
  );
});

test("open plan: a mod is mirrored only when present, and the probe of the optional sources names no mod", () => {
  assert.ok(!OPTIONAL_WINDOW_SOURCES.some((path) => path.startsWith("mods/")));
  assert.ok(!OPTIONAL_WINDOW_SOURCES.includes("layouts/Workspaces.json"));
  const without = openPlan({ ...planInput, present: planInput.present.filter((p) => p !== "mods/auto-tabs") });
  assert.ok(!without.some((s) => s.to === `${WIN}/mods/auto-tabs`));
  assert.equal(without.filter((s) => s.kind === "mirror").length, 17);
});

test("open plan: every mod folder of the main home is mirrored, one the project does not name included", () => {
  const plan = openPlan({ ...planInput, present: ["mods/browser", "mods/someone-elses", "mods/workspaces"] });
  assert.deepEqual(
    plan.filter((s) => s.kind === "mirror" && s.to.startsWith(`${WIN}/mods/`)).map((s) => [s.from, s.to, s.dir]),
    ["workspaces", "browser", "someone-elses"].map((mod) => [
      `/Users/x/.config/herdr-app/mods/${mod}`,
      `${WIN}/mods/${mod}`,
      true,
    ]),
  );
});

test("open plan: a mod folder the open removes is not mirrored back from the main home", () => {
  const plan = openPlan({
    ...planInput,
    present: ["mods/my-files", "mods/My-Changes", "mods/my-diff", "mods/my-notes"],
  });
  assert.deepEqual(
    plan.filter((s) => s.kind === "mirror").map((s) => s.to),
    [`${WIN}/mods/workspaces`, `${WIN}/mods/my-notes`, `${WIN}/layouts/Workspaces.json`],
  );
});

test("open plan: the chat's helper is mirrored into a folder made for it, and neither is there without it", () => {
  const foldersOf = (plan) => plan.find((s) => s.kind === "folders").paths;
  const helper = {
    kind: "mirror",
    dir: true,
    spare: "the chat's helper",
    from: "/Users/x/.config/herdr-app/helpers/reader-helper",
  };
  const withHelper = openPlan({ ...planInput, present: ["helpers/reader-helper"] });
  assert.deepEqual(
    withHelper.find((s) => s.kind === "mirror" && s.from === helper.from),
    { ...helper, to: `${WIN}/helpers/reader-helper` },
  );
  assert.ok(foldersOf(withHelper).includes(`${WIN}/helpers`));
  const without = openPlan({ ...planInput, present: [] });
  assert.ok(!foldersOf(without).includes(`${WIN}/helpers`));
  assert.ok(!without.some((s) => s.kind === "mirror" && s.to.startsWith(`${WIN}/helpers`)));
});

test("open plan: the layout clicks folder is optional and only listed when present", () => {
  assert.ok(OPTIONAL_WINDOW_SOURCES.includes("layouts/.state"));
  const without = openPlan({ ...planInput, present: planInput.present.filter((p) => p !== "layouts/.state") });
  assert.ok(!without.some((s) => s.to === `${WIN}/layouts/.state`));
  assert.equal(without.filter((s) => s.kind === "mirror").length, 17);
});

test("open plan: the earlier lower-case layout file is removed before the mirror copies the new one", () => {
  for (const present of [planInput.present, []]) {
    const plan = openPlan({ ...planInput, present });
    const removal = plan.findIndex((s) => s.kind === "remove");
    assert.deepEqual(plan[removal], { kind: "remove", path: `${WIN}/layouts/workspaces.json` });
    assert.ok(removal > plan.findIndex((s) => s.kind === "folders"));
    assert.ok(removal < plan.findIndex((s) => s.kind === "mirror" && s.to === `${WIN}/layouts/Workspaces.json`));
  }
});

test("open plan: the earlier my- mod folders are removed from the window home after its folders and before the mirrors", () => {
  const plan = openPlan(planInput);
  const step = plan.find((s) => s.kind === "removeFolders");
  assert.deepEqual(step, {
    kind: "removeFolders",
    paths: [`${WIN}/mods/my-files`, `${WIN}/mods/my-changes`, `${WIN}/mods/my-diff`],
  });
  assert.ok(step.paths.every((p) => p.startsWith(`${WIN}/mods/`)));
  assert.ok(plan.indexOf(step) > plan.findIndex((s) => s.kind === "folders"));
  assert.ok(plan.indexOf(step) < plan.findIndex((s) => s.kind === "mirror"));
});

test("open plan: an id with no window home gives no plan", () => {
  assert.equal(openPlan({ ...planInput, id: "Acme" }), undefined);
});

test("open plan: a window home equal to this window's app home gives no plan", () => {
  assert.equal(openPlan({ ...planInput, appHome: WIN }), undefined);
});

test("open plan: launches a new Herdr process with the window home as its app home", () => {
  assert.deepEqual(openPlan(planInput).at(-1), {
    kind: "launch",
    command: "/usr/bin/open",
    args: ["-n", "-b", "dev.herdr.app", "--env", `HERDR_APP_HOME=${WIN}`],
  });
});

test("open plan: Default opens its own folder and sets no active workspace", () => {
  const plan = openPlan({ ...planInput, id: undefined });
  const dflt = "/Users/x/.config/herdr-app-windows/_default";
  assert.equal(plan.at(-1).args.at(-1), `HERDR_APP_HOME=${dflt}`);
  assert.equal(plan.at(-2).id, undefined);
});

test("open plan: from a workspace window it copies from the main home the window's shared state names", () => {
  const inside = { ...planInput, appHome: "/Users/x/.config/herdr-app-windows/beta" };
  const plan = openPlan({ ...inside, mainHome: storeHome("/Users/x/.config/herdr-app", inside.appHome) });
  assert.equal(plan.find((s) => s.kind === "mirror").from, "/Users/x/.config/herdr-app/mods/workspaces");
  assert.equal(plan.at(-2).mainHome, "/Users/x/.config/herdr-app");
});

test("an open of a window home already being opened is refused, and the home is free once that open ends", () => {
  const opening = new Set();
  assert.equal(beginOpen(opening, "/h/a"), true);
  assert.equal(beginOpen(opening, "/h/a"), false);
  assert.equal(beginOpen(opening, "/h/b"), true);
  endOpen(opening, "/h/a");
  assert.equal(beginOpen(opening, "/h/a"), true);
  assert.equal(beginOpen(opening, "/h/b"), false);
});

test("a home is free again after an open that failed", () => {
  const opening = new Set();
  beginOpen(opening, "/h/a");
  try {
    throw new Error("boom");
  } catch {
    // the failed open still releases its home
  } finally {
    endOpen(opening, "/h/a");
  }
  assert.equal(beginOpen(opening, "/h/a"), true);
});

test("the first space is selected only with the focus flag, a store read from disk, and the workspace in it", () => {
  const present = { id: "base" };
  assert.equal(focusReady({ flag: false, storeRead: true, id: undefined, active: undefined }), false);
  assert.equal(focusReady({ flag: false, storeRead: true, id: "base", active: present }), false);
  assert.equal(focusReady({ flag: true, storeRead: false, id: undefined, active: undefined }), false);
  assert.equal(focusReady({ flag: true, storeRead: true, id: undefined, active: undefined }), true);
  assert.equal(focusReady({ flag: true, storeRead: false, id: "base", active: present }), false);
  assert.equal(focusReady({ flag: true, storeRead: true, id: "base", active: undefined }), false);
  assert.equal(focusReady({ flag: true, storeRead: true, id: "base", active: present }), true);
});

function openFlow({ start, answersAt = Infinity, opening = new Set() }) {
  const log = { probes: 0, sleeps: 0, starts: 0, clock: 0 };
  const io = {
    opening,
    key: "/h/a",
    start: async () => {
      log.starts += 1;
      return start();
    },
    probe: async () => {
      log.probes += 1;
      return log.probes >= answersAt;
    },
    sleep: async (ms) => {
      log.sleeps += 1;
      log.clock += ms;
    },
    now: () => log.clock,
  };
  return { io, log, opening };
}

test("an open whose step before the launch fails frees its home at once and waits for nothing", async () => {
  const { io, log, opening } = openFlow({ start: async () => ({ error: "Copying: boom" }) });
  const result = await runOpen(io);
  assert.deepEqual(result, { error: "Copying: boom" });
  assert.equal(log.probes, 0);
  assert.equal(opening.has("/h/a"), false);
});

test("an open whose launch fails frees its home at once and waits for nothing", async () => {
  const { io, log, opening } = openFlow({ start: async () => ({ error: "Starting Herdr: no" }) });
  const result = await runOpen(io);
  assert.deepEqual(result, { error: "Starting Herdr: no" });
  assert.equal(log.probes, 0);
  assert.equal(opening.has("/h/a"), false);
});

test("an open that launches holds its home through the probes and frees it once the socket answers", async () => {
  const opening = new Set();
  const held = [];
  const { io, log } = openFlow({ start: async () => ({ launched: true }), answersAt: 3, opening });
  const probe = io.probe;
  io.probe = async () => {
    held.push(opening.has("/h/a"));
    return probe();
  };
  const result = await runOpen(io);
  assert.deepEqual(result, {});
  assert.equal(log.probes, 3);
  assert.deepEqual(held, [true, true, true]);
  assert.equal(opening.has("/h/a"), false);
});

test("an open whose socket never answers frees its home once 15 seconds have passed", async () => {
  const { io, log, opening } = openFlow({ start: async () => ({ launched: true }) });
  const heldAt = [];
  const probe = io.probe;
  io.probe = async () => {
    heldAt.push([log.clock, opening.has("/h/a")]);
    return probe();
  };
  const result = await runOpen(io);
  assert.deepEqual(result, {});
  assert.ok(log.clock >= 15000, `waited only ${log.clock} ms`);
  assert.ok(log.clock < 17000, `waited ${log.clock} ms`);
  assert.ok(heldAt.every(([at, held]) => (at < 15000 ? held : true)));
  assert.equal(opening.has("/h/a"), false);
});

test("a second open of a home being held is refused and runs nothing, while another home is allowed and the same home is allowed after the release", async () => {
  const opening = new Set();
  const first = openFlow({ start: async () => ({ launched: true }), answersAt: 2, opening });
  const second = openFlow({ start: async () => ({ launched: true }), answersAt: 1, opening });
  const other = openFlow({ start: async () => ({ launched: true }), answersAt: 1, opening });
  other.io.key = "/h/b";
  let refused;
  let allowed;
  const probe = first.io.probe;
  first.io.probe = async () => {
    refused ??= await runOpen(second.io);
    allowed ??= await runOpen(other.io);
    return probe();
  };
  await runOpen(first.io);
  assert.deepEqual(refused, { refused: true });
  assert.equal(second.log.starts, 0);
  assert.equal(second.log.probes, 0);
  assert.deepEqual(allowed, {});
  assert.equal(other.log.starts, 1);
  const again = await runOpen(second.io);
  assert.deepEqual(again, {});
  assert.equal(second.log.starts, 1);
});

test("sidebar view: the rail lists the three views in order with icons that exist", () => {
  assert.deepEqual(
    SIDEBAR_VIEWS.map((v) => [v.id, v.icon]),
    [
      ["sidebar-spaces", "layers"],
      ["files", "files"],
      ["changes", "git-compare"],
    ],
  );
  for (const view of SIDEBAR_VIEWS)
    assert.ok(existsSync(new URL(`../../mods/workspaces/${view.icon}.svg`, import.meta.url)), view.icon);
});

test("sidebar view: a click moves to the next view and wraps at the end", () => {
  assert.equal(nextSidebarView("sidebar-spaces"), "files");
  assert.equal(nextSidebarView("files"), "changes");
  assert.equal(nextSidebarView("changes"), "sidebar-spaces");
});

test("sidebar view: an unknown or missing active view goes to the first", () => {
  assert.equal(nextSidebarView("nope"), "sidebar-spaces");
  assert.equal(nextSidebarView(undefined), "sidebar-spaces");
});

const stackWith = (...ids) => ({ id: "sidebar-views", children: ids.map((id) => ({ id })) });

const withSearch = stackWith("sidebar-spaces", "files", "changes", "search");

const withoutSearch = stackWith("sidebar-spaces", "files", "changes");

test("sidebar view: Search is listed after Changes only when the layout's stack has the search block", () => {
  assert.deepEqual(
    sidebarViews(withSearch).map((v) => v.id),
    ["sidebar-spaces", "files", "changes", "search"],
  );
  assert.deepEqual(
    sidebarViews(withoutSearch).map((v) => v.id),
    ["sidebar-spaces", "files", "changes"],
  );
  assert.deepEqual(
    sidebarViews(undefined).map((v) => v.id),
    ["sidebar-spaces", "files", "changes"],
  );
  assert.equal(sidebarViews(withSearch).at(-1).label, "Search");
});

test("sidebar view: the Search icon exists and is not the picker's search icon", () => {
  const icon = sidebarViews(withSearch).at(-1).icon;
  assert.notEqual(icon, "search");
  assert.ok(existsSync(new URL(`../../mods/workspaces/${icon}.svg`, import.meta.url)), icon);
});

test("sidebar view: a click cycles through the views shown, Search included when present", () => {
  const views = sidebarViews(withSearch);
  assert.equal(nextSidebarView("changes", views), "search");
  assert.equal(nextSidebarView("search", views), "sidebar-spaces");
  assert.equal(nextSidebarView("changes", sidebarViews(withoutSearch)), "sidebar-spaces");
});

test("sidebar view: an active search id without the block goes to the first view", () => {
  const views = sidebarViews(withoutSearch);
  assert.equal(shownSidebarView("search", views), "sidebar-spaces");
  assert.equal(nextSidebarView("search", views), "sidebar-spaces");
  assert.equal(shownSidebarView("search", sidebarViews(withSearch)), "search");
  assert.equal(shownSidebarView("files", views), "files");
});

test("tab panels: the header writes an empty list unless the key already holds one", () => {
  for (const value of [undefined, null, ["files", "changes"], ["files"], "files"]) {
    assert.equal(tabPanelsNeedReset(value), true, JSON.stringify(value));
  }
  assert.equal(tabPanelsNeedReset([]), false);
});

test("switcher height: counts every row, the separator and the padding, capped at 480", () => {
  const cases = [
    [0, 115],
    [1, 147],
    [10, 435],
    [11, 467],
    [12, 480],
    [50, 480],
  ];
  for (const [workspaces, height] of cases)
    assert.equal(switcherPopupHeight(workspaces), height, `${workspaces} workspaces`);
});

test("window request: a request is new only when its seq is above the one the header handled", () => {
  assert.equal(isNewWindowRequest({ id: "a", seq: 6 }, 5), true);
  assert.equal(isNewWindowRequest({ id: null, seq: 6 }, 5), true);
  assert.equal(isNewWindowRequest({ id: "a", seq: 5 }, 5), false);
  assert.equal(isNewWindowRequest({ id: "a", seq: 4 }, 5), false);
});

test("window request: no request or a malformed value is never new", () => {
  for (const value of [undefined, null, "a", 7, {}, { id: "a" }, { id: "a", seq: "9" }, { id: "a", seq: NaN }]) {
    assert.equal(isNewWindowRequest(value, 5), false, JSON.stringify(value));
  }
});

test("next window request seq follows the stored request and always counts as new", () => {
  const cases = [
    [undefined, 1],
    [null, 1],
    [{ id: "a", seq: 0 }, 1],
    [{ id: "a", seq: 41 }, 42],
    [{ id: null, seq: 41 }, 42],
    [{ seq: "9" }, 1],
    [{ seq: NaN }, 1],
    [{ seq: Infinity }, 1],
    ["text", 1],
  ];
  for (const [stored, expected] of cases) {
    const next = nextWindowRequestSeq(stored);
    assert.equal(next, expected);
    const handled = Number.isFinite(stored?.seq) ? stored.seq : 0;
    assert.equal(isNewWindowRequest({ seq: next }, handled), true);
  }
});
