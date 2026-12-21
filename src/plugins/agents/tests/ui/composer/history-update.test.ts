// The sent messages' arrows and the split of the list's keys inside the composer's `update`, as a table of messages and of the
// outcomes of their commands: neither the kit nor Herdr is imported. Each row is checked in the same tick as the press before
// it, after a draw that changes nothing, and after the answer of the command the press asked for, which a small stand-in
// for the field acts on as the field does.
import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { SessionState } from "#chat-view/session.ts";
import type { ListKey } from "#chat-view/subagent-keys.ts";
import type { HistoryKey } from "#ui/composer/input-history.ts";
import { menuView, type ReadTicket } from "#ui/composer/menu.ts";
import {
  initialComposer,
  type ComposerCommand,
  type ComposerModel,
  type ComposerMsg,
  type FieldCommand,
  type HistoryCommand,
  type HistoryReading,
  type MenuCommand,
  type MenuSeen,
} from "#ui/composer/model.ts";
import { updateComposer } from "#ui/composer/update.ts";

const parent: SessionState = { kind: "no-conversation" };
const NOW = 1_000_000;
const T1 = "t1";
const T2 = "t2";
const SENT = ["newest", "middle", "oldest"];

type Any = ComposerCommand | FieldCommand | MenuCommand | HistoryCommand;

/** What the menu follows, for a field that holds the text with the caret at its end. */
const seen = (draft: string, over: Partial<MenuSeen> = {}): MenuSeen => ({
  terminal: T1,
  draft,
  caret: draft.length,
  now: NOW,
  ...over,
});

/** What a press reads of the field: its text, with the caret at its end, and the sent messages, newest first. */
const reading = (text: string, over: Partial<HistoryReading> = {}): HistoryReading => ({
  terminal: T1,
  text,
  selection: { start: text.length, end: text.length },
  sent: SENT,
  ...over,
});

const arrow = (key: HistoryKey, text: string, over: Partial<HistoryReading> = {}): ComposerMsg => ({
  type: "historyKey",
  key,
  ...reading(text, over),
});

const listKey = (
  key: ListKey,
  highlighted: string | undefined,
  text = "",
  over: Partial<HistoryReading> = {},
): ComposerMsg => ({ type: "listKey", key, highlighted, ...reading(text, over) });

const follow = (draft: string, over: Partial<MenuSeen> = {}): ComposerMsg => ({
  type: "menuFollow",
  seen: seen(draft, over),
});

const drawn: ComposerMsg = { type: "changed" };

/** The composer after the messages, one after the other, and the commands the last one asked for. */
function run(first: ComposerModel, ...msgs: ComposerMsg[]): { model: ComposerModel; commands: readonly Any[] } {
  let model = first;
  let commands: readonly Any[] = [];
  for (const msg of msgs) [model, commands] = updateComposer(model, msg, parent);
  return { model, commands };
}

const browseOf = (model: ComposerModel, terminal = T1) => model.browsing.get(terminal);

/** What a command answers, when it works. */
function answerOf(command: Any, field: { text: string; caret: number }): ComposerMsg | undefined {
  switch (command.type) {
    case "composer.recall":
      return {
        type: "historyRecalled",
        terminal: command.terminal,
        landed: true,
        before: command.before,
        seen: seen(field.text),
      };
    case "composer.placeCaret":
      return { type: "historyPlaced", seen: seen(field.text, { caret: field.caret }) };
    default:
      return undefined;
  }
}

/** The ways the next press can follow the one before: in its tick, after a draw that changes nothing, after the answer. */
const GAPS = ["in the same tick", "after a draw", "after the answer"] as const;
type Gap = (typeof GAPS)[number];

/** Does to the stand-in field what the commands ask of it. */
function doTo(field: { text: string; caret: number }, commands: readonly Any[]): void {
  for (const command of commands) {
    if (command.type === "composer.recall") Object.assign(field, { text: command.text, caret: command.caret });
    if (command.type === "composer.placeCaret") field.caret = command.caret;
  }
}

/** The composer after the answers the commands send once the field was done to. */
function afterAnswers(model: ComposerModel, commands: readonly Any[], field: { text: string; caret: number }) {
  const answers = commands.flatMap((command) => answerOf(command, field) ?? []);
  return run(model, ...answers).model;
}

/**
 * A person at the field: each arrow is read from the stand-in field, the program is asked what to do, and the commands that
 * ask for the field are done to it. The gap says what reaches the program between one press and the next.
 */
