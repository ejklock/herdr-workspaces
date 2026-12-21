import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LogFile, loopReports, type LogHost } from "#adapters/log.ts";
import type { Command } from "#ui/conversation/model.ts";

// The developer log over an in-memory host: a file in the app home that every window reads and writes back whole, with a
// write that rejects when the file changed since it was read. A host call that never settles is ended by the clock's wait,
// which the test lets pass by hand.

const PATH = "/home/app/logs/agents.log";
const NOON = Date.UTC(2026, 11, 21, 12, 0, 0);
const STAMP = "2026-12-21T12:00:00.000Z";

type Script = {
  /** Reads (counted from 1) that never settle. */
  readsHang?: number[];
  /** Writes (counted from 1) that never settle. */
  writesHang?: number[];
  /** Reads (counted from 1) after which another window changes the file, so the write that follows is stale. */
  changedAfterRead?: number[];
  /** Reads (counted from 1) that reject. */
  readsFail?: number[];
  /** What every read waits for before it answers. */
  gate?: Promise<void>;
};

/** A host over one in-memory file, with a clock whose waits end only when the test fires them. */
function memoryHost(script: Script = {}) {
  const files = new Map<string, string>();
  const state = { reads: 0, writes: 0, waiting: [] as (() => void)[] };
  const never = <T>(): Promise<T> => new Promise<T>(() => {});
  const host: LogHost = {
    appHome: () => "/home/app",
    readTextFile: async (path) => {
      state.reads += 1;
      const n = state.reads;
      if (script.readsHang?.includes(n)) return never();
      if (script.readsFail?.includes(n)) throw new Error("cannot read");
      await script.gate;
      const text = files.get(path) ?? null;
      if (script.changedAfterRead?.includes(n)) files.set(path, `${text ?? ""}another window ${n}\n`);
      return text;
    },
    writeTextFile: async (path, text, expected) => {
      state.writes += 1;
      if (script.writesHang?.includes(state.writes)) return never();
      if ((files.get(path) ?? null) !== expected) throw new Error("the file changed since it was read");
      files.set(path, text);
      return null;
    },
    clock: {
      now: () => NOON,
      sleep: () => new Promise<void>((resolve) => state.waiting.push(resolve)),
    },
  };
  /** Ends every wait of the clock, as the time passing would. */
  const timeoutPasses = (): void => {
    for (const resolve of state.waiting.splice(0)) resolve();
  };
  const lines = (): string[] => (files.get(PATH) ?? "").split("\n").filter((line) => line !== "");
  return { host, files, state, timeoutPasses, lines };
}

/** Lets every promise that is ready run, which the writer's chain needs. */
async function turns(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn must finish before the next
    await new Promise((resolve) => setImmediate(resolve));
  }
}

const stamped = (message: string): string => `${STAMP} chat-view: ${message}`;

describe("the first line", () => {
  it("creates logs/agents.log in the app home: one line, the time, who wrote it and the message", async () => {
    const { host, files, state } = memoryHost();
    new LogFile(host, "agents.log").write("chat-view", "the terminal is gone");
    await turns();
    assert.equal(files.get(PATH), `${stamped("the terminal is gone")}\n`);
    assert.equal(state.writes, 1);
  });

  it("keeps the log on one line per warning, whatever the message holds", async () => {
    const { host, lines } = memoryHost();
    new LogFile(host, "agents.log").write("chat-view", "first\nsecond");
    await turns();
    assert.deepEqual(lines(), [stamped("first second")]);
  });
});

describe("the size of the file", () => {
  const seeded = (count: number): string =>
    `${Array.from({ length: count }, (_, index) => `old ${index + 1}`).join("\n")}\n`;

  it("keeps all 200 lines when the 200th arrives", async () => {
    const { host, files, lines } = memoryHost();
    files.set(PATH, seeded(199));
    new LogFile(host, "agents.log").write("chat-view", "new");
    await turns();
    assert.equal(lines().length, 200);
    assert.equal(lines()[0], "old 1");
    assert.equal(lines().at(-1), stamped("new"));
  });

  it("drops the oldest line when the 201st arrives", async () => {
    const { host, files, lines } = memoryHost();
    files.set(PATH, seeded(200));
    new LogFile(host, "agents.log").write("chat-view", "new");
    await turns();
    assert.equal(lines().length, 200);
    assert.equal(lines()[0], "old 2");
    assert.equal(lines().at(-1), stamped("new"));
  });
});

