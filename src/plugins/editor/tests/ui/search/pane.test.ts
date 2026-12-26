// Test design: the search panel as the mod ships it, mounted on the loop's scripted host over a fake Herdr and a fake machine that
// plays rg, driven the way a person drives it: typing in the fields, pressing the toggles and buttons, clicking the results.
//
// | Case                  | Level                  | Scenario                                                          | Asserts                                                              |
// | the quiet             | mounted, scripted host | a key, 299 ms, another key, 299 ms, then 1 ms; one key then 300 ms | no search before 300 ms of quiet; the search starts at the 300th ms of the last key |
// | the results           | mounted                | two files match; the files and matches arrive as rg prints them   | the file rows and match rows in the order rg printed them            |
// | a new query           | mounted                | a poll of the first search is out when the second search starts   | the first is stopped on the machine; its late answer shows nothing; the second's rows show |
// | an empty query        | mounted                | the query emptied while a search runs                              | the machine stops the search and the results are gone                |
// | a failure             | mounted                | the machine fails to start rg                                      | the message shows, no task fails                                     |
// | polling               | mounted                | a running search, then a quiet clock                               | one poll each 100 ms while running, none after it ended, no redraw while nothing changes |
// | closing               | mounted                | the view closed while a search runs                                | the machine stops the search                                         |
// | the options           | mounted                | the case toggle after a search                                     | the search starts again after the quiet                              |
// | the focused space     | mounted                | another space with another folder gets the focus                   | a search of the new folder starts at once                            |
// | a click               | mounted                | a match, a file row                                                | the diff pane's targets once and a split; the file's matches fold    |
// | replace all           | mounted                | the replace controls, a count, a cancel, a confirm                 | the question names the count; a cancel writes nothing; a confirm writes the file and searches again |
// | the fields            | mounted                | the keyboard comes to a field and moves to the next one           | a filled box each; the accent on the one with the keyboard; the switches inside the query |
// | another machine       | mounted                | a space on another machine, replace all confirmed                  | nothing is written and the note says why                             |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  byId,
  callArgs,
  clickRow,
  drawn,
  elapse,
  fake,
  flip,
  focusField,
  focusSpace,
  machine,
  madeWith,
  mountSearch,
  press,
  resultRows,
  rowKeys,
  submit,
  summaryLine,
  taskErrors,
  texts,
  type,
  withCall,
} from "./rig.ts";
import { TARGETS_KEY } from "#kernel/view-targets.ts";
import type { ScriptedHost } from "../diff-pane/loop.ts";

beforeEach(() => {
  fake.resetWorld();
  focusSpace("/w");
});

/** Types the query and lets the quiet pass, so the search runs. */
async function searchFor(host: ScriptedHost, text: string): Promise<void> {
  type(host, "search-query", text);
  await elapse(host, 300);
}

describe("the quiet after typing", () => {
  it("starts no search while keys keep coming less than 300 ms apart", async () => {
    const rg = machine();
    const host = await mountSearch();
    type(host, "search-query", "ne");
    await elapse(host, 299);
    assert.deepEqual(rg.events, []);
    type(host, "search-query", "nee");
    await elapse(host, 1);
    assert.deepEqual(rg.events, [], "300 ms after the first key is not 300 ms of quiet");
    await elapse(host, 298);
    assert.deepEqual(rg.events, []);
    await elapse(host, 1);
    assert.deepEqual(rg.events, ["start 1"], "the search starts 300 ms after the last key");
  });

  it("starts the search exactly 300 ms after a single key", async () => {
    const rg = machine();
    const host = await mountSearch();
    type(host, "search-query", "needle");
    await elapse(host, 299);
    assert.deepEqual(rg.events, []);
    await elapse(host, 1);
    assert.deepEqual(rg.events, ["start 1"]);
  });

  it("starts the search at once when Enter is pressed", async () => {
    const rg = machine();
    const host = await mountSearch();
    type(host, "search-query", "needle");
    submit(host, "search-query");
    await host.idle();
    assert.deepEqual(rg.events, ["start 1"]);
  });

  it("starts a search that runs rg on the machine of the space with the query as its argument", async () => {
    const rg = machine();
    const host = await mountSearch();
    await searchFor(host, "needle");
    assert.ok(rg.runs[0]?.script.includes("'needle'"));
  });
});

