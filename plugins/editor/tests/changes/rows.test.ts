import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { asTarget, reloadsOnTick, targetToShow, differsFrom, displayRows, hiddenLabel, loadView, untrackedRows, DIFF_FLAGS, type AtTarget, type DiffTarget, type Loader, type View, renamedKey } from "../../src/changes/rows.ts";
import type { Row } from "../../src/changes/diff.ts";

const target: DiffTarget = { root: "/w", path: "src/a.ts", on: "box", seq: 1 };

type Call = { command: string; args: string[]; options: { cwd?: string; on?: string | null } | undefined };
type Reads = { path: string; options: { on?: string | null } | undefined }[];
const head = { code: 0, stdout: "abc123\n" };
const noHead = { code: 128, stdout: "", stderr: "fatal: Needed a single revision" };
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** Replies are for the git calls after the one that resolves HEAD, which answers with a commit unless told otherwise. */
function loader(replies: { code: number; stdout: string; stderr?: string }[], file: string | null = null, first = head): { deps: Loader; calls: Call[]; reads: Reads } {
  const calls: Call[] = [];
  const reads: Reads = [];
  const queue = [first, ...replies];
  const deps: Loader = {
    exec: async (command, args, options) => {
      calls.push({ command, args: args ?? [], options });
      const reply = queue.shift();
      if (!reply) throw new Error("spawn failed");
      return { stderr: "", ...reply };
    },
    readTextFile: async (path, options) => { reads.push({ path, options }); return file; },
  };
  return { deps, calls, reads };
}

const diff = "diff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n";

describe("loading a file's diff", () => {
  it("runs a read-only git diff of HEAD in the root on the target's machine", async () => {
    const { deps, calls } = loader([{ code: 0, stdout: diff }]);
    await loadView(deps, target);
    assert.deepEqual(calls[0], {
      command: "git",
      args: [...DIFF_FLAGS, "rev-parse", "--verify", "HEAD"],
      options: { cwd: "/w", on: "box" },
    });
    assert.deepEqual(calls[1], {
      command: "git",
      args: ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false", "-c", "diff.suppressBlankEmpty=false",
        "diff", "HEAD", "-U1000000", "--no-ext-diff", "--no-textconv", "--no-color", "--", "src/a.ts"],
      options: { cwd: "/w", on: "box" },
    });
    assert.equal(DIFF_FLAGS.length, 7);
  });

  it("gives the parsed rows of a changed file", async () => {
    const { deps } = loader([{ code: 0, stdout: diff }]);
    const view = await loadView(deps, target);
    assert.equal(view.kind === "rows" ? view.rows.length : -1, 2);
  });

  it("reports the parse reason when the diff does not parse", async () => {
    const { deps } = loader([{ code: 0, stdout: "@@ -1 +1 @@\n-a\n+b\n+c\n" }]);
    assert.deepEqual(await loadView(deps, target), { kind: "message", text: "hunk longer than its header counts" });
  });

  it("says there are no changes when the diff is empty and the file is tracked", async () => {
    const { deps, calls } = loader([{ code: 0, stdout: "" }, { code: 0, stdout: "" }]);
    assert.deepEqual(await loadView(deps, target), { kind: "message", text: "No changes" });
    assert.deepEqual(calls[2]?.args.slice(-3), ["--untracked-files=all", "--", "src/a.ts"]);
    assert.deepEqual(calls[2]?.options, { cwd: "/w", on: "box" });
  });

  it("shows an untracked file whole as added rows", async () => {
    const { deps } = loader([{ code: 0, stdout: "" }, { code: 0, stdout: "?? src/a.ts\0" }], "a\nb\n");
    const view = await loadView(deps, target);
    assert.deepEqual(view, { kind: "rows", rows: untrackedRows("a\nb\n") });
    assert.equal(view.kind === "rows" ? view.rows.length : -1, 2);
  });

  it("reports a binary untracked file as a message", async () => {
    const { deps } = loader([{ code: 0, stdout: "" }, { code: 0, stdout: "?? src/a.ts\0" }], "a\0b");
    assert.deepEqual(await loadView(deps, target), { kind: "message", text: "Binary file" });
  });

  it("reports an unreadable untracked file as a message", async () => {
    const { deps } = loader([{ code: 0, stdout: "" }, { code: 0, stdout: "?? src/a.ts\0" }], null);
    assert.deepEqual(await loadView(deps, target), { kind: "message", text: "Cannot read this file (too large or unreadable)" });
  });

  it("reports git's complaint when git fails", async () => {
    const { deps } = loader([{ code: 128, stdout: "", stderr: "fatal: bad revision" }]);
    assert.deepEqual(await loadView(deps, target), { kind: "message", text: "fatal: bad revision" });
  });

  it("reports the error when exec rejects", async () => {
    const { deps } = loader([]);
    assert.deepEqual(await loadView(deps, target), { kind: "message", text: "Error: spawn failed" });
  });
});