function person(gap: Gap, start: { text: string; caret: number }, sent = SENT) {
  const field = { ...start };
  let model = initialComposer;
  const press = (key: HistoryKey): readonly Any[] => {
    const msg = arrow(key, field.text, { selection: { start: field.caret, end: field.caret }, sent });
    const [next, commands] = updateComposer(model, msg, parent);
    doTo(field, commands);
    if (gap === "in the same tick") model = next;
    if (gap === "after a draw") model = run(next, drawn).model;
    if (gap === "after the answer") model = afterAnswers(next, commands, field);
    return commands;
  };
  return { field, press, model: () => model };
}

/** The composer once the gap has passed after a press, the answer being the one the press's command would send. */
function settle(model: ComposerModel, gap: Gap, answer: ComposerMsg): ComposerModel {
  if (gap === "in the same tick") return model;
  return run(model, gap === "after a draw" ? drawn : answer).model;
}

afterEach(() => mock.restoreAll());

describe("↑ and ↓ at each gap", () => {
  for (const gap of GAPS) {
    describe(gap, () => {
      it("walks ↑ to older messages and ↓ back to the draft that was in the field, at each press", () => {
        const at = person(gap, { text: "draft", caret: 0 });
        const texts: string[] = [];
        for (const key of ["up", "up", "up", "down", "down", "down"] as const) {
          at.press(key);
          texts.push(at.field.text);
        }
        assert.deepEqual(texts, ["newest", "middle", "oldest", "middle", "newest", "draft"]);
        assert.equal(browseOf(at.model()), undefined);
      });

      it("keeps the oldest message and moves the caret to the start for ↑ past it, and the same model", () => {
        const at = person(gap, { text: "", caret: 0 });
        for (const key of ["up", "up", "up"] as const) at.press(key);
        const before = at.model();
        const commands = at.press("up");
        assert.deepEqual(commands, [{ type: "composer.placeCaret", caret: 0 }]);
        assert.equal(at.field.text, "oldest");
        assert.equal(at.model().browsing.get(T1)?.index, before.browsing.get(T1)?.index);
      });

      it("moves the caret and brings nothing back for ↑ with no sent message", () => {
        const at = person(gap, { text: "", caret: 0 }, []);
        assert.deepEqual(at.press("up"), [{ type: "composer.placeCaret", caret: 0 }]);
        assert.equal(at.field.text, "");
        assert.equal(browseOf(at.model()), undefined);
      });

      it("moves the caret to the end of the text for ↓ with no browsing, and changes no text", () => {
        const at = person(gap, { text: "typed", caret: 2 });
        assert.deepEqual(at.press("down"), [{ type: "composer.placeCaret", caret: 5 }]);
        assert.equal(at.field.text, "typed");
      });

      it("moves through a message of several lines a line at a time, and goes on to the newer message past its last line", () => {
        const at = person(gap, { text: "", caret: 0 }, ["one\ntwo", "older"]);
        at.press("up");
        assert.equal(at.field.text, "one\ntwo");
        assert.equal(at.field.caret, 3);
        at.press("down");
        assert.equal(at.field.text, "one\ntwo");
        assert.equal(at.field.caret, 7);
        at.press("up");
        assert.equal(at.field.caret, 3);
        at.press("down");
        at.press("down");
        assert.equal(at.field.text, "");
      });
    });
  }
});

