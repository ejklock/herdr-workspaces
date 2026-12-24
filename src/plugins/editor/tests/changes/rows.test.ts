import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  asTarget,
  reloadsOnTick,
  targetToShow,
  differsFrom,
  displayRows,
  hiddenLabel,
  loadView,
  shownIndexOf,
  untrackedRows,
  DIFF_FLAGS,
  type DiffTarget,
  type ReplaceTarget,
  type Loader,
  renamedKey,
} from "../../src/changes/rows.ts";
import type { Row } from "../../src/changes/diff.ts";

const target: DiffTarget = { root: "/w", path: "src/a.ts", on: "box", seq: 1 };

type Call = { command: string; args: string[]; options: { cwd?: string; on?: string | null } | undefined };
type Reads = { path: string; options: { on?: string | null } | undefined }[];
const head = { code: 0, stdout: "abc123\n" };
const noHead = { code: 128, stdout: "", stderr: "fatal: Needed a single revision" };
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** Replies are for the git calls after the one that resolves HEAD, which answers with a commit unless told otherwise. */
function loader(
  replies: { code: number; stdout: string; stderr?: string }[],
  file: string | null = null,
  first = head,
): { deps: Loader; calls: Call[]; reads: Reads } {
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
    readTextFile: async (path, options) => {
      reads.push({ path, options });
      return file;
    },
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
      args: [
        "--literal-pathspecs",
        "--no-optional-locks",
        "-c",
        "core.fsmonitor=false",
        "-c",
        "diff.autoRefreshIndex=false",
        "-c",
        "diff.suppressBlankEmpty=false",
        "diff",
        "HEAD",
        "-U1000000",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--",
        "src/a.ts",
      ],
      options: { cwd: "/w", on: "box" },
    });
    assert.equal(DIFF_FLAGS.length, 8);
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
    const { deps, calls } = loader([
      { code: 0, stdout: "" },
      { code: 0, stdout: "" },
    ]);
    assert.deepEqual(await loadView(deps, target), { kind: "message", text: "No changes" });
    assert.deepEqual(calls[2]?.args.slice(-3), ["--untracked-files=all", "--", "src/a.ts"]);
    assert.deepEqual(calls[2]?.options, { cwd: "/w", on: "box" });
  });

  it("shows an untracked file whole as added rows", async () => {
    const { deps } = loader(
      [
        { code: 0, stdout: "" },
        { code: 0, stdout: "?? src/a.ts\0" },
      ],
      "a\nb\n",
    );
    const view = await loadView(deps, target);
    assert.deepEqual(view, { kind: "rows", rows: untrackedRows("a\nb\n") });
    assert.equal(view.kind === "rows" ? view.rows.length : -1, 2);
  });

  it("reports a binary untracked file as a message", async () => {
    const { deps } = loader(
      [
        { code: 0, stdout: "" },
        { code: 0, stdout: "?? src/a.ts\0" },
      ],
      "a\0b",
    );
    assert.deepEqual(await loadView(deps, target), { kind: "message", text: "Binary file" });
  });

  it("reports an unreadable untracked file as a message", async () => {
    const { deps } = loader(
      [
        { code: 0, stdout: "" },
        { code: 0, stdout: "?? src/a.ts\0" },
      ],
      null,
    );
    assert.deepEqual(await loadView(deps, target), {
      kind: "message",
      text: "Cannot read this file (too large or unreadable)",
    });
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
  const untracked = [
    { code: 0, stdout: "" },
    { code: 0, stdout: "?? src/a.ts\0" },
  ];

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
  const emptyBlobId = { code: 0, stdout: "e69de29bb2d1d6434b8b29ae775ad8c2e48c5391\n" };

  it("shows a staged empty new file as an empty file", async () => {
    const { deps } = loader([{ code: 0, stdout: emptyNew }, emptyBlobId]);
    assert.deepEqual(await loadView(deps, target), { kind: "rows", rows: [] });
  });

  it("says a deleted empty file was deleted", async () => {
    const { deps } = loader([{ code: 0, stdout: emptyGone }, emptyBlobId]);
    assert.deepEqual(await loadView(deps, target), { kind: "message", text: "Empty file deleted", deleted: true });
  });

  it("marks the view of a file deleted in the working tree", async () => {
    const gone =
      "diff --git a/f b/f\ndeleted file mode 100644\nindex 3b18e51..0000000\n--- a/f\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-a\n-b\n";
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
    const { deps } = loader(
      [
        { code: 0, stdout: "" },
        { code: 0, stdout: "?? src/a.ts\0" },
      ],
      "a\n",
    );
    assert.equal((await loadView(deps, target)).deleted, undefined);
  });

  it("recognizes the empty blob under a longer abbreviation", async () => {
    const { deps } = loader([
      { code: 0, stdout: emptyGone.replace("e69de29..0000000", "e69de29bb2d1..000000000000") },
      emptyBlobId,
    ]);
    assert.deepEqual(await loadView(deps, target), { kind: "message", text: "Empty file deleted", deleted: true });
  });

  it("keeps the removed rows of a file emptied by a change", async () => {
    const { deps } = loader([{ code: 0, stdout: emptied }]);
    const view = await loadView(deps, target);
    assert.equal(view.kind === "rows" && view.rows.length, 2);
  });

  it("does not take an id that only begins like the empty blob for it", async () => {
    const { deps } = loader([{ code: 0, stdout: lookalike }, emptyBlobId]);
    assert.deepEqual(await loadView(deps, target), { kind: "message", text: "The diff has no lines" });
  });

  it("asks git for the empty blob's id in the repository, so a SHA-256 repository's empty file is known too", async () => {
    const sha256 = "473a0f4c3be8a93681a267e3b1e9a7dcda1185436fe141f7749120a303721813";
    const { deps, calls } = loader([
      { code: 0, stdout: emptyNew.replace("e69de29", "473a0f4c3be8") },
      { code: 0, stdout: `${sha256}\n` },
    ]);
    assert.deepEqual(await loadView(deps, target), { kind: "rows", rows: [] });
    assert.deepEqual(calls[2], {
      command: "git",
      args: [...DIFF_FLAGS, "hash-object", "-t", "blob", "--no-filters", "/dev/null"],
      options: { cwd: "/w", on: "box" },
    });
  });

  it("gives no rows to show when git cannot say what the empty blob is", async () => {
    const { deps } = loader([
      { code: 0, stdout: emptyNew },
      { code: 128, stdout: "", stderr: "fatal" },
    ]);
    assert.deepEqual(await loadView(deps, target), { kind: "message", text: "The diff has no lines" });
  });

  it("still gives no rows for an untracked empty file", async () => {
    const { deps } = loader(
      [
        { code: 0, stdout: "" },
        { code: 0, stdout: "?? src/a.ts\0" },
      ],
      "",
    );
    assert.deepEqual(await loadView(deps, target), { kind: "rows", rows: [] });
  });
});