describe("a file that another window changed", () => {
  it("retries once from a fresh read, so both windows' lines are in the file", async () => {
    const { host, lines, state } = memoryHost({ changedAfterRead: [1] });
    new LogFile(host, "agents.log").write("chat-view", "mine");
    await turns();
    assert.deepEqual(lines(), ["another window 1", stamped("mine")]);
    assert.equal(state.reads, 2);
  });

  it("drops the line when the retry is stale too, and the next line lands", async () => {
    const { host, lines } = memoryHost({ changedAfterRead: [1, 2] });
    const log = new LogFile(host, "agents.log");
    log.write("chat-view", "lost");
    log.write("chat-view", "kept");
    await turns();
    assert.deepEqual(lines(), ["another window 1", "another window 2", stamped("kept")]);
  });

  it("drops the line when the file cannot be read, and the next line lands", async () => {
    const { host, lines } = memoryHost({ readsFail: [1] });
    const log = new LogFile(host, "agents.log");
    log.write("chat-view", "lost");
    log.write("chat-view", "kept");
    await turns();
    assert.deepEqual(lines(), [stamped("kept")]);
  });
});

describe("a host call that never settles", () => {
  it("drops the line of a read after the timeout, and the next line lands", async () => {
    const { host, lines, timeoutPasses } = memoryHost({ readsHang: [1] });
    const log = new LogFile(host, "agents.log");
    log.write("chat-view", "lost");
    log.write("chat-view", "kept");
    await turns();
    assert.deepEqual(lines(), [], "the chain moved on before the timeout");
    timeoutPasses();
    await turns();
    assert.deepEqual(lines(), [stamped("kept")]);
  });

  it("drops the line of a write after the timeout, and the next line lands", async () => {
    const { host, lines, timeoutPasses } = memoryHost({ writesHang: [1] });
    const log = new LogFile(host, "agents.log");
    log.write("chat-view", "lost");
    log.write("chat-view", "kept");
    await turns();
    assert.deepEqual(lines(), [], "the chain moved on before the timeout");
    timeoutPasses();
    await turns();
    assert.deepEqual(lines(), [stamped("kept")]);
  });
});

describe("a burst of lines while one is being written", () => {
  it("holds 8 lines, drops the newer ones, and writes the held ones in order", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { host, lines } = memoryHost({ gate });
    const log = new LogFile(host, "agents.log");
    for (let number = 1; number <= 10; number += 1) log.write("chat-view", `line ${number}`);
    release();
    await turns();
    assert.deepEqual(
      lines(),
      Array.from({ length: 8 }, (_, index) => stamped(`line ${index + 1}`)),
    );
  });

  it("takes a line again once the held ones are written", async () => {
    const { host, lines } = memoryHost();
    const log = new LogFile(host, "agents.log");
    for (let number = 1; number <= 8; number += 1) log.write("chat-view", `line ${number}`);
    await turns();
    log.write("chat-view", "line 9");
    await turns();
    assert.equal(lines().length, 9);
    assert.equal(lines().at(-1), stamped("line 9"));
  });
});

describe("what the root program's loop reports", () => {
  const observe: Command = { type: "observe", shown: undefined, open: [] };

  it("writes a failed command to the log, and answers the message the program takes for it", async () => {
    const { host, lines } = memoryHost();
    const reports = loopReports(new LogFile(host, "agents.log"), "chat-view");
    const answer = reports.commandFailed(observe, new Error("no terminal"));
    await turns();
    assert.deepEqual(answer, { type: "commandFailed", command: "observe", why: "Error: no terminal" });
    assert.deepEqual(lines(), [stamped('The command "observe" failed: Error: no terminal')]);
  });

  it("writes a warning of the loop to the log", async () => {
    const { host, lines } = memoryHost();
    loopReports(new LogFile(host, "agents.log"), "chat-view").warn(
      "a command reached the host during a draw; they run after it",
    );
    await turns();
    assert.deepEqual(lines(), [stamped("a command reached the host during a draw; they run after it")]);
  });
});