describe("an arrow's command", () => {
  it("asks for the message in the field, as it was when pressed, and keeps the browsing for the terminal in the model", () => {
    const { model, commands } = run(initialComposer, arrow("up", ""));
    assert.deepEqual(commands, [
      { type: "composer.recall", terminal: T1, from: "", text: "newest", caret: 6, before: undefined },
    ]);
    assert.deepEqual(browseOf(model), { index: 0, saved: "", shown: "newest" });
  });

  it("carries the browsing it replaces, so that a recall that did not land can give it back", () => {
    const first = run(initialComposer, arrow("up", "")).model;
    const { commands } = run(first, arrow("up", "newest"));
    assert.deepEqual(commands, [
      {
        type: "composer.recall",
        terminal: T1,
        from: "newest",
        text: "middle",
        caret: 6,
        before: { index: 0, saved: "", shown: "newest" },
      },
    ]);
  });

  it("keeps the draft from before the first ↑ through every message after it", () => {
    const model = run(initialComposer, arrow("up", "draft", { selection: { start: 0, end: 0 } })).model;
    assert.equal(browseOf(model)?.saved, "draft");
    const older = run(model, arrow("up", "newest", { selection: { start: 6, end: 6 } })).model;
    assert.deepEqual(browseOf(older), { index: 1, saved: "draft", shown: "middle" });
  });

  it("takes the caret of the selection's start for ↑ and its end for ↓", () => {
    const text = "line one\nline two";
    const selection = { start: 2, end: 12 };
    const up = run(initialComposer, arrow("up", text, { selection }));
    assert.equal(up.commands[0]?.type, "composer.recall");
    const down = run(initialComposer, arrow("down", text, { selection }));
    assert.deepEqual(down.commands, [{ type: "composer.placeCaret", caret: text.length }]);
  });

  it("goes back to the draft with no browsing left, once ↓ passes the newest message", () => {
    const browsing = run(initialComposer, arrow("up", "draft", { selection: { start: 0, end: 0 } })).model;
    const { model, commands } = run(browsing, arrow("down", "newest"));
    assert.deepEqual(commands, [
      {
        type: "composer.recall",
        terminal: T1,
        from: "newest",
        text: "draft",
        caret: 5,
        before: { index: 0, saved: "draft", shown: "newest" },
      },
    ]);
    assert.equal(model.browsing.has(T1), false);
  });

  it("goes on only over the text the arrows put in the field: a browsing over other text is no browsing", () => {
    const browsing = run(initialComposer, arrow("up", "")).model;
    const { model, commands } = run(browsing, arrow("up", "typed", { selection: { start: 0, end: 0 } }));
    assert.deepEqual(browseOf(model), { index: 0, saved: "typed", shown: "newest" });
    assert.equal(commands[0]?.type, "composer.recall");
  });

  it("changes nothing, and asks for nothing, while the card acts for no terminal", () => {
    const { model, commands } = run(initialComposer, arrow("up", "", { terminal: undefined }));
    assert.equal(model, initialComposer);
    assert.deepEqual(commands, []);
  });

  it("keeps each terminal's browsing apart, so another terminal's press leaves this one's as it was", () => {
    const first = run(initialComposer, arrow("up", "")).model;
    const second = run(first, arrow("up", "", { terminal: T2, sent: ["other"] })).model;
    assert.deepEqual(browseOf(second, T1), browseOf(first, T1));
    assert.deepEqual(browseOf(second, T2), { index: 0, saved: "", shown: "other" });
  });

  it("moves only the caret for a press that changes no text, so that the model is the same one", () => {
    const first = run(initialComposer, arrow("up", "")).model;
    const caret = run(first, arrow("up", "newest", { selection: { start: 6, end: 6 }, sent: ["newest"] }));
    assert.equal(caret.model, first);
    assert.deepEqual(caret.commands, [{ type: "composer.placeCaret", caret: 0 }]);
  });
});

describe("an edit of the field", () => {
  /** An edit heard by the field that holds the draft of the terminal, or of none for `null`. */
  const change = (text: string, terminal: string | null = T1): ComposerMsg => ({
    type: "fieldChanged",
    terminal: terminal ?? undefined,
    text,
    menu: seen(text),
  });
  const browsing = (): ComposerModel => run(initialComposer, arrow("up", "")).model;

  for (const gap of ["in the same tick", "after a draw", "after the answer"] as const) {
    it(`ends the browsing when the text is no longer the message that was brought back, ${gap}`, () => {
      const first = browsing();
      const settled = settle(first, gap, {
        type: "historyRecalled",
        terminal: T1,
        landed: true,
        before: undefined,
        seen: seen("newest"),
      });
      const { model } = run(settled, change("newest!"));
      assert.equal(model.browsing.has(T1), false);
    });
  }

  it("keeps the browsing for a change that leaves the text as the message", () => {
    const first = browsing();
    assert.deepEqual(browseOf(run(first, change("newest")).model), browseOf(first));
  });

  it("does not take the browsing up again when the same text is typed back", () => {
    const { model } = run(browsing(), change("newest!"), change("newest"));
    assert.equal(model.browsing.has(T1), false);
  });

  it("leaves another terminal's browsing alone, and a field that holds no terminal's", () => {
    const first = browsing();
    assert.deepEqual(browseOf(run(first, change("typed", T2)).model), browseOf(first));
    const holdingNone = run(first, change("typed", null)).model;
    assert.deepEqual(browseOf(holdingNone), browseOf(first));
  });

  it("is a new model for each edit, whatever it did to the browsing, so that each one is drawn", () => {
    const first = browsing();
    assert.notEqual(run(first, change("newest")).model, first);
    assert.notEqual(run(initialComposer, change("h")).model, initialComposer);
  });
});

