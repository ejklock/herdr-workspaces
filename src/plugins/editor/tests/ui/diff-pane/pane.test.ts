// Test design: the diff pane as the mod ships it, mounted on the loop's scripted host over a fake Herdr, driven the way a person
// and the Changes list drive it: a target in a shared slot, clicks on the header's buttons, a click on a hidden-lines row.
//
// | Case                    | Level                  | Scenario                                              | Asserts                                                   |
// | a new target            | mounted, scripted host | fold, cursor and notice set, then another file shown  | two changes again, folded again, no notice                |
// | a stale load            | mounted                | the first file's diff answers after the second's      | the second file stays on screen                           |
// | a message               | mounted                | the next file's diff fails                            | the message shows and the first file's rows are gone      |
// | stepping                | mounted                | next, next, previous, previous                        | the position stays within the stops; the list scrolls to each stop centred |
// | expanding               | mounted                | a hidden-lines row, then a key that is none           | the rows unfold; the other key changes nothing            |
// | the colours             | mounted                | a TypeScript file with a keyword and a number, under two themes | each in the colour its theme gives it; the rest in the text colour |
// | the wrap toggle         | mounted                | the wrap button twice                                 | the shared key is written; the wrapped list, then the virtual list, then the wrapped list |
// | open in editor          | mounted                | a claimed file, an unclaimed one, no pane, a failure  | focus, split, new tab, and the notice on a failure        |
// | a file at a line        | mounted                | a place target                                        | the file is drawn whole and the list scrolls to the line, once |
// | the folder watch        | mounted                | a working-tree file, a wake, a file on a machine      | a wake loads again; a remote file reloads every 10 s instead |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { elementTree, forgetScrollHandles, scrollHandles, type ScriptedHost } from "./loop.ts";
import {
  CLAIMS_KEY,
  WRAP_KEY,
  answerGit,
  byId,
  callArgs,
  click,
  clickItem,
  colourOf,
  diffTarget,
  diffText,
  drawn,
  fake,
  later,
  mountPane,
  ok,
  position,
  rowList,
  showTarget,
  texts,
} from "./rig.ts";

const TWO_CHANGES = diffText({ 5: "five", 25: "twenty five" });

beforeEach(() => {
  fake.resetWorld();
  forgetScrollHandles();
});

/** Draws the pane again, as the host does after a shared value changes, and lets the loads that start finish. */
async function redraw(host: ScriptedHost): Promise<void> {
  host.invalidate();
  host.settle();
  await host.idle();
}

/** How many rows the list has to draw, and the key of the one at `index`. */
function listShape(host: ScriptedHost): { count: number; keyOf: (index: number) => string } {
  const list = rowList(host);
  if (!list?.args) throw new Error("the pane draws no rows");
  const wrapped = list.tag === "list";
  return { count: list.args[1] as number, keyOf: list.args[wrapped ? 2 : 3] as (index: number) => string };
}

/** The text of every row the list draws, in order. */
function rowTexts(host: ScriptedHost): string[] {
  const list = rowList(host);
  if (!list?.args) throw new Error("the pane draws no rows");
  const { count } = listShape(host);
  if (list.tag === "list") {
    const build = list.args[3] as (index: number) => unknown;
    return Array.from({ length: count }, (_, i) => texts(elementTree(build(i))).join(""));
  }
  const build = list.args[4] as (range: { start: number; end: number }) => unknown[];
  return build({ start: 0, end: count }).map((row) => texts(elementTree(row)).join(""));
}

/** The key of the first row that is a hidden-lines row. */
function hiddenKey(host: ScriptedHost): string {
  const { count, keyOf } = listShape(host);
  const key = Array.from({ length: count }, (_, i) => keyOf(i)).find((k) => k.startsWith("hidden:"));
  if (key === undefined) throw new Error("no hidden-lines row is drawn");
  return key;
}

const diffCalls = () => fake.execCalls.filter((call) => call.args.includes("diff")).length;
const scrolls = () => scrollHandles().flatMap((handle) => handle.scrolls);

