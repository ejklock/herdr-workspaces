// Test design: the search's `update` as tables of messages and what each one does to the model and asks of the host, run with no
// loop and no host through `driveUpdate`.
//
// | Case                | Scenario                                                                 | Asserts                                                                   |
// | typing              | a key, a second key, a quiet signal of the first, of the last, Enter      | nothing starts until the last key's quiet signal; Enter starts at once    |
// | an empty query      | the field emptied or only blanks, with a run going; a space with no folder | the run is stopped, nothing is shown, the generation moves on; "No folder"  |
// | the toggles         | case, word, regex, an include glob, each followed by its quiet signal     | the next search carries the option                                        |
// | the place           | another folder with a query typed, the same folder, none                  | a search for the new folder at once; the same folder asks nothing         |
// | an answer           | the current generation, an earlier one, a failed run, a run still going   | only the current one is shown; a failure is its note; polling follows `running` |
// | the poll            | a tick while running, while a poll is out, after the run ended            | one poll at a time, none for a run that ended                             |
// | a click             | a match, a file row, a key that is none, with replace open                | the diff pane's target once; a file folds; a replace target with replace open |
// | replace all         | asked with replace closed, open, while replacing; counted; confirmed; cancelled | a question first, the run only after the confirm, a cancel asks nothing   |
// | replace a part      | a selected match, a selected file, nothing selected                       | the target of the match or of the whole file                              |
// | a replace ends      | done, not done, failed                                                    | done searches again keeping the note; the others show their note         |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { driveUpdate } from "../diff-pane/loop.ts";
import type { SearchOutcome } from "#search/run.ts";
import { init, type SearchCommand, type SearchModel, type SearchMsg } from "#ui/search/model.ts";
import { update } from "#ui/search/update.ts";

const [START] = init(undefined);
const PLACE = { root: "/w", on: null };

/** The model after the messages, and what they asked. */
function after(model: SearchModel, ...msgs: SearchMsg[]) {
  return driveUpdate(update, model, msgs);
}

/** A model in a space with a folder, with nothing typed. */
const ready = (): SearchModel => after(START, { type: "placeRead", place: PLACE }).model;

const typed = (text: string, field: "query" | "include" | "exclude" = "query"): SearchMsg => ({
  type: "fieldChanged",
  field,
  text,
});

/** A model with `text` typed and the quiet over, so the search it asked for is running. */
function searching(text = "needle"): SearchModel {
  const waiting = after(ready(), typed(text)).model;
  return after(waiting, { type: "quietElapsed", ticket: waiting.typing }).model;
}

/** One match of `word` in each of the files, as rg reports it. */
function found(files: Record<string, string>, running = false): SearchOutcome {
  return {
    kind: "results",
    truncated: false,
    running,
    files: Object.entries(files).map(([path, word]) => ({
      path: `/w/${path}`,
      matches: [
        {
          path: `/w/${path}`,
          previewText: `say ${word}`,
          ranges: [
            {
              source: { startLine: 2, startColumn: 4, endLine: 2, endColumn: 4 + word.length },
              preview: { startLine: 0, startColumn: 4, endLine: 0, endColumn: 4 + word.length },
              text: word,
            },
          ],
        },
      ],
    })),
  };
}

/** A model that shows two files with one match each, with the search over. */
function showing(extra: Partial<SearchModel> = {}): SearchModel {
  const model = searching();
  const heard = after(model, {
    type: "searchHeard",
    generation: model.generation,
    outcome: found({ "a.ts": "needle", "b.ts": "needle" }),
  }).model;
  return { ...heard, ...extra };
}

const commandsOf = <Type extends SearchCommand["type"]>(commands: readonly SearchCommand[], type: Type) =>
  commands.filter((command): command is Extract<SearchCommand, { type: Type }> => command.type === type);

