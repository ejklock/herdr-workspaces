// The session as the root program's source and the command that tells it what the chat sees, run against a real session
// whose host calls are fakes: no kit and no Herdr.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { SourceHost } from "@herdr-ade/view-program";
import type { SessionAdapter, SessionState, ShownTerminal } from "#chat-view/session.ts";
import { conversationAdapters, linkSession, sessionSource, SESSION_SOURCE } from "#adapters/session.ts";
import type { Msg } from "#ui/conversation/model.ts";

const never = <T>(): Promise<T> => new Promise<T>(() => {});

/** The host a source is started with; this source runs no task of its own. */
const noHost: SourceHost = { spawn: () => ({ cancel: () => undefined, is_done: () => true }) };

const clock = { now: () => 0, sleep: () => never<void>() };
const exec = async () => ({ code: 0, stdout: "", stderr: "" });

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

const shown: ShownTerminal = { terminal: "t1", machine: null, local: true, programKey: "claude", turn: 1 };
const open = new Set(["t1"]);

/** A link whose `hc get` fails at once, so the session reports "can't tell" a moment after it is asked about the terminal. */
function failingLink(adapterFor: () => SessionAdapter | undefined = () => adapter) {
  return linkSession({
    hc: async () => ({ code: 1, stdout: "", stderr: "no such terminal" }),
    adapterFor,
    exec,
    clock,
    worksIn: () => undefined,
  });
}

/**
 * Waits until `done` holds, letting what is ready run between looks.
 *
 * @param {() => boolean} done - Whether what the test waits for has happened.
 * @param {number} [most=200] - The most looks.
 * @throws {Error} When `done` still does not hold after the looks, naming it.
 */
async function until(done: () => boolean, most = 200): Promise<void> {
  for (let look = 0; look < most && !done(); look += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each look must finish before the state is read again
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  if (!done()) throw new Error(`still waiting after ${most} looks for: ${done}`);
}

/** Lets the promises that are ready run, for a test that asserts nothing happened: what it waits for is not drawn anywhere. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn must finish before the next
    await Promise.resolve();
  }
}

describe("the session as a source of messages", () => {
  it("runs the bookkeeping before the message, with the state the session has at that moment", async () => {
    const link = failingLink();
    const log: string[] = [];
    const states: SessionState[] = [];
    const source = sessionSource(link, (state) => {
      log.push("bookkeeping");
      states.push(state);
      assert.deepEqual(state, link.session.state());
    });
    source.start((msg: Msg) => {
      log.push(msg.type);
      if (msg.type === "sessionChanged") states.push(msg.state);
    }, noHost);
    link.session.observe({ shown, open });
    await until(() => log.includes("sessionChanged"));
    await settle();
    assert.deepEqual(log, ["bookkeeping", "sessionChanged"]);
    assert.equal(states[0]?.kind, "cant-tell");
    assert.equal(states[1], states[0]);
  });

  it("is the source named session", () => {
    assert.equal(sessionSource(failingLink(), () => undefined).key, SESSION_SOURCE);
    assert.equal(SESSION_SOURCE, "session");
  });

  it("runs neither the bookkeeping nor the message once the source has stopped", async () => {
    const link = failingLink();
    const log: string[] = [];
    const stop = sessionSource(link, () => log.push("bookkeeping")).start(() => log.push("message"), noHost);
    stop();
    link.session.observe({ shown, open });
    // Nothing is drawn and no timer runs here (the clock never sleeps), so the session's answer takes only promise turns.
    await settle();
    assert.deepEqual(log, []);
  });

  it("hears the session's changes again after a source starts anew", async () => {
    const link = failingLink();
    const log: string[] = [];
    const source = sessionSource(link, () => undefined);
    source.start(() => log.push("first"), noHost)();
    source.start(() => log.push("second"), noHost);
    link.session.observe({ shown, open });
    await until(() => log.length > 0);
    await settle();
    assert.deepEqual(log, ["second"]);
  });

  it("leaves a newer listener alone when an older one stops late", async () => {
    const link = failingLink();
    const log: string[] = [];
    const stopOlder = link.listen(() => log.push("older"));
    link.listen(() => log.push("newer"));
    stopOlder();
    link.session.observe({ shown, open });
    await until(() => log.length > 0);
    await settle();
    assert.deepEqual(log, ["newer"]);
  });

  it("lets a change that nobody listens for pass", async () => {
    const link = failingLink();
    link.session.observe({ shown, open });
    await until(() => link.session.state().kind === "cant-tell");
    assert.equal(link.session.state().kind, "cant-tell");
  });
});

describe("the command that tells the session what the chat sees", () => {
  const observe = (link: ReturnType<typeof failingLink>, terminal: ShownTerminal | undefined) =>
    conversationAdapters(link).observe({ type: "observe", shown: terminal, open: ["t1"] });

  it("answers with what the session says at once: finding, for a terminal whose adapter exists", () => {
    const link = failingLink();
    assert.deepEqual(observe(link, shown), { type: "sessionRead", state: { kind: "finding" } });
  });

  it("answers no conversation for a terminal whose program has no adapter", () => {
    const link = failingLink(() => undefined);
    assert.deepEqual(observe(link, shown), { type: "sessionRead", state: { kind: "no-conversation" } });
  });

  it("answers no conversation when the chat shows no terminal", () => {
    const link = failingLink();
    observe(link, shown);
    assert.deepEqual(observe(link, undefined), { type: "sessionRead", state: { kind: "no-conversation" } });
  });

  it("passes the open terminals to the session, which forgets a terminal that is no longer among them", async () => {
    const forgotten: string[] = [];
    let bindingAsked = false;
    const described = { foreground: { pid: 1, name: "claude", argv: ["claude"], cwd: "/work" } };
    const link = linkSession({
      hc: async () => ({ code: 0, stdout: JSON.stringify(described), stderr: "" }),
      adapterFor: () => ({
        ...adapter,
        bind: () => {
          bindingAsked = true;
          return never();
        },
        forget: (terminal) => void forgotten.push(terminal),
      }),
      exec,
      clock,
      worksIn: () => undefined,
    });
    const { observe: tell } = conversationAdapters(link);
    tell({ type: "observe", shown, open: ["t1"] });
    await until(() => bindingAsked);
    tell({ type: "observe", shown, open: ["t1"] });
    assert.deepEqual(forgotten, []);
    tell({ type: "observe", shown, open: [] });
    assert.deepEqual(forgotten, ["t1"]);
  });
});
