// Test design: the file tree as the mod ships it, mounted on the loop's scripted host over a fake Herdr and a fake machine, driven the
// way a person and the host drive it: a focus in a space, clicks on rows, a folder wake, the clock, and the view closing.
//
// | Case               | Level                  | Scenario                                              | Asserts                                                          |
// | the first draw     | mounted, scripted host | a space with a folder of two files and a folder       | the rows in order, each with its icon; the folder's name in the header |
// | expanding          | mounted                | a click on a folder row                               | its children drawn under it, indented, with the open chevron and icon |
// | opening a file     | mounted                | a click on a file row                                 | one run that splits an editor pane right of the focused pane     |
// | a refresh          | mounted                | the clock passes, a watch wakes                       | a file added on the machine appears each time                    |
// | the git marks      | mounted                | a repository with a modified and an untracked file    | each row carries its mark                                        |
// | the states         | mounted                | no folder; a folder that cannot be listed             | "No folder"; the error                                           |
// | the watch          | mounted                | a local folder, a folder on a machine, the view closing | watched locally only; cancelled when the view closes             |
// | a folder is gone   | mounted                | an open folder deleted on the machine; one that fails while listed; git unreadable | the new file drawn and the folder's children not; the rows kept and the error drawn; the rows drawn |
// | a chat pane        | mounted                | the focus moves to the chat of another space, then to an editor of a third | the folder of the terminal behind the chat; the third space's |
// | a pointer move     | mounted                | the pointer over a row                                | the row only restyles; no redraw                                 |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  answerMachine,
  byId,
  callArgs,
  clickRow,
  drawn,
  emptyMachine,
  fake,
  focusModIn,
  focusTerminalIn,
  foldersOf,
  iconsOf,
  listed,
  machine,
  mountTree,
  rowIds,
  texts,
} from "./rig.ts";

beforeEach(() => {
  fake.resetWorld();
  emptyMachine();
  answerMachine();
  focusTerminalIn("/w");
  machine.folders.set("/w", listed("f", "package.json") + listed("d", "src") + listed("f", "a.ts"));
  machine.folders.set("/w/src", listed("f", "index.ts") + listed("d", "lib"));
});

describe("the first draw", () => {
  it("lists the folder's rows, folders first and then by name, each with the icon of its kind", async () => {
    const host = await mountTree();
    assert.deepEqual(rowIds(host), ["file-src", "file-a.ts", "file-package.json"]);
    assert.equal(iconsOf(host, "src").icon, "mods/editor-files/icons/folder-src.svg");
    assert.equal(iconsOf(host, "a.ts").icon, "mods/editor-files/icons/typescript.svg");
    assert.equal(iconsOf(host, "package.json").icon, "mods/editor-files/icons/nodejs.svg");
    assert.equal(iconsOf(host, "src").chevron, "mods/editor-files/chevron-right.svg");
  });

  it("names the folder in the header", async () => {
    const host = await mountTree();
    assert.deepEqual(texts(byId(drawn(host), "files") ?? "").slice(0, 2), ["Files", "w"]);
  });

  it("draws the light variant of an icon when the app is not dark", async () => {
    fake.world.settings = { dark: false };
    machine.folders.set("/w", listed("f", "a.toml"));
    const host = await mountTree();
    assert.equal(iconsOf(host, "a.toml").icon, "mods/editor-files/icons/toml_light.svg");
  });
});