describe("typing", () => {
  it("starts no search until the quiet signal of the last key", () => {
    const first = after(ready(), typed("nee"));
    const second = after(first.model, typed("need"));
    assert.deepEqual(first.commands, []);
    assert.deepEqual(second.commands, []);
    const late = after(second.model, { type: "quietElapsed", ticket: first.model.typing });
    assert.deepEqual(late.commands, [], "the signal of an earlier key starts nothing");
    const last = after(second.model, { type: "quietElapsed", ticket: second.model.typing });
    const [start] = commandsOf(last.commands, "startSearch");
    assert.equal(last.commands.length, 1);
    assert.equal(start?.request.query.pattern, "need");
    assert.equal(start?.generation, last.model.generation);
    assert.deepEqual(start?.place, PLACE);
    assert.equal(last.model.searching, true);
  });

  it("asks for one quiet signal and waits for it", () => {
    const waiting = after(ready(), typed("nee")).model;
    assert.equal(waiting.waiting, true);
    const started = after(waiting, { type: "quietElapsed", ticket: waiting.typing }).model;
    assert.equal(started.waiting, false);
  });

  it("starts at once when Enter is pressed in the query", () => {
    const run = after(ready(), typed("needle"), { type: "fieldSubmitted", field: "query" });
    assert.equal(commandsOf(run.commands, "startSearch").length, 1);
    assert.equal(run.model.waiting, false);
  });

  it("takes the next generation for each search, so the earlier one's answers are stale", () => {
    const one = searching("one");
    const two = after(after(one, typed("two")).model, { type: "fieldSubmitted", field: "query" });
    assert.equal(two.model.generation, one.generation + 1);
  });
});

describe("an empty query or a space with no folder", () => {
  it("stops the run and shows nothing when the query is emptied", () => {
    const run = after(searching(), typed(""));
    assert.deepEqual(run.commands, [{ type: "stopSearch" }]);
    assert.equal(run.model.outcome, undefined);
    assert.equal(run.model.searching, false);
    assert.equal(run.model.waiting, false);
    assert.equal(run.model.summary, undefined);
  });

  it("treats a query of blanks as empty", () => {
    const run = after(searching(), typed("   "));
    assert.deepEqual(run.commands, [{ type: "stopSearch" }]);
    assert.equal(run.model.outcome, undefined);
  });

  it("drops what a run that was stopped still says", () => {
    const running = searching();
    const cleared = after(running, typed("")).model;
    const late = after(cleared, {
      type: "searchHeard",
      generation: running.generation,
      outcome: found({ "a.ts": "needle" }),
    });
    assert.equal(late.model, cleared);
  });

  it("says there is no folder when the space has none", () => {
    const lost = after(START, { type: "placeRead", place: undefined }).model;
    const run = after(lost, typed("needle"));
    assert.deepEqual(run.commands, [{ type: "stopSearch" }]);
    assert.deepEqual(run.model.outcome, { kind: "no-folder" });
    assert.equal(run.model.summary, "No folder");
  });
});

describe("the options", () => {
  const requestAfter = (...msgs: SearchMsg[]) => {
    const waiting = after(ready(), typed("needle"), ...msgs).model;
    const run = after(waiting, { type: "quietElapsed", ticket: waiting.typing });
    return commandsOf(run.commands, "startSearch")[0]?.request;
  };

  it("searches again for the current query when a toggle changes, after the quiet", () => {
    const toggled = after(searching(), { type: "optionToggled", option: "matchCase", on: true });
    assert.deepEqual(toggled.commands, []);
    assert.equal(toggled.model.waiting, true);
    const run = after(toggled.model, { type: "quietElapsed", ticket: toggled.model.typing });
    const [start] = commandsOf(run.commands, "startSearch");
    assert.equal(start?.request.query.pattern, "needle");
    assert.equal(start?.request.query.isCaseSensitive, true);
  });

  it("carries the whole-word and regular-expression toggles into the query", () => {
    assert.equal(requestAfter({ type: "optionToggled", option: "wholeWord", on: true })?.query.isWordMatch, true);
    assert.equal(requestAfter({ type: "optionToggled", option: "regex", on: true })?.query.isRegExp, true);
    assert.equal(requestAfter()?.query.isRegExp, false);
  });

  it("carries the include glob and adds the exclude glob to the default ones", () => {
    const request = requestAfter(typed("*.ts", "include"), typed("dist", "exclude"));
    assert.deepEqual(request?.options.includes, ["*.ts"]);
    assert.ok(request?.options.excludes.includes("dist"));
    assert.ok(request?.options.excludes.includes("**/node_modules"));
  });
});

describe("the focused space changes", () => {
  it("searches the new folder at once for the query typed", () => {
    const run = after(searching(), { type: "placeRead", place: { root: "/other", on: "box" } });
    const [start] = commandsOf(run.commands, "startSearch");
    assert.deepEqual(start?.place, { root: "/other", on: "box" });
    assert.equal(start?.request.query.pattern, "needle");
  });

  it("asks nothing for the same folder, or with nothing typed", () => {
    const same = after(searching(), { type: "placeRead", place: { ...PLACE } });
    assert.deepEqual(same.commands, []);
    const quiet = after(ready(), { type: "placeRead", place: { root: "/other", on: null } });
    assert.deepEqual(quiet.commands, []);
  });

  it("forgets the selection and the question when the folder changes", () => {
    const model = showing({ selectedKey: "file:a.ts" });
    const run = after(model, { type: "placeRead", place: { root: "/other", on: null } });
    assert.equal(run.model.selectedKey, undefined);
    assert.equal(run.model.confirm, undefined);
  });

  it("says there is no folder when the space loses its folder with a query typed", () => {
    const run = after(searching(), { type: "placeRead", place: undefined });
    assert.deepEqual(run.model.outcome, { kind: "no-folder" });
    assert.deepEqual(run.commands, [{ type: "stopSearch" }]);
  });
});

