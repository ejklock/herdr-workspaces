import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import type { SessionState } from "#chat-view/session.ts";
import {
  ESC_SAME_PRESS_MS,
  escapeAction,
  escInterrupts,
  sameEscPress,
  type EscapeNow,
} from "#ui/composer/escape-key.ts";
import { menuView, type ReadTicket } from "#ui/composer/menu.ts";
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

afterEach(() => mock.restoreAll());

// Esc in the chat does the first thing that applies: close the completion menu, clear the sub-agent highlight, leave a
// sub-agent's view, and only then interrupt the working agent as the card's Stop button does.

const main: EscapeNow = {
  menuOpen: false,
  highlighted: false,
  subAgentShown: false,
  pinned: false,
  stopping: false,
  status: "working",
};

describe("what Esc does in the chat", () => {
  it("closes the completion menu first, whatever else holds", () => {
    assert.equal(escapeAction({ ...main, menuOpen: true, highlighted: true, subAgentShown: true }), "close-menu");
  });

  it("clears the sub-agent highlight before it leaves a sub-agent's view or interrupts", () => {
    assert.equal(escapeAction({ ...main, highlighted: true, subAgentShown: true }), "clear-highlight");
    assert.equal(escapeAction({ ...main, highlighted: true }), "clear-highlight");
  });

  it("leaves a sub-agent's view for the main agent while the agent works, without interrupting", () => {
    assert.equal(escapeAction({ ...main, subAgentShown: true }), "leave-sub-agent");
  });

  it("interrupts the working agent when nothing else applies", () => {
    assert.equal(escapeAction(main), "interrupt");
  });

  it("does not interrupt again while a stop already succeeded and the agent still works", () => {
    assert.equal(escapeAction({ ...main, stopping: true }), "none");
  });

  it("still closes the menu, clears the highlight and leaves a sub-agent's view while a stop waits", () => {
    assert.equal(escapeAction({ ...main, stopping: true, menuOpen: true }), "close-menu");
    assert.equal(escapeAction({ ...main, stopping: true, highlighted: true }), "clear-highlight");
    assert.equal(escapeAction({ ...main, stopping: true, subAgentShown: true }), "leave-sub-agent");
  });

  it("never interrupts an agent that is idle, done, waiting for the person or reports no status", () => {
    for (const status of ["idle", "done", "blocked", undefined] as const)
      assert.equal(escapeAction({ ...main, status }), "none");
  });

  it("does nothing in a pane that shows a sub-agent alone, which has no main agent to go back to", () => {
    assert.equal(escapeAction({ ...main, subAgentShown: true, pinned: true }), "none");
  });
});

describe("when the chat says Esc interrupts", () => {
  it("says it while the next Esc would interrupt", () => {
    assert.equal(escInterrupts(main), true);
  });

  it("does not say it while the menu, the highlight or a sub-agent's view would take the Esc", () => {
    assert.equal(escInterrupts({ ...main, menuOpen: true }), false);
    assert.equal(escInterrupts({ ...main, highlighted: true }), false);
    assert.equal(escInterrupts({ ...main, subAgentShown: true }), false);
  });

  it("does not say it while a stop waits for the agent to leave work", () => {
    assert.equal(escInterrupts({ ...main, stopping: true }), false);
  });

  it("does not say it while the agent does not work", () => {
    assert.equal(escInterrupts({ ...main, status: "done" }), false);
  });
});

describe("one press of Esc", () => {
  it("takes a second Esc this soon after the first for the same press, which reached the chat twice", () => {
    assert.equal(sameEscPress(1_000, 1_000 + ESC_SAME_PRESS_MS - 1), true);
  });

  it("takes an Esc from that long after on as a press of its own", () => {
    assert.equal(sameEscPress(1_000, 1_000 + ESC_SAME_PRESS_MS), false);
  });

  it("takes the first Esc as a press of its own", () => {
    assert.equal(sameEscPress(undefined, 1_000), false);
  });
});

const parent: SessionState = { kind: "no-conversation" };
const AT = 1_000_000;
const T1 = "t1";
const ENTRIES = ["main", "toolu_agent_1"];

type Any = ComposerCommand | FieldCommand | MenuCommand | HistoryCommand | ListCommand;

/** The composer after the messages, one after the other, and the commands the last one asked for. */
function run(first: ComposerModel, ...msgs: ComposerMsg[]): { model: ComposerModel; commands: readonly Any[] } {
  let model = first;
  let commands: readonly Any[] = [];
  for (const msg of msgs) [model, commands] = updateComposer(model, msg, parent);
  return { model, commands };
}

/** Every command that any of the messages asked for, in order. */
function asked(first: ComposerModel, ...msgs: ComposerMsg[]): readonly Any[] {
  const commands: Any[] = [];
  let model = first;
  for (const msg of msgs) {
    const [next, more] = updateComposer(model, msg, parent);
    model = next;
    commands.push(...more);
  }
  return commands;
}

/** What the menu follows, for a field that holds the text with the caret at its end. */
const seen = (draft: string): MenuSeen => ({ terminal: T1, draft, caret: draft.length, now: AT });