describe("an untracked file's read", () => {
  const untracked = [{ code: 0, stdout: "" }, { code: 0, stdout: "?? src/a.ts\0" }];

  it("reads the file's full path on the target's machine", async () => {
    const { deps, reads } = loader(untracked, "a\n");
    await loadView(deps, target);
    assert.deepEqual(reads, [{ path: "/w/src/a.ts", options: { on: "box" } }]);
  });

  it("reads the file on this machine for a local target", async () => {
    const { deps, reads } = loader(untracked, "a\n");
    await loadView(deps, { ...target, on: null });
    assert.deepEqual(reads, [{ path: "/w/src/a.ts", options: { on: null } }]);
  });
});

describe("a diff with no rows", () => {
  const binary = "diff --git a/bin b/bin\nindex 1234567..89abcde 100644\nBinary files a/bin and b/bin differ\n";
  const mode = "diff --git a/run.sh b/run.sh\nold mode 100644\nnew mode 100755\n";
  const cases: [string, string, string][] = [
    ["a changed binary file", binary, "Binary file changed"],
    ["a mode-only change", mode, "Mode changed"],
    ["any other output", "diff --git a/f b/f\nsimilarity index 100%\n", "The diff has no lines"],
  ];
  for (const [title, stdout, text] of cases) {
    it(`says so for ${title}`, async () => {
      const { deps } = loader([{ code: 0, stdout }]);
      assert.deepEqual(await loadView(deps, target), { kind: "message", text });
    });
  }

  const emptyNew = "diff --git a/.gitkeep b/.gitkeep\nnew file mode 100644\nindex 0000000..e69de29\n";
  const emptyGone = "diff --git a/gone b/gone\ndeleted file mode 100644\nindex e69de29..0000000\n";
  const emptied = "diff --git a/f b/f\nindex 3b18e51..e69de29 100644\n--- a/f\n+++ b/f\n@@ -1,2 +0,0 @@\n-a\n-b\n";
  const lookalike = "diff --git a/f b/f\nnew file mode 100644\nindex 0000000..e69de2a\n";

  it("shows a staged empty new file as an empty file", async () => {
    const { deps } = loader([{ code: 0, stdout: emptyNew }]);
    assert.deepEqual(await loadView(deps, target), { kind: "rows", rows: [] });
  });

  it("says a deleted empty file was deleted", async () => {
    const { deps } = loader([{ code: 0, stdout: emptyGone }]);
    assert.deepEqual(await loadView(deps, target), { kind: "message", text: "Empty file deleted", deleted: true });
  });

  it("marks the view of a file deleted in the working tree", async () => {
    const gone = "diff --git a/f b/f\ndeleted file mode 100644\nindex 3b18e51..0000000\n--- a/f\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-a\n-b\n";
    const { deps } = loader([{ code: 0, stdout: gone }]);
    const view = await loadView(deps, target);
    assert.equal(view.kind, "rows");
    assert.equal(view.deleted, true);
  });

  it("does not mark an ordinary modified file as deleted", async () => {
    const { deps } = loader([{ code: 0, stdout: diff }]);
    assert.equal((await loadView(deps, target)).deleted, undefined);
  });

  it("does not mark an untracked file as deleted", async () => {
    const { deps } = loader([{ code: 0, stdout: "" }, { code: 0, stdout: "?? src/a.ts\0" }], "a\n");
    assert.equal((await loadView(deps, target)).deleted, undefined);
  });

  it("recognizes the empty blob under a longer abbreviation", async () => {
    const { deps } = loader([{ code: 0, stdout: emptyGone.replace("e69de29..0000000", "e69de29bb2d1..000000000000") }]);
    assert.deepEqual(await loadView(deps, target), { kind: "message", text: "Empty file deleted", deleted: true });
  });

  it("keeps the removed rows of a file emptied by a change", async () => {
    const { deps } = loader([{ code: 0, stdout: emptied }]);
    const view = await loadView(deps, target);
    assert.equal(view.kind === "rows" && view.rows.length, 2);
  });

  it("does not take an id that only begins like the empty blob for it", async () => {
    const { deps } = loader([{ code: 0, stdout: lookalike }]);
    assert.deepEqual(await loadView(deps, target), { kind: "message", text: "The diff has no lines" });
  });

  it("still gives no rows for an untracked empty file", async () => {
    const { deps } = loader([{ code: 0, stdout: "" }, { code: 0, stdout: "?? src/a.ts\0" }], "");
    assert.deepEqual(await loadView(deps, target), { kind: "rows", rows: [] });
  });
});

