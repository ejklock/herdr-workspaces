import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { graphArgs, graphFolded, hasMore, layoutGraph, parseGraph, toggleGraph, type Commit } from "../../src/list/graph.ts";

const SHA = (n: number): string => n.toString(16).padStart(40, "0");
const record = (...fields: string[]): string => `${fields.join("\x1f")}\0`;
const link = (sha: string, ...parents: string[]): Commit => ({ sha, parents, labels: [], subject: "", author: "", age: "" });
const window = (args: string[]): string[] => args.slice(args.indexOf("-n"), args.indexOf("-n") + 4);

/** A throwaway repository under an empty HOME with a helper that runs git in it. */
function withRepo(body: (git: (...args: string[]) => string, dir: string) => void): void {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "graph-")));
  const env = { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0", HOME: base, GIT_CONFIG_NOSYSTEM: "1" };
  const dir = join(base, "repo");
  const git = (...args: string[]): string => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8", stdio: "pipe", env });
  try {
    execFileSync("git", ["init", "-q", "-b", "main", dir], { env, stdio: "pipe" });
    body(git, dir);
  } finally { rmSync(base, { recursive: true, force: true }); }
}

/** Newest-first history of `count` main commits where every tenth merges a one-commit side branch. */
function history(count: number): Commit[] {
  const oldest: Commit[] = [];
  for (let i = 0; i < count; i++) {
    const parents = i === 0 ? [] : [`m${i - 1}`];
    if (i > 0 && i % 10 === 0) { oldest.push(link(`s${i}`, `m${i - 1}`)); parents.push(`s${i}`); }
    oldest.push(link(`m${i}`, ...parents));
  }
  return oldest.reverse();
}

describe("graph log", () => {
  it("builds the arguments of the first and later pages", () => {
    const first = graphArgs(0);
    for (const flag of ["log", "--branches", "--remotes", "--tags", "HEAD", "--topo-order", "-z"]) assert.ok(first.includes(flag), flag);
    for (const flag of ["--all", "--exclude=refs/stash"]) assert.ok(!first.includes(flag), flag);
    assert.ok(!graphArgs(0, 1, false).includes("HEAD"));
    assert.deepEqual(window(first), ["-n", "200", "--skip", "0"]);
    assert.deepEqual(window(graphArgs(2)), ["-n", "200", "--skip", "400"]);
  });

  it("builds the arguments that re-read several pages at once", () => {
    assert.deepEqual(window(graphArgs(0, 3)), ["-n", "600", "--skip", "0"]);
  });

  it("reads a root commit with no parents", () => {
    const [c] = parseGraph(record(SHA(1), "", "", "first", "Ana", "2 days ago"));
    assert.deepEqual(c, { sha: SHA(1), parents: [], labels: [], subject: "first", author: "Ana", age: "2 days ago" });
  });

  it("reads a merge with two parents", () => {
    const [c] = parseGraph(record(SHA(3), `${SHA(1)} ${SHA(2)}`, "", "merge", "Ana", "now"));
    assert.deepEqual(c?.parents, [SHA(1), SHA(2)]);
  });

  it("keeps unicode in the subject and author", () => {
    const [c] = parseGraph(record(SHA(1), "", "", "ação — ünï", "José", "1 hour ago"));
    assert.deepEqual([c?.subject, c?.author], ["ação — ünï", "José"]);
  });

  it("keeps a unit separator inside the subject", () => {
    const [c] = parseGraph(record(SHA(1), "", "", "a\x1fb", "Ana", "now"));
    assert.deepEqual([c?.subject, c?.author, c?.age], ["a\x1fb", "Ana", "now"]);
  });

  it("splits ref names into labels with their kinds", () => {
    const refs = "HEAD -> refs/heads/main, refs/remotes/origin/main, tag: refs/tags/v1, refs/heads/feature/x";
    const [c] = parseGraph(record(SHA(1), "", refs, "s", "Ana", "now"));
    assert.deepEqual(c?.labels, [
      { kind: "head", name: "main" },
      { kind: "remote", name: "origin/main" },
      { kind: "tag", name: "v1" },
      { kind: "local", name: "feature/x" },
    ]);
  });

  it("labels a detached HEAD", () => {
    const [c] = parseGraph(record(SHA(1), "", "HEAD, refs/heads/main", "s", "Ana", "now"));
    assert.deepEqual(c?.labels, [{ kind: "head", name: "HEAD" }, { kind: "local", name: "main" }]);
  });

  it("reads empty output as no commits", () => {
    assert.deepEqual(parseGraph(""), []);
  });

  it("skips a malformed record and keeps the others", () => {
    const text = record(SHA(1), "", "", "ok", "Ana", "now") + record("garbage") + record("nothex", "", "", "bad sha", "Ana", "now") + record(SHA(2), "zz", "", "bad parent", "Ana", "now") + record(SHA(3), SHA(1), "", "ok too", "Ana", "now");
    assert.deepEqual(parseGraph(text).map(c => c.sha), [SHA(1), SHA(3)]);
  });

  it("reads real git: a branch, a merge and a stash in topo order, with no stash commit", () => {
    withRepo((git, dir) => {
      const commit = (file: string, subject: string): void => { writeFileSync(join(dir, file), `${subject}\n`); git("add", file); git("commit", "-q", "-m", subject); };
      commit("a.txt", "root");
      git("tag", "v1");
      git("switch", "-q", "-c", "side");
      commit("s.txt", "side ação");
      git("switch", "-q", "main");
      commit("m.txt", "main work");
      git("merge", "-q", "--no-ff", "side", "-m", "merge side");
      writeFileSync(join(dir, "a.txt"), "changed\n");
      git("stash", "push", "-q");
      const commits = parseGraph(git(...graphArgs(0)));
      const at = (subject: string): Commit | undefined => commits.find(c => c.subject === subject);
      assert.equal(commits.length, 4);
      assert.deepEqual([commits[0]?.subject, commits[3]?.subject], ["merge side", "root"]);
      assert.deepEqual(commits[0]?.parents, [at("main work")?.sha, at("side ação")?.sha]);
      assert.deepEqual(commits[0]?.labels, [{ kind: "head", name: "main" }]);
      assert.deepEqual(at("side ação")?.labels, [{ kind: "local", name: "side" }]);
      assert.deepEqual(at("root")?.labels, [{ kind: "tag", name: "v1" }]);
      assert.deepEqual(commits.map(c => c.author), ["t", "t", "t", "t"]);
      const rows = layoutGraph(commits);
      assert.equal(rows[0]?.bottom.length, 2);
      assert.equal(rows[0]?.head, true);
    });
  });

  it("reads real git: a repository with no commits gives none without the unborn HEAD", () => {
    withRepo(git => {
      assert.deepEqual(parseGraph(git(...graphArgs(0, 1, false))), []);
    });
  });

  it("reads real git: notes and stashes add no rows and a detached HEAD's commit stays", () => {
    withRepo((git, dir) => {
      const commit = (file: string, subject: string): void => { writeFileSync(join(dir, file), `${subject}\n`); git("add", file); git("commit", "-q", "-m", subject); };
      commit("a.txt", "first");
      git("notes", "add", "-m", "a note");
      git("branch", "topic");
      commit("b.txt", "second");
      writeFileSync(join(dir, "a.txt"), "changed\n");
      git("stash", "push", "-q");
      git("switch", "-q", "--detach", "HEAD");
      commit("c.txt", "detached work");
      const subjects = parseGraph(git(...graphArgs(0))).map(c => c.subject);
      assert.deepEqual([...subjects].sort(), ["detached work", "first", "second"]);
    });
  });
});