describe("showing a target", () => {
  it("starts again from two folded changes and no notice when another file is shown", async () => {
    answerGit({ "a.ts": ok(TWO_CHANGES), "b.ts": ok(TWO_CHANGES) });
    showTarget(diffTarget("a.ts", 1));
    const host = await mountPane();
    const folded = listShape(host).count;
    assert.equal(position(host), "2 changes");
    await click(host, "diff-next");
    await clickItem(host, hiddenKey(host));
    fake.world.failRun = new Error("boom");
    await click(host, "diff-open");
    assert.equal(position(host), "1/2");
    assert.ok(listShape(host).count > folded, "the hidden lines are unfolded");
    assert.ok(texts(drawn(host)).includes("Error: boom"), "the notice shows");

    showTarget(diffTarget("b.ts", 2));
    await redraw(host);

    assert.equal(position(host), "2 changes");
    assert.equal(listShape(host).count, folded);
    assert.equal(texts(drawn(host)).includes("Error: boom"), false);
  });

  it("keeps the newest file on screen when an older load answers last", async () => {
    const slow = later<ReturnType<typeof ok>>();
    answerGit({ "a.ts": slow.promise, "b.ts": ok(diffText({ 5: "from b" })) });
    showTarget(diffTarget("a.ts", 1));
    const host = await mountPane();
    showTarget(diffTarget("b.ts", 2));
    await redraw(host);
    assert.ok(rowTexts(host).some((row) => row.includes("from b")));

    slow.resolve(ok(diffText({ 5: "from a" })));
    await host.idle();

    assert.ok(rowTexts(host).some((row) => row.includes("from b")));
    assert.equal(
      rowTexts(host).some((row) => row.includes("from a")),
      false,
    );
  });

  it("replaces the rows with the message of a load that has no rows", async () => {
    answerGit({ "a.ts": ok(TWO_CHANGES), "b.ts": { code: 1, stdout: "", stderr: "fatal: gone" } });
    showTarget(diffTarget("a.ts", 1));
    const host = await mountPane();
    assert.ok(rowList(host));

    showTarget(diffTarget("b.ts", 2));
    await redraw(host);

    assert.equal(rowList(host), undefined);
    assert.ok(texts(drawn(host)).includes("fatal: gone"));
    assert.equal(position(host), undefined);
  });

  it("says Empty file for a diff with no rows and No file selected before any target", async () => {
    const idle = await mountPane();
    assert.ok(texts(drawn(idle)).includes("No file selected"));

    fake.world.exec = (call) => {
      if (call.args.includes("rev-parse")) return ok("abc\n");
      if (call.args.includes("hash-object")) return ok("e69de29bb2d1d6434b8b29ae775ad8c2e48c5391\n");
      return ok("diff --git a/e b/e\nindex e69de29..e69de29 100644\n");
    };
    showTarget(diffTarget("e.ts", 1));
    await redraw(idle);
    assert.ok(texts(drawn(idle)).includes("Empty file"));
  });
});

describe("stepping through the changes", () => {
  it("moves between the two stops, stops at each end, and scrolls the list to each stop centred", async () => {
    answerGit({ "a.ts": ok(TWO_CHANGES) });
    showTarget(diffTarget("a.ts", 1));
    const host = await mountPane();
    assert.equal(position(host), "2 changes");

    await click(host, "diff-next");
    assert.equal(position(host), "1/2");
    await click(host, "diff-next");
    assert.equal(position(host), "2/2");
    assert.equal(callArgs(byId(drawn(host), "diff-next"), "on_click"), undefined, "next is off at the last stop");
    await click(host, "diff-previous");
    assert.equal(position(host), "1/2");
    assert.equal(
      callArgs(byId(drawn(host), "diff-previous"), "on_click"),
      undefined,
      "previous is off at the first stop",
    );

    assert.deepEqual(scrolls(), [
      { index: 4, align: "center" },
      { index: 12, align: "center" },
      { index: 4, align: "center" },
    ]);
  });

  it("unfolds a hidden-lines row and ignores a key that names none", async () => {
    answerGit({ "a.ts": ok(TWO_CHANGES) });
    showTarget(diffTarget("a.ts", 1));
    const host = await mountPane();
    const folded = listShape(host).count;
    assert.equal(folded, 18);

    await clickItem(host, "row:3");
    await clickItem(host, "hidden:x");
    assert.equal(listShape(host).count, folded);

    await clickItem(host, hiddenKey(host));
    assert.equal(listShape(host).count, 30);
  });
});