describe("a repository with no commits", () => {
  const added = "diff --git a/src/a.ts b/src/a.ts\nnew file mode 100644\nindex 0000000..e69de29\n--- /dev/null\n+++ b/src/a.ts\n@@ -0,0 +1,2 @@\n+a\n+b\n";

  it("diffs against the empty tree with the other arguments unchanged, on the target's machine", async () => {
    const { deps, calls } = loader([{ code: 0, stdout: added }], null, noHead);
    await loadView(deps, target);
    assert.deepEqual(calls[1], {
      command: "git",
      args: [...DIFF_FLAGS, "diff", EMPTY_TREE, "-U1000000", "--no-ext-diff", "--no-textconv", "--no-color", "--", "src/a.ts"],
      options: { cwd: "/w", on: "box" },
    });
  });

  it("shows a staged new file as added rows", async () => {
    const { deps } = loader([{ code: 0, stdout: added }], null, noHead);
    const view = await loadView(deps, { ...target, on: null });
    assert.deepEqual(view.kind === "rows" ? view.rows.map(r => r.kind === "change" && r.right?.text) : view, ["a", "b"]);
  });

  it("sends a file the diff does not cover through the untracked path", async () => {
    const { deps, reads } = loader([{ code: 0, stdout: "" }, { code: 0, stdout: "?? src/a.ts\0" }], "x\ny\n", noHead);
    const view = await loadView(deps, target);
    assert.deepEqual(view, { kind: "rows", rows: untrackedRows("x\ny\n") });
    assert.equal(reads.length, 1);
  });

  it("reports a rejected check for HEAD as a message", async () => {
    const { deps } = loader([]);
    deps.exec = async () => { throw new Error("spawn failed"); };
    assert.deepEqual(await loadView(deps, target), { kind: "message", text: "Error: spawn failed" });
  });
});