describe("a folder row is clicked", () => {
  it("draws its children under it once the listing answers, with the open chevron and icon", async () => {
    const host = await mountTree();
    await clickRow(host, "src");
    assert.deepEqual(rowIds(host), ["file-src", "file-src/lib", "file-src/index.ts", "file-a.ts", "file-package.json"]);
    assert.equal(iconsOf(host, "src").chevron, "mods/editor-files/chevron-down.svg");
    assert.equal(iconsOf(host, "src").icon, "mods/editor-files/icons/folder-src-open.svg");
    assert.equal(callArgs(byId(drawn(host), "file-src/lib"), "pl")?.[0], 8 + 18);
  });

  it("lists the folder once however often it is folded and opened while the listing is coming", async () => {
    const host = await mountTree();
    const before = fake.execCalls.filter((call) => foldersOf(call).includes("/w/src")).length;
    const handler = callArgs(byId(drawn(host), "file-src"), "on_click")?.[0] as (e: object, cx: object) => void;
    const cx = { notify: () => host.invalidate() };
    handler({}, cx);
    handler({}, cx);
    handler({}, cx);
    host.settle();
    await host.idle();
    assert.equal(fake.execCalls.filter((call) => foldersOf(call).includes("/w/src")).length - before, 1);
  });

  it("folds it again, drawing the rows it had before", async () => {
    const host = await mountTree();
    await clickRow(host, "src");
    await clickRow(host, "src");
    assert.deepEqual(rowIds(host), ["file-src", "file-a.ts", "file-package.json"]);
  });

  it("shows the error and leaves the folder folded when it cannot be listed", async () => {
    machine.folders.delete("/w/src");
    const host = await mountTree();
    await clickRow(host, "src");
    assert.deepEqual(rowIds(host), ["file-src", "file-a.ts", "file-package.json"]);
    assert.ok(texts(drawn(host)).includes("Error: Cannot list this folder"));
  });
});

describe("a file row is clicked", () => {
  it("splits a new editor pane right of the focused pane, once", async () => {
    const host = await mountTree();
    await clickRow(host, "a.ts");
    assert.deepEqual(fake.runs, [
      {
        name: "pane.split",
        args: { direction: "right", pane: "pane-1", mod: "editor", props: { path: "/w/a.ts", on: null } },
      },
    ]);
  });

  it("focuses the editor pane that already shows the file", async () => {
    fake.world.panes = [
      { pane: "pane-1", tab: "tab-1", cwd: null },
      { pane: "editor-1", mod: "editor", tab: "tab-1", cwd: null },
    ];
    fake.world.claims = { "editor-1": { token: "t", path: "/w/a.ts" } };
    const host = await mountTree();
    await clickRow(host, "a.ts");
    assert.deepEqual(fake.runs, [{ name: "pane.focus", args: { pane: "editor-1" } }]);
  });

  it("shows the error when the host cannot open the file", async () => {
    fake.world.failRun = new Error("no such pane");
    const host = await mountTree();
    await clickRow(host, "a.ts");
    assert.ok(texts(drawn(host)).includes("Error: no such pane"));
  });
});

describe("the tree is refreshed", () => {
  it("lists the folders again every thirty seconds while the folder is watched", async () => {
    const host = await mountTree();
    machine.folders.set("/w", listed("f", "a.ts") + listed("f", "new.ts"));
    host.advance(29_999);
    await host.idle();
    assert.equal(rowIds(host).includes("file-new.ts"), false);
    host.advance(1);
    await host.idle();
    assert.equal(rowIds(host).includes("file-new.ts"), true);
  });

  it("lists them again, open folders too, when the folder changes", async () => {
    const host = await mountTree();
    await clickRow(host, "src");
    machine.folders.set("/w/src", listed("f", "index.ts") + listed("f", "added.ts"));
    fake.watches[0]?.wake(["/w/src/added.ts"]);
    await host.idle();
    assert.ok(rowIds(host).includes("file-src/added.ts"));
  });

  it("watches the folder again after a refresh once its watch failed", async () => {
    const host = await mountTree();
    assert.equal(fake.watches.length, 1);
    fake.world.failWatch = new Error("watch ended");
    fake.watches[0]?.wake(["/w/a.ts"]);
    await host.idle();
    fake.world.failWatch = undefined;
    host.advance(10_000);
    await host.idle();
    assert.equal(fake.watches.length, 2);
  });

  it("draws a new file and no longer the children of an open folder that was deleted", async () => {
    const host = await mountTree();
    await clickRow(host, "src");
    assert.ok(rowIds(host).includes("file-src/index.ts"));
    machine.folders.delete("/w/src");
    machine.folders.set("/w", listed("f", "package.json") + listed("f", "a.ts") + listed("f", "new.ts"));
    host.advance(30_000);
    await host.idle();
    assert.deepEqual(rowIds(host), ["file-a.ts", "file-new.ts", "file-package.json"]);
    assert.equal(
      texts(drawn(host)).some((text) => text.startsWith("Error")),
      false,
    );
  });

  it("keeps the rows of an open folder that cannot be listed while the root still holds it, and draws the error", async () => {
    const host = await mountTree();
    await clickRow(host, "src");
    machine.folders.delete("/w/src");
    machine.folders.set("/w", listed("f", "package.json") + listed("d", "src") + listed("f", "new.ts"));
    host.advance(30_000);
    await host.idle();
    assert.deepEqual(rowIds(host), [
      "file-src",
      "file-src/lib",
      "file-src/index.ts",
      "file-new.ts",
      "file-package.json",
    ]);
    assert.ok(texts(drawn(host)).includes("Error: Cannot list this folder"));
  });

  it("draws the rows without git marks when git cannot be read", async () => {
    fake.world.exec = (call) => {
      if (call.command === "git") throw new Error("git is not installed");
      return { code: 0, stdout: `${machine.folders.get("/w")}=\0ok\0`, stderr: "" };
    };
    const host = await mountTree();
    assert.deepEqual(rowIds(host), ["file-src", "file-a.ts", "file-package.json"]);
    assert.equal(
      texts(drawn(host)).some((text) => text.startsWith("Error")),
      false,
    );
  });
});

