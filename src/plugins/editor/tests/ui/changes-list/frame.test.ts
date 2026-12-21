// Test design: the frame of the Changes list (its header, its branch line and the divider between its two columns) and what the list does
// when the place it shows changes, as the mod ships it, mounted on the loop's scripted host over a fake Herdr and a fake git repository.
//
// | Case                  | Level                  | Scenario                                                      | Asserts                                                                       |
// | the header            | mounted, scripted host | files in the three sections                                   | the distinct file count                                                       |
// | the branch line       | mounted                | a branch checked out, a folder outside a repository           | the name and the three sync buttons; no line                                  |
// | the divider           | mounted                | the stored height, a frame measured, a drag, a reopen         | the lower panel's size clamped to the frame; the drag stored; the next view starts at it |
// | a read that fails     | mounted                | git refuses its status, then answers                          | the reason shows where the files would be, and the next read clears it        |
// | another folder        | mounted                | a typed message, then the focus moves                         | the box starts empty, the watch of the first folder ends, the second's starts |
// | another machine       | mounted                | the focused space moves to another machine                    | the list reads again and starts no watch                                      |
// | a worktree opened     | mounted                | a click on a worktree of a repository on another machine      | the space opens on that machine                                               |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode, type ScriptedHost } from "../diff-pane/loop.ts";
import { SPLIT_KEY } from "#list/split.ts";
import {
  FakeRepo,
  ROOT,
  allTexts,
  byId,
  callArgs,
  clickSection,
  drawn,
  fake,
  fileRows,
  focusTerminalIn,
  mountChanges,
  type,
  work,
} from "./rig.ts";

let repo: FakeRepo;

beforeEach(() => {
  fake.resetWorld();
  focusTerminalIn(ROOT);
  repo = new FakeRepo();
  repo.install();
  repo.entries = [{ xy: " M", path: "a.ts", add: 1, del: 0 }];
  repo.branches = [{ name: "main", current: true }];
  repo.worktrees = [{ path: ROOT, branch: "main" }];
});

/** The divider's group. */
const divider = (host: ScriptedHost): ElementNode => {
  const group = findNode(drawn(host), (node) => node.tag === "v_resizable");
  if (group === undefined) throw new Error("the list draws no divider");
  return group;
};

/** The size the lower panel is drawn with. */
const lowerSize = (host: ScriptedHost): unknown => {
  const panels = divider(host).children.filter((child): child is ElementNode => typeof child !== "string");
  return callArgs(panels[1], "size")?.[0];
};

/** Reports the height the frame was measured at, as the host does. */
async function measure(host: ScriptedHost, height: number): Promise<void> {
  const handler = callArgs(byId(drawn(host), "changes-split-frame"), "on_size_change")?.[0];
  if (typeof handler !== "function") throw new Error("the frame has no size handler");
  handler({ height }, { notify: () => host.invalidate() });
  await work(host);
}

describe("the header", () => {
  it("counts the distinct files of every section, a file changed on both sides once", async () => {
    repo.entries = [
      { xy: "M ", path: "s.ts", add: 3, del: 1 },
      { xy: " M", path: "a.ts", add: 2, del: 4 },
      { xy: "MM", path: "both.ts", add: 5, del: 0 },
    ];
    const host = await mountChanges();
    const texts = allTexts(host);
    assert.ok(texts.includes("Changes"));
    assert.ok(texts.includes("3 files"), texts.join("|"));
  });
});

describe("the branch line", () => {
  it("names the branch and offers fetch, pull and push", async () => {
    const host = await mountChanges();
    assert.ok(byId(drawn(host), "branch-line"), "the branch line is drawn");
    assert.ok(allTexts(host).includes("main"));
    for (const kind of ["fetch", "pull", "push"]) assert.ok(byId(drawn(host), `sync-${kind}`), `${kind} button`);
  });

  it("draws no branch line outside a repository", async () => {
    repo.isRepository = false;
    const host = await mountChanges();
    assert.equal(byId(drawn(host), "branch-line"), undefined);
  });
});