describe("reading a target", () => {
  it("accepts a complete target and keeps its machine", () => {
    assert.deepEqual(asTarget({ root: "/w", path: "a", on: "box", seq: 2 }), { root: "/w", path: "a", on: "box", seq: 2 });
  });

  it("reads a missing machine as this one", () => {
    assert.deepEqual(asTarget({ root: "/w", path: "a", seq: 2 }), { root: "/w", path: "a", on: null, seq: 2 });
  });

  it("rejects values that are not targets", () => {
    assert.equal(asTarget(undefined), undefined);
    assert.equal(asTarget({ root: "/w", path: "a" }), undefined);
    assert.equal(asTarget({ root: 1, path: "a", seq: 1 }), undefined);
  });

  it("rejects a seq that is not finite", () => {
    for (const seq of [Number.NaN, Infinity, -Infinity]) assert.equal(asTarget({ root: "/w", path: "a", seq }), undefined);
  });

  it("keeps zero and negative seqs", () => {
    for (const seq of [0, 1, -1]) assert.equal(asTarget({ root: "/w", path: "a", seq })?.seq, seq);
  });

  it("falls back to the props target when the shared entry has a NaN seq", () => {
    const shared = { s1: { root: "/w", path: "a", on: "box", seq: Number.NaN } };
    const props = { root: "/p", path: "b", seq: 3 };
    assert.deepEqual(targetToShow(shared, props, "s1"), { root: "/p", path: "b", on: null, seq: 3 });
  });
});

describe("reloading on a tick", () => {
  it("reloads a remote target with no load running", () => {
    assert.equal(reloadsOnTick(target, false), true);
  });

  it("does not reload a remote target while a load runs", () => {
    assert.equal(reloadsOnTick(target, true), false);
  });

  it("never reloads a local target, whose folder watch does that", () => {
    assert.equal(reloadsOnTick({ ...target, on: null }, false), false);
    assert.equal(reloadsOnTick({ ...target, on: null }, true), false);
  });

  it("does nothing with no target", () => {
    assert.equal(reloadsOnTick(undefined, false), false);
  });

  it("follows the current target between ticks", () => {
    const local = { ...target, on: null };
    assert.deepEqual([target, local, target].map(t => reloadsOnTick(t, false)), [true, false, true]);
  });
});

describe("rows of an untracked file", () => {
  const cases: [string, string, string[]][] = [
    ["an empty file", "", []],
    ["a file ending in a newline", "a\nb\n", ["a", "b"]],
    ["a file with no final newline", "a\nb", ["a", "b"]],
    ["a single newline", "\n", [""]],
  ];
  for (const [title, text, lines] of cases) {
    it(`numbers ${title} from 1`, () => {
      const want: Row[] = lines.map((line, i) => ({ kind: "change", block: 0, right: { line: i + 1, text: line } }));
      assert.deepEqual(untrackedRows(text), want);
    });
  }
});

describe("display rows", () => {
  const same = (n: number): Row => ({ kind: "same", left: { line: n, text: `l${n}` }, right: { line: n, text: `l${n}` } });
  const file = (...changed: number[]): Row[] =>
    Array.from({ length: 20 }, (_, i): Row => (changed.includes(i + 1)
      ? { kind: "change", block: 0, left: { line: i + 1, text: "old" }, right: { line: i + 1, text: "new" } }
      : same(i + 1)));

  it("folds the runs far from a change", () => {
    const rows = displayRows(file(10), 3, new Set());
    assert.deepEqual(rows.map(r => r.kind), ["hidden", "same", "same", "same", "change", "same", "same", "same", "hidden"]);
    assert.deepEqual(rows[0], { kind: "hidden", id: 0, label: "6 hidden lines" });
    assert.deepEqual(rows.at(-1), { kind: "hidden", id: 13, label: "7 hidden lines" });
  });

  it("shows an expanded run in place", () => {
    const rows = displayRows(file(10), 3, new Set([0]));
    assert.equal(rows.length, 14);
    assert.equal(rows[0]?.kind, "same");
    assert.equal(rows.filter(r => r.kind === "hidden").length, 1);
  });

  it("labels one hidden line in the singular", () => {
    assert.equal(hiddenLabel(1), "1 hidden line");
    assert.equal(hiddenLabel(3), "3 hidden lines");
  });

  it("keeps a run of three unchanged lines between two changes visible", () => {
    const rows = displayRows(file(5, 9), 3, new Set());
    assert.equal(rows.filter(r => r.kind === "same" && r.left.line >= 6 && r.left.line <= 8).length, 3);
    assert.equal(rows.filter(r => r.kind === "hidden").length, 1);
  });

  it("has no hidden row for a wholly added file", () => {
    const rows = displayRows(untrackedRows("a\nb\nc\nd\ne\nf\n"), 3, new Set());
    assert.equal(rows.some(r => r.kind === "hidden"), false);
    assert.equal(rows.length, 6);
  });

  it("leaves the missing side of a change row empty", () => {
    assert.deepEqual(displayRows(untrackedRows("a\n"), 3, new Set()), [{ kind: "change", block: 0, right: { line: 1, text: "a" } }]);
  });
});