describe("the programs a refresh runs", () => {
  /** What the tree ran since the call `from`: git's first argument, or the folders one listing named. */
  const ranSince = (from: number): string[] =>
    fake.execCalls.slice(from).map((call) => (call.command === "git" ? "git" : foldersOf(call).join(" ")));

  it("are one listing for the root and every open folder, and git's", async () => {
    machine.status = "";
    machine.folders.set("/w/src/lib", "");
    const host = await mountTree();
    await clickRow(host, "src");
    await clickRow(host, "src/lib");
    const from = fake.execCalls.length;
    fake.watches[0]?.wake(["/w/a.ts"]);
    await host.idle();
    assert.deepEqual(ranSince(from).sort(), ["/w /w/src /w/src/lib", "git", "git"]);
  });

  it("are none while the window is not on screen, and one refresh once it is back", async () => {
    const host = await mountTree();
    const from = fake.execCalls.length;
    fake.world.window.visible = false;
    host.advance(30_000);
    await host.idle();
    fake.watches[0]?.wake(["/w/a.ts"]);
    await host.idle();
    assert.deepEqual(ranSince(from), []);
    machine.folders.set("/w", listed("f", "later.ts"));
    fake.world.window.visible = true;
    host.invalidate();
    host.settle();
    await host.idle();
    assert.deepEqual(rowIds(host), ["file-later.ts"]);
    assert.equal(ranSince(from).length, 2);
  });

  it("are none while the sidebar shows another view, and one refresh once it shows the tree again", async () => {
    const stack = (active: string) => ({
      type: "stack",
      active,
      children: [
        { id: "files", type: "block", content: { mod: "editor-files" } },
        { id: "changes", type: "block", content: { mod: "editor-changes" } },
      ],
    });
    fake.world.layout = stack("files");
    const host = await mountTree();
    const from = fake.execCalls.length;
    fake.world.layout = stack("changes");
    fake.watches[0]?.wake(["/w/a.ts"]);
    await host.idle();
    assert.deepEqual(ranSince(from), []);
    fake.world.layout = stack("files");
    host.invalidate();
    host.settle();
    await host.idle();
    assert.equal(ranSince(from).length, 2);
  });

  it("come every ten seconds where the watch does not see the git folder, as a worktree's on macOS", async () => {
    machine.status = "";
    machine.gitFolder = "/main/.git/worktrees/w";
    fake.world.window.platform = "macos";
    const host = await mountTree();
    const from = fake.execCalls.length;
    host.advance(10_000);
    await host.idle();
    assert.equal(ranSince(from).length, 3);
  });
});