describe("the divider", () => {
  it("starts the lower panel at 260 px with nothing stored", async () => {
    assert.equal(lowerSize(await mountChanges()), 260);
  });

  it("keeps a stored height clear of the upper column once the frame is measured, and never under 100 px", async () => {
    fake.world.shared[SPLIT_KEY] = 400;
    const host = await mountChanges();
    assert.equal(lowerSize(host), 400, "no frame measured yet");
    await measure(host, 300);
    assert.equal(lowerSize(host), 140, "the frame's height less 160 px");
    await measure(host, 150);
    assert.equal(lowerSize(host), 100, "never under 100 px");
  });

  it("starts at the height stored by an earlier view", async () => {
    fake.world.shared[SPLIT_KEY] = 333;
    const host = await mountChanges();
    assert.equal(lowerSize(host), 333);
  });

  it("stores the lower panel's height when the divider is dragged, and the next view starts there", async () => {
    const host = await mountChanges();
    const resize = callArgs(divider(host), "on_resize")?.[0];
    if (typeof resize !== "function") throw new Error("the divider has no resize handler");
    resize([400, 240]);
    await work(host);
    assert.deepEqual(
      fake.setShares.filter((share) => share.key === SPLIT_KEY),
      [{ key: SPLIT_KEY, value: 240 }],
    );
    host.close();
    const again = await mountChanges();
    assert.equal(lowerSize(again), 240);
  });
});

describe("a read that fails", () => {
  it("shows the reason where the files would be, and the next read that works clears it", async () => {
    const answer = fake.world.exec;
    fake.world.exec = (call) =>
      call.args.includes("status") ? { code: 128, stdout: "", stderr: "fatal: broken index" } : answer(call);
    const host = await mountChanges();
    assert.ok(
      fileRows(host).some((row) => row.text.some((piece) => piece.includes("broken index"))),
      "the reason is drawn",
    );
    fake.world.exec = answer;
    host.advance(10000);
    await work(host);
    assert.ok(!allTexts(host).some((text) => text.includes("broken index")));
    assert.deepEqual(
      fileRows(host).map((row) => row.key),
      ["header:changes", "changes:a.ts"],
    );
  });
});

describe("the place the list shows changes", () => {
  it("starts the box over for another folder, ends the first folder's watch and starts the second's", async () => {
    const host = await mountChanges();
    await type(host, "half a message");
    assert.deepEqual(
      fake.watches.map((watch) => watch.path),
      [ROOT],
    );
    repo.entries = [{ xy: " M", path: "other.ts", add: 1, del: 0 }];
    focusTerminalIn("/elsewhere");
    host.invalidate();
    await work(host);
    assert.equal(fake.watches[0]?.cancelled, true, "the first folder's watch ended");
    assert.ok(
      fake.watches.some((watch) => watch.path === ROOT && !watch.cancelled),
      "a watch of the repository is waiting",
    );
    const field = findNode(drawn(host), (node) => node.tag === "Input")?.args?.[0] as { value(): string } | undefined;
    assert.equal(field?.value(), "", "the commit box starts empty");
  });

  it("reads again for another machine and watches nothing there", async () => {
    const host = await mountChanges();
    assert.equal(repo.reads, 1);
    const [space] = fake.world.spaces;
    if (space !== undefined) space.machine = "remote-1";
    host.invalidate();
    await work(host);
    assert.equal(repo.reads, 2);
    assert.equal(fake.watches.length, 1, "no watch starts for the other machine");
  });
});

describe("a worktree is opened on another machine", () => {
  it("opens the space on the machine the list shows", async () => {
    repo.worktrees = [
      { path: ROOT, branch: "main" },
      { path: "/w-topic", branch: "topic" },
    ];
    const [space] = fake.world.spaces;
    if (space !== undefined) space.machine = "remote-1";
    const host = await mountChanges();
    await clickSection(host, "worktree:/w-topic");
    assert.deepEqual(fake.runs, [{ name: "space.new", args: { folder: "/w-topic", machine: "remote-1" } }]);
  });
});
