// The composer's `update` as a table of messages, and the root's delegation to it: neither the kit nor Herdr is imported,
// so it runs on its own. Each action asks for its command only when the guard of the action holds, and carries what the
// store needs from the session as it stood at the press.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Turn } from "@herdr-ade/agent-port";
import type { ImageSource } from "#chat-view/images.ts";
import { sessionKey } from "#chat-view/pending.ts";
import type { SessionState } from "#chat-view/session.ts";
import { initialComposer, type ComposerCommand, type ComposerMsg } from "#ui/composer/model.ts";
import { updateComposer } from "#ui/composer/update.ts";
import { initialModel, type Model } from "#ui/conversation/model.ts";
import { update } from "#ui/conversation/update.ts";

type Conversation = Extract<SessionState, { kind: "conversation" }>;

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

type Action = ComposerMsg & { readonly type: Exclude<ComposerMsg["type"], "changed"> };

/** Every action of the card with the data it carries, a terminal named. */
const ACTIONS: readonly {
  readonly msg: Action;
  readonly command: ComposerCommand;
  readonly needsConversation: boolean;
}[] = [
  {
    msg: { type: "press", terminal: "t1", status: "idle" },
    command: { type: "composer.press", terminal: "t1", status: "idle", shellPrefix: "$", shown },
    needsConversation: true,
  },
  {
    msg: { type: "sendAnyway", terminal: "t1", status: "working" },
    command: { type: "composer.sendAnyway", terminal: "t1", status: "working", shellPrefix: "$", shown },
    needsConversation: true,
  },
  {
    msg: { type: "submit", terminal: "t1", status: undefined },
    command: { type: "composer.submit", terminal: "t1", status: undefined, shellPrefix: "$", shown },
    needsConversation: true,
  },
  {
    msg: { type: "submitOther", terminal: "t1", status: "done" },
    command: { type: "composer.submitOther", terminal: "t1", status: "done", shellPrefix: "$", shown },
    needsConversation: true,
  },
  {
    msg: { type: "sendQueuedNow", terminal: "t1", id: 7, status: "working" },
    command: { type: "composer.sendQueuedNow", terminal: "t1", id: 7, status: "working", shown },
    needsConversation: true,
  },
  {
    msg: { type: "pasteWithoutText", terminal: "t1" },
    command: { type: "composer.pasteWithoutText", terminal: "t1" },
    needsConversation: true,
  },
  {
    msg: { type: "setMode", terminal: "t1", mode: "queue" },
    command: { type: "composer.setMode", terminal: "t1", mode: "queue" },
    needsConversation: false,
  },
  {
    msg: { type: "editQueued", terminal: "t1", id: 3 },
    command: { type: "composer.editQueued", terminal: "t1", id: 3 },
    needsConversation: false,
  },
  {
    msg: { type: "removeQueued", terminal: "t1", id: 3 },
    command: { type: "composer.removeQueued", terminal: "t1", id: 3 },
    needsConversation: false,
  },
  {
    msg: { type: "choose", terminal: "t1" },
    command: { type: "composer.choose", terminal: "t1" },
    needsConversation: false,
  },
  {
    msg: { type: "drop", terminal: "t1", paths: ["/work/a.txt", "/work/b.txt"] },
    command: { type: "composer.drop", terminal: "t1", paths: ["/work/a.txt", "/work/b.txt"] },
    needsConversation: false,
  },
  {
    msg: { type: "detach", terminal: "t1", path: "/work/a.txt" },
    command: { type: "composer.detach", terminal: "t1", path: "/work/a.txt" },
    needsConversation: false,
  },
  {
    msg: { type: "interrupt", terminal: "t1", status: "working" },
    command: { type: "composer.interrupt", terminal: "t1", status: "working" },
    needsConversation: false,
  },
];

/** The terminal-less form of an action: the same message with no terminal named. */
const withoutTerminal = (msg: Action): ComposerMsg => ({ ...msg, terminal: undefined });

describe("what an action of the card asks for", () => {
  for (const { msg, command } of ACTIONS) {
    it(`asks for the command of ${msg.type} with the terminal and the session's data, and changes nothing to draw`, () => {
      const [model, commands] = updateComposer(initialComposer, msg, conversation);
      assert.equal(model, initialComposer);
      assert.deepEqual(commands, [command]);
    });
  }

  it("takes the shell prefix and the shown turns from the session at the press", () => {
    const next: Conversation = { ...conversation, shellPrefix: "!", turns: [] };
    const [, commands] = updateComposer(initialComposer, { type: "press", terminal: "t1", status: "idle" }, next);
    assert.deepEqual(commands, [
      {
        type: "composer.press",
        terminal: "t1",
        status: "idle",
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
      const [, commands] = updateComposer(initialComposer, { type: "press", terminal: "t1", status: "idle" }, state);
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

describe("the composer inside the root program", () => {
  const rooted = (session: SessionState): Model => ({ ...initialModel, session });

  it("hands an action to the composer with the root's session, and keeps the same root", () => {
    const model = rooted(conversation);
    const [next, commands] = update(model, {
      type: "composer",
      msg: { type: "submit", terminal: "t1", status: "idle" },
    });
    assert.equal(next, model);
    assert.deepEqual(commands, [{ type: "composer.submit", terminal: "t1", status: "idle", shellPrefix: "$", shown }]);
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

  it("never names a command of the composer as the root's observe", () => {
    for (const { command } of ACTIONS) assert.notEqual(command.type, "observe");
    assert.ok(ACTIONS.every(({ command }) => command.type.startsWith("composer.")));
  });
});
