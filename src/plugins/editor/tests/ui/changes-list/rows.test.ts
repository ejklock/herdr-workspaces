// Test design: the branch name row, the stash message row and the git flows of a commit's menu, as the mod ships it, mounted on the
// loop's scripted host over a fake Herdr and a fake git repository. The rows are drawn by the program; the scripted host refuses a
// notify made while the view draws, so a flow that ends in one fails.
//
// | Case                 | Level                  | Scenario                                                             | Asserts                                                          |
// | the name row         | mounted, scripted host | New branch…, Enter, Escape, a name git refuses, a rename, Branch here | the row is drawn and takes the keyboard; the git steps; it closes on success and stays with the reason otherwise |
// | the stash row        | mounted                | Stash changes…, Enter with and without a message, Escape, nothing to stash | the row; the stash command; the note                          |
// | Enter while busy     | mounted                | Enter in a row while a read runs                                    | nothing runs; the flow runs once when the read ends               |
// | a commit's menu      | mounted                | check out, cherry-pick, revert for a clean and a changed tree         | the git step; the reason shown and no git step for a changed tree; the repository read again |
// | a hard reset         | mounted                | the hard reset picked on a commit                                    | a dialog asks; no git step that writes                            |
// | another place        | mounted                | a row open while the focus moves to another folder                   | the row is gone and its field empty                               |
// | Branch here, moved   | mounted                | the check of Branch here answers after the focus moved to another folder or machine, and with it unmoved | no row opens and no field takes the keyboard; unmoved, the row opens and takes it |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ScriptedHost } from "../diff-pane/loop.ts";
import { FOLDED_KEY } from "#list/branches.ts";
import { PICKED_KEY } from "#list/menus.ts";
import {
  FakeRepo,
  ROOT,
  allTexts,
  fake,
  fireInRow,
  focusTerminalIn,
  mountChanges,
  press,
  rowField,
  typeInRow,
  work,
  writtenTargets,
} from "./rig.ts";
import { TARGETS_KEY } from "#kernel/view-targets.ts";

let repo: FakeRepo;
let seq = 0;

const SHA = "abc1234";
const FULL = "d".repeat(40);

beforeEach(() => {
  fake.resetWorld();
  focusTerminalIn(ROOT);
  seq = 0;
  repo = new FakeRepo();
  repo.install();
  repo.branches = [{ name: "main", current: true }, { name: "topic" }];
  repo.entries = [];
});

/** Stores an item picked from a row's menu, as the menu does, and lets the list work. */
async function pick(host: ScriptedHost, target: object, item: string, root = ROOT): Promise<void> {
  seq += 1;
  fake.world.shared[PICKED_KEY] = { seq, pick: { root, on: null, target, item } };
  host.invalidate();
  await work(host);
}

const onCommit = { kind: "commit", sha: FULL };
const newBranch = { kind: "header", id: "branches" };
const stashHeader = { kind: "header", id: "stashes" };
const stashWithChanges = () => {
  repo.entries = [{ xy: " M", path: "a.ts", add: 1, del: 0 }];
};

const field = (host: ScriptedHost, id: "branch-name" | "stash-message") => {
  const found = rowField(host, id);
  assert.notEqual(found, undefined, `${id} is drawn`);
  return found!;
};

