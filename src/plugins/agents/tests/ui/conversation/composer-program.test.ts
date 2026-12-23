// The chat's root program with a real composer store on a scripted host: the actions of the card reach the store as
// commands that start its methods and answer at once, so a send that never answers is neither timed out nor lost when
// the view closes, and every pane that shares the store redraws on its changes.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mountOnScriptedHost, type ScriptedHost } from "@herdr-ade/view-program/testing";
import { LogWriter } from "@herdr-ade/kernel";
import type { Adapters } from "@herdr-ade/view-program";
import type { Turn } from "@herdr-ade/agent-port";
import { composerAdapters, composerSource } from "#adapters/composer.ts";
import { conversationAdapters, loopReports, sessionSource, type SessionLink } from "#adapters/session.ts";
import { SharedComposer } from "#ui/composer/store.ts";
import type { ImageSource } from "#chat-view/images.ts";
import type { ChatSession, SessionState } from "#chat-view/session.ts";
import type { ComposerModel, ComposerMsg } from "#ui/composer/model.ts";
import type { Command, Msg, Seen } from "#ui/conversation/model.ts";
import { conversationProgram } from "#ui/conversation/program.ts";
import type { LentParts, ScreenHandles } from "#ui/conversation/view.ts";
import { recordingField } from "../composer/recording-field.ts";
import { idleField, restingAgent, restingField, restingFieldAdapters, restingMenu } from "./resting-field.ts";

const answered = { code: 0, stdout: "", stderr: "" };

const source: ImageSource = { target: { terminal: "t1", machine: null, local: true }, transcript: "/work/one.jsonl" };
const turns: readonly Turn[] = [{ id: "turn-1", items: [], startedAt: 1, endedAt: 2, finished: true }];
const conversation: SessionState = {
  kind: "conversation",
  source,
  turns,
  epoch: 1,
  earlier: "none",
  notice: undefined,
  permissionLabel: undefined,
  shellPrefix: "!",
};

const nothingShown: Seen = { shown: undefined, open: [], recheck: undefined };

/** The session as the program reaches it: it always reports the conversation, and is told what the chat sees. */
const link: SessionLink = {
  session: { observe: () => undefined, state: () => conversation } as unknown as ChatSession,
  listen: () => () => undefined,
};

/**
 * A real shared composer over a host whose `hc send` waits until the test lets it go, and what it then answers.
 *
 * @param {typeof answered} reply - What a send answers once let go.
 * @returns The store, the `hc` calls it made and the function that lets the sends answer.
 */
function holdingStore(reply = answered) {
  const calls: string[][] = [];
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const store = new SharedComposer({
    hc: async (args) => {
      calls.push(args);
      if (args[0] !== "send") return answered;
      await gate;
      return reply;
    },
    pickFiles: async () => null,
    sizeOf: async () => 12,
    isLocal: () => true,
    promptReader: () => undefined,
    after: () => undefined,
    now: () => 0,
  });
  return { store, calls, release };
}

/** One chat on a scripted host over the store: the fake screen draws the session, keeps what it was drawn with, and gives the sender it was lent. */
function mounted(store: SharedComposer) {
  const lines: string[] = [];
  const failed: string[] = [];
  const draws: SessionState[] = [];
  const models: ComposerModel[] = [];
  const sender: { send: ((msg: ComposerMsg) => void) | undefined } = { send: undefined };
  const handles = {
    keyboard: {} as ScreenHandles["keyboard"],
    clocks: {} as ScreenHandles["clocks"],
    screen: {
      draw: (session: SessionState, { composer }: LentParts) => {
        draws.push(session);
        models.push(composer.model);
        sender.send = composer.send;
        return session.kind as never;
      },
    },
  };
  const program = conversationProgram(
    {
      seen: () => nothingShown,
      fieldSeen: restingField,
      ...restingAgent,
      menuSeen: restingMenu,
      session: sessionSource(link, () => undefined),
      composer: composerSource(store, { terminal: () => "t1", shown: () => undefined }, recordingField().field),
      field: idleField,
    },
    handles,
  );
  const log = new LogWriter(
    {
      appHome: () => "/home/app",
      readTextFile: async () => null,
      writeTextFile: async (_path, text) => void lines.push(text),
    },
    "agents.log",
  );
  const reports = loopReports(log, "chat-view");
  const composer = composerAdapters(store.composer, (line) => lines.push(line));
  const counted: string[] = [];
  const adapters = {
    ...conversationAdapters(link),
    ...restingFieldAdapters(),
    ...Object.fromEntries(
      Object.entries(composer).map(([type, adapter]) => [
        type,
        (command: never) => {
          counted.push(type);
          return (adapter as (cmd: never) => unknown)(command);
        },
      ]),
    ),
  } as Adapters<Command, Msg>;
  const host = mountOnScriptedHost(program, {
    adapters,
    commandFailed: (cmd, error) => {
      failed.push(cmd.type);
      return reports.commandFailed(cmd, error);
    },
  });
  return { host, lines, failed, draws, models, sender, counted };
}

/** Draws what the host would, then lets the commands that wait and their answers through. */
async function settled(host: ScriptedHost): Promise<void> {
  host.settle();
  await host.idle();
}

const submit: ComposerMsg = { type: "submit", terminal: "t1", status: "idle", text: "hello", button: "send" };
const sends = (calls: string[][]): string[][] => calls.filter((call) => call[0] === "send");

