import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  aheadCountArgs,
  currentBranchArgs,
  graphArgs,
  graphFolded,
  hasMore,
  headArgs,
  layoutGraph,
  parseGraph,
  resetArgs,
  safetyStashArgs,
  sameHead,
  savableChangesArgs,
  toggleGraph,
  type Commit,
} from "../../src/list/graph.ts";

const SHA = (n: number): string => n.toString(16).padStart(40, "0");
const record = (...fields: string[]): string => `${fields.join("\x1f")}\0`;
const TIME = "1700000000";
const link = (sha: string, ...parents: string[]): Commit => ({
  sha,
  parents,
  labels: [],
  subject: "",
  author: "",
  time: 0,
});
const window = (args: string[]): string[] => args.slice(args.indexOf("-n"), args.indexOf("-n") + 5);

/** Newest-first history of `count` main commits where every tenth merges a one-commit side branch. */
function history(count: number): Commit[] {
  const oldest: Commit[] = [];
  for (let i = 0; i < count; i++) {
    const parents = i === 0 ? [] : [`m${i - 1}`];
    if (i > 0 && i % 10 === 0) {
      oldest.push(link(`s${i}`, `m${i - 1}`));
      parents.push(`s${i}`);
    }
    oldest.push(link(`m${i}`, ...parents));
  }
  return oldest.reverse();
}

describe("graph log", () => {
  it("builds the arguments of the first page and ends them with the end of options", () => {
    const first = graphArgs();
    for (const flag of ["log", "--branches", "--remotes", "--tags", "HEAD", "--topo-order", "-z"])
      assert.ok(first.includes(flag), flag);
    for (const flag of ["--all", "--exclude=refs/stash"]) assert.ok(!first.includes(flag), flag);
    assert.ok(!graphArgs(1, false).includes("HEAD"));
    assert.deepEqual(window(first), ["-n", "200", "--skip", "0", "--"]);
    assert.equal(first.at(-1), "--");
    assert.equal(graphArgs(1, false).at(-1), "--");
  });

  it("builds the arguments that re-read several pages at once", () => {
    assert.deepEqual(window(graphArgs(3)), ["-n", "600", "--skip", "0", "--"]);
  });

  it("reads a root commit with no parents", () => {
    const [c] = parseGraph(record(SHA(1), "", "", "first", "Ana", TIME));
    assert.deepEqual(c, { sha: SHA(1), parents: [], labels: [], subject: "first", author: "Ana", time: 1700000000 });
  });

  it("reads a merge with two parents", () => {
    const [c] = parseGraph(record(SHA(3), `${SHA(1)} ${SHA(2)}`, "", "merge", "Ana", TIME));
    assert.deepEqual(c?.parents, [SHA(1), SHA(2)]);
  });

  it("keeps unicode in the subject and author", () => {
    const [c] = parseGraph(record(SHA(1), "", "", "ação — ünï", "José", TIME));
    assert.deepEqual([c?.subject, c?.author], ["ação — ünï", "José"]);
  });

  it("keeps a unit separator inside the subject", () => {
    const [c] = parseGraph(record(SHA(1), "", "", "a\x1fb", "Ana", TIME));
    assert.deepEqual([c?.subject, c?.author, c?.time], ["a\x1fb", "Ana", 1700000000]);
  });

  it("splits ref names into labels with their kinds", () => {
    const refs = "HEAD -> refs/heads/main, refs/remotes/origin/main, tag: refs/tags/v1, refs/heads/feature/x";
    const [c] = parseGraph(record(SHA(1), "", refs, "s", "Ana", TIME));
    assert.deepEqual(c?.labels, [
      { kind: "head", name: "main" },
      { kind: "remote", name: "origin/main" },
      { kind: "tag", name: "v1" },
      { kind: "local", name: "feature/x" },
    ]);
  });

  it("labels a detached HEAD", () => {
    const [c] = parseGraph(record(SHA(1), "", "HEAD, refs/heads/main", "s", "Ana", TIME));
    assert.deepEqual(c?.labels, [
      { kind: "head", name: "HEAD" },
      { kind: "local", name: "main" },
    ]);
  });

  it("reads empty output as no commits", () => {
    assert.deepEqual(parseGraph(""), []);
  });

  it("skips a malformed record and keeps the others", () => {
    const text =
      record(SHA(1), "", "", "ok", "Ana", TIME) +
      record("garbage") +
      record("nothex", "", "", "bad sha", "Ana", TIME) +
      record(SHA(2), "zz", "", "bad parent", "Ana", TIME) +
      record(SHA(3), SHA(1), "", "ok too", "Ana", TIME);
    assert.deepEqual(
      parseGraph(text).map((c) => c.sha),
      [SHA(1), SHA(3)],
    );
  });

  it("skips a record whose time is not a number, as for any other malformed field", () => {
    const text =
      record(SHA(1), "", "", "bad time", "Ana", "2 days ago") +
      record(SHA(2), "", "", "empty time", "Ana", "") +
      record(SHA(3), "", "", "ok", "Ana", TIME);
    assert.deepEqual(
      parseGraph(text).map((c) => c.sha),
      [SHA(3)],
    );
  });

  it("reads the committer time in Unix seconds", () => {
    assert.ok(graphArgs().some((a) => a.startsWith("--format=") && a.endsWith("%x1f%ct")));
  });
});