describe("the results", () => {
  it("draws the files and matches in the order rg printed them", async () => {
    const rg = machine();
    const host = await mountSearch();
    await searchFor(host, "needle");
    rg.runs[0]!.match("b.ts", 3, "say needle", "needle");
    rg.runs[0]!.match("a.ts", 1, "needle first", "needle");
    rg.runs[0]!.match("a.ts", 9, "last needle", "needle");
    rg.runs[0]!.finish();
    await elapse(host, 100);
    assert.deepEqual(resultRows(host), [
      ["b.ts", "1"],
      ["3", "say ", "needle"],
      ["a.ts", "2"],
      ["1", "needle", " first"],
      ["9", "last ", "needle"],
    ]);
    assert.equal(summaryLine(host), "3 results in 2 files");
  });

  it("draws the results of a running search as the run reports them", async () => {
    const rg = machine();
    const host = await mountSearch();
    await searchFor(host, "needle");
    assert.deepEqual(resultRows(host), []);
    assert.equal(summaryLine(host), "Searching…");
    rg.runs[0]!.match("a.ts", 1, "say needle", "needle");
    await elapse(host, 100);
    assert.deepEqual(resultRows(host), [
      ["a.ts", "1"],
      ["1", "say ", "needle"],
    ]);
    assert.equal(summaryLine(host), "Searching… 1 result in 1 file");
    rg.runs[0]!.match("c.ts", 4, "needle again", "needle");
    rg.runs[0]!.finish();
    await elapse(host, 100);
    assert.deepEqual(
      resultRows(host).map((row) => row[0]),
      ["a.ts", "1", "c.ts", "4"],
    );
    assert.equal(summaryLine(host), "2 results in 2 files");
  });

  it("says when nothing matches", async () => {
    const rg = machine();
    const host = await mountSearch();
    await searchFor(host, "needle");
    rg.runs[0]!.finish();
    await elapse(host, 100);
    assert.equal(summaryLine(host), "No results found");
  });

  it("polls a running search every 100 ms, and stops polling when it ended", async () => {
    const rg = machine();
    const host = await mountSearch();
    await searchFor(host, "needle");
    for (let step = 0; step < 3; step += 1) await elapse(host, 100);
    assert.equal(rg.events.filter((event) => event.startsWith("poll")).length, 3);
    rg.runs[0]!.finish();
    await elapse(host, 100);
    const polls = rg.events.length;
    await elapse(host, 1000);
    assert.equal(rg.events.length, polls, "nothing is asked of the machine after the run ended");
  });

  it("redraws nothing for a clock that moves once the search ended; the results have no pointer handler to test", async () => {
    const rg = machine();
    const host = await mountSearch();
    await searchFor(host, "needle");
    rg.runs[0]!.match("a.ts", 1, "say needle", "needle");
    rg.runs[0]!.finish();
    await elapse(host, 100);
    const settled = host.renders;
    assert.deepEqual(withCall(host, "on_mouse_move"), [], "no element of the results answers the pointer");
    await elapse(host, 5000);
    assert.equal(host.renders, settled);
  });
});

