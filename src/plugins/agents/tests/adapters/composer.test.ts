// The composer's adapters and its source, against a store whose methods a test scripts: an adapter starts the store's
// method once and answers at once, so a send that never ends holds nothing up, and the store's changes reach the program
// through the source. Neither the kit nor Herdr is imported.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { SourceHost } from "@herdr-ade/view-program";
import {
  composerAdapters,
  composerSource,
  COMPOSER_SOURCE,
  listAdapters,
  type ComposerStore,
} from "#adapters/composer.ts";
import { SharedComposer, type ComposerView } from "#ui/composer/store.ts";
import type { Shown } from "#chat-view/pending.ts";
import type { ComposerCommand, ListCommand } from "#ui/composer/model.ts";
import type { Msg } from "#ui/conversation/model.ts";
import { recordingField } from "../ui/composer/recording-field.ts";

const never = <T>(): Promise<T> => new Promise<T>(() => {});

const shown: Shown = { session: "m:/work/one.jsonl", turns: [] };

/** The store's methods as a test scripts them: what each was called with, in order, and what each returns. */
function scriptedStore(returns: (method: string) => unknown = () => Promise.resolve()) {
  const calls: { method: string; args: unknown[] }[] = [];
  const method =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push({ method: name, args });
      return returns(name);
    };
  const store: ComposerStore = {
    press: method("press") as ComposerStore["press"],
    sendAnyway: method("sendAnyway") as ComposerStore["sendAnyway"],
    submit: method("submit") as ComposerStore["submit"],
    submitOther: method("submitOther") as ComposerStore["submitOther"],
    sendQueuedNow: method("sendQueuedNow") as ComposerStore["sendQueuedNow"],
    interrupt: method("interrupt") as ComposerStore["interrupt"],
    pasteWithoutText: method("pasteWithoutText") as ComposerStore["pasteWithoutText"],
    setMode: method("setMode") as ComposerStore["setMode"],
    editQueued: method("editQueued") as ComposerStore["editQueued"],
    removeQueued: method("removeQueued") as ComposerStore["removeQueued"],
    choose: method("choose") as ComposerStore["choose"],
    attach: method("attach") as ComposerStore["attach"],
    detach: method("detach") as ComposerStore["detach"],
  };
  return { store, calls };
}

const changed: Msg = { type: "composer", msg: { type: "changed" } };

/** Every command with the store method it runs and the arguments that method takes. */
const TABLE: readonly { command: ComposerCommand; method: string; args: unknown[] }[] = [
  {
    command: {
      type: "composer.press",
      terminal: "t1",
      status: "idle",
      text: "hello",
      button: "send",
      shellPrefix: "!",
      shown,
    },
    method: "press",
    args: ["t1", "hello", "send", "idle", "!", shown],
  },
  {
    command: {
      type: "composer.sendAnyway",
      terminal: "t1",
      status: "working",
      text: "hello",
      button: "stop",
      shellPrefix: "!",
      shown,
    },
    method: "sendAnyway",
    args: ["t1", "hello", "stop", "working", "!", shown],
  },
  {
    command: {
      type: "composer.submit",
      terminal: "t1",
      status: undefined,
      text: "hello",
      button: "send",
      shellPrefix: "$",
      shown,
    },
    method: "submit",
    args: ["t1", "hello", "send", undefined, "$", shown],
  },
  {
    command: {
      type: "composer.submitOther",
      terminal: "t1",
      status: "done",
      text: "hello",
      button: "stop",
      shellPrefix: "!",
      shown,
    },
    method: "submitOther",
    args: ["t1", "hello", "stop", "done", "!", shown],
  },
  {
    command: { type: "composer.sendQueuedNow", terminal: "t1", id: 4, status: "working", shown },
    method: "sendQueuedNow",
    args: ["t1", 4, "working", shown],
  },
  {
    command: { type: "composer.interrupt", terminal: "t1", status: "working" },
    method: "interrupt",
    args: ["t1", "working"],
  },
  { command: { type: "composer.pasteWithoutText", terminal: "t1" }, method: "pasteWithoutText", args: ["t1"] },
  { command: { type: "composer.setMode", terminal: "t1", mode: "queue" }, method: "setMode", args: ["t1", "queue"] },
  { command: { type: "composer.editQueued", terminal: "t1", id: 2 }, method: "editQueued", args: ["t1", 2] },
  { command: { type: "composer.removeQueued", terminal: "t1", id: 2 }, method: "removeQueued", args: ["t1", 2] },
  { command: { type: "composer.choose", terminal: "t1" }, method: "choose", args: ["t1"] },
  {
    command: { type: "composer.drop", terminal: "t1", paths: ["/work/a.txt"] },
    method: "attach",
    args: ["t1", ["/work/a.txt"]],
  },
  {
    command: { type: "composer.detach", terminal: "t1", path: "/work/a.txt" },
    method: "detach",
    args: ["t1", "/work/a.txt"],
  },
];

