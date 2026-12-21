// The composer's `update` as a table of messages, and the root's delegation to it: neither the kit nor Herdr is imported,
// so it runs on its own. Each action asks for its command only when the guard of the action holds, and carries what the
// store needs from the session as it stood at the press and the text the field held then.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Turn } from "@herdr-ade/agent-port";
import type { ImageSource } from "#chat-view/images.ts";
import { sessionKey } from "#chat-view/pending.ts";
import type { SessionState } from "#chat-view/session.ts";
import {
  initialComposer,
  type ComposerCommand,
  type ComposerModel,
  type ComposerMsg,
  type FieldSeen,
  type MenuSeen,
} from "#ui/composer/model.ts";
import { updateComposer } from "#ui/composer/update.ts";
import { initialModel, type Model } from "#ui/conversation/model.ts";
import { update } from "#ui/conversation/update.ts";

type Conversation = Extract<SessionState, { kind: "conversation" }>;

/** What the menu follows while no terminal is shown: nothing, so no list is read. */
const NO_MENU: MenuSeen = { terminal: undefined, draft: "", caret: 0, now: 0 };

const source: ImageSource = { target: { terminal: "t1", machine: null, local: true }, transcript: "/work/one.jsonl" };
const turns: readonly Turn[] = [{ id: "turn-1", items: [], startedAt: 1, endedAt: 2, finished: true }];

const conversation: Conversation = {
  kind: "conversation",
  source,
  turns,
  epoch: 1,
  earlier: "none",
  notice: undefined,
  permissionLabel: undefined,
  shellPrefix: "$",
};

const noConversation: SessionState = { kind: "no-conversation" };

/** What a press of the card is shown as: which session and which turns the chat drew. */
const shown = { session: sessionKey(source), turns };

type Action = Extract<ComposerMsg, { terminal: string | undefined }> & {
  type: Exclude<ComposerMsg["type"], "fieldChanged" | "historyKey" | "listKey" | "historyRecalled">;
};

/** Every action of the card with the data it carries, a terminal named. */
const ACTIONS: readonly {
  readonly msg: Action;
  readonly command: ComposerCommand;
  readonly needsConversation: boolean;
  /** Whether the action sends the draft, which switches the card's Send off from the press. */
  readonly sends: boolean;
}[] = [
  {
    msg: { type: "press", terminal: "t1", status: "idle", text: "hello", button: "send" },
    command: {
      type: "composer.press",
      terminal: "t1",
      status: "idle",
      text: "hello",
      button: "send",
      shellPrefix: "$",
      shown,
    },
    needsConversation: true,
    sends: true,
  },
  {
    msg: { type: "sendAnyway", terminal: "t1", status: "working", text: "hello", button: "stop" },
    command: {
      type: "composer.sendAnyway",
      terminal: "t1",
      status: "working",
      text: "hello",
      button: "stop",
      shellPrefix: "$",
      shown,
    },
    needsConversation: true,
    sends: true,
  },
  {
    msg: { type: "submit", terminal: "t1", status: undefined, text: "hello", button: "send" },
    command: {
      type: "composer.submit",
      terminal: "t1",
      status: undefined,
      text: "hello",
      button: "send",
      shellPrefix: "$",
      shown,
    },
    needsConversation: true,
    sends: true,
  },
  {
    msg: { type: "submitOther", terminal: "t1", status: "done", text: "hello", button: "stop" },
    command: {
      type: "composer.submitOther",
      terminal: "t1",
      status: "done",
      text: "hello",
      button: "stop",
      shellPrefix: "$",
      shown,
    },
    needsConversation: true,
    sends: true,
  },
  {
    msg: { type: "sendQueuedNow", terminal: "t1", id: 7, status: "working" },
    command: { type: "composer.sendQueuedNow", terminal: "t1", id: 7, status: "working", shown },
    needsConversation: true,
    sends: false,
  },
  {
    msg: { type: "pasteWithoutText", terminal: "t1" },
    command: { type: "composer.pasteWithoutText", terminal: "t1" },
    needsConversation: true,
    sends: false,
  },
  {
    msg: { type: "setMode", terminal: "t1", mode: "queue" },
    command: { type: "composer.setMode", terminal: "t1", mode: "queue" },
    needsConversation: false,
    sends: false,
  },
  {
    msg: { type: "editQueued", terminal: "t1", id: 3 },
    command: { type: "composer.editQueued", terminal: "t1", id: 3 },
    needsConversation: false,
    sends: false,
  },
  {
    msg: { type: "removeQueued", terminal: "t1", id: 3 },
    command: { type: "composer.removeQueued", terminal: "t1", id: 3 },
    needsConversation: false,
    sends: false,
  },
  {
    msg: { type: "choose", terminal: "t1" },
    command: { type: "composer.choose", terminal: "t1" },
    needsConversation: false,
    sends: false,
  },
  {
    msg: { type: "drop", terminal: "t1", paths: ["/work/a.txt", "/work/b.txt"] },
    command: { type: "composer.drop", terminal: "t1", paths: ["/work/a.txt", "/work/b.txt"] },
    needsConversation: false,
    sends: false,
  },
  {
    msg: { type: "detach", terminal: "t1", path: "/work/a.txt" },
    command: { type: "composer.detach", terminal: "t1", path: "/work/a.txt" },
    needsConversation: false,
    sends: false,
  },
  {
    msg: { type: "interrupt", terminal: "t1", status: "working" },
    command: { type: "composer.interrupt", terminal: "t1", status: "working" },
    needsConversation: false,
    sends: false,
  },
];