/**
 * An Esc as the chat's press reads it: a working agent in the main conversation, the drawn menu closed, the list holding
 * the main agent and one sub-agent, nothing stopping, unless said otherwise.
 */
const esc = (at: number, over: Partial<Extract<ComposerMsg, { type: "escape" }>> = {}): ComposerMsg => ({
  type: "escape",
  at,
  terminal: T1,
  status: "working",
  menuOpen: false,
  fieldDrawn: true,
  entries: ENTRIES,
  subAgentShown: false,
  pinned: false,
  stopping: false,
  ...over,
});

/** A key of the list under the card, pressed where no field is drawn, over a list of a main agent and one sub-agent. */
const listed = (key: "up" | "down" | "enter"): ComposerMsg => ({ type: "paneListKey", key, entries: ENTRIES });

/** A key of the list pressed in the empty field of the terminal, which has sent a message, over the same list. */
const fieldKey = (key: "up" | "down" | "enter"): ComposerMsg => ({
  type: "listKey",
  key,
  entries: ENTRIES,
  menu: seen(""),
  terminal: T1,
  text: "",
  selection: { start: 0, end: 0 },
  sent: ["newest"],
});

/** The composer whose completion menu shows rows for "/c". */
function withMenuOpen(): ComposerModel {
  const first = run(initialComposer, { type: "menuFollow", seen: seen("/") });
  const ticket = first.commands.flatMap((command): ReadTicket[] =>
    command.type === "composer.readList" ? [command.ticket] : [],
  )[0];
  assert.ok(ticket !== undefined, "the follow asked for no read");
  const answered = run(first.model, {
    type: "menuAnswered",
    ticket,
    answer: { kind: "commands", commands: [{ name: "compact", description: "" }] },
    now: AT,
  });
  const open = run(answered.model, { type: "menuFollow", seen: seen("/c") }).model;
  assert.equal(menuView(open.menu).kind, "rows");
  return open;
}

/** The composer with the list's last entry highlighted. */
const highlighting = (): ComposerModel => run(initialComposer, listed("up")).model;

describe("Esc decided in the composer's update, the first thing that applies", () => {
  it("leaves the menu's close to the menu, with an entry highlighted and the agent working", () => {
    const open = run(withMenuOpen(), listed("up")).model;
    const { model, commands } = run(open, esc(AT, { menuOpen: true }));
    assert.deepEqual(commands, []);
    assert.equal(model.highlighted, "toolu_agent_1");
    assert.equal(menuView(model.menu).kind, "rows");
  });

  it("leaves the close to the menu the last draw showed, though the model's menu is closed", () => {
    const { model, commands } = run(highlighting(), esc(AT, { menuOpen: true }));
    assert.deepEqual(commands, []);
    assert.equal(model.highlighted, "toolu_agent_1");
  });

  it("closes a menu that opened after the last draw and goes to no other rule", () => {
    const open = run(withMenuOpen(), listed("up")).model;
    const { model, commands } = run(open, esc(AT, { menuOpen: false, subAgentShown: true }));
    assert.deepEqual(commands, []);
    assert.equal(menuView(model.menu).kind, "closed");
    assert.equal(model.highlighted, "toolu_agent_1");
  });

  it("counts a highlighted entry the list no longer holds as none, so the working agent is interrupted", () => {
    const { commands } = run(highlighting(), esc(AT, { entries: ["main"] }));
    assert.deepEqual(commands, [{ type: "composer.interrupt", terminal: T1, status: "working" }]);
  });

  it("counts a highlighted entry the list holds, so Esc only clears it", () => {
    const { model, commands } = run(highlighting(), esc(AT, { entries: ["main", "toolu_agent_1", "toolu_agent_2"] }));
    assert.deepEqual(commands, []);
    assert.equal(model.highlighted, undefined);
  });

  it("clears a highlighted entry and interrupts nothing while the agent works", () => {
    const { model, commands } = run(highlighting(), esc(AT));
    assert.deepEqual(commands, []);
    assert.equal(model.highlighted, undefined);
  });

  it("leaves a sub-agent's view for the main agent while it is shown and the agent works", () => {
    const { model, commands } = run(initialComposer, esc(AT, { subAgentShown: true }));
    assert.deepEqual(commands, [{ type: "composer.leaveSubAgent" }]);
    assert.equal(model.highlighted, undefined);
  });

  it("does nothing in a pane that shows a sub-agent alone while the agent works", () => {
    const { commands } = run(initialComposer, esc(AT, { subAgentShown: true, pinned: true }));
    assert.deepEqual(commands, []);
  });

  it("does nothing while a stop that succeeded waits for the agent to leave work", () => {
    const { commands } = run(initialComposer, esc(AT, { stopping: true }));
    assert.deepEqual(commands, []);
  });

  it("interrupts the working agent when nothing else applies, with the terminal and status of the press", () => {
    const { commands } = run(initialComposer, esc(AT));
    assert.deepEqual(commands, [{ type: "composer.interrupt", terminal: T1, status: "working" }]);
  });

  it("interrupts nothing for an agent that does not work", () => {
    for (const status of ["idle", "done", "blocked", undefined] as const)
      assert.deepEqual(run(initialComposer, esc(AT, { status })).commands, [], String(status));
  });

  it("asks for no interrupt while the card acts for no terminal", () => {
    assert.deepEqual(run(initialComposer, esc(AT, { terminal: undefined })).commands, []);
  });

  it("clears the highlight on one press and leaves the sub-agent's view on the next, one thing for each", () => {
    const first = run(highlighting(), esc(AT, { subAgentShown: true }));
    assert.deepEqual(first.commands, []);
    assert.equal(first.model.highlighted, undefined);
    const again = run(first.model, esc(AT + ESC_SAME_PRESS_MS, { subAgentShown: true }));
    assert.deepEqual(again.commands, [{ type: "composer.leaveSubAgent" }]);
  });
});

