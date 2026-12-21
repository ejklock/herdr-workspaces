import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  clickOf,
  commitClickOf,
  commitColumnRows,
  filesColumnRows,
  menuOf,
  sectionClickOf,
  sectionMenuOf,
  sectionsColumnRows,
  selectionKey,
  type ColumnRow,
  type CommitColumnRow,
  type CommitMode,
  type SectionRow,
} from "../../src/list/column-rows.ts";
import { branchMenu, commitMenu, stashMenu, worktreeMenu } from "../../src/list/menus.ts";
import type { Branch } from "../../src/list/branches.ts";
import type { Worktree } from "../../src/list/worktrees.ts";

const file = (path: string, status = "M") => ({ path, status, add: 1, del: 0 });
const open = (section: "merge" | "staged" | "changes", ...paths: string[]) => ({
  section,
  files: paths.map((p) => file(p)),
  folded: false,
});
const folded = (section: "merge" | "staged" | "changes", ...paths: string[]) => ({
  section,
  files: paths.map((p) => file(p)),
  folded: true,
});

const shape = (rows: readonly ColumnRow[]) =>
  rows.map((r) =>
    r.kind === "file" ? `file ${r.section}:${r.path}` : r.kind === "header" ? `header ${r.section}` : "empty",
  );

describe("files column rows", () => {
  it("gives each section its header then one row per file in order, over all three sections", () => {
    const rows = filesColumnRows([open("merge", "m"), open("staged", "s1", "s2"), open("changes", "c")]);
    assert.deepEqual(shape(rows), [
      "header merge",
      "file merge:m",
      "header staged",
      "file staged:s1",
      "file staged:s2",
      "header changes",
      "file changes:c",
    ]);
    const header = rows.find((r) => r.kind === "header" && r.section === "staged");
    assert.deepEqual(header && header.kind === "header" ? { count: header.count, folded: header.folded } : undefined, {
      count: 2,
      folded: false,
    });
  });

  it("gives a folded section its header only", () => {
    assert.deepEqual(shape(filesColumnRows([open("staged", "s"), folded("changes", "a", "b")])), [
      "header staged",
      "file staged:s",
      "header changes",
    ]);
  });

  it("gives an open Changes section with no files one empty-text row after its header", () => {
    assert.deepEqual(shape(filesColumnRows([open("staged", "s"), open("changes")])), [
      "header staged",
      "file staged:s",
      "header changes",
      "empty",
    ]);
  });

  it("gives a folded Changes section with no files no empty-text row", () => {
    assert.deepEqual(shape(filesColumnRows([folded("changes")])), ["header changes"]);
  });

  it("keys the same path in Staged Changes and Changes as two rows, every key unique", () => {
    const rows = filesColumnRows([open("staged", "a"), open("changes", "a")]);
    const keys = rows.map((r) => r.key);
    assert.equal(new Set(keys).size, keys.length);
    assert.equal(rows.filter((r) => r.kind === "file").length, 2);
  });

  it("keys a file row by its section and path and a header by its section", () => {
    const rows = filesColumnRows([open("staged", "a"), open("changes", "a")]);
    assert.deepEqual(
      rows.map((r) => r.key),
      ["header:staged", "staged:a", "header:changes", "changes:a"],
    );
    for (const r of rows) if (r.kind === "file") assert.equal(r.key, selectionKey(r.section, r.path));
  });

  it("keeps a row's key when a file is inserted above it", () => {
    const keyOfB = (paths: string[]) =>
      filesColumnRows([open("staged", "s"), open("changes", ...paths)]).find((r) => r.kind === "file" && r.path === "b")
        ?.key;
    assert.equal(keyOfB(["b"]), "changes:b");
    assert.equal(keyOfB(["a", "b"]), keyOfB(["b"]));
  });

  it("gives no rows for zero sections", () => {
    assert.deepEqual(filesColumnRows([]), []);
  });
});