describe("the target a diff pane shows", () => {
  const own = { space: "A", root: "/own", path: "own.ts", on: null, seq: 1 };
  const ownTarget = { root: "/own", path: "own.ts", on: null, seq: 1 };
  const entry = (path: string, seq: number) => ({ root: "/w", path, on: null, seq });

  it("follows the entry of its own space", () => {
    assert.deepEqual(targetToShow({ A: entry("a.ts", 5), B: entry("b.ts", 9) }, own), entry("a.ts", 5));
  });

  it("shows its props when the map holds only another space", () => {
    assert.deepEqual(targetToShow({ B: entry("b.ts", 9) }, own), ownTarget);
  });

  it("shows its props when they name no space and the focused space has no entry", () => {
    const { space: _space, ...bare } = own;
    assert.deepEqual(targetToShow({ B: entry("b.ts", 9) }, bare, "A"), ownTarget);
  });

  it("lets the space named in the props win over the focused space", () => {
    assert.deepEqual(targetToShow({ A: entry("a.ts", 5), B: entry("b.ts", 9) }, own, "B"), entry("a.ts", 5));
  });

  it("shows its props when its own space has no entry and the focused space has one", () => {
    assert.deepEqual(targetToShow({ B: entry("b.ts", 9) }, own, "B"), ownTarget);
  });

  it("treats a space that is not a string as naming no space", () => {
    const numbered = { ...own, space: 5 };
    assert.deepEqual(targetToShow({ A: entry("a.ts", 5) }, numbered, "A"), entry("a.ts", 5));
  });

  it("follows the focused space when the props name no space", () => {
    const { space: _space, ...bare } = own;
    assert.deepEqual(targetToShow({ A: entry("a.ts", 5), B: entry("b.ts", 9) }, bare, "A"), entry("a.ts", 5));
  });

  it("shows its props when no space is focused", () => {
    const { space: _space, ...bare } = own;
    for (const focused of [undefined, null, 3]) assert.deepEqual(targetToShow({ A: entry("a.ts", 5) }, bare, focused), ownTarget);
  });

  it("follows the focused space for a pane opened with no props", () => {
    assert.deepEqual(targetToShow({ A: entry("a.ts", 5) }, undefined, "A"), entry("a.ts", 5));
    assert.equal(targetToShow({ B: entry("b.ts", 5) }, {}, "A"), undefined);
  });

  it("shows its props when the map is malformed or absent", () => {
    for (const shared of [undefined, null, "x", [entry("a.ts", 5)], { A: "x" }, { A: { seq: 2 } }]) {
      assert.deepEqual(targetToShow(shared, own), ownTarget);
    }
  });

  it("shows nothing when the props are no target and the space has no entry", () => {
    assert.equal(targetToShow({ B: entry("b.ts", 1) }, { space: "A" }), undefined);
    assert.equal(targetToShow(undefined, undefined), undefined);
  });
});

