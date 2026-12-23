// The chat view's root program on a scripted host: the session reaches it as a source, what the chat sees is read at each
// draw, and a command runs after the draw that asked for it. The screen it draws is a fake that records what it was given.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mountOnScriptedHost, type ScriptedHost } from "@herdr-ade/view-program/testing";
import type { Adapters, SourceSub } from "@herdr-ade/view-program";
import type { SessionAdapter, SessionState, ShownTerminal } from "#chat-view/session.ts";
import { composerAdapters, type ComposerStore } from "#adapters/composer.ts";
import { conversationAdapters, linkSession, sessionSource, type SessionLink } from "#adapters/session.ts";
import type { AppSeen, Command, Msg, ObserveCommand, Seen } from "#ui/conversation/model.ts";
import { conversationProgram, MENU_FOLLOW_MS } from "#ui/conversation/program.ts";
import type { ScreenHandles } from "#ui/conversation/view.ts";
import { idleField, restingAgent, restingField, restingFieldAdapters } from "./resting-field.ts";

/** The composer's source for a test that has no composer: it starts, and says nothing. */
const idleComposer: SourceSub<Msg> = { key: "composer", kind: "source", start: () => () => undefined };

/** The whole set of adapters for a test that runs no command of the composer: its adapters are there, over a store nothing calls. */
const withComposer = (observe: Adapters<ObserveCommand, Msg>): Adapters<Command, Msg> => ({
  ...observe,
  ...composerAdapters({} as ComposerStore, () => undefined),
  ...restingFieldAdapters(),
});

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
const nothingShown: Seen = { shown: undefined, open: [], recheck: undefined };

/** What a screen was asked to draw. */
function fakeScreen() {
  const drawn: SessionState[] = [];
  return {
    drawn,
    handles: {
      keyboard: {} as ScreenHandles["keyboard"],
      clocks: {} as ScreenHandles["clocks"],
      screen: {
        draw: (session: SessionState) => {
          drawn.push(session);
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
      {
        seen: () => nothingShown,
        session: sessionSource(link, () => undefined),
        composer: idleComposer,
        fieldSeen: restingField,
        ...restingAgent,
        field: idleField,
      },
      screen.handles,
    );
    const host = mountOnScriptedHost(program, { adapters: withComposer(conversationAdapters(link)), commandFailed });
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
      {
        seen: () => seen,
        session: sessionSource(counted, () => undefined),
        composer: idleComposer,
        fieldSeen: restingField,
        ...restingAgent,
        field: idleField,
      },
      screen.handles,
    );
    const host = mountOnScriptedHost(program, { adapters: withComposer(conversationAdapters(link)), commandFailed });
    await settled(host);
    for (const turn of [2, 3, 4]) {
      seen = { shown: { ...T1, turn }, open: ["t1"], recheck: undefined };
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
      {
        seen: () => nothingShown,
        session: sessionSource(counted, () => undefined),
        composer: idleComposer,
        fieldSeen: restingField,
        ...restingAgent,
        field: idleField,
      },
      screen.handles,
    );
    const host = mountOnScriptedHost(program, { adapters: withComposer(conversationAdapters(link)), commandFailed });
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
    const state: { seen: Seen; observed: Command[]; rendersAtObserve: number[] } = {
      seen: { shown: T1, open: ["t1"], recheck: undefined },
      observed: [],
      rendersAtObserve: [],
    };
    const screen = fakeScreen();
    const link = failingLink();
    let host: ScriptedHost | undefined;
    const adapters: Adapters<ObserveCommand, Msg> = {
      observe: (cmd) => {
        state.observed.push(cmd);
        state.rendersAtObserve.push(host?.renders ?? 0);
      },
    };
    const program = conversationProgram(
      {
        seen: () => state.seen,
        session: sessionSource(link, () => undefined),
        composer: idleComposer,
        fieldSeen: restingField,
        ...restingAgent,
        field: idleField,
      },
      screen.handles,
    );
    host = mountOnScriptedHost(program, { adapters: withComposer(adapters), commandFailed, renderGuard: "throw" });
    return { host, state };
  }

  // The scripted host throws when a command is queued while the view is drawn (`renderGuard: "throw"`), so a draw that asked
  // for one would fail the test; the render count shows the observe ran after the first draw. A flag the fake screen sets
  // around its own draw would show nothing more: the draw is one synchronous call.
  it("runs the observe after the first draw, and no draw asks for a command", async () => {
    const { host, state } = start();
    await settled(host);
    assert.equal(state.observed.length, 1);
    assert.ok((state.rendersAtObserve[0] ?? 0) >= 1, "the observe ran before any draw");
  });

  it("sends no second observe for a sight that did not change, and one when a turn ends", async () => {
    const { host, state } = start();
    await settled(host);
    host.invalidate();
    await settled(host);
    assert.equal(state.observed.length, 1);
    state.seen = { shown: { ...T1, turn: 2 }, open: ["t1"], recheck: undefined };
    host.invalidate();
    await settled(host);
    assert.equal(state.observed.length, 2);
    assert.deepEqual(state.observed[1], { type: "observe", shown: { ...T1, turn: 2 }, open: ["t1"] });
  });
});

describe("the completion menu's follow on the root program", () => {
  it("is a tick of its own that carries what the host reads then, and asks for each list once", async () => {
    const screen = fakeScreen();
    let time = 1_000;
    const read: string[] = [];
    /** A session that shows a conversation from the start, without which the menu follows nothing. */
    const talking: SourceSub<Msg> = {
      key: "talking",
      kind: "source",
      start: (send) => {
        const state = { kind: "conversation", source: {}, turns: [], epoch: 0, earlier: "beginning" };
        send({ type: "sessionChanged", state: state as unknown as SessionState });
        return () => undefined;
      },
    };
    const program = conversationProgram(
      {
        seen: () => nothingShown,
        session: talking,
        composer: idleComposer,
        fieldSeen: restingField,
        ...restingAgent,
        app: (): AppSeen => ({
          ...restingAgent.app(),
          row: { address: "t1", status: "idle", program: undefined },
        }),
        fieldNow: () => ({ held: "t1", text: "/", caret: 1, shell: false, now: time }),
        field: idleField,
      },
      screen.handles,
    );
    const adapters = {
      ...withComposer({ observe: () => undefined }),
      "composer.readList": (command: Extract<Command, { type: "composer.readList" }>) => {
        read.push(`${command.ticket.kind} ${command.ticket.terminal} ${command.ticket.token}`);
        return {
          type: "composer",
          msg: { type: "menuAnswered", ticket: command.ticket, answer: { kind: "unknown", reason: "none" }, now: time },
        } satisfies Msg;
      },
    } as Adapters<Command, Msg>;
    const host = mountOnScriptedHost(
      { ...program, init: () => program.init({ terminal: "t1" }) },
      { adapters, commandFailed },
    );
    await settled(host);
    assert.deepEqual(read, []);
    host.advance(MENU_FOLLOW_MS);
    await host.idle();
    assert.deepEqual(read, ["command t1 1"]);
    time += MENU_FOLLOW_MS;
    host.advance(10 * MENU_FOLLOW_MS);
    await host.idle();
    assert.deepEqual(read, ["command t1 1"], "a follow that changes nothing asked for another read");
  });
});