describe("files column click", () => {
  const rows = filesColumnRows([open("staged", "s"), open("changes", "a"), open("merge", "m")]);
  const keyOf = (pred: (r: ColumnRow) => boolean) => rows.find(pred)!.key;

  it("toggles the section of a header key", () => {
    assert.deepEqual(
      clickOf(
        rows,
        keyOf((r) => r.kind === "header" && r.section === "changes"),
      ),
      { kind: "toggle", section: "changes" },
    );
  });

  it("shows the entry of a file key", () => {
    const key = keyOf((r) => r.kind === "file" && r.section === "staged");
    assert.deepEqual(clickOf(rows, key), { kind: "show", entry: { key, section: "staged", path: "s" } });
  });

  it("does nothing on the empty-text key or a key that is not in the rows", () => {
    const withEmpty = filesColumnRows([open("changes")]);
    assert.equal(clickOf(withEmpty, withEmpty.find((r) => r.kind === "empty")!.key), undefined);
    assert.equal(clickOf(rows, "changes:gone"), undefined);
  });
});

describe("files column menu", () => {
  const rows = filesColumnRows([open("merge", "m"), open("staged", "s"), open("changes", "a")]);
  const keyOf = (pred: (r: ColumnRow) => boolean) => rows.find(pred)!.key;

  it("offers Stage changes on a Changes file row", () => {
    assert.deepEqual(
      menuOf(
        rows,
        keyOf((r) => r.kind === "file" && r.section === "changes"),
      ),
      { target: { kind: "file", section: "changes", path: "a" }, items: [{ id: "stage", label: "Stage changes" }] },
    );
  });

  it("offers Unstage changes on a Staged Changes file row", () => {
    assert.deepEqual(
      menuOf(
        rows,
        keyOf((r) => r.kind === "file" && r.section === "staged"),
      ),
      { target: { kind: "file", section: "staged", path: "s" }, items: [{ id: "unstage", label: "Unstage changes" }] },
    );
  });

  it("offers nothing on a Merge Changes file row or its header", () => {
    assert.equal(
      menuOf(
        rows,
        keyOf((r) => r.kind === "file" && r.section === "merge"),
      ),
      undefined,
    );
    assert.equal(
      menuOf(
        rows,
        keyOf((r) => r.kind === "header" && r.section === "merge"),
      ),
      undefined,
    );
  });

  it("offers Stage all changes on the Changes header while it has files and Unstage all changes on the Staged Changes header", () => {
    assert.deepEqual(
      menuOf(
        rows,
        keyOf((r) => r.kind === "header" && r.section === "changes"),
      ),
      { target: { kind: "section", section: "changes" }, items: [{ id: "stage-all", label: "Stage all changes" }] },
    );
    assert.deepEqual(
      menuOf(
        rows,
        keyOf((r) => r.kind === "header" && r.section === "staged"),
      ),
      { target: { kind: "section", section: "staged" }, items: [{ id: "unstage-all", label: "Unstage all changes" }] },
    );
  });

  it("offers nothing on the Changes header while it has no files, the empty-text row or a stale key", () => {
    const none = filesColumnRows([open("changes")]);
    assert.equal(menuOf(none, none.find((r) => r.kind === "header")!.key), undefined);
    assert.equal(menuOf(none, none.find((r) => r.kind === "empty")!.key), undefined);
    assert.equal(menuOf(rows, "changes:gone"), undefined);
  });
});

