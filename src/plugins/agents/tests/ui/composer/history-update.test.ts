// The sent messages' arrows and the split of the list's keys inside the composer's `update`, as a table of messages and of the
// outcomes of their commands: neither the kit nor Herdr is imported. Each row is checked in the same tick as the press before
// it, after a draw that changes nothing, and after the answer of the command the press asked for, which a small stand-in
// for the field acts on as the field does.
import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { SessionState } from "#chat-view/session.ts";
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
  type ListCommand,
  type MenuCommand,
  type MenuSeen,
} from "#ui/composer/model.ts";
import { updateComposer } from "#ui/composer/update.ts";

const parent: SessionState = { kind: "no-conversation" };
const NOW = 1_000_000;
const T1 = "t1";
const T2 = "t2";
const SENT = ["newest", "middle", "oldest"];

type Any = ComposerCommand | FieldCommand | MenuCommand | HistoryCommand | ListCommand;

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

const ENTRIES = ["main", "toolu_agent_1"];

/** One of the list's keys pressed in the field, over a list of the main agent and one sub-agent unless said otherwise. */
const listKey = (
  key: "up" | "down" | "enter",
  text = "",
  over: Partial<HistoryReading> & { entries?: readonly string[] } = {},
): ComposerMsg => {
  const { entries = ENTRIES, ...held } = over;
  return { type: "listKey", key, entries, menu: seen(text), ...reading(text, held) };
};

/** One of the list's keys pressed in the sub-agent's view that takes the list's keys where no field is drawn. */
const paneKey = (key: "up" | "down" | "enter", entries: readonly string[] = ENTRIES): ComposerMsg => ({
  type: "paneListKey",
  key,
  entries,
});

/** The composer with the list's entry highlighted, as a press of the list's keys leaves it. */
const highlighting = (entry: string = "toolu_agent_1", entries: readonly string[] = ENTRIES): ComposerModel => {
  let model = initialComposer;
  for (let press = 0; press < entries.length && model.highlighted !== entry; press += 1)
    model = run(model, paneKey("up", entries)).model;
  assert.equal(model.highlighted, entry);
  return model;
};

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
        text: command.text,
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
        text: "newest",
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
        text: "/compact now",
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
  it("brings back the newest sent message for ↑ while none is highlighted and one was sent", () => {
    const { model, commands } = run(initialComposer, listKey("up"));
    assert.deepEqual(commands, [
      { type: "composer.recall", terminal: T1, from: "", text: "newest", caret: 6, before: undefined },
    ]);
    assert.equal(model.highlighted, undefined);
  });

  it("highlights the list's last entry for ↑ while none is highlighted and nothing was sent", () => {
    const { model, commands } = run(initialComposer, listKey("up", "", { sent: [] }));
    assert.equal(model.highlighted, "toolu_agent_1");
    assert.deepEqual(commands, []);
  });

  it("highlights the list's last entry for ↓ while none is highlighted, whether or not a message was sent", () => {
    for (const sent of [SENT, []]) {
      const { model, commands } = run(initialComposer, listKey("down", "", { sent }));
      assert.equal(model.highlighted, "toolu_agent_1");
      assert.deepEqual(commands, []);
    }
  });

  it("leaves Enter to the field while none is highlighted, as the field's own Enter, with the text it held", () => {
    const { model, commands } = run(initialComposer, listKey("enter"));
    assert.equal(model.highlighted, undefined);
    assert.deepEqual(
      commands.filter((command) => command.type !== "composer.readList"),
      [{ type: "composer.enterKey", terminal: "t1", text: "" }],
    );
  });

  it("moves the highlight for ↑ and ↓ while an entry is highlighted, ↑ too though a message was sent", () => {
    const last = highlighting();
    const up = run(last, listKey("up"));
    assert.equal(up.model.highlighted, "main");
    assert.deepEqual(up.commands, []);
    const down = run(up.model, listKey("down"));
    assert.equal(down.model.highlighted, "toolu_agent_1");
  });

  it("keeps the last entry highlighted, and the same model, for ↓ at the list's end", () => {
    const last = highlighting();
    const { model, commands } = run(last, listKey("down"));
    assert.equal(model, last);
    assert.deepEqual(commands, []);
  });

  it("opens the highlighted entry for Enter, clears the highlight and sends nothing", () => {
    const { model, commands } = run(highlighting(), listKey("enter"));
    assert.equal(model.highlighted, undefined);
    assert.deepEqual(commands, [{ type: "composer.openEntry", key: "toolu_agent_1" }]);
  });

  it("opens the main agent for Enter on the first entry", () => {
    const { commands } = run(highlighting("main"), listKey("enter"));
    assert.deepEqual(commands, [{ type: "composer.openEntry", key: "main" }]);
  });

  it("highlights the list's last entry for ↓ and not a recall, at each gap after a recall's answer", () => {
    for (const gap of GAPS) {
      const first = run(initialComposer, listKey("up")).model;
      const settled = settle(first, gap, {
        type: "historyRecalled",
        terminal: T1,
        landed: true,
        before: undefined,
        text: "newest",
        seen: seen("newest"),
      });
      const { model, commands } = run(settled, listKey("down", "newest"));
      assert.equal(model.highlighted, "toolu_agent_1", gap);
      assert.deepEqual(commands, [], gap);
    }
  });
});