/** The terminal-less form of an action: the same message with no terminal named. */
const withoutTerminal = (msg: Action): ComposerMsg => ({ ...msg, terminal: undefined });

describe("what an action of the card asks for", () => {
  for (const { msg, command, sends } of ACTIONS) {
    it(`asks for the command of ${msg.type} with the terminal and the session's data${sends ? ", and the text the press saw" : ""}`, () => {
      const [, commands] = updateComposer(initialComposer, msg, conversation);
      assert.deepEqual(commands, [command]);
    });
  }

  it("takes the shell prefix and the shown turns from the session at the press", () => {
    const next: Conversation = { ...conversation, shellPrefix: "!", turns: [] };
    const [, commands] = updateComposer(
      initialComposer,
      { type: "press", terminal: "t1", status: "idle", text: "hello", button: "send" },
      next,
    );
    assert.deepEqual(commands, [
      {
        type: "composer.press",
        terminal: "t1",
        status: "idle",
        text: "hello",
        button: "send",
        shellPrefix: "!",
        shown: { session: shown.session, turns: [] },
      },
    ]);
    assert.equal(
      (commands[0] as Extract<ComposerCommand, { type: "composer.press" }>).shown.turns,
      next.turns,
      "the turns are the session's own array, compared by identity",
    );
  });

  it("carries the button the card showed at the press for each action that sends", () => {
    for (const type of ["press", "sendAnyway", "submit", "submitOther"] as const) {
      for (const button of ["send", "stop"] as const) {
        const [, commands] = updateComposer(
          initialComposer,
          { type, terminal: "t1", status: "working", text: "", button },
          conversation,
        );
        assert.equal((commands[0] as { button?: string } | undefined)?.button, button, `${type} on ${button}`);
      }
    }
  });

  it("carries the text as it was at the press for each action that sends, an empty one too", () => {
    for (const type of ["press", "sendAnyway", "submit", "submitOther"] as const) {
      for (const text of ["hello", "", "two\nlines"]) {
        const [, commands] = updateComposer(
          initialComposer,
          { type, terminal: "t1", status: "idle", text, button: "send" },
          conversation,
        );
        assert.equal(
          (commands[0] as { text?: string } | undefined)?.text,
          text,
          `${type} with ${JSON.stringify(text)}`,
        );
      }
    }
  });
});

