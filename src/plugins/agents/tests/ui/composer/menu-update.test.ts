// The completion menu inside the composer's `update` as a table of messages and of the outcomes of its commands: neither the
// kit nor Herdr is imported. Each row is checked in the update that takes the message, after a draw that changes nothing
// (the store's change that every draw of the card follows), and after the answer of the command it asked for.
import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { CommandsAnswer, FilesAnswer } from "@herdr-ade/agent-port";
import type { SessionState } from "#chat-view/session.ts";
import { menuView, type MenuView, type ReadTicket } from "#ui/composer/menu.ts";
import {
  initialComposer,
  type ComposerCommand,
  type ComposerModel,
  type ComposerMsg,
  type FieldCommand,
  type HistoryCommand,
  type ListCommand,
  type MenuCommand,
  type MenuSeen,
} from "#ui/composer/model.ts";
import { updateComposer } from "#ui/composer/update.ts";
import { ESC_SAME_PRESS_MS } from "#ui/composer/escape-key.ts";
import { initialModel } from "#ui/conversation/model.ts";
import { update } from "#ui/conversation/update.ts";

const parent: SessionState = { kind: "no-conversation" };
const NOW = 1_000_000;
const T1 = "t1";
const T2 = "t2";

type Any = ComposerCommand | FieldCommand | MenuCommand | HistoryCommand | ListCommand;

/** What the composer's part of the program is told the field holds: the shown terminal, its text and caret, and the time. */
const seen = (draft: string, over: Partial<MenuSeen> = {}): MenuSeen => ({
  terminal: T1,
  draft,
  caret: draft.length,
  now: NOW,
  ...over,
});

const commandsAnswer = (...names: string[]): Extract<CommandsAnswer, { kind: "commands" }> => ({
  kind: "commands",
  commands: names.map((name) => ({ name, description: `Does ${name}` })),
});
const filesAnswer = (...paths: string[]): FilesAnswer => ({ kind: "files", paths, cut: false });

/** The composer after the messages, one after the other, and the commands the last one asked for. */
function run(first: ComposerModel, ...msgs: ComposerMsg[]): { model: ComposerModel; commands: readonly Any[] } {
  let model = first;
  let commands: readonly Any[] = [];
  for (const msg of msgs) [model, commands] = updateComposer(model, msg, parent);
  return { model, commands };
}

const follow = (draft: string, over: Partial<MenuSeen> = {}): ComposerMsg => ({
  type: "menuFollow",
  seen: seen(draft, over),
});

const readsOf = (commands: readonly Any[]): ReadTicket[] =>
  commands.flatMap((command) => (command.type === "composer.readList" ? [command.ticket] : []));

const picksOf = (commands: readonly Any[]) => commands.filter((command) => command.type === "composer.pickRow");

const answered = (ticket: ReadTicket, answer: CommandsAnswer | FilesAnswer, now = NOW): ComposerMsg => ({
  type: "menuAnswered",
  ticket,
  answer,
  now,
});

/** A draw that follows no change of the menu: the store reports a change, which draws the card again. */
const drawn: ComposerMsg = { type: "changed" };

const viewOf = (model: ComposerModel): MenuView => menuView(model.menu);

const rowNames = (model: ComposerModel): string[] => {
  const view = viewOf(model);
  assert.equal(view.kind, "rows");
  return view.kind === "rows" ? view.rows.map((row) => (row.kind === "command" ? row.name : row.path)) : [];
};

/** The composer with the commands of the terminal read for the draft "/" and answered. */
function listed(...names: string[]): ComposerModel {
  const first = run(initialComposer, follow("/"));
  const [ticket] = readsOf(first.commands);
  assert.ok(ticket !== undefined, "the follow asked for no read");
  return run(first.model, answered(ticket, commandsAnswer(...names))).model;
}

afterEach(() => mock.restoreAll());