describe("the syntax colours", () => {
  it("draws a keyword in the colour the theme gives keywords, a number in the number colour and the rest in the text colour", async () => {
    const theme = fake.world.theme;
    fake.world.theme = { ...theme, ansi5: "#aa44ff", ansi1: "#ff3333", foreground: "#eeeeee" };
    try {
      answerGit({ "k.ts": ok(diffText({ 3: "const probe = 1;" })) });
      showTarget(diffTarget("k.ts", 1));
      const host = await mountPane();
      assert.equal(colourOf(host, "const"), "#aa44ff");
      assert.equal(colourOf(host, "1"), "#ff3333");
      assert.equal(colourOf(host, ";"), "#eeeeee");
    } finally {
      fake.world.theme = theme;
    }
  });

  it("draws the same keyword in another colour when the theme gives keywords another", async () => {
    const theme = fake.world.theme;
    fake.world.theme = { ...theme, ansi5: "#11bb88" };
    try {
      answerGit({ "k.ts": ok(diffText({ 3: "const probe = 1;" })) });
      showTarget(diffTarget("k.ts", 1));
      assert.equal(colourOf(await mountPane(), "const"), "#11bb88");
    } finally {
      fake.world.theme = theme;
    }
  });
});

describe("the wrap toggle", () => {
  it("draws the wrapped list by default and the virtual list, at 20 pixels a row, after the toggle writes the shared key", async () => {
    answerGit({ "a.ts": ok(TWO_CHANGES) });
    showTarget(diffTarget("a.ts", 1));
    const host = await mountPane();
    assert.equal(rowList(host)?.tag, "list");
    assert.equal(rowList(host)?.args?.[0], "diff-rows-wrap");

    await click(host, "diff-wrap");
    assert.deepEqual(fake.setShares, [{ key: WRAP_KEY, value: false }]);
    assert.equal(rowList(host)?.tag, "v_virtual_list");
    assert.equal(rowList(host)?.args?.[0], "diff-rows");
    assert.equal(rowList(host)?.args?.[2], 20);

    await click(host, "diff-wrap");
    assert.deepEqual(fake.setShares.at(-1), { key: WRAP_KEY, value: true });
    assert.equal(rowList(host)?.tag, "list");
  });
});

describe("opening the file in the editor", () => {
  const OPEN = { path: "/w/a.ts", on: null };

  async function opened() {
    answerGit({ "a.ts": ok(TWO_CHANGES) });
    showTarget(diffTarget("a.ts", 1));
    fake.world.panes = [{ pane: "pane-1", tab: "tab-1" }];
    return mountPane();
  }

  it("focuses the editor pane of this tab that already shows the file", async () => {
    const host = await opened();
    fake.world.panes = [
      { pane: "pane-1", tab: "tab-1" },
      { pane: "pane-9", mod: "editor", tab: "tab-1" },
    ];
    fake.world.shared[CLAIMS_KEY] = { "pane-9": { token: "claim-1", path: "/w/a.ts" } };
    await click(host, "diff-open");
    assert.deepEqual(fake.runs, [{ name: "pane.focus", args: { pane: "pane-9" } }]);
  });

  it("splits the focused pane to the right with the editor when no pane shows the file", async () => {
    const host = await opened();
    await click(host, "diff-open");
    assert.deepEqual(fake.runs, [
      { name: "pane.split", args: { direction: "right", pane: "pane-1", mod: "editor", props: OPEN } },
    ]);
  });

  it("opens a new tab when the focus is a layout block with no pane", async () => {
    const host = await opened();
    fake.world.focused = { space: "space-1", tab: "tab-1", pane: null };
    await click(host, "diff-open");
    assert.deepEqual(fake.runs, [{ name: "tab.new", args: { mod: "editor", props: OPEN } }]);
  });

  it("shows the error of a command that failed as a notice, and clears it when the next one works", async () => {
    const host = await opened();
    fake.world.failRun = new Error("no such pane");
    await click(host, "diff-open");
    assert.ok(texts(drawn(host)).includes("Error: no such pane"));

    fake.world.failRun = undefined;
    await click(host, "diff-open");
    assert.equal(texts(drawn(host)).includes("Error: no such pane"), false);
  });

  it("does nothing while no pane has the focus", async () => {
    const host = await opened();
    fake.world.focused = null;
    await click(host, "diff-open");
    assert.deepEqual(fake.runs, []);
  });
});