describe("what a run answers", () => {
  it("shows the answer of the current run and where it searched", () => {
    const running = searching();
    const outcome = found({ "a.ts": "needle" }, true);
    const run = after(running, { type: "searchHeard", generation: running.generation, outcome });
    assert.equal(run.model.outcome, outcome);
    assert.deepEqual(run.model.searched, PLACE);
    assert.equal(run.model.searchedQuery?.pattern, "needle");
    assert.equal(run.model.searching, true);
    assert.equal(run.model.summary, "Searching… 1 result in 1 file");
  });

  it("stops searching when the run ended, and says what it found", () => {
    const run = showing();
    assert.equal(run.searching, false);
    assert.equal(run.summary, "2 results in 2 files");
  });

  it("drops an answer of an earlier run", () => {
    const first = searching("one");
    const second = after(after(first, typed("two")).model, { type: "fieldSubmitted", field: "query" }).model;
    const late = after(second, {
      type: "searchHeard",
      generation: first.generation,
      outcome: found({ "a.ts": "one" }),
    });
    assert.equal(late.model, second);
  });

  it("shows a failed run as its note and does not throw", () => {
    const running = searching();
    const run = after(running, {
      type: "searchHeard",
      generation: running.generation,
      outcome: { kind: "error", message: "Regex parse error" },
    });
    assert.equal(run.model.summary, "Regex parse error");
    assert.equal(run.model.searching, false);
    assert.deepEqual(run.commands, []);
  });

  it("shows the failure of a search command as an error outcome", () => {
    const running = searching();
    const run = after(running, {
      type: "commandFailed",
      command: { type: "pollSearch", generation: running.generation },
      error: new Error("machine gone"),
    });
    assert.deepEqual(run.model.outcome, { kind: "error", message: "machine gone" });
    assert.equal(run.model.searching, false);
  });

  it("clears the question under the results when new results arrive", () => {
    const model = showing({ replaceOpen: true });
    const asked = after(model, { type: "replaceAllAsked" }).model;
    assert.notEqual(asked.confirm, undefined);
    const again = after(asked, {
      type: "searchHeard",
      generation: asked.generation,
      outcome: found({ "a.ts": "needle" }),
    });
    assert.equal(again.model.confirm, undefined);
  });
});

describe("polling a run", () => {
  it("asks for a poll of the current run at each tick, without a redraw", () => {
    const started = searching();
    const running = after(started, {
      type: "searchHeard",
      generation: started.generation,
      outcome: found({ "a.ts": "needle" }, true),
    }).model;
    const tick = after(running, { type: "pollTicked" });
    assert.deepEqual(tick.commands, [{ type: "pollSearch", generation: running.generation }]);
    assert.equal(tick.model, running);
  });

  it("asks for a poll before the run's first answer too, since the run is already going", () => {
    const started = searching();
    assert.deepEqual(after(started, { type: "pollTicked" }).commands, [
      { type: "pollSearch", generation: started.generation },
    ]);
  });

  it("changes nothing when a poll finds the same outcome again", () => {
    const started = searching();
    const outcome = found({ "a.ts": "needle" }, true);
    const running = after(started, { type: "searchHeard", generation: started.generation, outcome }).model;
    const again = after(running, { type: "searchHeard", generation: started.generation, outcome });
    assert.equal(again.model, running);
  });

  it("asks for no poll when nothing is running", () => {
    assert.deepEqual(after(showing(), { type: "pollTicked" }).commands, []);
    assert.deepEqual(after(ready(), { type: "pollTicked" }).commands, []);
  });
});