describe("the branch name row", () => {
  it("opens for New branch…, empty, with the keyboard asked for", async () => {
    const host = await mountChanges();
    assert.equal(rowField(host, "branch-name"), undefined, "closed until asked for");
    await pick(host, newBranch, "new-branch");
    assert.equal(field(host, "branch-name").value(), "");
    assert.equal(field(host, "branch-name").focusCalls, 1);
    assert.equal(rowField(host, "stash-message"), undefined);
  });

  it("creates the named branch on Enter, then closes the row, empties it and reads again", async () => {
    const host = await mountChanges();
    await pick(host, newBranch, "new-branch");
    await typeInRow(host, "branch-name", "feat/x");
    const reads = repo.reads;
    await fireInRow(host, "branch-name", "submit");
    assert.deepEqual(repo.writes, [
      ["check-ref-format", "--branch", "feat/x"],
      ["switch", "-c", "feat/x"],
    ]);
    assert.equal(rowField(host, "branch-name"), undefined);
    assert.equal(repo.reads, reads + 1);
  });

  it("keeps the row, with what was typed, and shows git's reason when git refuses the name", async () => {
    const host = await mountChanges();
    await pick(host, newBranch, "new-branch");
    await typeInRow(host, "branch-name", "feat/x");
    repo.refuse(["switch", "-c"], "fatal: already exists");
    await fireInRow(host, "branch-name", "submit");
    assert.equal(field(host, "branch-name").value(), "feat/x");
    assert.ok(
      allTexts(host).some((text) => text.includes("Cannot create the branch") && text.includes("already exists")),
    );
  });

  it("closes on Enter with no name, without running git", async () => {
    const host = await mountChanges();
    await pick(host, newBranch, "new-branch");
    await fireInRow(host, "branch-name", "submit");
    assert.equal(rowField(host, "branch-name"), undefined);
    assert.deepEqual(repo.writes, []);
  });

  it("closes on Escape while it has the keyboard, gives the keyboard back and runs nothing", async () => {
    const host = await mountChanges();
    await pick(host, newBranch, "new-branch");
    await fireInRow(host, "branch-name", "focus");
    const frame = host.focusHandles[0]!;
    const before = frame.focusCalls;
    await press(host, "escape");
    assert.equal(rowField(host, "branch-name"), undefined);
    assert.equal(frame.focusCalls, before + 1);
    assert.deepEqual(repo.writes, []);
  });

  it("closes when an empty row loses the keyboard, and stays when it holds a name", async () => {
    const host = await mountChanges();
    await pick(host, newBranch, "new-branch");
    await fireInRow(host, "branch-name", "focus");
    await typeInRow(host, "branch-name", "keep");
    await fireInRow(host, "branch-name", "blur");
    assert.notEqual(rowField(host, "branch-name"), undefined);
    await fireInRow(host, "branch-name", "focus");
    await typeInRow(host, "branch-name", "");
    await fireInRow(host, "branch-name", "blur");
    assert.equal(rowField(host, "branch-name"), undefined);
  });

  it("leaves the list's selection alone for an arrow key while it has the keyboard", async () => {
    stashWithChanges();
    const host = await mountChanges();
    await pick(host, newBranch, "new-branch");
    await fireInRow(host, "branch-name", "focus");
    await press(host, "down");
    assert.notEqual(rowField(host, "branch-name"), undefined);
    assert.deepEqual(writtenTargets(TARGETS_KEY), []);
    await typeInRow(host, "branch-name", "keep");
    await fireInRow(host, "branch-name", "blur");
    await press(host, "down");
    assert.equal(
      writtenTargets(TARGETS_KEY).length,
      1,
      "the same key moves the selection once the row has no keyboard",
    );
  });

  it("unfolds the Branches section when it opens", async () => {
    fake.world.shared[FOLDED_KEY] = { branches: true };
    const host = await mountChanges();
    await pick(host, newBranch, "new-branch");
    assert.deepEqual(fake.setShares.filter((share) => share.key === FOLDED_KEY).at(-1)?.value, { branches: false });
  });

  it("renames the branch on Rename…, with the name in the row", async () => {
    const host = await mountChanges();
    await pick(host, { kind: "branch", name: "topic" }, "rename");
    assert.equal(field(host, "branch-name").value(), "topic");
    await typeInRow(host, "branch-name", "topic2");
    await fireInRow(host, "branch-name", "submit");
    assert.deepEqual(repo.writes, [
      ["check-ref-format", "--branch", "topic2"],
      ["branch", "-m", "--", "topic", "topic2"],
    ]);
    assert.equal(rowField(host, "branch-name"), undefined);
  });

  it("closes an unchanged name without running git, and keeps a refused one with the reason", async () => {
    const host = await mountChanges();
    await pick(host, { kind: "branch", name: "topic" }, "rename");
    await fireInRow(host, "branch-name", "submit");
    assert.deepEqual(repo.writes, []);
    assert.equal(rowField(host, "branch-name"), undefined);
    await pick(host, { kind: "branch", name: "topic" }, "rename");
    await typeInRow(host, "branch-name", "-x");
    await fireInRow(host, "branch-name", "submit");
    assert.notEqual(rowField(host, "branch-name"), undefined);
    assert.ok(allTexts(host).includes("A branch name cannot start with a dash"));
  });

  it("opens at a commit for Branch here, and creates the branch there", async () => {
    const host = await mountChanges();
    await pick(host, onCommit, "branch-here");
    assert.ok(allTexts(host).includes(`Branch at ${FULL.slice(0, 7)}`));
    await typeInRow(host, "branch-name", "fix");
    await fireInRow(host, "branch-name", "submit");
    assert.deepEqual(repo.writes, [
      ["check-ref-format", "--branch", "fix"],
      ["switch", "-c", "fix", FULL],
    ]);
  });

  it("opens no row for Branch here while a tracked file has changes, and says why", async () => {
    stashWithChanges();
    const host = await mountChanges();
    await pick(host, onCommit, "branch-here");
    assert.equal(rowField(host, "branch-name"), undefined);
    assert.ok(
      allTexts(host).some((text) => text.startsWith("Commit or stash your changes before creating a branch at")),
    );
  });
});