describe("a file shown at a line", () => {
  it("draws the whole file and scrolls the list to the line once the rows are drawn", async () => {
    fake.world.files.set("/w/a.ts", Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join("\n"));
    showTarget({
      kind: "at",
      root: "/w",
      path: "a.ts",
      on: null,
      seq: 1,
      line: 12,
      column: 0,
      endLine: 12,
      endColumn: 4,
    });
    const host = await mountPane();
    assert.equal(listShape(host).count, 30);
    assert.deepEqual(scrolls(), [{ index: 12, align: "center" }]);

    await redraw(host);
    assert.equal(scrolls().length, 1, "the line is centred once");
  });
});

describe("two panes", () => {
  it("scroll their own list: stepping in one leaves the other's list where it was", async () => {
    answerGit({ "a.ts": ok(TWO_CHANGES) });
    showTarget(diffTarget("a.ts", 1));
    const first = await mountPane();
    const second = await mountPane();
    await click(second, "diff-next");
    assert.deepEqual(
      scrollHandles().map((handle) => handle.scrolls.length),
      [0, 1],
    );
    await click(first, "diff-next");
    assert.deepEqual(
      scrollHandles().map((handle) => handle.scrolls.length),
      [1, 1],
    );
  });
});

describe("keeping the diff current", () => {
  it("watches the working tree's folder, loads again on a wake and watches on", async () => {
    answerGit({ "a.ts": ok(TWO_CHANGES) });
    showTarget(diffTarget("a.ts", 1));
    const host = await mountPane();
    assert.deepEqual(
      fake.watches.map((watch) => watch.path),
      ["/w"],
    );
    assert.equal(diffCalls(), 1);

    fake.watches[0]?.wake(["/w/a.ts"]);
    await host.idle();

    assert.equal(diffCalls(), 2);
    assert.equal(fake.watches.length, 2);
  });

  it("reloads a file on a machine every ten seconds instead of watching it, and a local file never on the tick", async () => {
    answerGit({ "a.ts": ok(TWO_CHANGES) });
    showTarget(diffTarget("a.ts", 1, { on: "box" }));
    const remote = await mountPane();
    assert.deepEqual(fake.watches, []);
    const first = diffCalls();
    remote.advance(10_000);
    await remote.idle();
    assert.equal(diffCalls(), first + 1);

    fake.resetWorld();
    answerGit({ "a.ts": ok(TWO_CHANGES) });
    showTarget(diffTarget("a.ts", 1));
    const local = await mountPane();
    const before = diffCalls();
    local.advance(30_000);
    await local.idle();
    assert.equal(diffCalls(), before);
  });

  it("reads nothing while the window is not on screen, and once when it is back", async () => {
    answerGit({ "a.ts": ok(TWO_CHANGES) });
    showTarget(diffTarget("a.ts", 1));
    const host = await mountPane();
    const from = fake.execCalls.length;
    fake.world.window.visible = false;
    for (const watch of [0, 1]) {
      fake.watches[watch]?.wake(["/w/a.ts"]);
      await host.idle();
    }
    assert.equal(fake.execCalls.length, from);
    const before = diffCalls();
    fake.world.window.visible = true;
    host.invalidate();
    host.settle();
    await host.idle();
    assert.equal(diffCalls(), before + 1);
  });

  it("reads nothing while another tab is shown, and once when its tab is shown again", async () => {
    answerGit({ "a.ts": ok(TWO_CHANGES) });
    showTarget(diffTarget("a.ts", 1));
    const { focused } = fake.world;
    fake.world.panes = [{ pane: "pane-9", mod: "editor-diff", tab: focused?.tab ?? "" }];
    const host = await mountPane();
    const from = fake.execCalls.length;
    fake.world.focused = { space: "space-1", tab: "tab-2", pane: "pane-2" };
    fake.watches[0]?.wake(["/w/a.ts"]);
    await host.idle();
    assert.equal(fake.execCalls.length, from);
    fake.world.focused = focused;
    host.invalidate();
    host.settle();
    await host.idle();
    assert.equal(diffCalls(), 2);
  });
});