/** Runs the adapter of a command, whatever its type, the way the loop does. */
function run(adapters: ReturnType<typeof composerAdapters>, command: ComposerCommand): unknown {
  const adapter = adapters[command.type] as (cmd: ComposerCommand) => unknown;
  return adapter(command);
}

/** Lets the promises that are ready run, and the rejections nobody handles be reported. */
async function turns(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn must finish before the next
    await new Promise((resolve) => setImmediate(resolve));
  }
}

describe("the adapter of each command of the card", () => {
  it("has an adapter for every command and no other", () => {
    const adapters = composerAdapters(scriptedStore().store, () => undefined);
    const named = new Set(Object.keys(adapters));
    assert.deepEqual(named, new Set(TABLE.map(({ command }) => command.type)));
  });

  for (const { command, method, args } of TABLE) {
    it(`calls the store's ${method} once with the data of ${command.type}, and answers a change at once`, () => {
      const { store, calls } = scriptedStore(() => never());
      const answer = run(
        composerAdapters(store, () => undefined),
        command,
      );
      assert.equal(
        answer instanceof Promise,
        false,
        "the adapter returned a promise, which the loop's task would await",
      );
      assert.deepEqual(answer, changed);
      assert.deepEqual(calls, [{ method, args }]);
    });
  }

  it("never lets a send that does not end hold up what comes after it", () => {
    const { store, calls } = scriptedStore(() => never());
    const adapters = composerAdapters(store, () => undefined);
    const send = TABLE[0]?.command;
    assert.ok(send !== undefined);
    run(adapters, send);
    run(adapters, send);
    assert.equal(calls.length, 2, "the second press waited for the first");
  });
});

describe("a store method that rejects", () => {
  it("writes one line to the log naming the command and why, and leaves no unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const hear = (reason: unknown): void => void unhandled.push(reason);
    process.on("unhandledRejection", hear);
    try {
      const lines: string[] = [];
      const { store } = scriptedStore(() => Promise.reject(new Error("the host fell over")));
      const press = TABLE[0]?.command;
      assert.ok(press !== undefined);
      assert.deepEqual(
        run(
          composerAdapters(store, (line) => lines.push(line)),
          press,
        ),
        changed,
      );
      await turns();
      assert.deepEqual(lines, ['The command "composer.press" failed: Error: the host fell over']);
      assert.deepEqual(unhandled, []);
    } finally {
      process.off("unhandledRejection", hear);
    }
  });

  it("writes nothing for a method that settles", async () => {
    const lines: string[] = [];
    const { store } = scriptedStore();
    for (const { command } of TABLE)
      run(
        composerAdapters(store, (line) => lines.push(line)),
        command,
      );
    await turns();
    assert.deepEqual(lines, []);
  });

  it("lets a method that throws at once reach the loop, which reports it as a failed command", () => {
    const { store } = scriptedStore((method) => {
      if (method === "setMode") throw new Error("no such terminal");
      return Promise.resolve();
    });
    const setMode = TABLE.find(({ method }) => method === "setMode")?.command;
    assert.ok(setMode !== undefined);
    assert.throws(
      () =>
        run(
          composerAdapters(store, () => undefined),
          setMode,
        ),
      /no such terminal/,
    );
  });
});

