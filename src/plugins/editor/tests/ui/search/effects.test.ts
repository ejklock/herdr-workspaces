// Test design: the search's adapters against a fake machine (`FakeRg`, an `Exec` that plays the start, poll and stop scripts of rg)
// and a fake Herdr, with no loop.
//
// | Case              | Scenario                                                                     | Asserts                                                                   |
// | a new query       | a second search starts while the first runs; the first's poll answers late    | the first is stopped before the second starts; the late answer is dropped |
// | an answer         | a started run, polled after rg printed a match, then ended                    | the files so far, then the ended outcome                                  |
// | a failure         | the machine fails to start rg; a run stopped, then polled                     | the error outcome and no throw; nothing from a stopped run                |
// | closing           | the runs halted                                                               | the machine is told to stop the run                                       |
// | opening a match   | no diff pane, a diff pane in the tab, nothing focused, Herdr refusing the pane | one write of the targets and a split; a focus; nothing; the failure text  |
// | counting          | a space on this machine, on a machine that is this one by another name, on another | the paths are resolved through exec only where the files are on this machine |
// | replacing         | this machine, a machine that is this one, another machine, an unsaved file      | the file is written once; another machine writes nothing and says why; unsaved files are skipped |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { FakeRg } from "./fake-rg.ts";
import { requestOf } from "#search/panel.ts";
import type { FileToReplace } from "#search/replace-run.ts";
import { UNSAVED_KEY } from "#kernel/unsaved.ts";
import { TARGETS_KEY } from "#kernel/view-targets.ts";
import { searchAdapters, type SearchEffects } from "#ui/search/effects.ts";
import type { SearchCommand } from "#ui/search/model.ts";

const PLACE = { root: "/w", on: null };
const REQUEST = requestOf({
  pattern: "needle",
  matchCase: false,
  wholeWord: false,
  regex: false,
  include: "",
  exclude: "",
});
if (REQUEST === undefined) throw new Error("the request of a typed pattern is missing");

type Rig = {
  rg: FakeRg;
  files: Map<string, string | null>;
  writes: { path: string; text: string; expected: string | null }[];
  runs: { name: string; args: Record<string, unknown> }[];
  shares: { key: string; value: unknown }[];
  hcCalls: string[][];
  focusCalls: number;
  effects: SearchEffects;
  state: {
    machines: string;
    focused: { space: string; tab: string; pane: string | null } | null;
    panes: { pane: string; mod?: string; tab: string }[];
    shared: Record<string, unknown>;
    failRun: Error | undefined;
  };
};

/** A fake machine and a fake Herdr behind the adapters' calls. */
function rig(): Rig {
  const rg = new FakeRg();
  const state: Rig["state"] = {
    machines: '{"machines":[]}',
    focused: { space: "space-1", tab: "tab-1", pane: "pane-1" },
    panes: [],
    shared: {},
    failRun: undefined,
  };
  const made: Rig = {
    rg,
    files: new Map(),
    writes: [],
    runs: [],
    shares: [],
    hcCalls: [],
    focusCalls: 0,
    state,
    effects: {
      exec: rg.exec,
      readTextFile: async (path) => made.files.get(path) ?? null,
      writeTextFile: async (path, text, expected) => {
        made.writes.push({ path, text, expected });
        made.files.set(path, text);
        return null;
      },
      hc: async (args) => {
        made.hcCalls.push(args);
        return { code: 0, stdout: state.machines, stderr: "" };
      },
      readShared: (key) => state.shared[key],
      setShared: (key, value) => {
        made.shares.push({ key, value });
        state.shared[key] = value;
      },
      readFocus: () => state.focused,
      readSpaces: () => [{ id: "space-1", tabs: [{ id: "tab-1" }, { id: "tab-2" }] }],
      readPanes: () => state.panes,
      run: (name, args) => {
        if (state.failRun) throw state.failRun;
        made.runs.push({ name, args: args });
      },
    },
  };
  return made;
}

let made = rig();
const adapters = () => searchAdapters(made.effects, () => ({ focus: () => (made.focusCalls += 1) }));

beforeEach(() => {
  made = rig();
});

const start = (generation: number): Extract<SearchCommand, { type: "startSearch" }> => ({
  type: "startSearch",
  generation,
  place: PLACE,
  request: REQUEST,
});