describe("whether a diff pane reloads", () => {
  const shown: DiffTarget = { root: "/w", path: "a.ts", on: null, seq: 3 };

  it("keeps what it shows when nothing differs", () => {
    assert.equal(differsFrom({ ...shown }, shown), false);
  });

  it("reloads when the path, root, host or seq differs", () => {
    for (const change of [{ path: "b.ts" }, { root: "/x" }, { on: "box" }, { seq: 4 }]) {
      assert.equal(differsFrom({ ...shown, ...change }, shown), true);
    }
  });

  it("reloads when nothing is shown yet", () => {
    assert.equal(differsFrom(shown, undefined), true);
  });
});

describe("change rows keep their block number", () => {
  it("carries the block of each shown change row", () => {
    const rows: Row[] = [
      { kind: "change", block: 0, right: { line: 1, text: "a" } },
      { kind: "same", left: { line: 1, text: "b" }, right: { line: 2, text: "b" } },
      { kind: "change", block: 1, left: { line: 2, text: "c" } },
    ];
    const shown = displayRows(rows, 3, new Set());
    assert.deepEqual(shown.map(r => (r.kind === "change" ? r.block : undefined)), [0, undefined, 1]);
  });
});


describe("renamed key", () => {
  const map: Record<string, number> = { a: 1 };
  const earlierMap: Record<string, number> = { b: 2 };
  it("keeps a new false over an old true", () => assert.equal(renamedKey(false, true), false));
  it("keeps a new true over an old false", () => assert.equal(renamedKey(true, false), true));
  it("falls back to the old false when the new value is undefined", () => assert.equal(renamedKey(undefined, false), false));
  it("falls back to the old false when the new value is null", () => assert.equal(renamedKey(null, false), false));
  it("gives undefined when both are undefined", () => assert.equal(renamedKey(undefined, undefined), undefined));
  it("keeps the new map over the old map", () => assert.equal(renamedKey(map, earlierMap), map));
  it("falls back to the old map when the new value is undefined", () => assert.equal(renamedKey(undefined, earlierMap), earlierMap));
});

describe("head check", () => {
  const revParses = (calls: Call[]): number => calls.filter((c) => c.args.includes("rev-parse")).length;
  const ok = { code: 0, stdout: diff };

  it("runs rev-parse once for two loads in the same root and machine", async () => {
    const { deps, calls } = loader([ok, ok]);
    deps.heads = new Set();
    const t = { ...target, root: "/head-once" };
    await loadView(deps, t);
    await loadView(deps, t);
    assert.equal(revParses(calls), 1, "the second load skips the HEAD check");
    assert.equal(calls.length, 3);
  });

  it("runs rev-parse again in another root or on another machine", async () => {
    const { deps, calls } = loader([ok, head, ok, head, ok]);
    deps.heads = new Set();
    await loadView(deps, { ...target, root: "/head-a" });
    await loadView(deps, { ...target, root: "/head-b" });
    await loadView(deps, { ...target, root: "/head-a", on: "other" });
    assert.equal(revParses(calls), 3);
  });

  it("runs rev-parse on every load until the repository has a HEAD", async () => {
    const { deps, calls } = loader([ok, noHead, ok, head, ok, ok], null, noHead);
    deps.heads = new Set();
    const t = { ...target, root: "/head-none" };
    await loadView(deps, t);
    await loadView(deps, t);
    await loadView(deps, t);
    assert.equal(revParses(calls), 3);
    await loadView(deps, t);
    assert.equal(revParses(calls), 3);
  });

  it("forgets HEAD when the diff fails, so the next load runs rev-parse again", async () => {
    const bad = { code: 128, stdout: "", stderr: "fatal: bad" };
    const { deps, calls } = loader([ok, bad, head, bad, head, ok]);
    deps.heads = new Set();
    const t = { ...target, root: "/head-fail" };
    await loadView(deps, t);
    const failed = await loadView(deps, t);
    assert.deepEqual(failed, { kind: "message", text: "fatal: bad" });
    assert.equal(revParses(calls), 2, "the retry checked HEAD again");
    await loadView(deps, t);
    assert.equal(revParses(calls), 3);
  });

  it("retries once with a fresh HEAD check when a cached HEAD no longer exists", async () => {
    const bad = { code: 128, stdout: "", stderr: "fatal: bad revision 'HEAD'" };
    const { deps, calls } = loader([noHead, ok], null, bad);
    deps.heads = new Set();
    deps.heads.add(JSON.stringify([target.on, "/head-lost"]));
    const view = await loadView(deps, { ...target, root: "/head-lost" });
    assert.equal(view.kind, "rows");
    assert.equal(revParses(calls), 1);
    assert.equal(calls.length, 3);
    assert.ok(calls[2]?.args.includes(EMPTY_TREE), "the retried diff runs against the empty tree");
  });

  it("shows the message of a diff that fails again after the retry, with no third attempt", async () => {
    const bad = { code: 128, stdout: "", stderr: "fatal: bad revision 'HEAD'" };
    const worse = { code: 128, stdout: "", stderr: "fatal: still bad" };
    const { deps, calls } = loader([noHead, worse, ok], null, bad);
    deps.heads = new Set();
    deps.heads.add(JSON.stringify([target.on, "/head-lost-twice"]));
    const view = await loadView(deps, { ...target, root: "/head-lost-twice" });
    assert.deepEqual(view, { kind: "message", text: "fatal: still bad" });
    assert.equal(calls.length, 3);
  });

  it("does not retry a cached HEAD whose diff succeeds", async () => {
    const { deps, calls } = loader([], null, ok);
    deps.heads = new Set();
    deps.heads.add(JSON.stringify([target.on, "/head-fine"]));
    await loadView(deps, { ...target, root: "/head-fine" });
    assert.equal(calls.length, 1);
  });
});