describe("the git marks", () => {
  it("draws the mark of each file the repository reports", async () => {
    machine.status = " M a.ts\0?? package.json\0";
    const host = await mountTree();
    const markOf = (path: string) => texts(byId(drawn(host), `file-${path}`) ?? "").at(-1);
    assert.deepEqual([markOf("a.ts"), markOf("package.json"), markOf("src")], ["M", "A", "src"]);
  });
});

describe("the states", () => {
  it("says there is no folder when the focus gives none", async () => {
    fake.world.focused = null;
    fake.world.spaces = [];
    const host = await mountTree();
    assert.ok(texts(drawn(host)).includes("No folder"));
    assert.equal(fake.execCalls.length, 0);
  });

  it("says there are no files for an empty folder", async () => {
    machine.folders.set("/w", "");
    const host = await mountTree();
    assert.ok(texts(drawn(host)).includes("No files"));
  });

  it("shows the error when the folder cannot be listed", async () => {
    machine.folders.delete("/w");
    const host = await mountTree();
    assert.ok(texts(drawn(host)).includes("Error: Cannot list this folder"));
  });

  it("says the list is limited when a folder holds more than 500 entries", async () => {
    machine.folders.set("/w", Array.from({ length: 501 }, (_, i) => listed("f", `f${i}`)).join(""));
    const host = await mountTree();
    assert.equal(rowIds(host).length, 500);
    assert.ok(texts(drawn(host)).includes("File list limited to 500 entries per folder and 5,000 total"));
  });

  it("moves to another space's folder when the space changes", async () => {
    const host = await mountTree();
    machine.folders.set("/other", listed("f", "elsewhere.md"));
    focusTerminalIn("/other");
    host.invalidate();
    host.settle();
    await host.idle();
    assert.deepEqual(rowIds(host), ["file-elsewhere.md"]);
  });

  it("shows the folder of the terminal behind a chat pane, and moves on with an editor of another space", async () => {
    const host = await mountTree();
    machine.folders.set("/project", listed("f", "chat.md"));
    machine.folders.set("/third", listed("f", "third.md"));
    const move = async () => {
      host.invalidate();
      host.settle();
      await host.idle();
      return rowIds(host);
    };
    fake.world.chatPanes = [["pane-space-2", "7"]];
    fake.world.terminals = [{ address: "7", cwd: "/project" }];
    focusModIn("space-2", "/opened-from", "chat-view");
    assert.deepEqual(await move(), ["file-chat.md"]);
    focusModIn("space-2", "/opened-from", "editor");
    fake.world.chatPanes = [];
    assert.deepEqual(await move(), ["file-chat.md"]);
    focusModIn("space-3", "/third", "editor");
    assert.deepEqual(await move(), ["file-third.md"]);
  });
});

describe("the folder watch", () => {
  it("watches the local folder shown", async () => {
    await mountTree();
    assert.deepEqual(
      fake.watches.map((watch) => watch.path),
      ["/w"],
    );
  });

  it("watches no folder on another machine, which is listed on the clock only", async () => {
    fake.world.spaces = [{ active: true, folder: "/srv", machine: "box" }];
    machine.folders.set("/srv", listed("f", "remote.txt"));
    const host = await mountTree();
    assert.equal(fake.watches.length, 0);
    assert.deepEqual(rowIds(host), ["file-remote.txt"]);
  });

  it("is cancelled when the view closes", async () => {
    const host = await mountTree();
    assert.equal(fake.watches[0]?.cancelled, false);
    host.close();
    assert.equal(fake.watches[0]?.cancelled, true);
  });
});

describe("a pointer moves over the tree", () => {
  it("styles a row's hover only, with no pointer handler on it, and draws nothing again", async () => {
    const host = await mountTree();
    const rendered = host.renders;
    const row = byId(drawn(host), "file-a.ts");
    const hover = callArgs(row, "hover")?.[0] as { calls: { name: string }[] } | undefined;
    assert.deepEqual(
      hover?.calls.map((call) => call.name),
      ["bg"],
    );
    assert.equal(
      row?.calls.some((call) => call.name === "on_hover" || call.name === "on_mouse_move"),
      false,
    );
    host.settle();
    await host.idle();
    assert.equal(host.renders, rendered);
  });
});
