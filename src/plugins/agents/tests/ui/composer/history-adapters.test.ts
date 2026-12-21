// The commands of the sent messages' arrows and of the list's keys as the root program reaches them: a recall writes the field
// and the composer's draft only while the field still holds what the press read, a caret is placed in the field, a list key
// runs the screen's, and each answers a message whatever it comes to. The field is a fake that records what it was told;
// neither the kit nor Herdr is imported.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { historyAdapters } from "#adapters/composer.ts";
import type { ComposerField } from "#ui/composer/field.ts";
import type { Browse } from "#ui/composer/input-history.ts";
import type { HistoryCommand, MenuSeen } from "#ui/composer/model.ts";
import type { Msg } from "#ui/conversation/model.ts";
import { recordingField } from "./recording-field.ts";

const after: MenuSeen = { terminal: "t1", draft: "newest", caret: 6, now: 5_000 };

/** The adapters over a field and a store that record what they were told, and a screen that records the highlight and the list's keys. */
function adapters(over: { field?: ReturnType<typeof recordingField>; edit?: () => void; listKey?: () => void } = {}) {
  const field = over.field ?? recordingField({ holds: "t1", text: "" });
  const reports: string[] = [];
  const told: string[] = [];
  const built = historyAdapters({
    field: field.field,
    store: { edit: over.edit ?? ((terminal, text) => void told.push(`edit ${terminal} ${JSON.stringify(text)}`)) },
    screen: {
      clearHighlight: () => void told.push("clear the highlight"),
      listKey: over.listKey ?? ((key) => void told.push(`list key ${key}`)),
    },
    seen: () => after,
    report: (message) => void reports.push(message),
  });
  return { built, field, reports, told };
}

const run = (built: ReturnType<typeof historyAdapters>, command: HistoryCommand): unknown =>
  (built[command.type] as (cmd: HistoryCommand) => unknown)(command);

const RECALL: HistoryCommand = {
  type: "composer.recall",
  terminal: "t1",
  from: "",
  text: "newest",
  caret: 6,
  before: undefined,
};

const recalled = (landed: boolean, before: Browse = undefined): Msg => ({
  type: "composer",
  msg: { type: "historyRecalled", terminal: "t1", landed, before, seen: after },
});

describe("the history's adapters", () => {
  it("have an adapter for every command and no other", () => {
    assert.deepEqual(Object.keys(adapters().built).sort(), [
      "composer.listKey",
      "composer.placeCaret",
      "composer.recall",
    ]);
  });
});

describe("a recall", () => {
  it("writes the message and its caret into the field, keeps it as the draft, clears the highlight and answers that it landed", () => {
    const { built, field, told } = adapters();
    assert.deepEqual(run(built, RECALL), recalled(true));
    assert.deepEqual(field.told, ['set "newest" 6']);
    assert.deepEqual(told, ['edit t1 "newest"', "clear the highlight"]);
  });

  it("answers with the browsing it replaced, which the program gives back when it did not land", () => {
    const before = { index: 0, saved: "", shown: "newest" };
    const { built } = adapters();
    assert.deepEqual(run(built, { ...RECALL, before }), recalled(true, before));
  });

  it("writes nothing and answers that it did not land when the text moved on since the press", () => {
    const { built, field, told } = adapters({ field: recordingField({ holds: "t1", text: "typed since" }) });
    assert.deepEqual(run(built, RECALL), recalled(false));
    assert.deepEqual(field.told, []);
    assert.deepEqual(told, []);
  });

  it("writes nothing and answers that it did not land when the field holds another terminal's draft", () => {
    const { built, field, told } = adapters({ field: recordingField({ holds: "t2", text: "" }) });
    assert.deepEqual(run(built, RECALL), recalled(false));
    assert.deepEqual(field.told, []);
    assert.deepEqual(told, []);
  });

  it("lands in a field that holds no terminal's draft yet, as the press acted for the terminal the card shows", () => {
    const { built, field } = adapters({ field: recordingField({ text: "" }) });
    assert.deepEqual(run(built, RECALL), recalled(true));
    assert.deepEqual(field.told, ['set "newest" 6']);
  });

  it("answers that it did not land, and writes the line to the log, when writing the field throws", () => {
    const base = recordingField({ holds: "t1", text: "" });
    const failing = {
      ...base,
      field: {
        ...base.field,
        set: () => {
          throw new Error("the field is gone");
        },
      } satisfies ComposerField,
    };
    const { built, reports, told } = adapters({ field: failing });
    assert.deepEqual(run(built, RECALL), recalled(false));
    assert.deepEqual(reports, ['The command "composer.recall" failed: Error: the field is gone']);
    assert.deepEqual(told, []);
  });

  it("answers that it landed, though the composer's draft could not be kept, since the field shows the message", () => {
    const { built, field, reports } = adapters({
      edit: () => {
        throw new Error("no store");
      },
    });
    assert.deepEqual(run(built, RECALL), recalled(true));
    assert.deepEqual(field.told, ['set "newest" 6']);
    assert.deepEqual(reports, ['The command "composer.recall" failed: Error: no store']);
  });
});

describe("a caret to place", () => {
  const PLACE: HistoryCommand = { type: "composer.placeCaret", caret: 3 };
  const placed: Msg = { type: "composer", msg: { type: "historyPlaced", seen: after } };

  it("is put in the field, with the text left as it is, and answers what the menu follows after it", () => {
    const { built, field } = adapters({ field: recordingField({ holds: "t1", text: "typed" }) });
    assert.deepEqual(run(built, PLACE), placed);
    assert.deepEqual(field.told, ["caret 3"]);
  });

  it("answers all the same, and writes the line to the log, when placing it throws", () => {
    const base = recordingField({ holds: "t1", text: "typed" });
    const failing = {
      ...base,
      field: {
        ...base.field,
        placeCaret: () => {
          throw new Error("the field is gone");
        },
      } satisfies ComposerField,
    };
    const { built, reports } = adapters({ field: failing });
    assert.deepEqual(run(built, PLACE), placed);
    assert.deepEqual(reports, ['The command "composer.placeCaret" failed: Error: the field is gone']);
  });
});

describe("a key of the list", () => {
  const changed: Msg = { type: "composer", msg: { type: "changed" } };

  it("runs the screen's key and answers that the card is drawn again", () => {
    const { built, told } = adapters();
    assert.deepEqual(run(built, { type: "composer.listKey", key: "enter" }), changed);
    assert.deepEqual(told, ["list key enter"]);
  });

  it("answers all the same, and writes the line to the log, when the screen's key throws", () => {
    const { built, reports } = adapters({
      listKey: () => {
        throw new Error("no list");
      },
    });
    assert.deepEqual(run(built, { type: "composer.listKey", key: "up" }), changed);
    assert.deepEqual(reports, ['The command "composer.listKey" failed: Error: no list']);
  });
});