describe("a repository with no commits", () => {
  const added =
    "diff --git a/src/a.ts b/src/a.ts\nnew file mode 100644\nindex 0000000..e69de29\n--- /dev/null\n+++ b/src/a.ts\n@@ -0,0 +1,2 @@\n+a\n+b\n";

  it("diffs against the empty tree with the other arguments unchanged, on the target's machine", async () => {
    const { deps, calls } = loader([{ code: 0, stdout: added }], null, noHead);
    await loadView(deps, target);
    assert.deepEqual(calls[1], {
      command: "git",
      args: [
        ...DIFF_FLAGS,
        "diff",
        EMPTY_TREE,
        "-U1000000",
        "--no-ext-diff",
        "--no-textconv",
        "--no-color",
        "--",
        "src/a.ts",
      ],
      options: { cwd: "/w", on: "box" },
    });
  });

  it("shows a staged new file as added rows", async () => {
    const { deps } = loader([{ code: 0, stdout: added }], null, noHead);
    const view = await loadView(deps, { ...target, on: null });
    assert.deepEqual(view.kind === "rows" ? view.rows.map((r) => r.kind === "change" && r.right?.text) : view, [
      "a",
      "b",
    ]);
  });

  it("sends a file the diff does not cover through the untracked path", async () => {
    const { deps, reads } = loader(
      [
        { code: 0, stdout: "" },
        { code: 0, stdout: "?? src/a.ts\0" },
      ],
      "x\ny\n",
      noHead,
    );
    const view = await loadView(deps, target);
    assert.deepEqual(view, { kind: "rows", rows: untrackedRows("x\ny\n") });
    assert.equal(reads.length, 1);
  });

  it("reports a rejected check for HEAD as a message", async () => {
    const { deps } = loader([]);
    deps.exec = async () => {
      throw new Error("spawn failed");
    };
    assert.deepEqual(await loadView(deps, target), { kind: "message", text: "Error: spawn failed" });
  });
});