describe("the menu's follow", () => {
  it("opens the menu in the update that takes the field's reading, and asks for the list it opened for", () => {
    const { model, commands } = run(initialComposer, follow("/"));
    assert.notEqual(model, initialComposer);
    assert.deepEqual(viewOf(model), { kind: "message", text: "Reading the commands…" });
    assert.deepEqual(commands, [{ type: "composer.readList", ticket: { kind: "command", terminal: T1, token: 1 } }]);
  });

  it("keeps the same model, and asks for nothing, for a follow that changes nothing", () => {
    const first = run(initialComposer, follow("hello"));
    const again = updateComposer(first.model, follow("hello"), parent);
    assert.equal(again[0], first.model);
    assert.deepEqual(again[1], []);
  });

  it("keeps the same model for a follow of an open menu that reads the same draft and caret", () => {
    const open = listed("compact", "clear");
    const again = updateComposer(open, follow("/"), parent);
    assert.equal(again[0], open);
    assert.deepEqual(again[1], []);
  });

  it("is a new model for a follow that narrows the rows, and the same one for the follow after it", () => {
    const open = listed("compact", "clear", "review");
    const narrowed = run(open, follow("/co"));
    assert.notEqual(narrowed.model, open);
    assert.deepEqual(rowNames(narrowed.model), ["compact"]);
    assert.equal(run(narrowed.model, drawn, follow("/co")).model.menu, narrowed.model.menu);
    assert.equal(updateComposer(narrowed.model, follow("/co"), parent)[0], narrowed.model);
  });

  it("closes the menu when the draft has no trigger any more", () => {
    const closed = run(listed("compact"), follow("hello")).model;
    assert.deepEqual(viewOf(closed), { kind: "closed" });
  });

  it("reads the commands once for the terminal shown, with the menu closed", () => {
    const first = run(initialComposer, follow("hello"));
    assert.deepEqual(readsOf(first.commands), [{ kind: "command", terminal: T1, token: 1 }]);
    assert.deepEqual(readsOf(run(first.model, follow("hello")).commands), []);
  });

  it("reads no clock: the time of a follow is the one its message carries", () => {
    mock.method(Date, "now", () => assert.fail("update read the clock"));
    const first = run(initialComposer, follow("/", { now: NOW }));
    const [ticket] = readsOf(first.commands);
    assert.ok(ticket !== undefined);
    const done = run(first.model, answered(ticket, commandsAnswer("compact"), NOW));
    const later = run(
      done.model,
      follow("hello", { now: NOW + 11 * 60 * 1000 }),
      follow("/", { now: NOW + 11 * 60 * 1000 }),
    );
    assert.deepEqual(readsOf(later.commands), [{ kind: "command", terminal: T1, token: 2 }]);
  });

  it("closes the menu while no terminal is shown", () => {
    const left = run(listed("compact"), follow("/", { terminal: undefined })).model;
    assert.deepEqual(viewOf(left), { kind: "closed" });
  });
});

describe("a field edit and a submit", () => {
  it("carry the menu's reading: the edit follows the draft in the same update", () => {
    const { model, commands } = run(initialComposer, {
      type: "fieldChanged",
      terminal: T1,
      text: "/",
      menu: seen("/"),
    });
    assert.deepEqual(viewOf(model), { kind: "message", text: "Reading the commands…" });
    assert.deepEqual(readsOf(commands), [{ kind: "command", terminal: T1, token: 1 }]);
  });

  it("are a new model for each edit, so that each one is drawn", () => {
    const first = run(initialComposer, { type: "fieldChanged", terminal: T1, text: "h", menu: seen("h") }).model;
    const second = run(first, { type: "fieldChanged", terminal: T1, text: "he", menu: seen("he") }).model;
    assert.notEqual(second, first);
  });

  it("make Enter after fast typing pick from the rows of what is typed now, with no follow between", () => {
    const open = listed("compact", "clear", "review");
    const { commands } = run(open, { type: "fieldSubmitted", shift: false, text: "/co", menu: seen("/co") });
    assert.deepEqual(picksOf(commands), [
      { type: "composer.pickRow", terminal: T1, from: "/co", text: "/compact ", caret: 9 },
    ]);
    assert.deepEqual(
      commands.filter((command) => command.type === "composer.enterKey"),
      [],
    );
  });

  it("send what the field held when the menu has no row to pick", () => {
    const { commands } = run(initialComposer, {
      type: "fieldSubmitted",
      shift: false,
      text: "hello",
      menu: seen("hello"),
    });
    assert.deepEqual(
      commands.filter((command) => command.type !== "composer.readList"),
      [{ type: "composer.enterKey", text: "hello" }],
    );
  });

  it("ask for nothing for Enter with Shift held, which breaks the line, but still follow what the field holds", () => {
    const open = listed("compact");
    const { model, commands } = run(open, { type: "fieldSubmitted", shift: true, text: "/\n", menu: seen("/\n") });
    assert.deepEqual(commands, []);
    assert.deepEqual(viewOf(model), { kind: "closed" });
  });
});