describe("graph reset commands", () => {
  it("builds one argument list per reset mode with the sha as its own entry", () => {
    for (const mode of ["soft", "mixed", "hard"] as const)
      assert.deepEqual(resetArgs(mode, SHA(5)), ["reset", `--${mode}`, SHA(5)]);
  });

  it("builds the arguments that count what a hard reset loses", () => {
    assert.deepEqual(aheadCountArgs(SHA(5)), ["rev-list", "--count", `${SHA(5)}..HEAD`]);
    assert.deepEqual(savableChangesArgs(), ["status", "--porcelain", "--untracked-files=all"]);
    assert.deepEqual(currentBranchArgs(), ["branch", "--show-current"]);
    assert.deepEqual(headArgs(), ["rev-parse", "--verify", "HEAD"]);
  });
});

describe("graph safety stash", () => {
  it("safety stash argv saves tracked and untracked files under a message naming the target", () => {
    assert.deepEqual(safetyStashArgs("abc1234"), [
      "stash",
      "push",
      "--include-untracked",
      "-m",
      "before reset to abc1234",
    ]);
  });
});

describe("graph head moved check", () => {
  it("head moved check proceeds on the same sha, with the trailing newline of rev-parse", () => {
    assert.equal(sameHead(SHA(1), `${SHA(1)}\n`), true);
  });

  it("head moved check refuses a different sha and an empty read", () => {
    assert.equal(sameHead(SHA(1), `${SHA(2)}\n`), false);
    assert.equal(sameHead(SHA(1), ""), false);
    assert.equal(sameHead("", ""), false);
  });
});

describe("graph rows", () => {
  it("keeps a straight history in one column with a bar through every row", () => {
    const rows = layoutGraph([link("c", "b"), link("b", "a"), link("a")]);
    assert.deepEqual(
      rows.map((r) => r.node),
      [0, 0, 0],
    );
    assert.deepEqual(
      rows.map((r) => r.top.map((b) => b.column)),
      [[], [0], [0]],
    );
    assert.deepEqual(
      rows.map((r) => r.bottom.map((b) => b.column)),
      [[0], [0], []],
    );
    assert.deepEqual(
      rows.map((r) => r.joins),
      [[], [], []],
    );
    assert.deepEqual(
      rows.map((r) => r.width),
      [1, 1, 1],
    );
  });

  it("gives a merge two lanes below it and joins the second to the node", () => {
    const rows = layoutGraph([link("m", "x", "s"), link("s", "x"), link("x")]);
    assert.deepEqual(rows[0]?.bottom, [
      { column: 0, color: "ansi2" },
      { column: 1, color: "ansi4" },
    ]);
    assert.deepEqual(rows[0]?.joins, [{ from: 0, to: 1, color: "ansi4" }]);
    assert.equal(rows[1]?.node, 1);
    assert.deepEqual(
      rows[1]?.top.map((b) => b.column),
      [0, 1],
    );
    assert.deepEqual(rows[2]?.joins, [{ from: 1, to: 0, color: "ansi4" }]);
    assert.deepEqual(rows[2]?.bottom, []);
  });

  it("moves a lane left with a join when an earlier lane ends", () => {
    const rows = layoutGraph([
      link("a", "x"),
      link("b", "x"),
      link("c", "z"),
      link("x", "w"),
      link("z", "w"),
      link("w"),
    ]);
    const at = rows[3];
    assert.deepEqual(
      at?.top.map((b) => b.column),
      [0, 1, 2],
    );
    assert.deepEqual(
      at?.bottom.map((b) => b.column),
      [0, 1],
    );
    assert.deepEqual(at?.joins, [
      { from: 1, to: 0, color: "ansi4" },
      { from: 2, to: 1, color: "ansi5" },
    ]);
  });

  it("starts a new line at the first free column with no bar above its commit", () => {
    const rows = layoutGraph([link("a", "p"), link("b", "q"), link("p"), link("q")]);
    assert.equal(rows[1]?.node, 1);
    assert.deepEqual(
      rows[1]?.top.map((b) => b.column),
      [0],
    );
    assert.deepEqual(
      rows[1]?.bottom.map((b) => b.column),
      [0, 1],
    );
    assert.equal(rows[1]?.width, 2);
  });

  it("marks the commit HEAD points at and no other", () => {
    const list = [link("c", "b"), { ...link("b", "a"), labels: [{ kind: "head" as const, name: "main" }] }, link("a")];
    assert.deepEqual(
      layoutGraph(list).map((r) => r.head),
      [false, true, false],
    );
  });

  it("keeps every commit on its row", () => {
    const list = history(30);
    assert.deepEqual(
      layoutGraph(list).map((r) => r.commit),
      list,
    );
  });

  it("lays out an empty list as no rows", () => {
    assert.deepEqual(layoutGraph([]), []);
  });
});

describe("graph load more", () => {
  it("keeps the first page's rows when a second page is appended", () => {
    const list = history(300);
    const all = layoutGraph(list);
    assert.deepEqual(all.slice(0, 200), layoutGraph(list.slice(0, 200)));
    assert.equal(all.length, list.length);
  });

  it("shows the row while the last page came back full and hides it when short", () => {
    assert.equal(hasMore(200, 1), true);
    assert.equal(hasMore(199, 1), false);
    assert.equal(hasMore(0, 1), false);
    assert.equal(hasMore(400, 2), true);
    assert.equal(hasMore(399, 2), false);
  });

  it("starts folded and keeps a stored choice", () => {
    assert.equal(graphFolded(undefined), true);
    assert.equal(graphFolded({ changes: false }), true);
    assert.equal(graphFolded({ graph: false }), false);
    assert.deepEqual(toggleGraph({ changes: true }), { changes: true, graph: false });
    assert.deepEqual(toggleGraph({ graph: false }), { graph: true });
    assert.deepEqual(toggleGraph("junk"), { graph: false });
  });
});