describe("commit mode column rows", () => {
  const files = [
    { status: "M" as const, path: "src/a.ts" },
    { status: "R" as const, path: "b.ts", oldPath: "old b.ts" },
    { status: "D" as const, path: "gone" },
  ];
  const ready = (over: Partial<Extract<CommitMode["state"], { kind: "ready" }>> = {}): CommitMode => ({
    sha: "a".repeat(40),
    subject: "feat: x",
    state: { kind: "ready", merge: false, parent: "b".repeat(40), files, total: 3, ...over },
  });
  const shapeOf = (rows: readonly CommitColumnRow[]) =>
    rows.map((r) => (r.kind === "commit-file" ? `file ${r.file.status} ${r.file.path}` : r.kind));

  it("gives the heading, the Back row, then one row per file in order", () => {
    const rows = commitColumnRows(ready());
    assert.deepEqual(shapeOf(rows), ["commit-head", "back", "file M src/a.ts", "file R b.ts", "file D gone"]);
    assert.deepEqual(rows[0], { kind: "commit-head", key: "commit-head", title: "Commit aaaaaaa · feat: x" });
  });

  it("says in the heading that a merge is compared with its first parent", () => {
    const head = commitColumnRows(ready({ merge: true }))[0];
    assert.deepEqual(head, {
      kind: "commit-head",
      key: "commit-head",
      title: "Commit aaaaaaa · feat: x",
      note: "Merge: compared with its first parent",
    });
  });

  it("gives a message row in place of the files while loading, after a failure and for a commit with no files", () => {
    const text = (mode: CommitMode) =>
      commitColumnRows(mode)
        .filter((r) => r.kind === "empty")
        .map((r) => (r.kind === "empty" ? r.text : ""));
    assert.deepEqual(text({ sha: "a".repeat(40), subject: "s", state: { kind: "loading" } }), ["Loading files…"]);
    assert.deepEqual(
      text({ sha: "a".repeat(40), subject: "s", state: { kind: "failed", reason: "fatal: bad object" } }),
      ["fatal: bad object"],
    );
    assert.deepEqual(text(ready({ files: [], total: 0 })), ["No files changed"]);
  });

  it("keys a file row by its path and keeps the key when another file is listed above it", () => {
    const keyOfB = (list: typeof files) =>
      commitColumnRows(ready({ files: list })).find((r) => r.kind === "commit-file" && r.file.path === "b.ts")?.key;
    assert.equal(keyOfB(files), "commit-file:b.ts");
    assert.equal(keyOfB(files.slice(1)), "commit-file:b.ts");
  });

  it("goes back on the Back row and shows the file, with its old path, of a file row", () => {
    const rows = commitColumnRows(ready());
    assert.deepEqual(commitClickOf(rows, "commit-back"), { kind: "back" });
    assert.deepEqual(commitClickOf(rows, "commit-file:b.ts"), {
      kind: "show-file",
      file: { status: "R", path: "b.ts", oldPath: "old b.ts" },
    });
  });

  it("does nothing on the heading, a message row or a stale key", () => {
    const rows = commitColumnRows(ready({ files: [], total: 0 }));
    for (const row of rows.filter((r) => r.kind === "commit-head" || r.kind === "empty"))
      assert.equal(commitClickOf(rows, row.key), undefined);
    assert.equal(commitClickOf(rows, "commit-file:gone"), undefined);
  });
});

type SectionsInput = Parameters<typeof sectionsColumnRows>[0];

const branch = (name: string, extra: Partial<Branch> = {}): Branch => ({
  name,
  short: extra.remote === undefined ? name : name.slice(extra.remote.length + 1),
  current: false,
  gone: false,
  ...extra,
});
const commit = (sha: string, subject = sha) => ({ sha, short: sha.slice(0, 4), subject, author: "a", time: 1 });
const stash = (sha: string) => ({ ref: `stash@{${sha}}`, sha, message: `m ${sha}`, age: "1h" });
const worktree = (path: string, extra: Partial<Worktree> = {}): Worktree => ({
  path,
  main: false,
  locked: false,
  prunable: false,
  current: false,
  ...extra,
});
const graphRow = (sha: string) => ({
  commit: { sha, parents: [], labels: [], subject: sha, author: "a", time: 1 },
  head: false,
  node: 0,
  nodeColor: "c",
  width: 1,
  top: [],
  bottom: [],
  joins: [],
});

const sectionsInput = (over: Partial<SectionsInput> & { folded?: string[] } = {}): SectionsInput => {
  const { folded = [], ...rest } = over;
  return {
    branches: [],
    commits: { outgoing: [], incoming: [], history: [], more: false },
    stashes: [],
    worktrees: [],
    graph: { commits: [], rows: [], width: 1, pages: 1 },
    isFolded: (id) => folded.includes(id),
    ...rest,
  };
};

