// The chat view's root program on a scripted host: the session reaches it as a source, what the chat sees is read at each
// draw, and a command runs after the draw that asked for it. The screen it draws is a fake that records what it was given.
// oxlint-disable-next-line typescript/triple-slash-reference -- an ambient declaration file has no import form
/// <reference path="../../../../../../types/gpui-kit.d.ts" />
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mountOnScriptedHost, type ScriptedHost } from "@herdr-ade/view-program/testing";
import type { Adapters } from "@herdr-ade/view-program";
import type { SessionAdapter, SessionState, ShownTerminal } from "#chat-view/session.ts";
import { conversationAdapters, linkSession, sessionSource, type SessionLink } from "#adapters/session.ts";
import type { Command, Msg, Seen } from "#ui/conversation/model.ts";
import { conversationProgram } from "#ui/conversation/program.ts";

const never = <T>(): Promise<T> => new Promise<T>(() => {});

const adapter: SessionAdapter = {
  newConversation: () => {
    throw new Error("the fake adapter makes no conversation");
  },
  bind: () => never(),
  forget: () => undefined,
  follow: () => {
    throw new Error("the fake adapter follows nothing");
  },
  commands: async () => ({ kind: "unknown", reason: "none" }),
};

/** A link to a real session whose `hc get` fails at once, so it reports "can't tell" soon after it is asked about a terminal. */
const failingLink = (): SessionLink =>
  linkSession({
    hc: async () => ({ code: 1, stdout: "", stderr: "no such terminal" }),
    adapterFor: () => adapter,
    exec: async () => ({ code: 0, stdout: "", stderr: "" }),
    clock: { now: () => 0, sleep: () => never<void>() },
  });

const T1: ShownTerminal = { terminal: "t1", machine: null, local: true, programKey: "claude", turn: 1 };
const nothingShown: Seen = { shown: undefined, open: [], recheck: false };

/** What a screen was asked to draw, and whether it was drawing at a given moment. */
function fakeScreen() {
  const drawn: SessionState[] = [];
  const state = { drawing: false };
  return {
    drawn,
    state,
    handles: {
      screen: {
        draw: (session: SessionState) => {
          state.drawing = true;
          drawn.push(session);
          state.drawing = false;
          return session.kind as never;
        },
      },
    },
  };
}

const commandFailed = (cmd: Command, error: unknown): Msg => ({
  type: "commandFailed",
  command: cmd.type,
  why: String(error),
});

/** Draws what the host would, then lets the commands that wait and their answers through. */
async function settled(host: ScriptedHost): Promise<void> {
  host.settle();
  await host.idle();
}

describe("the session as the root program's source", () => {
  it("draws once for one change of the session, with the state it reported", async () => {
    const link = failingLink();
    const screen = fakeScreen();
    const program = conversationProgram(
      { seen: () => nothingShown, session: sessionSource(link, () => undefined) },
      screen.handles,
    );
    const host = mountOnScriptedHost(program, { adapters: conversationAdapters(link), commandFailed });
    await settled(host);
    const rendersBefore = host.renders;
    link.session.observe({ shown: T1, open: new Set(["t1"]) });
    await settled(host);
    assert.equal(host.renders, rendersBefore + 1);
    assert.equal(screen.drawn.at(-1)?.kind, "cant-tell");
  });

  it("starts the source once, however often the model changes", async () => {
    const link = failingLink();
    let starts = 0;
    const counted: SessionLink = {
      session: link.session,
      listen: (heard) => {
        starts += 1;
        return link.listen(heard);
      },
    };
    let seen: Seen = nothingShown;
    const screen = fakeScreen();
    const program = conversationProgram(
      { seen: () => seen, session: sessionSource(counted, () => undefined) },
      screen.handles,
    );
    const host = mountOnScriptedHost(program, { adapters: conversationAdapters(link), commandFailed });
    await settled(host);
    for (const turn of [2, 3, 4]) {
      seen = { shown: { ...T1, turn }, open: ["t1"], recheck: false };
      host.invalidate();
      await settled(host);
    }
    assert.equal(starts, 1);
  });

  it("stops the source when the view closes, and draws nothing for a change after that", async () => {
    const link = failingLink();
    let stops = 0;
    const counted: SessionLink = {
      session: link.session,
      listen: (heard) => {
        const stop = link.listen(heard);
        return () => {
          stops += 1;
          stop();
        };
      },
    };
    const screen = fakeScreen();
    const program = conversationProgram(
      { seen: () => nothingShown, session: sessionSource(counted, () => undefined) },
      screen.handles,
    );
    const host = mountOnScriptedHost(program, { adapters: conversationAdapters(link), commandFailed });
    await settled(host);
    host.close();
    assert.equal(stops, 1);
    const drawsBefore = screen.drawn.length;
    link.session.observe({ shown: T1, open: new Set(["t1"]) });
    await settled(host);
    assert.equal(screen.drawn.length, drawsBefore);
  });
});

describe("telling the session what the chat sees", () => {
  /** A host that lets a test change what the chat sees, and keeps every observe the program asked for. */
  function start() {
    const state: { seen: Seen; observed: Command[]; rendersAtObserve: number[]; drawingAtObserve: boolean[] } = {
      seen: { shown: T1, open: ["t1"], recheck: false },
      observed: [],
      rendersAtObserve: [],
      drawingAtObserve: [],
    };
    const screen = fakeScreen();
    const link = failingLink();
    let host: ScriptedHost | undefined;
    const adapters: Adapters<Command, Msg> = {
      observe: (cmd) => {
        state.observed.push(cmd);
        state.rendersAtObserve.push(host?.renders ?? 0);
        state.drawingAtObserve.push(screen.state.drawing);
      },
    };
    const program = conversationProgram(
      { seen: () => state.seen, session: sessionSource(link, () => undefined) },
      screen.handles,
    );
    host = mountOnScriptedHost(program, { adapters, commandFailed, renderGuard: "throw" });
    return { host, state };
  }

  it("runs the observe after a draw, never while the screen draws", async () => {
    const { host, state } = start();
    await settled(host);
    assert.equal(state.observed.length, 1);
    assert.ok((state.rendersAtObserve[0] ?? 0) >= 1, "the observe ran before any draw");
    assert.deepEqual(state.drawingAtObserve, [false]);
  });

  it("sends no second observe for a sight that did not change, and one when a turn ends", async () => {
    const { host, state } = start();
    await settled(host);
    host.invalidate();
    await settled(host);
    assert.equal(state.observed.length, 1);
    state.seen = { shown: { ...T1, turn: 2 }, open: ["t1"], recheck: false };
    host.invalidate();
    await settled(host);
    assert.equal(state.observed.length, 2);
    assert.deepEqual(state.observed[1], { type: "observe", shown: { ...T1, turn: 2 }, open: ["t1"] });
  });
});