describe("the card's Send from the press", () => {
  for (const { msg, sends } of ACTIONS) {
    it(
      sends
        ? `is switched off by ${msg.type}, which is a new model`
        : `is left as it is by ${msg.type}, which changes nothing to draw`,
      () => {
        const [model] = updateComposer(initialComposer, msg, conversation);
        if (sends) {
          assert.notEqual(model, initialComposer);
          assert.equal(model.pressed, true);
        } else assert.equal(model, initialComposer);
      },
    );
  }

  it("is not switched off by a press that asks for no command", () => {
    const send = ACTIONS[0]?.msg;
    assert.ok(send !== undefined);
    assert.equal(updateComposer(initialComposer, send, noConversation)[0], initialComposer);
    assert.equal(updateComposer(initialComposer, withoutTerminal(send), conversation)[0], initialComposer);
  });

  it("stays switched off for a second press before the store reports, with the same model and no command", () => {
    const send = ACTIONS[0]?.msg;
    assert.ok(send !== undefined);
    const [first] = updateComposer(initialComposer, send, conversation);
    const [second, commands] = updateComposer(first, send, conversation);
    assert.equal(second, first);
    assert.deepEqual(commands, []);
  });

  for (const { msg } of ACTIONS.filter((action) => action.sends)) {
    it(`drops ${msg.type} while another send is pressed and the store has not reported`, () => {
      const [pressed] = updateComposer(initialComposer, { ...msg, type: "press" } as ComposerMsg, conversation);
      assert.equal(pressed.pressed, true);
      assert.deepEqual(updateComposer(pressed, msg, conversation), [pressed, []]);
    });
  }

  it("asks for the command of a press that comes after the store's change", () => {
    const send = ACTIONS[0]?.msg;
    const command = ACTIONS[0]?.command;
    assert.ok(send !== undefined && command !== undefined);
    const [pressed] = updateComposer(initialComposer, send, conversation);
    const [released] = updateComposer(pressed, { type: "changed" }, conversation);
    assert.deepEqual(updateComposer(released, send, conversation)[1], [command]);
  });

  it("does not refuse a queued row's Send now while a send is pressed", () => {
    const send = ACTIONS[0]?.msg;
    const now = ACTIONS.find((action) => action.msg.type === "sendQueuedNow");
    assert.ok(send !== undefined && now !== undefined);
    const [pressed] = updateComposer(initialComposer, send, conversation);
    assert.deepEqual(updateComposer(pressed, now.msg, conversation), [pressed, [now.command]]);
  });

  it("is switched on again by the store's next change", () => {
    const send = ACTIONS[0]?.msg;
    assert.ok(send !== undefined);
    const [pressed] = updateComposer(initialComposer, send, conversation);
    const [model] = updateComposer(pressed, { type: "changed" }, conversation);
    assert.equal(model.pressed, false);
  });
});

describe("the guards of the card's actions", () => {
  for (const { msg, needsConversation } of ACTIONS) {
    it(`asks for nothing for ${msg.type} with no terminal`, () => {
      assert.deepEqual(updateComposer(initialComposer, withoutTerminal(msg), conversation), [initialComposer, []]);
    });

    it(
      needsConversation
        ? `asks for nothing for ${msg.type} while the session has no conversation`
        : `asks for ${msg.type} even while the session has no conversation`,
      () => {
        const [model, commands] = updateComposer(initialComposer, msg, noConversation);
        assert.equal(model, initialComposer);
        assert.equal(commands.length, needsConversation ? 0 : 1);
      },
    );
  }

  it("treats every other kind of session as no conversation", () => {
    const states: SessionState[] = [
      { kind: "no-conversation" },
      { kind: "finding" },
      { kind: "cant-tell", text: "no such terminal", hint: "Try again" },
      { kind: "unsupported", text: "not supported", hint: "Use the terminal" },
      { kind: "failed", text: "could not read", hint: "Try again" },
      { kind: "stopped", text: "stopped", hint: "Reopen" },
    ];
    for (const state of states) {
      const [, commands] = updateComposer(
        initialComposer,
        { type: "press", terminal: "t1", status: "idle", text: "hello", button: "send" },
        state,
      );
      assert.deepEqual(commands, [], state.kind);
    }
  });
});

describe("a change of the store", () => {
  it("is a new model, so the card is drawn again, and asks for nothing", () => {
    const [model, commands] = updateComposer(initialComposer, { type: "changed" }, noConversation);
    assert.notEqual(model, initialComposer);
    assert.deepEqual(commands, []);
  });

  it("is a new model each time, so each change is drawn", () => {
    const [first] = updateComposer(initialComposer, { type: "changed" }, noConversation);
    const [second] = updateComposer(first, { type: "changed" }, noConversation);
    assert.notEqual(second, first);
  });
});