describe("the stash message row", () => {
  it("opens for Stash changes… while there are changes, and stashes with the message on Enter", async () => {
    stashWithChanges();
    const host = await mountChanges();
    await pick(host, stashHeader, "stash");
    assert.equal(field(host, "stash-message").focusCalls, 1);
    await typeInRow(host, "stash-message", "wip");
    await fireInRow(host, "stash-message", "submit");
    assert.deepEqual(repo.writes, [["stash", "push", "--include-untracked", "-m", "wip"]]);
    assert.equal(rowField(host, "stash-message"), undefined);
  });

  it("stashes with no message when none was typed", async () => {
    stashWithChanges();
    const host = await mountChanges();
    await pick(host, stashHeader, "stash");
    await fireInRow(host, "stash-message", "submit");
    assert.deepEqual(repo.writes, [["stash", "push", "--include-untracked"]]);
  });

  it("keeps the row and shows git's reason when git refuses", async () => {
    stashWithChanges();
    const host = await mountChanges();
    await pick(host, stashHeader, "stash");
    repo.refuse(["stash", "push"], "fatal: no");
    await fireInRow(host, "stash-message", "submit");
    assert.notEqual(rowField(host, "stash-message"), undefined);
    assert.ok(allTexts(host).some((text) => text.startsWith("Cannot stash the changes")));
  });

  it("opens no row, and says so, when there is nothing to stash", async () => {
    const host = await mountChanges();
    await pick(host, stashHeader, "stash");
    assert.equal(rowField(host, "stash-message"), undefined);
    assert.ok(allTexts(host).includes("No changes to stash"));
  });

  it("closes on Escape while it has the keyboard", async () => {
    stashWithChanges();
    const host = await mountChanges();
    await pick(host, stashHeader, "stash");
    await fireInRow(host, "stash-message", "focus");
    await press(host, "escape");
    assert.equal(rowField(host, "stash-message"), undefined);
    assert.deepEqual(repo.writes, []);
  });
});

describe("Enter in a row while the list reads the repository", () => {
  it("runs once the read ends, and not before", async () => {
    stashWithChanges();
    const host = await mountChanges();
    await pick(host, stashHeader, "stash");
    await typeInRow(host, "stash-message", "wip");
    const release = repo.holdReads();
    host.advance(10000);
    await work(host);
    await fireInRow(host, "stash-message", "submit");
    assert.deepEqual(repo.writes, []);
    release();
    await work(host);
    assert.deepEqual(repo.writes, [["stash", "push", "--include-untracked", "-m", "wip"]]);
    assert.equal(rowField(host, "stash-message"), undefined);
    await work(host);
    assert.equal(repo.writes.length, 1, "it runs once");
  });
});