describe("a file at line target", () => {
  const at: AtTarget = { kind: "at", root: "/w", path: "src/a.ts", on: "box", seq: 1, line: 1, column: 2, endLine: 1, endColumn: 5 };
  const texts = (view: View): string[] => (view.kind === "rows" ? view.rows.map(row => (row.kind === "same" ? row.right.text : "?")) : []);

  it("reads the file on the target's machine and runs no git command", async () => {
    const { deps, calls, reads } = loader([], "a\nb\nc\n");
    await loadView(deps, at);
    assert.deepEqual(reads, [{ path: "/w/src/a.ts", options: { on: "box" } }]);
    assert.deepEqual(calls, []);
  });

  it("makes one unchanged row per line, in order, numbered from 1", async () => {
    const { deps } = loader([], "a\nb\nc\n");
    const view = await loadView(deps, at);
    assert.equal(view.kind, "rows");
    if (view.kind !== "rows") return;
    assert.deepEqual(view.rows, [
      { kind: "same", left: { line: 1, text: "a" }, right: { line: 1, text: "a" } },
      { kind: "same", left: { line: 2, text: "b" }, right: { line: 2, text: "b" } },
      { kind: "same", left: { line: 3, text: "c" }, right: { line: 3, text: "c" } },
    ]);
  });

  it("keeps a blank line and a last line with no newline", async () => {
    const { deps } = loader([], "a\n\nc");
    assert.deepEqual(texts(await loadView(deps, at)), ["a", "", "c"]);
  });

  it("gives the same rows for a file with CRLF line ends", async () => {
    const lf = await loadView(loader([], "ab\ncd\n").deps, at);
    const crlf = await loadView(loader([], "ab\r\ncd\r\n").deps, at);
    assert.deepEqual(crlf, lf);
  });

  it("marks a single-line match on its row and centres that row", async () => {
    const { deps } = loader([], "abcdef\nghijkl\nmnop\n");
    const view = await loadView(deps, at);
    assert.equal(view.kind === "rows" ? view.center : undefined, 1);
    assert.deepEqual(view.kind === "rows" ? view.marks : undefined, [{ row: 1, start: 2, end: 5 }]);
  });

  it("marks the end of the first line and the start of the second for a match across two lines", async () => {
    const { deps } = loader([], "abcdef\nghijkl\nmnop\n");
    const view = await loadView(deps, { ...at, line: 0, column: 4, endLine: 1, endColumn: 3 });
    assert.equal(view.kind === "rows" ? view.center : undefined, 0);
    assert.deepEqual(view.kind === "rows" ? view.marks : undefined, [{ row: 0, start: 4, end: 6 }, { row: 1, start: 0, end: 3 }]);
  });

  it("marks every column of the lines between the first and last line of a match", async () => {
    const { deps } = loader([], "abc\ndef\nghi\n");
    const view = await loadView(deps, { ...at, line: 0, column: 1, endLine: 2, endColumn: 1 });
    assert.deepEqual(view.kind === "rows" ? view.marks : undefined, [{ row: 0, start: 1, end: 3 }, { row: 1, start: 0, end: 3 }, { row: 2, start: 0, end: 1 }]);
  });

  it("marks nothing for an empty range", async () => {
    const { deps } = loader([], "abcdef\n");
    const view = await loadView(deps, { ...at, line: 0, column: 3, endLine: 0, endColumn: 3 });
    assert.deepEqual(view.kind === "rows" ? view.marks : undefined, []);
  });

  it("stops a mark at the end of a line shorter than the range", async () => {
    const { deps } = loader([], "abc\n");
    const view = await loadView(deps, { ...at, line: 0, column: 1, endLine: 0, endColumn: 40 });
    assert.deepEqual(view.kind === "rows" ? view.marks : undefined, [{ row: 0, start: 1, end: 3 }]);
  });

  it("centres the last row when the line is past the end of the file and marks nothing", async () => {
    const { deps } = loader([], "a\nb\n");
    const view = await loadView(deps, { ...at, line: 9, column: 0, endLine: 9, endColumn: 1 });
    assert.equal(view.kind === "rows" ? view.center : undefined, 1);
    assert.deepEqual(view.kind === "rows" ? view.marks : undefined, []);
  });

  it("names the file in a message when it cannot be read", async () => {
    const { deps } = loader([], null);
    const view = await loadView(deps, at);
    assert.equal(view.kind, "message");
    assert.ok(view.kind === "message" && view.text.includes("src/a.ts"), JSON.stringify(view));
  });

  it("reports a binary file as a message", async () => {
    const { deps } = loader([], "a\0b");
    assert.deepEqual(await loadView(deps, at), { kind: "message", text: "Binary file" });
  });

  it("shows an empty file as no rows and centres none", async () => {
    const { deps } = loader([], "");
    assert.deepEqual(await loadView(deps, at), { kind: "rows", rows: [], marks: [] });
  });

  it("turns a failing read into a message", async () => {
    const { deps } = loader([], "x");
    deps.readTextFile = async () => { throw new Error("boom"); };
    assert.deepEqual(await loadView(deps, at), { kind: "message", text: "Error: boom" });
  });

  it("differs from a shown target of the same file at another line or kind", () => {
    assert.equal(differsFrom(at, at), false);
    assert.equal(differsFrom({ ...at, line: 2, endLine: 2 }, at), true);
    assert.equal(differsFrom({ ...at, column: 3 }, at), true);
    assert.equal(differsFrom({ ...at, endColumn: 6 }, at), true);
    assert.equal(differsFrom({ ...at, endLine: 2 }, at), true);
    assert.equal(differsFrom({ root: "/w", path: "src/a.ts", on: "box", seq: 1 }, at), true);
    assert.equal(differsFrom(at, { root: "/w", path: "src/a.ts", on: "box", seq: 1 }), true);
  });

  it("is read through the shared slot like a diff target", () => {
    assert.deepEqual(targetToShow({ s1: at }, undefined, "s1"), at);
  });
});