describe("a new query", () => {
  it("stops the first search on the machine, and shows only the second one's results", async () => {
    const rg = machine();
    const host = await mountSearch();
    await searchFor(host, "first");
    const first = rg.runs[0]!;
    first.match("old.ts", 1, "first things", "first");
    const release = rg.hold(first);
    await elapse(host, 100);
    assert.deepEqual(resultRows(host), [], "the poll that found the match has not answered yet");
    await searchFor(host, "second");
    assert.deepEqual(rg.events.slice(-3), ["poll 1", "stop 1", "start 2"]);
    release();
    await host.idle();
    assert.deepEqual(resultRows(host), [], "the first search's late answer shows nothing");
    rg.runs[1]!.match("new.ts", 2, "second thing", "second");
    await elapse(host, 100);
    assert.deepEqual(resultRows(host), [
      ["new.ts", "1"],
      ["2", "second", " thing"],
    ]);
  });

  it("searches again with the toggled option after the quiet", async () => {
    const rg = machine();
    const host = await mountSearch();
    await searchFor(host, "needle");
    flip(host, "search-case", true);
    await elapse(host, 299);
    assert.equal(rg.runs.length, 1);
    await elapse(host, 1);
    assert.equal(rg.runs.length, 2);
    assert.deepEqual(
      rg.events.filter((event) => event.startsWith("stop")),
      ["stop 1"],
    );
  });

  it("stops the search and shows nothing when the query is emptied", async () => {
    const rg = machine();
    const host = await mountSearch();
    await searchFor(host, "needle");
    rg.runs[0]!.match("a.ts", 1, "say needle", "needle");
    await elapse(host, 100);
    assert.equal(resultRows(host).length, 2);
    type(host, "search-query", "");
    await host.idle();
    assert.deepEqual(rg.events.slice(-1), ["stop 1"]);
    assert.deepEqual(resultRows(host), []);
    assert.equal(summaryLine(host), undefined);
  });

  it("searches the folder of the space that gets the focus", async () => {
    const rg = machine();
    const host = await mountSearch();
    await searchFor(host, "needle");
    focusSpace("/other", null, "space-2");
    host.invalidate();
    host.settle();
    await host.idle();
    assert.deepEqual(
      rg.events.filter((event) => event.startsWith("start")),
      ["start 1", "start 2"],
    );
    const lastStart = fake.execCalls.filter((call) => call.args[1]?.includes("mktemp")).at(-1);
    assert.equal((lastStart?.options as { cwd?: string } | undefined)?.cwd, "/other");
  });
});

describe("a search that fails", () => {
  it("shows the message of a machine that cannot start rg, and no task fails", async () => {
    const rg = machine();
    rg.failStart = new Error("the machine is gone");
    const host = await mountSearch();
    await searchFor(host, "needle");
    assert.equal(summaryLine(host), "the machine is gone");
    assert.deepEqual(taskErrors(host), []);
  });

  it("says there is no folder when the space has none", async () => {
    machine();
    focusSpace("");
    const host = await mountSearch();
    type(host, "search-query", "needle");
    await host.idle();
    assert.equal(summaryLine(host), "No folder");
  });
});

describe("closing", () => {
  it("stops the search that runs", async () => {
    const rg = machine();
    const host = await mountSearch();
    await searchFor(host, "needle");
    host.close();
    await host.idle();
    assert.deepEqual(rg.events.slice(-1), ["stop 1"]);
    await elapse(host, 1000);
    assert.equal(rg.events.filter((event) => event.startsWith("poll")).length, 0);
  });
});

describe("a click on the results", () => {
  async function withResults() {
    const rg = machine();
    const host = await mountSearch();
    await searchFor(host, "needle");
    rg.runs[0]!.match("a.ts", 1, "say needle", "needle");
    rg.runs[0]!.finish();
    await elapse(host, 100);
    return { rg, host };
  }

  it("writes the diff pane's targets once and splits the focused pane", async () => {
    const { host } = await withResults();
    await clickRow(host, "match:a.ts:0");
    assert.equal(fake.setShares.length, 1);
    assert.equal(fake.setShares[0]?.key, TARGETS_KEY);
    assert.deepEqual(
      fake.runs.map((call) => call.name),
      ["pane.split"],
    );
    assert.equal(fake.runs[0]?.args?.["mod"], "editor-diff");
  });

  it("shows why Herdr could not open the file", async () => {
    const { host } = await withResults();
    fake.world.failRun = new Error("no such pane");
    await clickRow(host, "match:a.ts:0");
    assert.equal(summaryLine(host), "Cannot open the file: Error: no such pane");
  });

  it("folds the matches of a file with a click on its row, and shows them again with another", async () => {
    const { host } = await withResults();
    await clickRow(host, "file:a.ts");
    assert.deepEqual(rowKeys(host), ["file:a.ts"]);
    assert.deepEqual(fake.setShares, []);
    await clickRow(host, "file:a.ts");
    assert.deepEqual(rowKeys(host), ["file:a.ts", "match:a.ts:0"]);
  });
});