describe("reading a target", () => {
  it("accepts a complete target and keeps its machine", () => {
    assert.deepEqual(asTarget({ root: "/w", path: "a", on: "box", seq: 2 }), {
      root: "/w",
      path: "a",
      on: "box",
      seq: 2,
    });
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
    for (const seq of [Number.NaN, Infinity, -Infinity])
      assert.equal(asTarget({ root: "/w", path: "a", seq }), undefined);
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
    assert.deepEqual(
      [target, local, target].map((t) => reloadsOnTick(t, false)),
      [true, false, true],
    );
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
  const same = (n: number): Row => ({
    kind: "same",
    left: { line: n, text: `l${n}` },
    right: { line: n, text: `l${n}` },
  });
  const file = (...changed: number[]): Row[] =>
    Array.from({ length: 20 }, (_, i): Row =>
      changed.includes(i + 1)
        ? { kind: "change", block: 0, left: { line: i + 1, text: "old" }, right: { line: i + 1, text: "new" } }
        : same(i + 1),
    );

  it("shows an expanded run in place", () => {
    const rows = displayRows(file(10), 3, new Set([0]));
    assert.equal(rows.length, 14);
    assert.equal(rows[0]?.kind, "same");
    assert.equal(rows.filter((r) => r.kind === "hidden").length, 1);
  });

  it("labels one hidden line in the singular", () => {
    assert.equal(hiddenLabel(1), "1 hidden line");
    assert.equal(hiddenLabel(3), "3 hidden lines");
  });

  it("keeps a run of three unchanged lines between two changes visible", () => {
    const rows = displayRows(file(5, 9), 3, new Set());
    assert.equal(rows.filter((r) => r.kind === "same" && r.left.line >= 6 && r.left.line <= 8).length, 3);
    assert.equal(rows.filter((r) => r.kind === "hidden").length, 1);
  });

  it("has no hidden row for a wholly added file", () => {
    const rows = displayRows(untrackedRows("a\nb\nc\nd\ne\nf\n"), 3, new Set());
    assert.equal(
      rows.some((r) => r.kind === "hidden"),
      false,
    );
    assert.equal(rows.length, 6);
  });

  it("leaves the missing side of a change row empty", () => {
    assert.deepEqual(displayRows(untrackedRows("a\n"), 3, new Set()), [
      { kind: "change", block: 0, right: { line: 1, text: "a" } },
    ]);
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
    for (const focused of [undefined, null, 3])
      assert.deepEqual(targetToShow({ A: entry("a.ts", 5) }, bare, focused), ownTarget);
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
    assert.deepEqual(
      shown.map((r) => (r.kind === "change" ? r.block : undefined)),
      [0, undefined, 1],
    );
  });
});

describe("renamed key", () => {
  const map: Record<string, number> = { a: 1 };
  const earlierMap: Record<string, number> = { b: 2 };
  it("keeps a new false over an old true", () => assert.equal(renamedKey(false, true), false));
  it("keeps a new true over an old false", () => assert.equal(renamedKey(true, false), true));
  it("falls back to the old false when the new value is undefined", () =>
    assert.equal(renamedKey(undefined, false), false));
  it("falls back to the old false when the new value is null", () => assert.equal(renamedKey(null, false), false));
  it("gives undefined when both are undefined", () => assert.equal(renamedKey(undefined, undefined), undefined));
  it("keeps the new map over the old map", () => assert.equal(renamedKey(map, earlierMap), map));
  it("falls back to the old map when the new value is undefined", () =>
    assert.equal(renamedKey(undefined, earlierMap), earlierMap));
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

describe("a replace preview target", () => {
  const replace: ReplaceTarget = {
    kind: "replace",
    root: "/w",
    path: "src/a.ts",
    on: "box",
    seq: 1,
    query: { pattern: "foo", isRegExp: false, isCaseSensitive: true, isWordMatch: false },
    replace: "bar",
    preserveCase: false,
    matches: [{ startLine: 1, startColumn: 0, endLine: 1, endColumn: 3 }],
    texts: ["foo"],
    focus: 0,
  };
  const match = (line: number, startColumn: number, endColumn: number, endLine = line) => ({
    startLine: line,
    startColumn,
    endLine,
    endColumn,
  });
  it("reads the file on the target's machine and runs no git command", async () => {
    const { deps, calls, reads } = loader([], "a\nfoo\n");
    await loadView(deps, replace);
    assert.deepEqual(reads, [{ path: "/w/src/a.ts", options: { on: "box" } }]);
    assert.deepEqual(calls, []);
  });

  it("centres on the first row of the block holding the focused match", async () => {
    const matches = [match(1, 0, 3), match(4, 0, 3)];
    const texts = ["foo", "foo"];
    const file = "a\nfoo\nb\nc\nfoo x\nd\n";
    const first = await loadView(loader([], file).deps, { ...replace, matches, texts, focus: 0 });
    const last = await loadView(loader([], file).deps, { ...replace, matches, texts, focus: 1 });
    assert.equal(first.kind === "rows" ? first.center : undefined, 1);
    assert.equal(last.kind === "rows" ? last.center : undefined, 4);
  });

  it("shows a message when a range is no longer in the file", async () => {
    const view = await loadView(loader([], "a\n").deps, { ...replace, matches: [match(5, 0, 3)] });
    assert.deepEqual(view, { kind: "message", text: "The file changed since the search" });
    const past = await loadView(loader([], "a\nfo\n").deps, replace);
    assert.deepEqual(past, { kind: "message", text: "The file changed since the search" });
  });

  it("shows a message when two matches overlap", async () => {
    const view = await loadView(loader([], "foofoo\n").deps, {
      ...replace,
      matches: [match(0, 0, 4), match(0, 3, 6)],
      texts: ["foof", "foo"],
    });
    assert.deepEqual(view, { kind: "message", text: "The file changed since the search" });
  });

  it("shows a message when the text at a range differs from the text the search found", async () => {
    const other = await loadView(loader([], "a\nfoo\n").deps, { ...replace, texts: ["fox"] });
    assert.deepEqual(other, { kind: "message", text: "The file changed since the search" });
    const longer = await loadView(loader([], "a\nfoo\n").deps, { ...replace, texts: ["fooo"] });
    assert.deepEqual(longer, { kind: "message", text: "The file changed since the search" });
  });

  describe("the displayed row of the centre", () => {
    it("is zero for empty rows", () => {
      assert.equal(shownIndexOf(replace, [], 3, new Set(), 0), 0);
    });
  });

  it("shows the messages of a file shown at a line for an unreadable and a binary file", async () => {
    assert.deepEqual(await loadView(loader([], null).deps, replace), {
      kind: "message",
      text: "Cannot read src/a.ts (too large or unreadable)",
    });
    assert.deepEqual(await loadView(loader([], "a\0b").deps, replace), { kind: "message", text: "Binary file" });
  });

  it("differs from the shown target when only the replace string, the focus, one range or the query differs", () => {
    const two = { ...replace, matches: [match(1, 0, 3), match(4, 0, 3)], texts: ["foo", "foo"] };
    assert.equal(differsFrom({ ...two }, two), false);
    assert.equal(differsFrom({ ...two, replace: "baz" }, two), true);
    assert.equal(differsFrom({ ...two, focus: 1 }, two), true);
    assert.equal(differsFrom({ ...two, matches: [match(1, 0, 3), match(4, 0, 4)], texts: ["foo", "foox"] }, two), true);
    assert.equal(differsFrom({ ...two, query: { ...two.query, isWordMatch: true } }, two), true);
    assert.equal(differsFrom({ ...two, preserveCase: true }, two), true);
    assert.equal(differsFrom({ root: "/w", path: "src/a.ts", on: "box", seq: 1 }, two), true);
  });
});

describe("loading a file's change in a commit", () => {
  const commit = "a".repeat(40),
    parent = "b".repeat(40);
  const inCommit: DiffTarget = { ...target, commit, parent };

  it("reads the commit against its parent in one read-only git diff on the target's machine, with no check of HEAD", async () => {
    const { deps, calls } = loader([], null, { code: 0, stdout: diff });
    const view = await loadView(deps, inCommit);
    assert.equal(view.kind === "rows" ? view.rows.length : -1, 2);
    assert.deepEqual(calls, [
      {
        command: "git",
        args: [
          ...DIFF_FLAGS,
          "diff",
          parent,
          commit,
          "-U1000000",
          "-M",
          "--no-ext-diff",
          "--no-textconv",
          "--no-color",
          "--",
          "src/a.ts",
        ],
        options: { cwd: "/w", on: "box" },
      },
    ]);
  });

  it("reads the root commit with diff-tree, so no empty-tree id is written into the call", async () => {
    const { deps, calls } = loader([], null, { code: 0, stdout: diff });
    await loadView(deps, { ...target, commit });
    assert.deepEqual(calls, [
      {
        command: "git",
        args: [
          ...DIFF_FLAGS,
          "diff-tree",
          "-p",
          "--root",
          "--no-commit-id",
          "-U1000000",
          "-M",
          "--no-ext-diff",
          "--no-textconv",
          "--no-color",
          commit,
          "--",
          "src/a.ts",
        ],
        options: { cwd: "/w", on: "box" },
      },
    ]);
    assert.ok(!calls[0]?.args.includes(EMPTY_TREE));
  });

  it("names the old and the new path of a rename", async () => {
    const { deps, calls } = loader([], null, { code: 0, stdout: diff });
    await loadView(deps, { ...inCommit, oldPath: "src/old.ts" });
    assert.deepEqual(calls[0]?.args.slice(-3), ["--", "src/old.ts", "src/a.ts"]);
  });

  it("runs nothing for a commit or a parent that is not 7 to 64 hex characters", async () => {
    for (const bad of [
      { ...inCommit, commit: "-abcdef0" },
      { ...inCommit, parent: "--output=x" },
      { ...inCommit, commit: "abc" },
    ]) {
      const { deps, calls } = loader([], null, { code: 0, stdout: diff });
      assert.deepEqual(await loadView(deps, bad), { kind: "message", text: "Not a commit id" });
      assert.equal(calls.length, 0);
    }
  });

  it("says there is no change when git prints nothing, without looking for an untracked file", async () => {
    const { deps, calls } = loader([], null, { code: 0, stdout: "" });
    assert.deepEqual(await loadView(deps, inCommit), { kind: "message", text: "No changes" });
    assert.equal(calls.length, 1);
  });

  it("shows git's message when the diff fails and when exec itself fails", async () => {
    assert.deepEqual(
      await loadView(
        loader([], null, { code: 128, stdout: "", stderr: "fatal: bad object\n" } as typeof head).deps,
        inCommit,
      ),
      { kind: "message", text: "fatal: bad object" },
    );
    const broken: Loader = {
      exec: async () => {
        throw new Error("spawn failed");
      },
      readTextFile: async () => null,
    };
    assert.deepEqual(await loadView(broken, inCommit), { kind: "message", text: "Error: spawn failed" });
  });

  it("marks a file the commit deleted", async () => {
    const gone =
      "diff --git a/f b/f\ndeleted file mode 100644\nindex 1a2b3c4..0000000\n--- a/f\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n";
    const view = await loadView(loader([], null, { code: 0, stdout: gone }).deps, inCommit);
    assert.equal(view.deleted, true);
  });

  it("says a rename with no content change was renamed, naming the old path", async () => {
    const renamed = "diff --git a/old.ts b/src/a.ts\nsimilarity index 100%\nrename from old.ts\nrename to src/a.ts\n";
    assert.deepEqual(await loadView(loader([], null, { code: 0, stdout: renamed }).deps, inCommit), {
      kind: "message",
      text: "Renamed from old.ts",
    });
  });

  it("still diffs HEAD against the working tree for a target with no commit", async () => {
    const { deps, calls } = loader([{ code: 0, stdout: diff }]);
    await loadView(deps, target);
    assert.deepEqual(
      calls.map((c) => c.args.slice(DIFF_FLAGS.length, DIFF_FLAGS.length + 2)),
      [
        ["rev-parse", "--verify"],
        ["diff", "HEAD"],
      ],
    );
  });
});