const sectionShape = (rows: readonly SectionRow[]) =>
  rows.map((r) => {
    if (r.kind === "header") return `header ${r.id}${r.folded ? " folded" : ""}`;
    if (r.kind === "branch") return `branch ${r.branch.remote ?? "local"}:${r.label}`;
    if (r.kind === "commit") return `commit ${r.commit.sha}`;
    if (r.kind === "graph") return `graph ${r.row.commit.sha}`;
    if (r.kind === "stash") return `stash ${r.stash.sha}`;
    if (r.kind === "worktree") return `worktree ${r.worktree.path}`;
    if (r.kind === "more") return `more ${r.list}`;
    return `not-shown ${r.text}`;
  });

const full = (): SectionsInput =>
  sectionsInput({
    branches: [
      branch("main", { current: true, ahead: 3, behind: 2 }),
      branch("dev"),
      branch("ci/lint"),
      branch("ci/test"),
      branch("origin/main", { remote: "origin" }),
      branch("origin/dev", { remote: "origin" }),
    ],
    commits: { outgoing: [commit("o1")], incoming: [commit("i1")], history: [commit("h1"), commit("o1")], more: true },
    stashes: [stash("s1")],
    worktrees: [worktree("/w/a")],
    graph: {
      commits: Array.from({ length: 200 }, (_, i) => ({
        sha: `g${i}`,
        parents: [],
        labels: [],
        subject: "x",
        author: "a",
        time: 1,
      })),
      rows: [graphRow("g0"), graphRow("g1")],
      width: 2,
      pages: 1,
    },
  });