describe("the store as a source of messages", () => {
  const host: SourceHost = { spawn: () => ({ cancel: () => undefined, is_done: () => true }) };

  /**
   * A shared composer whose seats and drafts a test can look at: it keeps each view opened, counts the leaves, keeps the
   * draft of each terminal and tells every view that opened that the store changed.
   */
  function recordingShared() {
    const views: ComposerView[] = [];
    const drafts = new Map<string, string>();
    let leaves = 0;
    return {
      views,
      drafts,
      changed: () => views.forEach((view) => view.changed()),
      leaves: () => leaves,
      shared: {
        open: (view: ComposerView) => {
          views.push(view);
          return () => void (leaves += 1);
        },
        composer: { draft: (terminal: string) => drafts.get(terminal) ?? "" },
      },
    };
  }

  const seatOf = { terminal: () => "t1", shown: () => undefined };

  it("is the source named composer", () => {
    const { shared } = recordingShared();
    assert.equal(composerSource(shared, seatOf, recordingField().field).key, COMPOSER_SOURCE);
    assert.equal(COMPOSER_SOURCE, "composer");
  });

  it("opens the store for the terminal and the shown turns the pane has when it is asked", () => {
    const { shared, views } = recordingShared();
    let terminal: string | undefined = "t1";
    let current: Shown | undefined = shown;
    composerSource(shared, { terminal: () => terminal, shown: () => current }, recordingField().field).start(
      () => undefined,
      host,
    );
    assert.equal(views.length, 1);
    assert.equal(views[0]?.terminal(), "t1");
    assert.equal(views[0]?.shown(), shown);
    terminal = undefined;
    current = undefined;
    assert.equal(views[0]?.terminal(), undefined);
    assert.equal(views[0]?.shown(), undefined);
  });

  it("opens the store when the loop starts it, and not before", () => {
    const { shared, views } = recordingShared();
    composerSource(shared, seatOf, recordingField().field);
    assert.equal(views.length, 0);
  });

  it("leaves the store when stopped, once", () => {
    const { shared, leaves } = recordingShared();
    const stop = composerSource(shared, seatOf, recordingField().field).start(() => undefined, host);
    assert.equal(leaves(), 0);
    stop();
    assert.equal(leaves(), 1);
  });

  it("sends a change for each change of the store", async () => {
    const store = new SharedComposer({
      hc: async () => ({ code: 0, stdout: "", stderr: "" }),
      pickFiles: async () => null,
      sizeOf: async () => 12,
      isLocal: () => true,
      promptReader: () => undefined,
      after: () => undefined,
      now: () => 0,
    });
    const log: string[] = [];
    composerSource(store, seatOf, recordingField().field).start(
      (msg: Msg) => log.push(msg.type === "composer" ? msg.msg.type : msg.type),
      host,
    );
    await store.composer.attach("t1", []);
    await store.composer.attach("t1", []);
    assert.deepEqual(log, ["changed", "changed"]);
  });

  it("hears the store no more once stopped, and still the store of the pane that has not", async () => {
    const store = new SharedComposer({
      hc: async () => ({ code: 0, stdout: "", stderr: "" }),
      pickFiles: async () => null,
      sizeOf: async () => 12,
      isLocal: () => true,
      promptReader: () => undefined,
      after: () => undefined,
      now: () => 0,
    });
    const heard: string[] = [];
    const seat = { terminal: () => "t1", shown: () => undefined };
    const stopFirst = composerSource(store, seat, recordingField().field).start(() => heard.push("first"), host);
    composerSource(store, seat, recordingField().field).start(() => heard.push("second"), host);
    stopFirst();
    await store.composer.attach("t1", []);
    assert.deepEqual(heard, ["second"]);
  });

  describe("the field the store's change reaches first", () => {
    /** Starts a pane's source over the field; what the field held when each change message was sent is logged. */
    function started(recording: ReturnType<typeof recordingShared>, field: ReturnType<typeof recordingField>["field"]) {
      const sent: string[] = [];
      composerSource(recording.shared, seatOf, field).start(
        () => void sent.push(`message after ${field.value()}`),
        host,
      );
      return sent;
    }

    it("takes the draft the store keeps for its terminal before the change is sent", () => {
      const store = recordingShared();
      const { field, told } = recordingField({ holds: "t1", text: "hello" });
      const sent = started(store, field);
      store.drafts.set("t1", "");
      store.changed();
      assert.deepEqual(told, ['set ""']);
      assert.deepEqual(sent, ["message after "]);
    });

    it("sends the change though the field already holds the draft, and leaves the field alone", () => {
      const store = recordingShared();
      const { field, told } = recordingField({ holds: "t1", text: "hello" });
      const sent = started(store, field);
      store.drafts.set("t1", "hello");
      store.changed();
      assert.deepEqual(told, []);
      assert.deepEqual(sent, ["message after hello"]);
    });

    it("takes the draft of the terminal it holds, which the seat's terminal may not be, and leaves a field that holds none yet", () => {
      const store = recordingShared();
      const other = recordingField({ holds: "t2", text: "other" });
      const unfilled = recordingField({ text: "typed" });
      const sentOther = started(store, other.field);
      const sentUnfilled = started(store, unfilled.field);
      store.drafts.set("t1", "of the seat");
      store.drafts.set("t2", "of the field");
      store.changed();
      assert.deepEqual(other.told, ['set "of the field"']);
      assert.deepEqual(unfilled.told, []);
      assert.deepEqual(sentOther, ["message after of the field"]);
      assert.deepEqual(sentUnfilled, ["message after typed"]);
    });

    it("is taken by each pane on the terminal on the store's change, and by none while the store reports none", () => {
      const store = recordingShared();
      const first = recordingField({ holds: "t1", text: "hello" });
      const second = recordingField({ holds: "t1", text: "hello" });
      started(store, first.field);
      started(store, second.field);
      store.drafts.set("t1", "");
      assert.deepEqual([first.told, second.told], [[], []]);
      store.changed();
      assert.deepEqual([first.told, second.told], [['set ""'], ['set ""']]);
    });
  });
});

