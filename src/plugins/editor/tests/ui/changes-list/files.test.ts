// Test design: the Changes list's files sections as the mod ships it, mounted on the loop's scripted host over a fake Herdr and a fake
// git repository, driven the way a person and the host drive it: clicks and right-clicks on rows, keys, and the menu's pick coming
// back through the shared value. These pin today's behavior.
//
// | Case              | Level                  | Scenario                                              | Asserts                                                              |
// | the first draw    | mounted, scripted host | a repository with staged, unstaged and conflicted files | the sections in order with their counts, each file with its counts, the header totals |
// | the empty states  | mounted                | a clean repository; a folder outside a repository     | the empty text of each                                               |
// | a file is clicked | mounted                | a click on a file row                                 | the diff pane's targets written once and the diff pane opened; focus when one shows |
// | a header is clicked | mounted              | a click on a section header                           | the section folds, and opens again                                   |
// | staging           | mounted                | the stage and unstage items picked on a row's menu    | the git command for that path, and the file in its new section       |
// | a header's menu   | mounted                | Stage all and Unstage all picked on a section header  | one command for the section's listed paths; no menu for Merge Changes |
// | the arrow keys    | mounted               | down and up, with and without the commit box focused  | the selected row moves and its file shows; typing leaves it alone    |
// | the toggle key    | mounted                | space on a selected Changes row, a Staged row, no row | stage, unstage, nothing                                              |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { TARGETS_KEY } from "#list/target.ts";
import { PICKED_KEY } from "#list/menus.ts";
import {
  FakeRepo,
  ROOT,
  SPACE,
  allTexts,
  clickRow,
  fake,
  fileRows,
  focusField,
  focusTerminalIn,
  mountChanges,
  press,
  rightClickRow,
  selectedKeys,
  work,
  writtenTargets,
} from "./rig.ts";

let repo: FakeRepo;

beforeEach(() => {
  fake.resetWorld();
  focusTerminalIn(ROOT);
  repo = new FakeRepo();
  repo.install();
});

const shape = (host: Awaited<ReturnType<typeof mountChanges>>) => fileRows(host).map((row) => [row.key, ...row.text]);

describe("the first draw", () => {
  it("lists Merge Changes, Staged Changes and Changes in that order, each file with its status and line counts", async () => {
    repo.entries = [
      { xy: "M ", path: "src/b.ts", add: 3, del: 1 },
      { xy: " M", path: "a.ts", add: 5, del: 2 },
      { xy: "UU", path: "c.ts", add: 1, del: 1 },
      { xy: "??", path: "new.txt", add: 7 },
    ];
    const host = await mountChanges();
    assert.deepEqual(shape(host), [
      ["header:merge", "Merge Changes", "1"],
      ["merge:c.ts", "U", "c.ts", "+1", "−1"],
      ["header:staged", "Staged Changes", "1"],
      ["staged:src/b.ts", "M", "src/", "b.ts", "+3", "−1"],
      ["header:changes", "Changes", "2"],
      ["changes:a.ts", "M", "a.ts", "+5", "−2"],
      ["changes:new.txt", "A", "new.txt", "+7"],
    ]);
  });

  it("draws Staged Changes only while it holds files, and Changes always", async () => {
    repo.entries = [{ xy: " M", path: "a.ts", add: 1, del: 0 }];
    const host = await mountChanges();
    assert.deepEqual(
      fileRows(host).map((row) => row.key),
      ["header:changes", "changes:a.ts"],
    );
  });

  it("totals the added and removed lines in the header and counts each changed file once", async () => {
    repo.entries = [
      { xy: "MM", path: "a.ts", add: 5, del: 2 },
      { xy: " M", path: "b.ts", add: 1, del: 1 },
    ];
    const host = await mountChanges();
    const pieces = allTexts(host);
    assert.ok(pieces.includes("2 files"));
    assert.ok(pieces.includes("+11"), `the added total is drawn: ${pieces.join("|")}`);
    assert.ok(pieces.includes("−5"), `the removed total is drawn: ${pieces.join("|")}`);
  });

  it("says there is nothing to commit for a repository with no change", async () => {
    const host = await mountChanges();
    assert.deepEqual(shape(host), [
      ["header:changes", "Changes", "0"],
      ["empty:changes", "No uncommitted changes"],
    ]);
  });

  it("says the folder is not a repository", async () => {
    repo.isRepository = false;
    const host = await mountChanges();
    assert.deepEqual(shape(host).at(-1)?.slice(1), ["Not a git repository"]);
  });

  it("says that only Changes is empty while another section holds files", async () => {
    repo.entries = [{ xy: "M ", path: "a.ts", add: 1, del: 0 }];
    const host = await mountChanges();
    assert.deepEqual(shape(host).at(-1)?.slice(1), ["No unstaged changes"]);
  });
});