describe("sections column rows", () => {
  it("lists every section in draw order with the folders, remotes, subgroups and both load-more rows when everything is open", () => {
    assert.deepEqual(sectionShape(sectionsColumnRows(full())), [
      "header branches",
      "branch local:dev",
      "branch local:main",
      "header branches/ci",
      "branch local:lint",
      "branch local:test",
      "header branches/remote:",
      "header branches/remote:origin",
      "branch origin:dev",
      "branch origin:main",
      "header commits",
      "header commits-outgoing",
      "commit o1",
      "not-shown 2 more not shown",
      "header commits-incoming",
      "commit i1",
      "not-shown 1 more not shown",
      "commit h1",
      "commit o1",
      "more commits",
      "header stashes",
      "stash s1",
      "header worktrees",
      "worktree /w/a",
      "header graph",
      "graph g0",
      "graph g1",
      "more graph",
    ]);
  });

  it("gives a folded section its header only", () => {
    const folded = (id: string) => sectionShape(sectionsColumnRows({ ...full(), isFolded: (x) => x === id }));
    assert.deepEqual(folded("branches").slice(0, 2), ["header branches folded", "header commits"]);
    const commits = folded("commits");
    assert.deepEqual(commits.slice(commits.indexOf("header commits folded"), commits.indexOf("header stashes")), [
      "header commits folded",
    ]);
    const stashes = folded("stashes");
    assert.deepEqual(stashes.slice(stashes.indexOf("header stashes folded")).slice(0, 2), [
      "header stashes folded",
      "header worktrees",
    ]);
    const worktrees = folded("worktrees");
    assert.deepEqual(worktrees.slice(worktrees.indexOf("header worktrees folded")).slice(0, 2), [
      "header worktrees folded",
      "header graph",
    ]);
    assert.deepEqual(folded("graph").slice(-1), ["header graph folded"]);
  });

  it("hides a folded folder's branches but keeps its header, and a folded remotes group hides every remote", () => {
    const rows = sectionShape(sectionsColumnRows({ ...full(), isFolded: (id) => id === "branches/ci" }));
    assert.ok(rows.includes("header branches/ci folded"));
    assert.ok(!rows.includes("branch local:lint"));
    assert.ok(rows.includes("header branches/remote:origin"));
    const noRemotes = sectionShape(sectionsColumnRows({ ...full(), isFolded: (id) => id === "branches/remote:" }));
    assert.ok(noRemotes.includes("header branches/remote: folded"));
    assert.ok(!noRemotes.includes("header branches/remote:origin"));
    const noOrigin = sectionShape(sectionsColumnRows({ ...full(), isFolded: (id) => id === "branches/remote:origin" }));
    assert.ok(noOrigin.includes("header branches/remote:origin folded"));
    assert.ok(!noOrigin.includes("branch origin:dev"));
  });

  it("hides one subgroup's commits and its not-shown line when that subgroup is folded", () => {
    const rows = sectionShape(sectionsColumnRows({ ...full(), isFolded: (id) => id === "commits-outgoing" }));
    assert.ok(rows.includes("header commits-outgoing folded"));
    assert.ok(!rows.includes("not-shown 2 more not shown"));
    assert.ok(rows.includes("commit i1"));
  });

  it("draws no subgroups without commits in them and no not-shown line when every ahead and behind commit is listed", () => {
    const input = sectionsInput({
      branches: [branch("main", { current: true, ahead: 1, behind: 1 })],
      commits: { outgoing: [commit("o1")], incoming: [commit("i1")], history: [commit("h1")], more: false },
    });
    const rows = sectionShape(sectionsColumnRows(input));
    assert.deepEqual(rows, [
      "header branches",
      "branch local:main",
      "header commits",
      "header commits-outgoing",
      "commit o1",
      "header commits-incoming",
      "commit i1",
      "commit h1",
      "header stashes",
      "header worktrees",
      "header graph",
    ]);
    const none = sectionShape(
      sectionsColumnRows(
        sectionsInput({ commits: { outgoing: [], incoming: [], history: [commit("h1")], more: false } }),
      ),
    );
    assert.deepEqual(none, [
      "header branches",
      "header commits",
      "commit h1",
      "header stashes",
      "header worktrees",
      "header graph",
    ]);
  });

  it("gives empty sections their headers alone, the Graph one folded or not", () => {
    assert.deepEqual(sectionShape(sectionsColumnRows(sectionsInput())), [
      "header branches",
      "header commits",
      "header stashes",
      "header worktrees",
      "header graph",
    ]);
  });

  it("counts the headers: branches, open commits history, stashes, worktrees, open graph commits, folder entries and subgroup ahead and behind", () => {
    const counts = Object.fromEntries(
      sectionsColumnRows(full()).flatMap((r) => (r.kind === "header" ? [[r.id, r.count]] : [])),
    );
    assert.deepEqual(counts, {
      branches: 6,
      "branches/ci": 2,
      "branches/remote:": 2,
      "branches/remote:origin": 2,
      commits: 2,
      "commits-outgoing": 3,
      "commits-incoming": 2,
      stashes: 1,
      worktrees: 1,
      graph: 200,
    });
    const folded = Object.fromEntries(
      sectionsColumnRows({ ...full(), isFolded: (id) => id === "commits" || id === "graph" }).flatMap((r) =>
        r.kind === "header" ? [[r.id, r.count]] : [],
      ),
    );
    assert.equal(folded["commits"], 0);
    assert.equal(folded["graph"], 0);
  });

  it("offers Load more on commits only while the last page came back full and on the graph only while it held 200 commits per page", () => {
    const commitsMore = (more: boolean) =>
      sectionShape(sectionsColumnRows({ ...full(), commits: { ...full().commits, more } })).includes("more commits");
    assert.equal(commitsMore(true), true);
    assert.equal(commitsMore(false), false);
    const graphMore = (count: number, pages: number) =>
      sectionShape(
        sectionsColumnRows({
          ...full(),
          graph: {
            ...full().graph,
            commits: Array.from({ length: count }, (_, i) => ({
              sha: `g${i}`,
              parents: [],
              labels: [],
              subject: "x",
              author: "a",
              time: 1,
            })),
            pages,
          },
        }),
      ).includes("more graph");
    assert.equal(graphMore(200, 1), true);
    assert.equal(graphMore(199, 1), false);
    assert.equal(graphMore(200, 2), false);
    assert.equal(graphMore(400, 2), true);
    assert.equal(graphMore(0, 1), false);
  });

  it("keys every row uniquely, the same sha in Outgoing and in the history and a local and a remote branch of one name apart", () => {
    const input = {
      ...full(),
      branches: [branch("origin/dev"), branch("origin/dev", { remote: "origin", short: "dev" })],
    };
    const rows = sectionsColumnRows(input);
    const keys = rows.map((r) => r.key);
    assert.equal(new Set(keys).size, keys.length);
    const o1 = rows.filter((r) => r.kind === "commit" && r.commit.sha === "o1");
    assert.equal(o1.length, 2);
    assert.notEqual(o1[0]!.key, o1[1]!.key);
    const dev = rows.filter((r) => r.kind === "branch");
    assert.equal(dev.length, 2);
    assert.notEqual(dev[0]!.key, dev[1]!.key);
    const full1 = sectionsColumnRows(full()).map((r) => r.key);
    assert.equal(new Set(full1).size, full1.length);
  });

  it("keeps a row's key when a branch, stash, worktree or graph row is inserted above it", () => {
    const keyOf = (input: SectionsInput, pred: (r: SectionRow) => boolean) => sectionsColumnRows(input).find(pred)!.key;
    const base = full();
    const more = {
      ...base,
      branches: [branch("aaa"), ...base.branches],
      stashes: [stash("s0"), ...base.stashes],
      worktrees: [worktree("/w/0"), ...base.worktrees],
      graph: { ...base.graph, rows: [graphRow("g-1"), ...base.graph.rows] },
    };
    const preds: ((r: SectionRow) => boolean)[] = [
      (r) => r.kind === "branch" && r.label === "dev",
      (r) => r.kind === "stash" && r.stash.sha === "s1",
      (r) => r.kind === "worktree" && r.worktree.path === "/w/a",
      (r) => r.kind === "graph" && r.row.commit.sha === "g1",
    ];
    for (const pred of preds) assert.equal(keyOf(more, pred), keyOf(base, pred));
  });
});