describe("the key pressed before the Esc is the one the Esc finds", () => {
  it("clears the highlight ↓ made, and interrupts nothing, for ↓ and then Esc in the same tick", () => {
    const { model, commands } = run(initialComposer, fieldKey("down"), esc(AT));
    assert.deepEqual(commands, []);
    assert.equal(model.highlighted, undefined);
  });

  it("interrupts for the Esc that comes after the one that cleared the highlight, once the press is over", () => {
    const { commands } = run(initialComposer, fieldKey("down"), esc(AT), esc(AT + ESC_SAME_PRESS_MS));
    assert.deepEqual(commands, [{ type: "composer.interrupt", terminal: T1, status: "working" }]);
  });
});

describe("the same press of Esc", () => {
  it("ignores an Esc 149 ms after the one the chat took, with the same model and no command", () => {
    const first = run(initialComposer, esc(AT)).model;
    const again = updateComposer(first, esc(AT + ESC_SAME_PRESS_MS - 1), parent);
    assert.equal(again[0], first);
    assert.deepEqual(again[1], []);
  });

  it("acts on an Esc 150 ms after it", () => {
    const first = run(initialComposer, esc(AT)).model;
    const { commands } = run(first, esc(AT + ESC_SAME_PRESS_MS));
    assert.deepEqual(commands, [{ type: "composer.interrupt", terminal: T1, status: "working" }]);
  });

  it("interrupts once for one press that reaches the chat twice", () => {
    assert.deepEqual(asked(initialComposer, esc(AT), esc(AT + 3), esc(AT + 30)), [
      { type: "composer.interrupt", terminal: T1, status: "working" },
    ]);
  });

  it("measures the window from the press that acted, not from one that was ignored", () => {
    const interrupt = { type: "composer.interrupt", terminal: T1, status: "working" };
    assert.deepEqual(asked(initialComposer, esc(AT), esc(AT + 100), esc(AT + 200)), [interrupt, interrupt]);
  });

  it("takes an Esc the menu took as that press's whole action, 149 ms before and 150 ms after", () => {
    const taken = run(initialComposer, { type: "escapeTaken", at: AT }).model;
    assert.deepEqual(run(taken, esc(AT + ESC_SAME_PRESS_MS - 1)).commands, []);
    assert.deepEqual(run(taken, esc(AT + ESC_SAME_PRESS_MS)).commands, [
      { type: "composer.interrupt", terminal: T1, status: "working" },
    ]);
  });

  it("takes an Esc the request card took as that press's whole action, and clears no highlight for it", () => {
    const taken = run(highlighting(), { type: "escapeTaken", at: AT }).model;
    const { model, commands } = run(taken, esc(AT + 1));
    assert.deepEqual(commands, []);
    assert.equal(model.highlighted, "toolu_agent_1");
  });

  it("stamps the press even when it asks for nothing", () => {
    const first = run(initialComposer, esc(AT, { status: "idle" })).model;
    assert.equal(first.lastEscAt, AT);
  });
});

describe("every input of the Esc's messages", () => {
  const deepFreeze = <T>(value: T): T => {
    if (typeof value === "object" && value !== null) {
      Object.freeze(value);
      const parts = value instanceof Map ? [...value.keys(), ...value.values()] : Object.values(value);
      for (const part of parts) deepFreeze(part);
    }
    return value;
  };

  it("is left unchanged by each message", () => {
    const start = highlighting();
    const msgs = [
      esc(AT),
      esc(AT, { subAgentShown: true }),
      esc(AT, { menuOpen: true }),
      esc(AT, { entries: ["main"] }),
      { type: "escapeTaken", at: AT } as const,
    ];
    for (const msg of msgs) {
      const before = structuredClone(start);
      const frozen = deepFreeze(structuredClone(start));
      updateComposer(frozen, deepFreeze(structuredClone(msg)), parent);
      assert.deepEqual(frozen, before, msg.type);
    }
  });

  it("reads no clock: the time of a press is the one the message carries", () => {
    mock.method(Date, "now", () => assert.fail("update read the clock"));
    run(initialComposer, esc(AT), { type: "escapeTaken", at: AT });
  });
});