describe("a click on the results", () => {
  const MATCH = "match:a.ts:0";

  it("asks the diff pane to show the match once, and selects its row", () => {
    const run = after(showing(), { type: "rowClicked", key: MATCH });
    assert.equal(run.commands.length, 1);
    const [open] = commandsOf(run.commands, "openMatch");
    assert.deepEqual(open?.target, {
      kind: "at",
      root: "/w",
      path: "a.ts",
      on: null,
      line: 2,
      column: 4,
      endLine: 2,
      endColumn: 10,
    });
    assert.equal(run.model.selectedKey, MATCH);
  });

  it("folds and unfolds a file's matches with a click on its row, asking nothing", () => {
    const folded = after(showing(), { type: "rowClicked", key: "file:a.ts" });
    assert.deepEqual(folded.commands, []);
    assert.deepEqual([...folded.model.collapsed], ["a.ts"]);
    const open = after(folded.model, { type: "rowClicked", key: "file:a.ts" });
    assert.deepEqual([...open.model.collapsed], []);
  });

  it("ignores a key that no row has", () => {
    const model = showing();
    assert.equal(after(model, { type: "rowClicked", key: "match:none:0" }).model, model);
  });

  it("asks for a replace preview of the match while replace is open", () => {
    const model = showing({ replaceOpen: true, replace: "thread" });
    const [open] = commandsOf(after(model, { type: "rowClicked", key: MATCH }).commands, "openMatch");
    assert.deepEqual(
      [open?.target.kind, open?.target && "replace" in open.target ? open.target.replace : undefined],
      ["replace", "thread"],
    );
  });

  it("shows why the file could not be opened, and clears the note when it opened", () => {
    const failed = after(showing(), { type: "matchOpened", failure: "no pane" });
    assert.equal(failed.model.summary, "2 results in 2 files");
    assert.equal(failed.model.note, "Cannot open the file: no pane");
    assert.equal(after(failed.model, { type: "matchOpened", failure: undefined }).model.note, undefined);
  });

  it("opens the replace controls with a right click on a row", () => {
    const run = after(showing(), { type: "rowSecondaryClicked", key: MATCH });
    assert.equal(run.model.replaceOpen, true);
    assert.equal(run.model.selectedKey, MATCH);
  });
});

describe("replace all", () => {
  const open = (extra: Partial<SearchModel> = {}) => showing({ replaceOpen: true, replace: "thread", ...extra });

  it("asks a question first, counting the files, and replaces nothing yet", () => {
    const run = after(open(), { type: "replaceAllAsked" });
    assert.equal(commandsOf(run.commands, "replace").length, 0);
    const [count] = commandsOf(run.commands, "resolveCounts");
    assert.deepEqual(
      count?.targets.map((file) => file.path),
      ["a.ts", "b.ts"],
    );
    assert.equal(count?.on, null);
    assert.deepEqual(run.model.confirm, { id: count?.id, counts: undefined, targets: undefined });
  });

  it("asks nothing with replace closed, with no results, or while a replace runs", () => {
    assert.deepEqual(after(showing(), { type: "replaceAllAsked" }).commands, []);
    assert.deepEqual(
      after(open({ outcome: undefined, searched: undefined }), { type: "replaceAllAsked" }).commands,
      [],
    );
    assert.deepEqual(after(open({ replacing: true }), { type: "replaceAllAsked" }).commands, []);
  });

  it("asks for the replace only once the question was counted and confirmed", () => {
    const asked = after(open(), { type: "replaceAllAsked" });
    const id = asked.model.confirm?.id ?? -1;
    assert.deepEqual(after(asked.model, { type: "replaceConfirmed" }).commands, [], "not before the count");
    const resolved = new Map([["/w/a.ts", "/real/a.ts"]]);
    const counted = after(asked.model, {
      type: "countsResolved",
      id,
      counts: { occurrences: 2, files: 2 },
      targets: resolved,
    });
    assert.deepEqual(counted.model.confirm?.counts, { occurrences: 2, files: 2 });
    const confirmed = after(counted.model, { type: "replaceConfirmed" });
    const [replace] = commandsOf(confirmed.commands, "replace");
    assert.equal(confirmed.commands.length, 1);
    assert.deepEqual(
      replace?.targets.map((file) => file.path),
      ["a.ts", "b.ts"],
    );
    assert.equal(replace?.resolved, resolved);
    assert.equal(replace?.replace, "thread");
    assert.equal(replace?.query.pattern, "needle");
    assert.deepEqual(replace?.place, PLACE);
    assert.equal(confirmed.model.replacing, true);
    assert.equal(confirmed.model.confirm, undefined);
  });

  it("writes nothing when the question is cancelled", () => {
    const asked = after(open(), { type: "replaceAllAsked" }).model;
    const cancelled = after(asked, { type: "replaceCancelled" });
    assert.equal(cancelled.model.confirm, undefined);
    assert.deepEqual(cancelled.commands, []);
    assert.deepEqual(after(cancelled.model, { type: "replaceConfirmed" }).commands, []);
  });

  it("drops a count that answers a question that is gone", () => {
    const asked = after(open(), { type: "replaceAllAsked" });
    const id = asked.model.confirm?.id ?? -1;
    const cancelled = after(asked.model, { type: "replaceCancelled" }).model;
    const late = after(cancelled, {
      type: "countsResolved",
      id,
      counts: { occurrences: 2, files: 2 },
      targets: new Map(),
    });
    assert.equal(late.model, cancelled);
  });

  it("drops the question when the replacement text changes, and asks again on Enter in the replacement", () => {
    const asked = after(open(), { type: "replaceAllAsked" }).model;
    assert.equal(after(asked, { type: "fieldChanged", field: "replace", text: "x" }).model.confirm, undefined);
    const entered = after(open(), { type: "fieldSubmitted", field: "replace" });
    assert.equal(commandsOf(entered.commands, "resolveCounts").length, 1);
  });

  it("names the machine of a space on another machine in what it asks to count", () => {
    const model = open({ searched: { root: "/w", on: "devbox" } });
    const [count] = commandsOf(after(model, { type: "replaceAllAsked" }).commands, "resolveCounts");
    assert.equal(count?.on, "devbox");
  });

  it("drops the question when the count fails", () => {
    const asked = after(open(), { type: "replaceAllAsked" });
    const [count] = commandsOf(asked.commands, "resolveCounts");
    const failed = after(asked.model, { type: "commandFailed", command: count!, error: new Error("no shell") });
    assert.equal(failed.model.confirm, undefined);
    assert.equal(failed.model.note, "Cannot count the files: no shell");
  });
});