describe("the menu's keys", () => {
  const press = (key: "down" | "tab" | "escape" | "enter", draft = "/"): ComposerMsg => ({
    type: "menuKey",
    key,
    text: draft,
    seen: seen(draft),
  });

  it("moves the highlight, which is a new model", () => {
    const open = listed("compact", "clear", "review");
    const moved = run(open, press("down"));
    assert.notEqual(moved.model, open);
    const view = viewOf(moved.model);
    assert.equal(view.kind === "rows" && view.highlighted, 1);
    assert.deepEqual(moved.commands, []);
  });

  it("closes the menu for Escape, and asks for no write to the field, so the draft stays", () => {
    const { model, commands } = run(listed("compact"), press("escape"));
    assert.deepEqual(viewOf(model), { kind: "closed" });
    assert.deepEqual(commands, []);
  });

  it("leaves a closed menu as it is for a key, and sends what Enter left", () => {
    const closed = run(initialComposer, follow("hello")).model;
    assert.equal(run(closed, press("down", "hello")).model, closed);
    assert.deepEqual(run(closed, press("enter", "hello")).commands, [{ type: "composer.enterKey", text: "hello" }]);
  });

  it("picks the highlighted row for Enter and for Tab, asking for the write once", () => {
    for (const key of ["enter", "tab"] as const) {
      const { model, commands } = run(listed("compact", "clear"), press(key));
      assert.deepEqual(picksOf(commands), [
        { type: "composer.pickRow", terminal: T1, from: "/", text: "/clear ", caret: 7 },
      ]);
      assert.deepEqual(viewOf(model), { kind: "closed" }, key);
    }
  });

  it("names one message for each entry of Enter: the field's submit and the menu's binding pick the same row", () => {
    const open = listed("compact", "clear");
    const submitted = run(open, { type: "fieldSubmitted", shift: false, text: "/", menu: seen("/") });
    const bound = run(open, press("enter"));
    assert.equal(picksOf(submitted.commands).length, 1);
    assert.deepEqual(picksOf(submitted.commands), picksOf(bound.commands));
  });

  it("sends, for Enter with no row, the text the press carried", () => {
    const open = listed("compact");
    const { commands } = run(open, { type: "menuKey", key: "enter", text: "/zzz", seen: seen("/zzz") });
    assert.deepEqual(commands, [{ type: "composer.enterKey", text: "/zzz" }]);
  });

  it("picks a row by where it is drawn for a click", () => {
    const open = listed("compact", "clear", "review");
    assert.deepEqual(rowNames(open), ["clear", "review", "compact"]);
    const { model, commands } = run(open, { type: "menuRow", index: 1 });
    assert.deepEqual(picksOf(commands), [
      { type: "composer.pickRow", terminal: T1, from: "/", text: "/review ", caret: 8 },
    ]);
    assert.deepEqual(viewOf(model), { kind: "closed" });
  });

  it("keeps the same model for a click where no row is drawn", () => {
    const open = listed("compact");
    assert.deepEqual(run(open, { type: "menuRow", index: 5 }), { model: open, commands: [] });
  });
});

/** The chat's own Esc on a working agent, whose last draw showed no menu. */
const escape = (over: Partial<Extract<ComposerMsg, { type: "escape" }>> = {}): ComposerMsg => ({
  type: "escape",
  at: NOW,
  terminal: T1,
  status: "working",
  menuOpen: false,
  fieldDrawn: true,
  entries: ["main"],
  subAgentShown: false,
  pinned: false,
  stopping: false,
  ...over,
});

/** The edit that leaves the text in the field, as the field tells it. */
const typed = (draft: string): ComposerMsg => ({
  type: "fieldChanged",
  terminal: T1,
  text: draft,
  menu: seen(draft),
});

const INTERRUPT = { type: "composer.interrupt", terminal: T1, status: "working" };