describe("sections column click", () => {
  const rows = sectionsColumnRows(full());
  const keyOf = (pred: (r: SectionRow) => boolean) => rows.find(pred)!.key;

  it("toggles the fold id of every header key", () => {
    const ids = [
      "branches",
      "branches/ci",
      "branches/remote:",
      "branches/remote:origin",
      "commits",
      "commits-outgoing",
      "commits-incoming",
      "stashes",
      "worktrees",
      "graph",
    ];
    for (const id of ids)
      assert.deepEqual(
        sectionClickOf(
          rows,
          keyOf((r) => r.kind === "header" && r.id === id),
        ),
        { kind: "toggle", id },
      );
  });

  it("picks the branch of a branch row and opens the worktree of a worktree row", () => {
    assert.deepEqual(
      sectionClickOf(
        rows,
        keyOf((r) => r.kind === "branch" && r.label === "dev"),
      ),
      { kind: "pick", branch: branch("dev") },
    );
    assert.deepEqual(
      sectionClickOf(
        rows,
        keyOf((r) => r.kind === "worktree"),
      ),
      { kind: "open-worktree", worktree: worktree("/w/a") },
    );
  });

  it("loads more commits on the commits Load more row and one more graph page on the graph one", () => {
    assert.deepEqual(
      sectionClickOf(
        rows,
        keyOf((r) => r.kind === "more" && r.list === "commits"),
      ),
      { kind: "load-more", list: "commits" },
    );
    assert.deepEqual(
      sectionClickOf(
        rows,
        keyOf((r) => r.kind === "more" && r.list === "graph"),
      ),
      { kind: "load-more", list: "graph" },
    );
  });

  it("shows the changes of a commit row and of a graph row, with the subject the row drew", () => {
    assert.deepEqual(
      sectionClickOf(
        rows,
        keyOf((r) => r.kind === "commit" && r.commit.sha === "h1"),
      ),
      { kind: "show-commit", sha: "h1", subject: "h1" },
    );
    assert.deepEqual(
      sectionClickOf(
        rows,
        keyOf((r) => r.kind === "graph" && r.row.commit.sha === "g1"),
      ),
      { kind: "show-commit", sha: "g1", subject: "g1" },
    );
  });

  it("does nothing on a stash row, the not-shown line or a stale key", () => {
    for (const pred of [(r: SectionRow) => r.kind === "stash", (r: SectionRow) => r.kind === "notShown"]) {
      assert.equal(sectionClickOf(rows, keyOf(pred)), undefined);
    }
    assert.equal(sectionClickOf(rows, "branch:local:gone"), undefined);
  });
});