describe("the quiet rule", () => {
  /** The composer with the commands of the terminal read for the draft "/" and answered. */
  function listed(model: ComposerModel): ComposerModel {
    const first = run(model, follow("/"));
    const ticket = first.commands.flatMap((command): ReadTicket[] =>
      command.type === "composer.readList" ? [command.ticket] : [],
    )[0];
    assert.ok(ticket !== undefined, "the follow asked for no read");
    return run(first.model, {
      type: "menuAnswered",
      ticket,
      answer: { kind: "commands", commands: [{ name: "compact", description: "" }] },
      now: NOW,
    }).model;
  }

  const recalled = (): ComposerModel => run(listed(initialComposer), arrow("up", "", { sent: ["/compact now"] })).model;

  for (const gap of GAPS) {
    it(`opens no menu for the message brought back while the field shows it unchanged, wherever the caret is, ${gap}`, () => {
      const first = recalled();
      const settled = settle(first, gap, {
        type: "historyRecalled",
        terminal: T1,
        landed: true,
        before: undefined,
        seen: seen("/compact now"),
      });
      const { model } = run(settled, follow("/compact now", { caret: 4 }));
      assert.deepEqual(menuView(model.menu), { kind: "closed" });
    });
  }

  it("opens the menu once the person edits the message, the same text with the caret in its slash word", () => {
    const edited = run(recalled(), { type: "fieldChanged", terminal: T1, text: "/comp", menu: seen("/comp") }).model;
    assert.equal(menuView(edited.menu).kind, "rows");
  });

  it("is the rule of the terminal the menu follows: another terminal's recalled message does not keep it closed", () => {
    const other = run(listed(initialComposer), arrow("up", "", { terminal: T2, sent: ["/c"] })).model;
    const { model } = run(other, follow("/c"));
    assert.equal(menuView(model.menu).kind, "rows");
  });

  it("opens the menu for the same text when nothing was brought back", () => {
    const { model } = run(listed(initialComposer), follow("/c"));
    assert.equal(menuView(model.menu).kind, "rows");
  });
});

describe("each key of the list in the empty field", () => {
  const listKeys: ListKey[] = ["up", "down", "enter", "escape"];

  it("brings back the newest sent message for ↑ while none is highlighted and one was sent", () => {
    const { commands } = run(initialComposer, listKey("up", undefined));
    assert.deepEqual(commands, [
      { type: "composer.recall", terminal: T1, from: "", text: "newest", caret: 6, before: undefined },
    ]);
  });

  it("gives ↑ to the list while none is highlighted and nothing was sent", () => {
    const { model, commands } = run(initialComposer, listKey("up", undefined, "", { sent: [] }));
    assert.equal(model, initialComposer);
    assert.deepEqual(commands, [{ type: "composer.listKey", key: "up" }]);
  });

  it("gives ↓ to the list as ↑ while none is highlighted, which enters the list at its last entry", () => {
    for (const sent of [SENT, []])
      assert.deepEqual(run(initialComposer, listKey("down", undefined, "", { sent })).commands, [
        { type: "composer.listKey", key: "up" },
      ]);
  });

  it("gives Enter and Esc to the list while none is highlighted, Enter being the one the menu sends", () => {
    for (const key of ["enter", "escape"] as const)
      assert.deepEqual(run(initialComposer, listKey(key, undefined)).commands, [{ type: "composer.listKey", key }]);
  });

  it("gives every key to the list while an entry is highlighted, ↑ too though a message was sent", () => {
    for (const key of listKeys) {
      const { model, commands } = run(initialComposer, listKey(key, "toolu_agent_1"));
      assert.equal(model, initialComposer, key);
      assert.deepEqual(commands, [{ type: "composer.listKey", key }], key);
    }
  });

  it("asks for the list's key and not for a recall at each gap after a recall's answer", () => {
    for (const gap of GAPS) {
      const first = run(initialComposer, listKey("up", undefined)).model;
      const settled = settle(first, gap, {
        type: "historyRecalled",
        terminal: T1,
        landed: true,
        before: undefined,
        seen: seen("newest"),
      });
      assert.deepEqual(run(settled, listKey("down", "toolu_agent_1", "newest")).commands, [
        { type: "composer.listKey", key: "down" },
      ]);
    }
  });
});