describe("a new query", () => {
  it("stops the running search on the machine before the next one starts", async () => {
    const { adapters: run } = adapters();
    await run.startSearch(start(1));
    await run.startSearch(start(2));
    assert.deepEqual(made.rg.events, ["start 1", "stop 1", "start 2"]);
  });

  it("drops what the first search's poll answers after the second one took its place", async () => {
    const { adapters: run } = adapters();
    await run.startSearch(start(1));
    const first = made.rg.runs[0]!;
    first.match("a.ts", 1, "say needle", "needle");
    const release = made.rg.hold(first);
    const late = run.pollSearch({ type: "pollSearch", generation: 1 });
    await run.startSearch(start(2));
    release();
    assert.equal(await late, undefined);
  });

  it("answers for the current search once it has output", async () => {
    const { adapters: run } = adapters();
    await run.startSearch(start(1));
    made.rg.runs[0]!.match("a.ts", 1, "say needle", "needle");
    const heard = await run.pollSearch({ type: "pollSearch", generation: 1 });
    assert.equal(heard?.type, "searchHeard");
    assert.equal(heard?.generation, 1);
    assert.equal(heard?.outcome.kind, "results");
    if (heard?.outcome.kind !== "results") return;
    assert.deepEqual(
      heard.outcome.files.map((file) => file.path),
      ["/w/a.ts"],
    );
    assert.equal(heard.outcome.running, true);
  });
});

describe("what a search answers", () => {
  it("answers a run's start with a running search and no files", async () => {
    const { adapters: run } = adapters();
    const heard = await run.startSearch(start(3));
    assert.equal(heard?.generation, 3);
    assert.deepEqual(heard?.outcome, { kind: "results", files: [], truncated: false, running: true });
  });

  it("ends the outcome when rg ended with everything read", async () => {
    const { adapters: run } = adapters();
    await run.startSearch(start(1));
    const rgRun = made.rg.runs[0]!;
    rgRun.match("a.ts", 1, "say needle", "needle");
    rgRun.finish();
    const heard = await run.pollSearch({ type: "pollSearch", generation: 1 });
    assert.equal(heard?.outcome.kind === "results" && heard.outcome.running, false);
  });

  it("shows a machine that cannot start rg as an error outcome, with no throw", async () => {
    const { adapters: run } = adapters();
    made.rg.failStart = new Error("the machine is gone");
    const heard = await run.startSearch(start(1));
    assert.deepEqual(heard?.outcome, { kind: "error", message: "the machine is gone" });
  });

  it("answers nothing for a search that was stopped", async () => {
    const { adapters: run } = adapters();
    await run.startSearch(start(1));
    await run.stopSearch();
    assert.equal(await run.pollSearch({ type: "pollSearch", generation: 1 }), undefined);
    assert.deepEqual(made.rg.events, ["start 1", "stop 1"]);
  });

  it("stops the search when it is halted, as the view closing does", async () => {
    const { adapters: run, halt } = adapters();
    await run.startSearch(start(1));
    await halt();
    assert.deepEqual(made.rg.events, ["start 1", "stop 1"]);
  });
});

describe("opening a match", () => {
  const MATCH: Extract<SearchCommand, { type: "openMatch" }> = {
    type: "openMatch",
    target: { kind: "at", root: "/w", path: "a.ts", on: null, line: 1, column: 0, endLine: 1, endColumn: 6 },
  };

  it("writes the targets once and splits the focused pane for the diff pane", () => {
    const { adapters: run } = adapters();
    const heard = run.openMatch(MATCH);
    assert.deepEqual(heard, { type: "matchOpened", failure: undefined });
    assert.equal(made.shares.length, 1);
    assert.equal(made.shares[0]?.key, TARGETS_KEY);
    assert.deepEqual(made.shares[0]?.value, { "space-1": { ...MATCH.target, seq: 1 } });
    assert.deepEqual(
      made.runs.map((call) => call.name),
      ["pane.split"],
    );
    assert.equal(made.runs[0]?.args["pane"], "pane-1");
    assert.equal(made.runs[0]?.args["mod"], "editor-diff");
  });

  it("gives the keyboard to the search itself when a diff pane already shows in the tab", () => {
    const { adapters: run } = adapters();
    made.state.panes = [{ pane: "pane-7", mod: "editor-diff", tab: "tab-1" }];
    run.openMatch(MATCH);
    assert.equal(made.focusCalls, 1);
    assert.deepEqual(made.runs, []);
    assert.equal(made.shares.length, 1);
  });

  it("opens a new tab when the focus is a block with no pane", () => {
    const { adapters: run } = adapters();
    made.state.focused = { space: "space-1", tab: "tab-1", pane: null };
    run.openMatch(MATCH);
    assert.deepEqual(
      made.runs.map((call) => call.name),
      ["tab.new"],
    );
  });

  it("does nothing when nothing has the focus", () => {
    const { adapters: run } = adapters();
    made.state.focused = null;
    assert.equal(run.openMatch(MATCH), undefined);
    assert.deepEqual([made.shares, made.runs], [[], []]);
  });

  it("reports why Herdr refused to open the pane", () => {
    const { adapters: run } = adapters();
    made.state.failRun = new Error("no such pane");
    assert.deepEqual(run.openMatch(MATCH), { type: "matchOpened", failure: "Error: no such pane" });
  });
});