describe("replace a part of the results", () => {
  const open = (selectedKey: string | undefined) => showing({ replaceOpen: true, selectedKey });

  it("replaces the selected match with the target of that match", () => {
    const run = after(open("match:b.ts:0"), { type: "replaceMatchAsked" });
    const [replace] = commandsOf(run.commands, "replace");
    assert.deepEqual(
      replace?.targets.map((file) => [file.path, file.ranges.length]),
      [["b.ts", 1]],
    );
    assert.equal(run.model.replacing, true);
  });

  it("replaces the whole file of a selected file row or match row", () => {
    for (const key of ["file:a.ts", "match:a.ts:0"]) {
      const [replace] = commandsOf(after(open(key), { type: "replaceFileAsked" }).commands, "replace");
      assert.deepEqual(
        replace?.targets.map((file) => file.path),
        ["a.ts"],
      );
    }
  });

  it("asks nothing for a file row when a match is wanted, for no selection, or while one replace runs", () => {
    assert.deepEqual(after(open("file:a.ts"), { type: "replaceMatchAsked" }).commands, []);
    assert.deepEqual(after(open(undefined), { type: "replaceFileAsked" }).commands, []);
    const running = after(open("match:a.ts:0"), { type: "replaceMatchAsked" }).model;
    assert.deepEqual(after(running, { type: "replaceFileAsked" }).commands, []);
  });
});

describe("a replace ends", () => {
  const replacing = () => showing({ replaceOpen: true, replacing: true, replace: "thread" });

  it("searches again and keeps the note of what it replaced", () => {
    const run = after(replacing(), {
      type: "replaceFinished",
      note: "Replaced 2 occurrences across 2 files",
      done: true,
    });
    assert.equal(run.model.replacing, false);
    assert.equal(commandsOf(run.commands, "startSearch").length, 1);
    assert.equal(run.model.note, "Replaced 2 occurrences across 2 files");
  });

  it("shows the note of a replace that did not happen, and searches nothing", () => {
    const run = after(replacing(), {
      type: "replaceFinished",
      note: "Cannot replace files on another machine",
      done: false,
    });
    assert.equal(run.model.replacing, false);
    assert.deepEqual(run.commands, []);
    assert.equal(run.model.note, "Cannot replace files on another machine");
  });

  it("unlocks the replace and shows why when the command failed", () => {
    const command: SearchCommand = {
      type: "replace",
      targets: [],
      resolved: undefined,
      query: { pattern: "x", isRegExp: false, isCaseSensitive: false, isWordMatch: false },
      replace: "",
      preserveCase: false,
      place: PLACE,
    };
    const run = after(replacing(), { type: "commandFailed", command, error: new Error("disk full") });
    assert.equal(run.model.replacing, false);
    assert.equal(run.model.note, "Replace failed: disk full");
  });
});