describe("replace all", () => {
  /** A search with one match in `/w/a.ts`, the replace controls open with `thread` typed in. */
  async function replacing(machineName: string | null = null) {
    focusSpace("/w", machineName);
    const rg = machine();
    fake.world.files.set("/w/a.ts", "say needle\n");
    const host = await mountSearch();
    await searchFor(host, "needle");
    rg.runs[0]!.match("a.ts", 1, "say needle", "needle");
    rg.runs[0]!.finish();
    await elapse(host, 100);
    await clickRow(host, "file:a.ts", true);
    type(host, "search-replace", "thread");
    return { rg, host };
  }

  const prompt = (host: ScriptedHost): string | undefined =>
    texts(drawn(host)).find((text) => text.startsWith("Replace 1 ") || text === "Counting files…");

  it("asks how many files it counted before it replaces anything", async () => {
    const { host } = await replacing();
    await press(host, "replace-all");
    assert.equal(prompt(host), "Replace 1 occurrence across 1 file with 'thread'?");
    assert.deepEqual(fake.writes, []);
  });

  it("writes nothing when the question is cancelled", async () => {
    const { host } = await replacing();
    await press(host, "replace-all");
    await press(host, "replace-cancel");
    assert.equal(prompt(host), undefined);
    assert.deepEqual(fake.writes, []);
  });

  it("writes the file once the question is confirmed, and searches again keeping the note", async () => {
    const { rg, host } = await replacing();
    await press(host, "replace-all");
    await press(host, "replace-confirm");
    assert.deepEqual(fake.writes, [{ path: "/w/a.ts", text: "say thread\n", expected: "say needle\n" }]);
    assert.equal(summaryLine(host), "Replaced 1 occurrence across 1 file");
    assert.equal(rg.runs.length, 2);
  });

  it("replaces the selected match alone", async () => {
    const { host } = await replacing();
    await clickRow(host, "match:a.ts:0");
    fake.setShares.length = 0;
    await press(host, "replace-match");
    assert.deepEqual(
      fake.writes.map((write) => write.path),
      ["/w/a.ts"],
    );
  });

  it("writes nothing for a space on another machine and says why", async () => {
    const { host } = await replacing("devbox");
    await press(host, "replace-all");
    await press(host, "replace-confirm");
    assert.deepEqual(fake.writes, []);
    assert.equal(summaryLine(host), "Cannot replace files on another machine");
  });

  it("reaches the machine of a space that runs on this computer", async () => {
    fake.world.hc = () => ({ code: 0, stdout: '{"machines":[{"name":"alias","target":"sh -c"}]}', stderr: "" });
    const { host } = await replacing("alias");
    await press(host, "replace-all");
    await press(host, "replace-confirm");
    assert.equal(fake.writes.length, 1);
  });

  it("fills each field's box, and gives the accent to the border of the one with the keyboard", async () => {
    machine();
    const host = await mountSearch();
    const border = (id: string) => callArgs(byId(drawn(host), id), "border_color")?.[0];
    const { raised, dim, accent } = fake.world.theme;
    for (const id of ["search-query", "search-include", "search-exclude"]) {
      assert.equal(callArgs(byId(drawn(host), id), "bg")?.[0], raised, id);
      assert.equal(border(id), dim, id);
    }
    focusField(host, "search-query", true);
    assert.equal(border("search-query"), accent);
    // The host says that a field took the keyboard before it says that the other one lost it.
    focusField(host, "search-include", true);
    focusField(host, "search-query", false);
    assert.deepEqual([border("search-query"), border("search-include")], [dim, accent]);
    focusField(host, "search-include", false);
    assert.equal(border("search-include"), dim);
  });

  it("holds the switches inside the field they change, and names the folder it searches", async () => {
    machine();
    focusSpace("/work/shop");
    const host = await mountSearch();
    const query = byId(drawn(host), "search-query");
    for (const id of ["search-case", "search-word", "search-regex"]) assert.ok(query && madeWith(query, id), id);
    assert.deepEqual(byId(drawn(host), "search-folder")?.children, ["shop"]);
  });

  it("opens and closes the replace controls with their toggle", async () => {
    machine();
    const host = await mountSearch();
    assert.equal(byId(drawn(host), "search-replace"), undefined);
    flip(host, "search-replace-toggle", true);
    assert.notEqual(byId(drawn(host), "search-replace"), undefined);
    flip(host, "search-replace-toggle", false);
    assert.equal(byId(drawn(host), "search-replace"), undefined);
  });
});