describe("a file row is clicked", () => {
  beforeEach(() => {
    repo.entries = [
      { xy: "M ", path: "b.ts", add: 1, del: 0 },
      { xy: " M", path: "a.ts", add: 2, del: 0 },
    ];
  });

  it("writes the diff pane's target once and opens the diff pane to the right", async () => {
    const host = await mountChanges();
    await clickRow(host, "changes:a.ts");
    assert.deepEqual(writtenTargets(TARGETS_KEY), [{ [SPACE]: { root: ROOT, path: "a.ts", on: null, seq: 1 } }]);
    assert.deepEqual(fake.runs, [
      {
        name: "pane.split",
        args: {
          direction: "right",
          pane: "pane-1",
          mod: "editor-diff",
          props: { space: SPACE, root: ROOT, path: "a.ts", on: null, seq: 1 },
        },
      },
    ]);
  });

  it("marks the clicked row as the selected one", async () => {
    const host = await mountChanges();
    await clickRow(host, "staged:b.ts");
    assert.deepEqual(selectedKeys(host), ["staged:b.ts"]);
  });

  it("gives the next click on another file a higher seq and opens no second diff pane", async () => {
    const host = await mountChanges();
    await clickRow(host, "changes:a.ts");
    fake.world.panes = [...fake.world.panes, { pane: "pane-2", mod: "editor-diff", tab: "tab-1", cwd: null }];
    await clickRow(host, "staged:b.ts");
    const writes = writtenTargets(TARGETS_KEY);
    assert.equal(writes.length, 2);
    assert.deepEqual(writes[1], { [SPACE]: { root: ROOT, path: "b.ts", on: null, seq: 2 } });
    assert.equal(fake.runs.length, 1);
  });

  it("opens nothing for a click on the header, which folds its section", async () => {
    const host = await mountChanges();
    await clickRow(host, "header:changes");
    assert.deepEqual(writtenTargets(TARGETS_KEY), []);
    assert.deepEqual(fake.runs, []);
  });
});

describe("a section header is clicked", () => {
  it("hides the files of the section, and shows them again on the next click", async () => {
    repo.entries = [
      { xy: "M ", path: "b.ts", add: 1, del: 0 },
      { xy: " M", path: "a.ts", add: 2, del: 0 },
    ];
    const host = await mountChanges();
    await clickRow(host, "header:staged");
    assert.deepEqual(
      fileRows(host).map((row) => row.key),
      ["header:staged", "header:changes", "changes:a.ts"],
    );
    await clickRow(host, "header:staged");
    assert.deepEqual(
      fileRows(host).map((row) => row.key),
      ["header:staged", "staged:b.ts", "header:changes", "changes:a.ts"],
    );
  });
});

/** The list on the host that accepts what a picked menu item ends in: a notify while the list draws. */
const mountForPicks = () => mountChanges({ acceptNotifyInRender: true });

/** What the host would store when the menu a right-click opened has an item picked: the open popup's own target and root. */
async function pickFromMenu(host: Awaited<ReturnType<typeof mountChanges>>, key: string, item: string, seq = 1) {
  const before = fake.overlays.length;
  await rightClickRow(host, key);
  assert.equal(fake.overlays.length, before + 1, "the right-click opens one popup menu");
  const spec = fake.overlays.at(-1)?.spec as { props: { root: string; on: string | null; target: unknown } };
  fake.world.shared[PICKED_KEY] = {
    seq,
    pick: { root: spec.props.root, on: spec.props.on, target: spec.props.target, item },
  };
  host.invalidate();
  await work(host);
}