describe("the list's adapters", () => {
  /** The adapters over a screen that records what it was told, and a log that records what was reported. */
  function listed(over: { open?: () => void; leave?: () => void } = {}) {
    const told: string[] = [];
    const reports: string[] = [];
    const built = listAdapters({
      screen: {
        open: over.open ?? ((key) => void told.push(`open ${key}`)),
        leave: over.leave ?? (() => void told.push("leave")),
      },
      report: (message) => void reports.push(message),
    });
    return { built, told, reports };
  }

  const run = (built: ReturnType<typeof listed>["built"], command: ListCommand): unknown =>
    (built[command.type] as (cmd: ListCommand) => unknown)(command);

  const OPEN: ListCommand = { type: "composer.openEntry", key: "toolu_agent_1" };
  const LEAVE: ListCommand = { type: "composer.leaveSubAgent" };

  it("have an adapter for every command and no other", () => {
    assert.deepEqual(Object.keys(listed().built).sort(), ["composer.leaveSubAgent", "composer.openEntry"]);
  });

  it("opens the entry on the screen once and answers that the card is drawn again", () => {
    const { built, told } = listed();
    assert.deepEqual(run(built, OPEN), changed);
    assert.deepEqual(told, ["open toolu_agent_1"]);
  });

  it("leaves the sub-agent's view on the screen once and answers that the card is drawn again", () => {
    const { built, told } = listed();
    assert.deepEqual(run(built, LEAVE), changed);
    assert.deepEqual(told, ["leave"]);
  });

  it("answers all the same, and writes the line to the log, when opening the entry throws", () => {
    const { built, reports } = listed({
      open: () => {
        throw new Error("no such entry");
      },
    });
    assert.deepEqual(run(built, OPEN), changed);
    assert.deepEqual(reports, ['The command "composer.openEntry" failed: Error: no such entry']);
  });

  it("answers all the same, and writes the line to the log, when leaving the sub-agent's view throws", () => {
    const { built, reports } = listed({
      leave: () => {
        throw new Error("no main conversation");
      },
    });
    assert.deepEqual(run(built, LEAVE), changed);
    assert.deepEqual(reports, ['The command "composer.leaveSubAgent" failed: Error: no main conversation']);
  });
});