describe("the highlight the list's keys leave in the model", () => {
  const AGENTS = ["main", "toolu_agent_1", "toolu_agent_2"];

  it("stays on the same entry while the list grows or loses another one, since it is kept by the entry's key", () => {
    const model = highlighting("toolu_agent_2", AGENTS);
    const grown = run(model, listKey("up", "", { entries: [...AGENTS, "toolu_agent_3"] }));
    assert.equal(grown.model.highlighted, "toolu_agent_1");
    const shrunk = run(model, listKey("up", "", { entries: ["main", "toolu_agent_2"] }));
    assert.equal(shrunk.model.highlighted, "main");
  });

  it("is dropped when its entry left the list: the key is taken as none, so ↑ brings back a message", () => {
    const model = highlighting("toolu_agent_2", AGENTS);
    const { commands } = run(model, listKey("up", "", { entries: ["main", "toolu_agent_1"] }));
    assert.deepEqual(commands, [
      { type: "composer.recall", terminal: T1, from: "", text: "newest", caret: 6, before: undefined },
    ]);
  });

  it("is dropped when its entry left the list: ↓ highlights the last entry that remains", () => {
    const model = highlighting("toolu_agent_2", AGENTS);
    const { model: after } = run(model, listKey("down", "", { entries: ["main", "toolu_agent_1"] }));
    assert.equal(after.highlighted, "toolu_agent_1");
  });

  it("is cleared by a recall that an arrow of the field asks for", () => {
    const { model, commands } = run(highlighting(), arrow("up", ""));
    assert.equal(commands[0]?.type, "composer.recall");
    assert.equal(model.highlighted, undefined);
  });

  it("is cleared by a text typed in the field and kept for an empty one", () => {
    const typed = run(highlighting(), { type: "fieldChanged", terminal: T1, text: "x", menu: seen("x") });
    assert.equal(typed.model.highlighted, undefined);
    const emptied = run(highlighting(), { type: "fieldChanged", terminal: T1, text: "", menu: seen("") });
    assert.equal(emptied.model.highlighted, "toolu_agent_1");
  });

  it("is cleared by a text typed in a field that holds no terminal's draft too", () => {
    const { model } = run(highlighting(), { type: "fieldChanged", terminal: undefined, text: "x", menu: seen("x") });
    assert.equal(model.highlighted, undefined);
  });

  it("is moved by ↓ then ↑ pressed before the chat draws, the second finding the highlight the first left", () => {
    const { model, commands } = run(initialComposer, listKey("down"), listKey("up"));
    assert.equal(model.highlighted, "main");
    assert.deepEqual(commands, []);
  });

  it("is opened by ↓ then Enter pressed before the chat draws", () => {
    const { commands } = run(initialComposer, listKey("down"), listKey("enter"));
    assert.deepEqual(commands, [{ type: "composer.openEntry", key: "toolu_agent_1" }]);
  });

  it("is moved by the keys of the view that draws no field, and opened by its Enter, which leaves nothing to a field", () => {
    const up = run(initialComposer, paneKey("up"));
    assert.equal(up.model.highlighted, "toolu_agent_1");
    assert.deepEqual(up.commands, []);
    assert.deepEqual(run(up.model, paneKey("enter")).commands, [{ type: "composer.openEntry", key: "toolu_agent_1" }]);
    assert.deepEqual(run(initialComposer, paneKey("enter")).commands, []);
    assert.equal(run(initialComposer, paneKey("down")).model, initialComposer);
  });
});