describe("the answer of a recall or of a caret's place", () => {
  it("keeps the browsing the press set when the message landed, and follows what the field holds now", () => {
    const first = run(initialComposer, arrow("up", ""));
    const done = run(first.model, {
      type: "historyRecalled",
      terminal: T1,
      landed: true,
      before: undefined,
      seen: seen("newest"),
    });
    assert.deepEqual(browseOf(done.model), { index: 0, saved: "", shown: "newest" });
    assert.equal(done.model.changes, first.model.changes + 1);
  });

  it("gives back the browsing it replaced when the message did not land, and has the card drawn", () => {
    const start = run(initialComposer, arrow("up", ""));
    const second = run(start.model, arrow("up", "newest"));
    const [recalled] = second.commands;
    assert.equal(recalled?.type, "composer.recall");
    const failed = run(second.model, {
      type: "historyRecalled",
      terminal: T1,
      landed: false,
      before: recalled?.type === "composer.recall" ? recalled.before : undefined,
      seen: seen("newest"),
    });
    assert.deepEqual(browseOf(failed.model), { index: 0, saved: "", shown: "newest" });
    assert.equal(failed.model.changes, second.model.changes + 1);
  });

  it("leaves no browsing for a first recall that did not land", () => {
    const start = run(initialComposer, arrow("up", ""));
    const failed = run(start.model, {
      type: "historyRecalled",
      terminal: T1,
      landed: false,
      before: undefined,
      seen: seen(""),
    });
    assert.equal(failed.model.browsing.has(T1), false);
  });

  it("follows what the field holds after a caret was placed, and has the card drawn", () => {
    const { model, commands } = run(initialComposer, { type: "historyPlaced", seen: seen("typed", { caret: 2 }) });
    assert.equal(model.changes, initialComposer.changes + 1);
    assert.deepEqual(
      commands.filter((command) => command.type === "composer.readList"),
      [{ type: "composer.readList", ticket: { kind: "command", terminal: T1, token: 1 } }],
    );
  });

  it("asks for a read of the lists for the terminal the answer's reading shows, as any follow does", () => {
    const { commands } = run(initialComposer, {
      type: "historyRecalled",
      terminal: T1,
      landed: true,
      before: undefined,
      seen: seen("/c"),
    });
    assert.deepEqual(
      commands.map((command) => command.type),
      ["composer.readList"],
    );
  });
});

describe("every input of the history's messages", () => {
  const deepFreeze = <T>(value: T): T => {
    if (typeof value === "object" && value !== null) {
      Object.freeze(value);
      const parts = value instanceof Map ? [...value.keys(), ...value.values()] : Object.values(value);
      for (const part of parts) deepFreeze(part);
    }
    return value;
  };

  it("is left unchanged by each message", () => {
    const start = run(initialComposer, arrow("up", "")).model;
    const msgs: ComposerMsg[] = [
      arrow("up", "newest"),
      arrow("down", "newest"),
      arrow("up", "", { terminal: undefined }),
      listKey("up", undefined),
      listKey("down", "toolu_agent_1"),
      { type: "fieldChanged", terminal: T1, text: "newest!", menu: seen("newest!") },
      { type: "historyRecalled", terminal: T1, landed: false, before: undefined, seen: seen("") },
      { type: "historyRecalled", terminal: T1, landed: true, before: undefined, seen: seen("newest") },
      { type: "historyPlaced", seen: seen("newest", { caret: 0 }) },
    ];
    for (const msg of msgs) {
      const before = structuredClone(start);
      const frozen = deepFreeze(structuredClone(start));
      updateComposer(frozen, deepFreeze(structuredClone(msg)), parent);
      assert.deepEqual(frozen, before, msg.type);
    }
  });

  it("reads no clock: the time of a follow is the one the message carries", () => {
    mock.method(Date, "now", () => assert.fail("update read the clock"));
    const msgs: ComposerMsg[] = [
      arrow("up", ""),
      listKey("down", undefined),
      { type: "historyRecalled", terminal: T1, landed: true, before: undefined, seen: seen("newest") },
      { type: "historyPlaced", seen: seen("newest") },
      { type: "fieldChanged", terminal: T1, text: "x", menu: seen("x") },
    ];
    run(initialComposer, ...msgs);
  });
});