describe("a file is staged or unstaged from its menu", () => {
  beforeEach(() => {
    repo.entries = [
      { xy: "M ", path: "b.ts", add: 1, del: 0 },
      { xy: " M", path: "a.ts", add: 2, del: 0 },
    ];
  });

  it("offers Stage changes on a Changes row and Unstage changes on a Staged Changes row", async () => {
    const host = await mountChanges();
    await rightClickRow(host, "changes:a.ts");
    await rightClickRow(host, "staged:b.ts");
    const items = fake.overlays.map((overlay) => (overlay.spec["props"] as { items: unknown[] }).items);
    assert.deepEqual(items, [[{ id: "stage", label: "Stage changes" }], [{ id: "unstage", label: "Unstage changes" }]]);
  });

  it("stages the picked Changes file by its path alone, then lists it under Staged Changes", async () => {
    const host = await mountForPicks();
    await pickFromMenu(host, "changes:a.ts", "stage");
    assert.deepEqual(repo.writes, [["--literal-pathspecs", "add", "-A", "--", "a.ts"]]);
    assert.deepEqual(
      fileRows(host).map((row) => row.key),
      ["header:staged", "staged:a.ts", "staged:b.ts", "header:changes", "empty:changes"],
    );
  });

  it("unstages the picked Staged Changes file by its path alone, then lists it under Changes", async () => {
    const host = await mountForPicks();
    await pickFromMenu(host, "staged:b.ts", "unstage");
    assert.deepEqual(repo.writes, [["--literal-pathspecs", "reset", "-q", "--", "b.ts"]]);
    assert.deepEqual(
      fileRows(host).map((row) => row.key),
      ["header:changes", "changes:a.ts", "changes:b.ts"],
    );
  });

  it("stages a pick once: the same pick drawn again runs nothing more", async () => {
    const host = await mountForPicks();
    await pickFromMenu(host, "changes:a.ts", "stage");
    host.invalidate();
    await work(host);
    assert.equal(repo.writes.length, 1);
  });

  it("shows git's refusal in a note and lists the file where it was", async () => {
    const host = await mountForPicks();
    const original = fake.world.exec;
    fake.world.exec = async (call) =>
      call.command === "env" && call.args.includes("add")
        ? { code: 1, stdout: "", stderr: "index.lock exists" }
        : original(call);
    await pickFromMenu(host, "changes:a.ts", "stage");
    assert.ok(allTexts(host).includes("Cannot stage: Error: index.lock exists"));
    assert.ok(fileRows(host).some((row) => row.key === "changes:a.ts"));
  });
});

describe("a section is staged or unstaged from its header's menu", () => {
  beforeEach(() => {
    repo.entries = [
      { xy: "M ", path: "b.ts", add: 1, del: 0 },
      { xy: " M", path: "a.ts", add: 2, del: 0 },
      { xy: "??", path: "n.ts", add: 4 },
    ];
  });

  it("offers Stage all changes on the Changes header and Unstage all changes on the Staged Changes header", async () => {
    const host = await mountChanges();
    await rightClickRow(host, "header:changes");
    await rightClickRow(host, "header:staged");
    const items = fake.overlays.map((overlay) => (overlay.spec["props"] as { items: unknown[] }).items);
    assert.deepEqual(items, [
      [{ id: "stage-all", label: "Stage all changes" }],
      [{ id: "unstage-all", label: "Unstage all changes" }],
    ]);
  });

  it("opens no menu on the Merge Changes header or on a Merge Changes file", async () => {
    repo.entries = [{ xy: "UU", path: "c.ts", add: 1, del: 1 }];
    const host = await mountChanges();
    await rightClickRow(host, "header:merge");
    await rightClickRow(host, "merge:c.ts");
    assert.deepEqual(fake.overlays, []);
  });

  it("stages every listed Changes path in one command when Stage all changes is picked", async () => {
    const host = await mountForPicks();
    await pickFromMenu(host, "header:changes", "stage-all");
    assert.deepEqual(repo.writes, [["--literal-pathspecs", "add", "-A", "--", "a.ts", "n.ts"]]);
    assert.deepEqual(
      fileRows(host).map((row) => row.key),
      ["header:staged", "staged:a.ts", "staged:b.ts", "staged:n.ts", "header:changes", "empty:changes"],
    );
  });

  it("unstages every listed Staged Changes path in one command when Unstage all changes is picked", async () => {
    const host = await mountForPicks();
    await pickFromMenu(host, "header:staged", "unstage-all");
    assert.deepEqual(repo.writes, [["--literal-pathspecs", "reset", "-q", "--", "b.ts"]]);
  });
});