describe("two arrows pressed before the first recall landed", () => {
  /** The stand-in field a press of the first recall has not written yet, as the second press reads it. */
  const STALE = "";

  const first = (): { model: ComposerModel; commands: readonly Any[] } => run(initialComposer, arrow("up", STALE));

  /** The second press, as the field's text is read at each moment after the first. */
  const AFTER: readonly { name: string; between: (model: ComposerModel) => ComposerModel; reads: string }[] = [
    { name: "in the same tick", between: (model) => model, reads: STALE },
    { name: "after a draw that changes nothing", between: (model) => run(model, drawn).model, reads: STALE },
    {
      name: "after the field took the message and the recall answered",
      between: (model) =>
        run(model, {
          type: "historyRecalled",
          terminal: T1,
          landed: true,
          before: undefined,
          text: "newest",
          seen: seen("newest"),
        }).model,
      reads: "newest",
    },
  ];

  for (const { name, between, reads } of AFTER) {
    it(`goes two messages older for ↑ and ↑, the second ${name}`, () => {
      const second = run(between(first().model), arrow("up", reads));
      assert.deepEqual(second.commands, [
        {
          type: "composer.recall",
          terminal: T1,
          from: "newest",
          text: "middle",
          caret: 6,
          before: { index: 0, saved: "", shown: "newest" },
        },
      ]);
      assert.deepEqual(browseOf(second.model), { index: 1, saved: "", shown: "middle" });
    });
  }

  it("goes three messages older for three ↑ before any recall landed, from the same stale text", () => {
    const { model, commands } = run(initialComposer, arrow("up", ""), arrow("up", ""), arrow("up", ""));
    assert.equal(commands[0]?.type, "composer.recall");
    assert.deepEqual(commands, [
      {
        type: "composer.recall",
        terminal: T1,
        from: "middle",
        text: "oldest",
        caret: 6,
        before: { index: 1, saved: "", shown: "middle" },
      },
    ]);
    assert.deepEqual(browseOf(model), { index: 2, saved: "", shown: "oldest" });
  });

  it("gives back the draft for ↑ and then ↓ before the first recall landed", () => {
    const { model, commands } = run(initialComposer, arrow("up", "draft"), arrow("down", "draft"));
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

  it("moves the caret in the message the first recall will show, for a second ↑ on a message of several lines", () => {
    const sent = ["one\ntwo"];
    const { model, commands } = run(
      initialComposer,
      arrow("up", "", { sent }),
      arrow("up", "", { sent, selection: { start: 0, end: 0 } }),
    );
    assert.deepEqual(commands, [{ type: "composer.placeCaret", caret: 0 }]);
    assert.deepEqual(browseOf(model), { index: 0, saved: "", shown: "one\ntwo" });
  });

  it("moves the caret on from where the press before it left it, while the first recall is in flight", () => {
    const sent = ["one\ntwo", "older"];
    const moved = run(initialComposer, arrow("up", "", { sent }), arrow("down", "", { sent }));
    assert.deepEqual(moved.commands, [{ type: "composer.placeCaret", caret: 7 }]);
    const { commands, model } = run(
      initialComposer,
      arrow("up", "", { sent }),
      arrow("down", "", { sent }),
      arrow("up", "", { sent }),
    );
    assert.deepEqual(commands, [{ type: "composer.placeCaret", caret: 3 }]);
    assert.deepEqual(browseOf(model), { index: 0, saved: "", shown: "one\ntwo" });
  });

  it("takes the draft a recall started from as the text the person left, after an edit to another text and back", () => {
    const { commands, model } = run(
      initialComposer,
      arrow("up", ""),
      { type: "fieldChanged", terminal: T1, text: "x", menu: seen("x") },
      { type: "fieldChanged", terminal: T1, text: "", menu: seen("") },
      arrow("up", ""),
    );
    assert.deepEqual(commands, [
      { type: "composer.recall", terminal: T1, from: "", text: "newest", caret: 6, before: undefined },
    ]);
    assert.deepEqual(browseOf(model), { index: 0, saved: "", shown: "newest" });
  });

  it("asks for the second recall from the text the first one writes, so that the two land one after the other", () => {
    const fieldAfterFirst = "newest";
    const [, one] = updateComposer(initialComposer, arrow("up", STALE), parent);
    const [, two] = updateComposer(run(initialComposer, arrow("up", STALE)).model, arrow("up", STALE), parent);
    const written = one[0]?.type === "composer.recall" ? one[0].text : undefined;
    assert.equal(written, fieldAfterFirst);
    assert.equal(two[0]?.type === "composer.recall" ? two[0].from : undefined, written);
  });

  it("goes two messages older for ↑ from the list's key too, with nothing highlighted", () => {
    const { commands } = run(initialComposer, listKey("up"), listKey("up"));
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

  it("keeps each terminal's recalls apart: another terminal's first ↑ reads the text it read", () => {
    const { commands } = run(initialComposer, arrow("up", ""), arrow("up", "", { terminal: T2, sent: ["other"] }));
    assert.deepEqual(commands, [
      { type: "composer.recall", terminal: T2, from: "", text: "other", caret: 5, before: undefined },
    ]);
  });

  it("goes on from the text the person typed, when an edit came between the two presses, and ends the browsing", () => {
    const edited = run(first().model, { type: "fieldChanged", terminal: T1, text: "typed", menu: seen("typed") });
    assert.equal(edited.model.browsing.has(T1), false);
    const { commands, model } = run(edited.model, arrow("up", "typed", { selection: { start: 0, end: 0 } }));
    assert.deepEqual(commands, [
      { type: "composer.recall", terminal: T1, from: "typed", text: "newest", caret: 6, before: undefined },
    ]);
    assert.deepEqual(browseOf(model), { index: 0, saved: "typed", shown: "newest" });
  });

  it("keeps the browsing for the field's own changes that the two recalls make, in the order they come", () => {
    const both = run(initialComposer, arrow("up", ""), arrow("up", ""));
    const echoOfFirst = run(both.model, { type: "fieldChanged", terminal: T1, text: "newest", menu: seen("newest") });
    assert.deepEqual(browseOf(echoOfFirst.model), { index: 1, saved: "", shown: "middle" });
    const echoOfSecond = run(echoOfFirst.model, {
      type: "fieldChanged",
      terminal: T1,
      text: "middle",
      menu: seen("middle"),
    });
    assert.deepEqual(browseOf(echoOfSecond.model), { index: 1, saved: "", shown: "middle" });
  });

  it("ends the browsing for an edit after the two recalls landed, as for any edit", () => {
    const both = run(initialComposer, arrow("up", ""), arrow("up", ""));
    const echoed = run(
      both.model,
      { type: "fieldChanged", terminal: T1, text: "newest", menu: seen("newest") },
      { type: "fieldChanged", terminal: T1, text: "middle", menu: seen("middle") },
      { type: "fieldChanged", terminal: T1, text: "middle!", menu: seen("middle!") },
    );
    assert.equal(echoed.model.browsing.has(T1), false);
  });

  it("reads a press after the two answers from the text it finds, with no recall left in flight", () => {
    const both = run(initialComposer, arrow("up", ""), arrow("up", ""));
    const answers = run(
      both.model,
      {
        type: "historyRecalled",
        terminal: T1,
        landed: true,
        before: undefined,
        text: "newest",
        seen: seen("middle"),
      },
      {
        type: "historyRecalled",
        terminal: T1,
        landed: true,
        before: { index: 0, saved: "", shown: "newest" },
        text: "middle",
        seen: seen("middle"),
      },
    );
    assert.equal(answers.model.recalling.has(T1), false);
    const next = run(answers.model, arrow("up", "middle"));
    assert.deepEqual(next.commands, [
      {
        type: "composer.recall",
        terminal: T1,
        from: "middle",
        text: "oldest",
        caret: 6,
        before: { index: 1, saved: "", shown: "middle" },
      },
    ]);
  });

  it("gives back the browsing the first press replaced, with no recall left in flight, when it did not land", () => {
    const one = first();
    const failed = run(one.model, {
      type: "historyRecalled",
      terminal: T1,
      landed: false,
      before: undefined,
      text: "newest",
      seen: seen(""),
    });
    assert.equal(failed.model.browsing.has(T1), false);
    assert.equal(failed.model.recalling.has(T1), false);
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
      text: "newest",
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
      text: "middle",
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
      text: "newest",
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
      text: "/c",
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
      listKey("up"),
      listKey("enter"),
      paneKey("up"),
      { type: "fieldChanged", terminal: T1, text: "newest!", menu: seen("newest!") },
      { type: "historyRecalled", terminal: T1, landed: false, before: undefined, text: "newest", seen: seen("") },
      { type: "historyRecalled", terminal: T1, landed: true, before: undefined, text: "newest", seen: seen("newest") },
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
      listKey("down"),
      paneKey("enter"),
      { type: "historyRecalled", terminal: T1, landed: true, before: undefined, text: "newest", seen: seen("newest") },
      { type: "historyPlaced", seen: seen("newest") },
      { type: "fieldChanged", terminal: T1, text: "x", menu: seen("x") },
    ];
    run(initialComposer, ...msgs);
  });
});