describe("the chat's own Esc after an edit the last draw does not show", () => {
  for (const status of ["working", "idle"] as const) {
    it(`closes the menu the edit opened and asks for nothing, the agent ${status}`, () => {
      const { model, commands } = run(listed("clear"), follow(""), typed("/"), escape({ status }));
      assert.deepEqual(viewOf(model), { kind: "closed" });
      assert.deepEqual(commands, []);
      assert.equal(viewOf(run(model, follow("/")).model).kind, "closed", "the next follow of the same text opened it");
    });
  }

  it("closes a menu that still reads its list, whose answer opens nothing", () => {
    const opened = run(initialComposer, typed("/"));
    const [ticket] = readsOf(opened.commands);
    assert.ok(ticket !== undefined);
    const { model, commands } = run(opened.model, escape(), answered(ticket, commandsAnswer("clear")));
    assert.deepEqual(viewOf(model), { kind: "closed" });
    assert.deepEqual(commands, []);
  });

  it("changes nothing when the same press comes again, and interrupts at the next one", () => {
    const { model } = run(listed("clear"), escape());
    const again = run(model, escape({ at: NOW + ESC_SAME_PRESS_MS - 1 }));
    assert.equal(again.model, model);
    assert.deepEqual(again.commands, []);
    assert.deepEqual(run(model, escape({ at: NOW + ESC_SAME_PRESS_MS })).commands, [INTERRUPT]);
  });

  for (const draft of ["", "hello", "and/or"]) {
    it(`interrupts at once with "${draft}" in the field, which opens no menu`, () => {
      const { model, commands } = run(listed("clear"), typed(draft), escape());
      assert.deepEqual(commands, [INTERRUPT]);
      assert.deepEqual(viewOf(model), { kind: "closed" });
    });
  }

  it("leaves the menu to its own key when the last draw showed it open", () => {
    const { model, commands } = run(listed("clear"), escape({ menuOpen: true }));
    assert.deepEqual(rowNames(model), ["clear"]);
    assert.deepEqual(commands, []);
  });

  for (const menuOpen of [true, false])
    it(`leaves the sub-agent shown in place of the card, whose open menu is not drawn, ${menuOpen ? "seen" : "unseen"} by the last draw`, () => {
      const { model, commands } = run(listed("clear"), escape({ menuOpen, fieldDrawn: false, subAgentShown: true }));
      assert.deepEqual(commands, [{ type: "composer.leaveSubAgent" }]);
      assert.deepEqual(rowNames(model), ["clear"], "the menu is there again with the card");
    });
});

describe("the chat's own Esc while the request card is drawn in place of the input card", () => {
  it("interrupts a working agent, whatever menu the input card left open", () => {
    const { model, commands } = run(listed("clear"), escape({ menuOpen: true, fieldDrawn: false }));
    assert.deepEqual(commands, [INTERRUPT]);
    assert.deepEqual(rowNames(model), ["clear"]);
  });
});

describe("the answer of a list read", () => {
  it("fills the rows of the open menu, whatever draws came between", () => {
    const first = run(initialComposer, follow("/c"));
    const [ticket] = readsOf(first.commands);
    assert.ok(ticket !== undefined);
    const waiting = run(first.model, drawn);
    assert.deepEqual(viewOf(waiting.model), { kind: "message", text: "Reading the commands…" });
    const done = run(waiting.model, answered(ticket, { ...commandsAnswer("compact", "clear"), email: "me@x.io" }));
    assert.deepEqual(rowNames(done.model), ["clear", "compact"]);
    assert.deepEqual(done.commands, []);
    assert.equal(done.model.menu.lists.get(T1)?.email, "me@x.io");
  });

  it("is dropped, with the same model, when a later ticket replaced the one it answers", () => {
    const first = run(initialComposer, follow("/"));
    const [old] = readsOf(first.commands);
    assert.ok(old !== undefined);
    const gone = run(first.model, { type: "menuRetain", terminals: [] }, follow("/", { terminal: undefined }));
    const later = run(gone.model, follow("/"));
    assert.deepEqual(readsOf(later.commands), [{ kind: "command", terminal: T1, token: 2 }]);
    const dropped = updateComposer(later.model, answered(old, commandsAnswer("stale")), parent);
    assert.equal(dropped[0], later.model);
    assert.deepEqual(viewOf(dropped[0]), { kind: "message", text: "Reading the commands…" });
  });

  it("is dropped when the terminal changed, and the read ends so that the next opening reads again", () => {
    const first = run(initialComposer, follow("/"));
    const [ticket] = readsOf(first.commands);
    assert.ok(ticket !== undefined);
    const other = run(first.model, follow("/", { terminal: T2 }));
    const done = run(other.model, answered(ticket, commandsAnswer("stale")));
    assert.deepEqual(viewOf(done.model), { kind: "message", text: "Reading the commands…" });
    assert.equal(done.model.menu.lists.get(T1)?.commands.answer, undefined);
    assert.equal(done.model.menu.lists.get(T1)?.commands.token, undefined);
    const back = run(done.model, follow("/", { terminal: T1 }));
    assert.deepEqual(readsOf(back.commands), [{ kind: "command", terminal: T1, token: 3 }]);
  });

  it("shows why a read failed, ends the read, and lets a later follow ask again", () => {
    const first = run(initialComposer, follow("/"));
    const [ticket] = readsOf(first.commands);
    assert.ok(ticket !== undefined);
    const failed = run(first.model, drawn, answered(ticket, { kind: "unknown", reason: "no such folder" }));
    assert.deepEqual(viewOf(failed.model), { kind: "message", text: "Could not read the commands: no such folder" });
    assert.equal(failed.model.menu.lists.get(T1)?.commands.token, undefined);
    const closed = run(failed.model, follow("hello"));
    const reopened = run(closed.model, follow("/"));
    assert.deepEqual(readsOf(reopened.commands), [{ kind: "command", terminal: T1, token: 2 }]);
  });

  it("lists the files a files answer holds", () => {
    const first = run(initialComposer, follow("@a"));
    const ticket = readsOf(first.commands).find((read) => read.kind === "file");
    assert.ok(ticket !== undefined);
    const done = run(first.model, answered(ticket, filesAnswer("a.ts", "b.ts")));
    assert.deepEqual(rowNames(done.model), ["a.ts"]);
  });
});