describe("what the field tells the composer", () => {
  it("draws the card again for a change of its text, and asks for nothing", () => {
    const [model, commands] = updateComposer(
      initialComposer,
      { type: "fieldChanged", terminal: "t1", text: "h", menu: NO_MENU },
      conversation,
    );
    assert.notEqual(model, initialComposer);
    assert.deepEqual(commands, []);
  });

  it("draws again for each change of its text", () => {
    const [first] = updateComposer(
      initialComposer,
      { type: "fieldChanged", terminal: "t1", text: "h", menu: NO_MENU },
      conversation,
    );
    const [second] = updateComposer(
      first,
      { type: "fieldChanged", terminal: "t1", text: "he", menu: NO_MENU },
      conversation,
    );
    assert.notEqual(second, first);
  });

  it("keeps a change of its text from switching the card's Send back on or off", () => {
    const [pressed] = updateComposer(
      initialComposer,
      { type: "submit", terminal: "t1", status: "idle", text: "hello", button: "send" },
      conversation,
    );
    const [model] = updateComposer(
      pressed,
      { type: "fieldChanged", terminal: "t1", text: "hello and more", menu: NO_MENU },
      conversation,
    );
    assert.equal(model.pressed, true);
  });

  it("asks the card to send for Enter that the menu leaves, with the text the field held", () => {
    const [model, commands] = updateComposer(
      initialComposer,
      { type: "fieldSubmitted", shift: false, text: "hello", menu: NO_MENU },
      conversation,
    );
    assert.equal(model, initialComposer);
    assert.deepEqual(commands, [{ type: "composer.enterKey", text: "hello" }]);
  });

  it("asks for nothing for Enter with Shift held, which breaks the line", () => {
    const [model, commands] = updateComposer(
      initialComposer,
      { type: "fieldSubmitted", shift: true, text: "hello", menu: NO_MENU },
      conversation,
    );
    assert.equal(model, initialComposer);
    assert.deepEqual(commands, []);
  });

  it("notes that it gained the keyboard, and lost it", () => {
    const [gained] = updateComposer(initialComposer, { type: "fieldFocused", focused: true }, conversation);
    assert.equal(gained.focused, true);
    const [lost] = updateComposer(gained, { type: "fieldFocused", focused: false }, conversation);
    assert.equal(lost.focused, false);
  });

  it("keeps the model for a focus event that says what it already knew", () => {
    const [gained] = updateComposer(initialComposer, { type: "fieldFocused", focused: true }, conversation);
    assert.equal(updateComposer(gained, { type: "fieldFocused", focused: true }, conversation)[0], gained);
    assert.equal(
      updateComposer(initialComposer, { type: "fieldFocused", focused: false }, conversation)[0],
      initialComposer,
    );
  });
});

/** What the chat read of its field, with the field filled for the terminal shown and not asking for anything. */
const seen = (over: Partial<Omit<FieldSeen, "field">> & { field?: Partial<FieldSeen["field"]> } = {}): FieldSeen => ({
  shown: "t1",
  conversation: true,
  keyboard: false,
  placeholder: "Ask anything",
  ...over,
  field: { terminal: "t1", text: "", placeholder: "Ask anything", ...over.field },
});

const asked = (reading: FieldSeen, model: ComposerModel = initialComposer) =>
  updateComposer(model, { type: "fieldSeen", seen: reading }, conversation);

describe("what the field is asked for once what the chat reads of it changed", () => {
  it("is nothing when the field is the shown terminal's and holds its draft", () => {
    const [model, commands] = asked(seen());
    assert.equal(model, initialComposer);
    assert.deepEqual(commands, []);
  });

  it("is to be filled with the terminal's draft when the field holds none yet", () => {
    assert.deepEqual(asked(seen({ field: { terminal: undefined } }))[1], [
      { type: "composer.fillField", terminal: "t1" },
    ]);
  });

  it("is to be filled for the terminal shown when the shown terminal changed", () => {
    assert.deepEqual(asked(seen({ shown: "t2", field: { terminal: "t1", text: "kept" } }))[1], [
      { type: "composer.fillField", terminal: "t2" },
    ]);
  });

  it("is nothing for the field's terminal while no terminal is shown", () => {
    assert.deepEqual(asked(seen({ shown: undefined, field: { terminal: "t1" } }))[1], []);
  });

  it("is nothing for the text the field holds, whatever the store keeps: the field takes the draft on the store's change", () => {
    assert.deepEqual(asked(seen({ field: { text: "hello" } }))[1], []);
    assert.deepEqual(asked(seen({ shown: undefined, field: { terminal: "t1", text: "hello" } }))[1], []);
  });

  it("is to give the keyboard once the conversation is drawn and the chat asks for it", () => {
    assert.deepEqual(asked(seen({ keyboard: true }))[1], [{ type: "composer.takeKeyboard" }]);
  });

  it("is to give the keyboard after the fill, in the same round", () => {
    assert.deepEqual(asked(seen({ keyboard: true, field: { terminal: undefined } }))[1], [
      { type: "composer.fillField", terminal: "t1" },
      { type: "composer.takeKeyboard" },
    ]);
  });

  it("is not to give the keyboard while no conversation is drawn, or no terminal is shown", () => {
    assert.deepEqual(asked(seen({ keyboard: true, conversation: false }))[1], []);
    assert.deepEqual(asked(seen({ keyboard: true, shown: undefined }))[1], []);
  });

  it("is not to give the keyboard when the chat does not ask for it", () => {
    assert.deepEqual(asked(seen({ keyboard: false }))[1], []);
  });
});