describe("the arrow keys", () => {
  beforeEach(() => {
    repo.entries = [
      { xy: "M ", path: "b.ts", add: 1, del: 0 },
      { xy: " M", path: "a.ts", add: 2, del: 0 },
      { xy: " M", path: "c.ts", add: 3, del: 0 },
    ];
  });

  it("selects the first file on down, then the next ones in the order the sections draw them", async () => {
    const host = await mountChanges();
    const order: string[][] = [];
    for (let presses = 0; presses < 3; presses += 1) {
      await press(host, "down");
      order.push(selectedKeys(host));
    }
    assert.deepEqual(order, [["staged:b.ts"], ["changes:a.ts"], ["changes:c.ts"]]);
  });

  it("shows the file each key selects in the diff pane", async () => {
    const host = await mountChanges();
    await press(host, "down");
    await press(host, "down");
    const paths = writtenTargets(TARGETS_KEY).map((map) => (map[SPACE] as { path: string }).path);
    assert.deepEqual(paths, ["b.ts", "a.ts"]);
  });

  it("shows the last file again, with a higher seq, when down is pressed on it", async () => {
    const host = await mountChanges();
    for (let presses = 0; presses < 4; presses += 1) await press(host, "down");
    const shown = writtenTargets(TARGETS_KEY).map((map) => map[SPACE]);
    assert.deepEqual(
      shown.map((target) => (target as { path: string; seq: number }).path),
      ["b.ts", "a.ts", "c.ts", "c.ts"],
    );
    assert.deepEqual(
      shown.map((target) => (target as { seq: number }).seq),
      [1, 2, 3, 4],
    );
    assert.deepEqual(selectedKeys(host), ["changes:c.ts"]);
  });

  it("selects the last file on up when nothing is selected, and stays on the first at the top", async () => {
    const host = await mountChanges();
    await press(host, "up");
    assert.deepEqual(selectedKeys(host), ["changes:c.ts"]);
    await press(host, "up");
    await press(host, "up");
    await press(host, "up");
    assert.deepEqual(selectedKeys(host), ["staged:b.ts"]);
  });

  it("skips the files of a folded section", async () => {
    const host = await mountChanges();
    await clickRow(host, "header:staged");
    await press(host, "down");
    assert.deepEqual(selectedKeys(host), ["changes:a.ts"]);
  });

  it("moves nothing for a key that is not an arrow", async () => {
    const host = await mountChanges();
    await press(host, "left");
    assert.deepEqual(selectedKeys(host), []);
    assert.deepEqual(writtenTargets(TARGETS_KEY), []);
  });

  it("moves nothing while the commit box has the keyboard, and leaves the box on escape", async () => {
    const host = await mountChanges();
    await focusField(host, true);
    await press(host, "down");
    assert.deepEqual(selectedKeys(host), []);
    await press(host, "escape");
    await focusField(host, false);
    await press(host, "down");
    assert.deepEqual(selectedKeys(host), ["staged:b.ts"]);
  });
});

describe("the toggle key", () => {
  beforeEach(() => {
    repo.entries = [
      { xy: "M ", path: "b.ts", add: 1, del: 0 },
      { xy: " M", path: "a.ts", add: 2, del: 0 },
    ];
  });

  it("stages the selected Changes file by its path", async () => {
    const host = await mountChanges();
    await clickRow(host, "changes:a.ts");
    await press(host, "space");
    assert.deepEqual(repo.writes, [["--literal-pathspecs", "add", "-A", "--", "a.ts"]]);
    assert.ok(fileRows(host).some((row) => row.key === "staged:a.ts"));
  });

  it("unstages the selected Staged Changes file by its path", async () => {
    const host = await mountChanges();
    await clickRow(host, "staged:b.ts");
    await press(host, "space");
    assert.deepEqual(repo.writes, [["--literal-pathspecs", "reset", "-q", "--", "b.ts"]]);
    assert.ok(fileRows(host).some((row) => row.key === "changes:b.ts"));
  });

  it("does nothing with no selected file", async () => {
    const host = await mountChanges();
    await press(host, "space");
    assert.deepEqual(repo.writes, []);
  });

  it("does nothing on a conflicted file", async () => {
    repo.entries = [{ xy: "UU", path: "c.ts", add: 1, del: 1 }];
    const host = await mountChanges();
    await clickRow(host, "merge:c.ts");
    await press(host, "space");
    assert.deepEqual(repo.writes, []);
  });

  it("does nothing while the section of the selected file is folded", async () => {
    const host = await mountChanges();
    await clickRow(host, "changes:a.ts");
    await clickRow(host, "header:changes");
    await press(host, "space");
    assert.deepEqual(repo.writes, []);
  });
});