describe("a send of the card on the root program", () => {
  it("never ends, never times out: one `hc send`, no log line, no failed command, the card still disabled", async () => {
    const { store, calls, release } = holdingStore();
    const chat = mounted(store);
    await settled(chat.host);
    store.composer.edit("t1", "hello");
    chat.sender.send?.(submit);
    await settled(chat.host);
    assert.equal(sends(calls).length, 1);
    assert.equal(store.composer.card("t1", "idle").enabled, false);
    chat.host.advance(600_000);
    await chat.host.idle();
    assert.equal(sends(calls).length, 1, "the send was run again");
    assert.deepEqual(chat.lines, []);
    assert.deepEqual(chat.failed, []);
    assert.deepEqual(chat.host.takeTaskErrors(), []);
    assert.equal(store.composer.card("t1", "idle").enabled, false, "the card was enabled after the time passed");
    release();
  });

  it("settles in the store after the view closed, and draws nothing for that late change", async () => {
    const { store, release } = holdingStore({ code: 1, stdout: "", stderr: "the terminal refused it" });
    const chat = mounted(store);
    await settled(chat.host);
    store.composer.edit("t1", "hello");
    chat.sender.send?.(submit);
    await settled(chat.host);
    assert.equal(store.composer.card("t1", "idle").enabled, false);
    chat.host.close();
    const rendersBefore = chat.host.renders;
    const notifiesBefore = chat.host.notifies;
    release();
    await settled(chat.host);
    assert.equal(store.composer.card("t1", "idle").enabled, true, "the send never settled in the store");
    assert.equal(store.composer.card("t1", "idle").error, "the terminal refused it");
    assert.equal(chat.host.renders, rendersBefore);
    assert.equal(chat.host.notifies, notifiesBefore);
    assert.deepEqual(chat.failed, []);
  });

  it("asks for one command for two Enters, the second pressed before the store's change", async () => {
    const { store, release } = holdingStore();
    const chat = mounted(store);
    await settled(chat.host);
    store.composer.edit("t1", "hello");
    chat.sender.send?.(submit);
    chat.sender.send?.(submit);
    await settled(chat.host);
    assert.deepEqual(chat.counted, ["composer.submit"]);
    release();
  });

  it("makes one `hc send` for two Enters, the second pressed before the store's change", async () => {
    const { store, calls, release } = holdingStore();
    const chat = mounted(store);
    await settled(chat.host);
    store.composer.edit("t1", "hello");
    chat.sender.send?.(submit);
    chat.sender.send?.(submit);
    await settled(chat.host);
    assert.equal(sends(calls).length, 1);
    release();
    await settled(chat.host);
    assert.equal(sends(calls).length, 1);
  });

  it("sends nothing for a press whose text was typed over before its command ran, and leaves the card enabled", async () => {
    const { store, calls, release } = holdingStore();
    const chat = mounted(store);
    await settled(chat.host);
    store.composer.edit("t1", "hello");
    chat.sender.send?.(submit);
    store.composer.edit("t1", "hello and more");
    await settled(chat.host);
    assert.deepEqual(sends(calls), []);
    release();
    await settled(chat.host);
    assert.equal(store.composer.draft("t1"), "hello and more");
    assert.equal(store.composer.card("t1", "idle").enabled, true);
  });

  it("draws the card without its Send from the press, before the command has run, and with it again once the store reports", async () => {
    const { store, release } = holdingStore({ code: 1, stdout: "", stderr: "the terminal refused it" });
    const chat = mounted(store);
    await settled(chat.host);
    assert.equal(chat.models.at(-1)?.pressed, false);
    store.composer.edit("t1", "hello");
    chat.sender.send?.(submit);
    chat.host.render();
    assert.equal(chat.models.at(-1)?.pressed, true, "the card was drawn for the press as if nothing was pressed");
    await settled(chat.host);
    assert.equal(chat.models.at(-1)?.pressed, false, "the store reported a change and the card kept Send off");
    release();
  });

  it("draws again for a press the store changes nothing for, as the adapter answers a change", async () => {
    const { store } = holdingStore();
    const chat = mounted(store);
    await settled(chat.host);
    const rendersBefore = chat.host.renders;
    chat.sender.send?.({ type: "setMode", terminal: "t1", mode: "queue" });
    await settled(chat.host);
    assert.equal(chat.host.renders, rendersBefore + 1);
  });
});

describe("two chats sharing the store", () => {
  it("both redraw on a change of the store, and closing one leaves the other listening", async () => {
    const { store } = holdingStore();
    const first = mounted(store);
    const second = mounted(store);
    await settled(first.host);
    await settled(second.host);
    const before = [first.host.renders, second.host.renders];
    await store.composer.attach("t1", []);
    await settled(first.host);
    await settled(second.host);
    assert.equal(first.host.renders, (before[0] ?? 0) + 1);
    assert.equal(second.host.renders, (before[1] ?? 0) + 1);
    first.host.close();
    const closedAt = first.host.renders;
    await store.composer.attach("t1", []);
    await settled(second.host);
    assert.equal(first.host.renders, closedAt, "a closed chat drew");
    assert.equal(second.host.renders, (before[1] ?? 0) + 2, "the open chat stopped listening");
  });
});