describe("what the field is asked for when its placeholder is not the one wanted", () => {
  const wanted = "Message Claude Code — Enter to steer";

  it("is to be made again while it is empty, without the keyboard when it has none", () => {
    assert.deepEqual(asked(seen({ placeholder: wanted }))[1], [
      { type: "composer.remakeField", placeholder: wanted, focus: false },
    ]);
  });

  it("is to be made again with the keyboard when the field has it", () => {
    const [focused] = updateComposer(initialComposer, { type: "fieldFocused", focused: true }, conversation);
    assert.deepEqual(asked(seen({ placeholder: wanted }), focused)[1], [
      { type: "composer.remakeField", placeholder: wanted, focus: true },
    ]);
  });

  it("is to stay as it is while the field holds text", () => {
    assert.deepEqual(asked(seen({ placeholder: wanted, field: { text: "typed" } }))[1], []);
  });

  it("is to stay as it is when the field says what is wanted", () => {
    assert.deepEqual(asked(seen({ placeholder: "Ask anything" }))[1], []);
  });

  it("is to stay as it is while no state calls for a placeholder", () => {
    assert.deepEqual(asked(seen({ placeholder: undefined }))[1], []);
  });

  it("waits for the fill and the keyboard, which a new reading follows", () => {
    assert.deepEqual(asked(seen({ placeholder: wanted, field: { terminal: undefined } }))[1], [
      { type: "composer.fillField", terminal: "t1" },
    ]);
    assert.deepEqual(asked(seen({ placeholder: wanted, keyboard: true }))[1], [{ type: "composer.takeKeyboard" }]);
  });
});

describe("the composer inside the root program", () => {
  const rooted = (session: SessionState): Model => ({ ...initialModel, session });

  it("hands an action to the composer with the root's session, and keeps the same root when the action draws nothing new", () => {
    const model = rooted(conversation);
    const [next, commands] = update(model, {
      type: "composer",
      msg: { type: "setMode", terminal: "t1", mode: "queue" },
    });
    assert.equal(next, model);
    assert.deepEqual(commands, [{ type: "composer.setMode", terminal: "t1", mode: "queue" }]);
  });

  it("hands a send to the composer with the root's session, and draws the card without its Send", () => {
    const model = rooted(conversation);
    const [next, commands] = update(model, {
      type: "composer",
      msg: { type: "submit", terminal: "t1", status: "idle", text: "hello", button: "send" },
    });
    assert.notEqual(next, model);
    assert.equal(next.session, model.session);
    assert.equal(next.composer.pressed, true);
    assert.deepEqual(commands, [
      {
        type: "composer.submit",
        terminal: "t1",
        status: "idle",
        text: "hello",
        button: "send",
        shellPrefix: "$",
        shown,
      },
    ]);
  });

  it("returns the same root when the composer's model is unchanged, whatever the root holds", () => {
    const model = rooted(noConversation);
    const [next, commands] = update(model, { type: "composer", msg: { type: "choose", terminal: "t1" } });
    assert.equal(next, model);
    assert.equal(commands.length, 1);
  });

  it("returns a new root with the composer's new model for a change, keeping the session and the sight", () => {
    const model = rooted(conversation);
    const [next, commands] = update(model, { type: "composer", msg: { type: "changed" } });
    assert.notEqual(next, model);
    assert.equal(next.session, model.session);
    assert.equal(next.seen, model.seen);
    assert.notEqual(next.composer, model.composer);
    assert.deepEqual(commands, []);
  });

  it("hands what the chat read of the field to the composer, which asks for the fill", () => {
    const model = rooted(conversation);
    const [next, commands] = update(model, {
      type: "composer",
      msg: { type: "fieldSeen", seen: seen({ field: { terminal: undefined } }) },
    });
    assert.equal(next, model);
    assert.deepEqual(commands, [{ type: "composer.fillField", terminal: "t1" }]);
  });

  it("never names a command of the composer as the root's observe", () => {
    for (const { command } of ACTIONS) assert.notEqual(command.type, "observe");
    assert.ok(ACTIONS.every(({ command }) => command.type.startsWith("composer.")));
  });
});