describe("sections column menu", () => {
  const rows = sectionsColumnRows(full());
  const keyOf = (pred: (r: SectionRow) => boolean) => rows.find(pred)!.key;

  it("offers a branch row its branch menu with the branch as the target, a remote branch its remote", () => {
    assert.deepEqual(
      sectionMenuOf(
        rows,
        keyOf((r) => r.kind === "branch" && r.label === "dev"),
      ),
      { target: { kind: "branch", name: "dev" }, items: branchMenu(branch("dev")) },
    );
    assert.deepEqual(
      sectionMenuOf(
        rows,
        keyOf((r) => r.kind === "branch" && r.branch.remote === "origin" && r.label === "dev"),
      ),
      {
        target: { kind: "branch", name: "origin/dev", remote: "origin" },
        items: branchMenu(branch("origin/dev", { remote: "origin" })),
      },
    );
  });

  it("reads Merge into HEAD on a branch row when no branch is current and Merge into current branch otherwise", () => {
    const merge = (rs: readonly SectionRow[]) =>
      sectionMenuOf(rs, rs.find((r) => r.kind === "branch" && r.label === "dev")!.key)?.items.find(
        (i) => i.id === "merge",
      )?.label;
    assert.equal(merge(rows), "Merge into current branch");
    assert.equal(merge(sectionsColumnRows({ ...full(), branches: [branch("dev")] })), "Merge into HEAD");
  });

  it("offers a commit row and a graph row the commit menu", () => {
    assert.deepEqual(
      sectionMenuOf(
        rows,
        keyOf((r) => r.kind === "commit" && r.commit.sha === "h1"),
      ),
      { target: { kind: "commit", sha: "h1" }, items: commitMenu("h1") },
    );
    assert.deepEqual(
      sectionMenuOf(
        rows,
        keyOf((r) => r.kind === "graph" && r.row.commit.sha === "g1"),
      ),
      { target: { kind: "commit", sha: "g1" }, items: commitMenu("g1") },
    );
  });

  it("offers a stash row the stash menu and a worktree row its worktree menu", () => {
    assert.deepEqual(
      sectionMenuOf(
        rows,
        keyOf((r) => r.kind === "stash"),
      ),
      { target: { kind: "stash", sha: "s1" }, items: stashMenu() },
    );
    assert.deepEqual(
      sectionMenuOf(
        rows,
        keyOf((r) => r.kind === "worktree"),
      ),
      { target: { kind: "worktree", path: "/w/a" }, items: worktreeMenu(worktree("/w/a")) },
    );
  });

  it("offers the Branches header New branch, the Stashes header Stash changes and the Worktrees header New worktree", () => {
    const header = (id: string) =>
      sectionMenuOf(
        rows,
        keyOf((r) => r.kind === "header" && r.id === id),
      );
    assert.deepEqual(header("branches"), {
      target: { kind: "header", id: "branches" },
      items: [{ id: "new-branch", label: "New branch…" }],
    });
    assert.deepEqual(header("stashes"), {
      target: { kind: "header", id: "stashes" },
      items: [{ id: "stash", label: "Stash changes…" }],
    });
    assert.deepEqual(header("worktrees"), {
      target: { kind: "header", id: "worktrees" },
      items: [{ id: "new-worktree", label: "New worktree…" }],
    });
  });

  it("offers nothing on any other header, a Load more row, the not-shown line or a stale key", () => {
    for (const id of [
      "branches/ci",
      "branches/remote:",
      "branches/remote:origin",
      "commits",
      "commits-outgoing",
      "commits-incoming",
      "graph",
    ]) {
      assert.equal(
        sectionMenuOf(
          rows,
          keyOf((r) => r.kind === "header" && r.id === id),
        ),
        undefined,
        id,
      );
    }
    assert.equal(
      sectionMenuOf(
        rows,
        keyOf((r) => r.kind === "more" && r.list === "commits"),
      ),
      undefined,
    );
    assert.equal(
      sectionMenuOf(
        rows,
        keyOf((r) => r.kind === "more" && r.list === "graph"),
      ),
      undefined,
    );
    assert.equal(
      sectionMenuOf(
        rows,
        keyOf((r) => r.kind === "notShown"),
      ),
      undefined,
    );
    assert.equal(sectionMenuOf(rows, "stash:gone"), undefined);
  });
});