describe("graph rows", () => {
  it("keeps a straight history in one column with a bar through every row", () => {
    const rows = layoutGraph([link("c", "b"), link("b", "a"), link("a")]);
    assert.deepEqual(rows.map(r => r.node), [0, 0, 0]);
    assert.deepEqual(rows.map(r => r.top.map(b => b.column)), [[], [0], [0]]);
    assert.deepEqual(rows.map(r => r.bottom.map(b => b.column)), [[0], [0], []]);
    assert.deepEqual(rows.map(r => r.joins), [[], [], []]);
    assert.deepEqual(rows.map(r => r.width), [1, 1, 1]);
  });

  it("gives a merge two lanes below it and joins the second to the node", () => {
    const rows = layoutGraph([link("m", "x", "s"), link("s", "x"), link("x")]);
    assert.deepEqual(rows[0]?.bottom, [{ column: 0, color: "ansi2" }, { column: 1, color: "ansi4" }]);
    assert.deepEqual(rows[0]?.joins, [{ from: 0, to: 1, color: "ansi4" }]);
    assert.equal(rows[1]?.node, 1);
    assert.deepEqual(rows[1]?.top.map(b => b.column), [0, 1]);
    assert.deepEqual(rows[2]?.joins, [{ from: 1, to: 0, color: "ansi4" }]);
    assert.deepEqual(rows[2]?.bottom, []);
  });

  it("moves a lane left with a join when an earlier lane ends", () => {
    const rows = layoutGraph([link("a", "x"), link("b", "x"), link("c", "z"), link("x", "w"), link("z", "w"), link("w")]);
    const at = rows[3];
    assert.deepEqual(at?.top.map(b => b.column), [0, 1, 2]);
    assert.deepEqual(at?.bottom.map(b => b.column), [0, 1]);
    assert.deepEqual(at?.joins, [{ from: 1, to: 0, color: "ansi4" }, { from: 2, to: 1, color: "ansi5" }]);
  });

  it("starts a new line at the first free column with no bar above its commit", () => {
    const rows = layoutGraph([link("a", "p"), link("b", "q"), link("p"), link("q")]);
    assert.equal(rows[1]?.node, 1);
    assert.deepEqual(rows[1]?.top.map(b => b.column), [0]);
    assert.deepEqual(rows[1]?.bottom.map(b => b.column), [0, 1]);
    assert.equal(rows[1]?.width, 2);
  });

  it("marks the commit HEAD points at and no other", () => {
    const list = [link("c", "b"), { ...link("b", "a"), labels: [{ kind: "head" as const, name: "main" }] }, link("a")];
    assert.deepEqual(layoutGraph(list).map(r => r.head), [false, true, false]);
  });

  it("keeps every commit on its row", () => {
    const list = history(30);
    assert.deepEqual(layoutGraph(list).map(r => r.commit), list);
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