describe("a commit's menu", () => {
  const cases: readonly (readonly [string, string, string[]])[] = [
    ["check out", "checkout", ["switch", "--detach", FULL]],
    ["cherry-pick", "cherry-pick", ["cherry-pick", FULL]],
    ["revert", "revert", ["revert", "--no-edit", FULL]],
  ];
  for (const [name, item, step] of cases) {
    it(`runs ${name} on a clean tree, once, and reads the repository again`, async () => {
      const host = await mountChanges();
      const reads = repo.reads;
      await pick(host, onCommit, item);
      assert.deepEqual(repo.writes, [step]);
      assert.equal(repo.reads, reads + 1);
    });

    it(`says why ${name} did not run while a tracked file has changes, and runs no git step`, async () => {
      stashWithChanges();
      const host = await mountChanges();
      await pick(host, onCommit, item);
      assert.deepEqual(repo.writes, []);
      assert.ok(allTexts(host).some((text) => text.startsWith("Commit or stash your changes before")));
    });

    it(`shows git's failure of ${name}`, async () => {
      const host = await mountChanges();
      repo.refuse([step[0]!], "fatal: nope");
      await pick(host, onCommit, item);
      assert.ok(allTexts(host).some((text) => text.includes("fatal: nope")));
    });
  }

  it("runs a soft reset at once, and a hard reset only after a dialog asked", async () => {
    const host = await mountChanges();
    await pick(host, { kind: "commit", sha: SHA }, "reset-soft");
    assert.deepEqual(repo.writes, [["reset", "--soft", SHA]]);
    repo.writes.length = 0;
    await pick(host, { kind: "commit", sha: SHA }, "reset-hard");
    assert.deepEqual(repo.writes, []);
    assert.equal(fake.overlays.at(-1)?.spec["kind"], "dialog");
  });
});

describe("the focus moves to another folder", () => {
  it("closes an open row and empties its field", async () => {
    const host = await mountChanges();
    await pick(host, newBranch, "new-branch");
    await typeInRow(host, "branch-name", "half");
    const state = field(host, "branch-name");
    focusTerminalIn("/elsewhere");
    host.invalidate();
    await work(host);
    assert.equal(rowField(host, "branch-name"), undefined);
    assert.equal(state.value(), "");
  });

  describe("while the check of a Branch here is still running", () => {
    /** Opens and closes the name row, so its field exists and is the one a later open would give the keyboard. */
    async function nameField(host: ScriptedHost) {
      await pick(host, newBranch, "new-branch");
      const state = field(host, "branch-name");
      await fireInRow(host, "branch-name", "focus");
      await press(host, "escape");
      assert.equal(rowField(host, "branch-name"), undefined);
      return state;
    }

    /** Picks Branch here on a commit and lets the list work, with `between` run after the pick is stored and before any work answers. */
    async function pickBranchHere(host: ScriptedHost, between: () => void): Promise<void> {
      seq += 1;
      fake.world.shared[PICKED_KEY] = { seq, pick: { root: ROOT, on: null, target: onCommit, item: "branch-here" } };
      host.invalidate();
      between();
      await work(host);
    }

    it("gives the name row the keyboard when the focus stayed where it was", async () => {
      const host = await mountChanges();
      const state = await nameField(host);
      const before = state.focusCalls;
      await pickBranchHere(host, () => {});
      assert.notEqual(rowField(host, "branch-name"), undefined);
      assert.equal(state.focusCalls, before + 1);
    });

    for (const [where, folder, machine] of [
      ["another folder", "/elsewhere", null],
      ["another machine", ROOT, "other-machine"],
    ] as const) {
      it(`opens no name row and takes no keyboard when the focus moved to ${where}`, async () => {
        const host = await mountChanges();
        const state = await nameField(host);
        const before = state.focusCalls;
        await pickBranchHere(host, () => {
          focusTerminalIn(folder);
          fake.world.spaces[0]!.machine = machine;
        });
        assert.equal(rowField(host, "branch-name"), undefined);
        assert.equal(state.focusCalls, before);
        assert.equal(state.value(), "");
      });
    }
  });
});