/** One file with one match of `needle` at the start of `say needle`. */
const target = (path: string): FileToReplace => ({
  fullPath: `/w/${path}`,
  path,
  ranges: [
    {
      source: { startLine: 0, startColumn: 4, endLine: 0, endColumn: 10 },
      preview: { startLine: 0, startColumn: 4, endLine: 0, endColumn: 10 },
      text: "needle",
    },
  ],
});

const QUERY = { pattern: "needle", isRegExp: false, isCaseSensitive: false, isWordMatch: false };

describe("counting what a replace would write", () => {
  const count = (on: string | null) => ({
    type: "resolveCounts" as const,
    id: 1,
    targets: [target("a.ts"), target("b.ts")],
    on,
  });

  it("resolves the real paths through exec for a space on this machine", async () => {
    const { adapters: run } = adapters();
    const heard = await run.resolveCounts(count(null));
    assert.deepEqual(heard, {
      type: "countsResolved",
      id: 1,
      counts: { occurrences: 2, files: 2 },
      targets: new Map(),
    });
    assert.equal(made.rg.others.length > 0, true);
  });

  it("asks no exec for a space on another machine, whose files this machine cannot reach", async () => {
    const { adapters: run } = adapters();
    const heard = await run.resolveCounts(count("devbox"));
    assert.deepEqual(heard?.counts, { occurrences: 2, files: 2 });
    assert.deepEqual(made.rg.others, []);
    assert.deepEqual(made.hcCalls, [["machine", "ls", "--json"]]);
  });

  it("resolves through exec for a machine that runs on this computer", async () => {
    const { adapters: run } = adapters();
    made.state.machines = '{"machines":[{"name":"alias","target":"sh -c"}]}';
    await run.resolveCounts(count("alias"));
    assert.equal(made.rg.others.length > 0, true);
  });

  it("asks which machines run here once, for the next count too", async () => {
    const { adapters: run } = adapters();
    made.state.machines = '{"machines":[{"name":"alias","target":"sh -c"}]}';
    await run.resolveCounts(count("alias"));
    await run.resolveCounts(count("alias"));
    assert.equal(made.hcCalls.length, 1);
  });
});

describe("replacing", () => {
  const replace = (
    on: string | null,
    targets: FileToReplace[] = [target("a.ts")],
  ): Extract<SearchCommand, { type: "replace" }> => ({
    type: "replace",
    targets,
    resolved: undefined,
    query: QUERY,
    replace: "thread",
    preserveCase: false,
    place: { root: "/w", on },
  });

  it("writes the file of a space on this machine once and says what it replaced", async () => {
    const { adapters: run } = adapters();
    made.files.set("/w/a.ts", "say needle\n");
    const heard = await run.replace(replace(null));
    assert.deepEqual(made.writes, [{ path: "/w/a.ts", text: "say thread\n", expected: "say needle\n" }]);
    assert.deepEqual(heard, { type: "replaceFinished", note: "Replaced 1 occurrence across 1 file", done: true });
  });

  it("writes for a machine that runs on this computer", async () => {
    const { adapters: run } = adapters();
    made.state.machines = '{"machines":[{"name":"alias","target":"sh -c"}]}';
    made.files.set("/w/a.ts", "say needle\n");
    await run.replace(replace("alias"));
    assert.equal(made.writes.length, 1);
  });

  it("writes nothing for another machine and says why", async () => {
    const { adapters: run } = adapters();
    made.files.set("/w/a.ts", "say needle\n");
    const heard = await run.replace(replace("devbox"));
    assert.deepEqual(made.writes, []);
    assert.deepEqual(heard, {
      type: "replaceFinished",
      note: "Cannot replace files on another machine",
      done: false,
    });
  });

  it("skips a file that an editor holds with unsaved changes", async () => {
    const { adapters: run } = adapters();
    made.files.set("/w/a.ts", "say needle\n");
    made.files.set("/w/b.ts", "say needle\n");
    made.state.shared[UNSAVED_KEY] = { "pane-9": { path: "/w/a.ts", on: null } };
    made.state.panes = [{ pane: "pane-9", tab: "tab-1" }];
    const heard = await run.replace(replace(null, [target("a.ts"), target("b.ts")]));
    assert.deepEqual(
      made.writes.map((write) => write.path),
      ["/w/b.ts"],
    );
    assert.equal(heard?.done, true);
    assert.match(heard?.note ?? "", /skipped unsaved: a\.ts/);
  });
});