describe("a pick", () => {
  const picked = (): ComposerModel =>
    run(listed("compact", "clear"), { type: "menuKey", key: "enter", text: "/", seen: seen("/") }).model;

  it("leaves the menu closed once it landed, after the draw and after the field's new reading", () => {
    const landed = run(picked(), drawn, { type: "menuPicked", landed: true, seen: seen("/clear ") });
    assert.deepEqual(viewOf(landed.model), { kind: "closed" });
    assert.deepEqual(landed.commands, []);
  });

  it("reopens the menu when it was dropped, instead of leaving it dismissed", () => {
    assert.deepEqual(viewOf(picked()), { kind: "closed" });
    const dropped = run(picked(), drawn, { type: "menuPicked", landed: false, seen: seen("/") });
    assert.deepEqual(rowNames(dropped.model), ["clear", "compact"]);
    assert.deepEqual(dropped.commands, []);
  });

  it("is not reopened after Escape, which is no pick", () => {
    const closed = run(listed("compact"), { type: "menuKey", key: "escape", text: "/", seen: seen("/") });
    assert.deepEqual(viewOf(run(closed.model, follow("/")).model), { kind: "closed" });
  });
});

describe("the terminals the app still has", () => {
  it("are told to the menu, which forgets what it read for the others", () => {
    const open = listed("compact");
    const kept = run(open, { type: "menuRetain", terminals: [T1, T2] });
    assert.equal(kept.model, open);
    const forgotten = run(open, { type: "menuRetain", terminals: [T2] });
    assert.notEqual(forgotten.model, open);
    assert.equal(forgotten.model.menu.lists.has(T1), false);
  });

  it("leave a click on a row that comes before the next draw picking nothing, once the shown terminal is gone", () => {
    const open = run(listed("compact", "clear"), follow("/c"));
    assert.equal(picksOf(run(open.model, { type: "menuRow", index: 0 }).commands).length, 1);
    const gone = run(open.model, { type: "menuRetain", terminals: [] }, { type: "menuRow", index: 0 });
    assert.deepEqual(picksOf(gone.commands), []);
    assert.deepEqual(viewOf(gone.model), { kind: "closed" });
  });

  it("reach the composer from the root's reading of the app", () => {
    const model = { ...initialModel, composer: listed("compact") };
    const [next] = update(model, { type: "seen", seen: { shown: undefined, open: [T2], recheck: undefined } });
    assert.equal(next.composer.menu.lists.has(T1), false);
  });
});

describe("every input of the menu's messages", () => {
  const deepFreeze = <T>(value: T): T => {
    if (typeof value === "object" && value !== null) {
      Object.freeze(value);
      const parts = value instanceof Map ? [...value.keys(), ...value.values()] : Object.values(value);
      for (const part of parts) deepFreeze(part);
    }
    return value;
  };

  it("is left unchanged by each message", () => {
    const open = listed("compact", "clear", "review");
    const [ticket] = readsOf(run(initialComposer, follow("/")).commands);
    assert.ok(ticket !== undefined);
    const msgs: ComposerMsg[] = [
      follow("/co"),
      { type: "fieldChanged", terminal: T1, text: "/c", menu: seen("/c") },
      { type: "fieldSubmitted", shift: false, text: "/", menu: seen("/") },
      { type: "menuKey", key: "down", text: "/", seen: seen("/") },
      { type: "menuKey", key: "enter", text: "/", seen: seen("/") },
      { type: "menuRow", index: 1 },
      answered(ticket, commandsAnswer("other")),
      { type: "menuPicked", landed: false, seen: seen("/") },
      { type: "menuRetain", terminals: [T2] },
    ];
    for (const msg of msgs) {
      const before = structuredClone(open);
      const frozen = deepFreeze(structuredClone(open));
      updateComposer(frozen, deepFreeze(structuredClone(msg)), parent);
      assert.deepEqual(frozen, before, msg.type);
    }
  });
});
