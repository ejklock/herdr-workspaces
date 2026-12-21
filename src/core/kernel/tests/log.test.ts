// Test design: the warning log's writer, over an in-memory file that every window reads and writes back whole and a virtual
// clock whose waits end only when the test moves time. A host call takes the time the test gives it.
//
// | Case                | Scenario                                                    | Asserts                                              |
// | line format         | no file yet, a message with line breaks                     | one line: ISO time, who, message on one line         |
// | line time           | the host gives a clock, gives none, or one that is broken   | the clock's time; else the current time, no throw    |
// | line cap            | the file holds 199, 200 and 201 lines                       | the last 200 stay, the new one is last               |
// | pending bound       | nine lines while the first is being written                 | the first eight land in order, the ninth is dropped  |
// | room again          | the held lines are done                                     | a later line lands                                   |
// | stale write         | another window wrote between the read and the write         | tried once more from a fresh read                    |
// | second stale write  | the retry is stale too                                      | the line is dropped, the next line lands             |
// | unreadable file     | the read rejects                                            | nothing written, the next line lands                 |
// | deadline asked      | one line, and one with a retry                              | a sleep of exactly 5000 ms, asked once per line      |
// | just inside         | the read answers at 4999 ms                                 | the line is written                                  |
// | read passes it      | the read never answers                                      | the line is dropped at 5000 ms, the next one lands   |
// | read and write      | the read answers at 3000 ms, the write at 6000 ms           | the line is dropped at 5000 ms                       |
// | retry shares it     | the retry's read answers after 5000 ms since the line began | the line is dropped, one sleep asked                 |
// | earlier deadline    | a line is over, its deadline runs out during the next line  | the next line is not cut short                       |
// | no sleep            | no sleep was given, the read takes a minute                 | the line is written                                  |
// | sleep given later   | a sleep is given after a first line                         | the later lines have a deadline                      |
// | sleep throws        | the sleep throws or rejects                                 | the line is written with no deadline                 |
// | host throws         | the host's functions throw at once                          | nothing throws, the next line lands                  |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LogWriter, type LogHost } from "@herdr-ade/kernel";

const PATH = "/home/app/logs/test.log";
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z /;

/** Lets every promise that is ready run. */
async function turns(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn must finish before the next
    await new Promise((resolve) => setImmediate(resolve));
  }
}

type Takes = Record<number, number | "never">;

type Script = {
  /** How long each read takes, by read number counted from 1; `"never"` for a read that does not answer. Default 0. */
  readTakes?: Takes;
  /** How long each write takes, by write number counted from 1. Default 0. */
  writeTakes?: Takes;
  /** Reads (counted from 1) after which another window changes the file. */
  changedAfterRead?: number[];
  /** Reads (counted from 1) that reject. */
  readsFail?: number[];
};

/** A host call that takes the given time on the virtual clock: no time at once, or never. */
function takesTime(after: (ms: number) => Promise<void>, wait: number | "never" | undefined): Promise<void> {
  if (wait === "never") return new Promise<void>(() => {});
  if (wait === undefined || wait === 0) return Promise.resolve();
  return after(wait);
}

/** The in-memory file, the virtual clock and the host over them. */
function rig(script: Script = {}) {
  const state = { files: new Map<string, string>(), now: 0, reads: 0, writes: 0, asked: [] as number[] };
  const timers: { due: number; fire: () => void }[] = [];
  const after = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      timers.push({ due: state.now + ms, fire: resolve });
    });
  const takes = (wait: number | "never" | undefined): Promise<void> => takesTime(after, wait);
  const host: LogHost = {
    appHome: () => "/home/app",
    readTextFile: async (path) => {
      state.reads += 1;
      const n = state.reads;
      await takes(script.readTakes?.[n]);
      if (script.readsFail?.includes(n)) throw new Error("cannot read");
      const text = state.files.get(path) ?? null;
      if (script.changedAfterRead?.includes(n)) state.files.set(path, `${text ?? ""}another window ${n}\n`);
      return text;
    },
    writeTextFile: async (path, text, expected) => {
      state.writes += 1;
      await takes(script.writeTakes?.[state.writes]);
      if ((state.files.get(path) ?? null) !== expected) throw new Error("the file changed since it was read");
      state.files.set(path, text);
      return null;
    },
  };
  /** A sleep on the virtual clock that records how long it was asked to wait. */
  const sleep = (ms: number): Promise<void> => {
    state.asked.push(ms);
    return after(ms);
  };
  /** Moves the virtual time on, firing each wait that falls due in its order. */
  const advance = async (ms: number): Promise<void> => {
    const end = state.now + ms;
    await turns();
    for (;;) {
      const next = timers.filter((timer) => timer.due <= end).sort((a, b) => a.due - b.due)[0];
      if (next === undefined) break;
      timers.splice(timers.indexOf(next), 1);
      state.now = Math.max(state.now, next.due);
      next.fire();
      // oxlint-disable-next-line eslint/no-await-in-loop -- what a wait starts must run before the next one fires
      await turns();
    }
    state.now = end;
  };
  const lines = (): string[] =>
    (state.files.get(PATH) ?? "")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => line.replace(ISO, ""));
  return { host, state, sleep, advance, lines };
}

const writerOver = (host: LogHost, sleep?: (ms: number) => Promise<unknown>): LogWriter => {
  const writer = new LogWriter(host, "test.log");
  if (sleep !== undefined) writer.useSleep(sleep);
  return writer;
};

describe("a line of the log", () => {
  it("is the ISO time, who wrote it and the message, with line breaks turned to spaces, in logs/<name> under the app home", async () => {
    const { host, state, advance } = rig();
    writerOver(host).write("chat-view", "first\nsecond");
    await advance(0);
    const text = state.files.get(PATH);
    assert.match(text ?? "", ISO);
    assert.equal(text?.replace(ISO, ""), "chat-view: first second\n");
    assert.equal(state.writes, 1);
  });
});

describe("the time of a line", () => {
  it("is the time of the clock the host gives", async () => {
    const { host, state, advance } = rig();
    writerOver({ ...host, now: () => Date.UTC(2026, 11, 21, 12) }).write("chat-view", "tick");
    await advance(0);
    assert.equal(state.files.get(PATH), "2026-12-21T12:00:00.000Z chat-view: tick\n");
  });

  it("is the current time when the host gives no clock", async () => {
    const { host, state, advance } = rig();
    const before = Date.now();
    writerOver(host).write("chat-view", "tick");
    await advance(0);
    const stamp = Date.parse((state.files.get(PATH) ?? "").split(" ")[0] ?? "");
    assert.ok(stamp >= before && stamp <= Date.now(), "the time is the moment of the write");
  });

  for (const [name, now] of [
    [
      "throws",
      () => {
        throw new Error("the clock is broken");
      },
    ],
    ["is not a number", () => Number.NaN],
    ["is infinite", () => Number.POSITIVE_INFINITY],
  ] as const) {
    it(`is the current time, and write does not throw, when the host's clock ${name}`, async () => {
      const { host, state, advance } = rig();
      const before = Date.now();
      const writer = writerOver({ ...host, now });
      assert.doesNotThrow(() => writer.write("chat-view", "tick"));
      await advance(0);
      const text = state.files.get(PATH) ?? "";
      assert.match(text, ISO);
      assert.equal(text.split("\n").length, 2, "one line");
      const stamp = Date.parse(text.split(" ")[0] ?? "");
      assert.ok(stamp >= before && stamp <= Date.now(), "the time is the moment of the write");
    });
  }
});

describe("the size of the file", () => {
  const seeded = (count: number): string =>
    `${Array.from({ length: count }, (_, index) => `old ${index + 1}`).join("\n")}\n`;

  for (const [before, first] of [
    [199, "old 1"],
    [200, "old 2"],
    [201, "old 3"],
  ] as const) {
    it(`keeps the last 200 lines when a line comes to a file of ${before}`, async () => {
      const { host, state, advance, lines } = rig();
      state.files.set(PATH, seeded(before));
      writerOver(host).write("w", "new");
      await advance(0);
      assert.equal(lines().length, 200);
      assert.equal(lines()[0], first);
      assert.equal(lines().at(-1), "w: new");
    });
  }
});

describe("a burst of lines while one is being written", () => {
  it("holds 8 lines, drops the ninth while the first is still being written, and writes the held ones in order", async () => {
    const { host, advance, lines } = rig({ writeTakes: { 1: 10 } });
    const writer = writerOver(host);
    for (let number = 1; number <= 9; number += 1) writer.write("w", `line ${number}`);
    await advance(10);
    assert.deepEqual(
      lines(),
      Array.from({ length: 8 }, (_, index) => `w: line ${index + 1}`),
    );
  });

  it("takes a line again once the held ones are written", async () => {
    const { host, advance, lines } = rig();
    const writer = writerOver(host);
    for (let number = 1; number <= 8; number += 1) writer.write("w", `line ${number}`);
    await advance(0);
    writer.write("w", "line 9");
    await advance(0);
    assert.equal(lines().length, 9);
    assert.equal(lines().at(-1), "w: line 9");
  });
});

describe("a file that another window changed", () => {
  it("is read again once, so both windows' lines are in the file", async () => {
    const { host, state, advance, lines } = rig({ changedAfterRead: [1] });
    writerOver(host).write("w", "mine");
    await advance(0);
    assert.deepEqual(lines(), ["another window 1", "w: mine"]);
    assert.equal(state.reads, 2);
    assert.equal(state.writes, 2);
  });

  it("loses the line when the retry is stale too, and the next line lands", async () => {
    const { host, state, advance, lines } = rig({ changedAfterRead: [1, 2] });
    const writer = writerOver(host);
    writer.write("w", "lost");
    writer.write("w", "kept");
    await advance(0);
    assert.deepEqual(lines(), ["another window 1", "another window 2", "w: kept"]);
    assert.equal(state.writes, 3, "two tries for the first line, one for the next");
  });

  it("loses the line when the file cannot be read, and the next line lands", async () => {
    const { host, advance, lines } = rig({ readsFail: [1] });
    const writer = writerOver(host);
    writer.write("w", "lost");
    writer.write("w", "kept");
    await advance(0);
    assert.deepEqual(lines(), ["w: kept"]);
  });
});

describe("the deadline of a line", () => {
  it("is one sleep of exactly 5000 ms for each line, retry included", async () => {
    const { host, state, sleep, advance } = rig({ changedAfterRead: [1] });
    const writer = writerOver(host, sleep);
    writer.write("w", "one");
    await advance(0);
    assert.deepEqual(state.asked, [5000], "the retry of a line shares its one sleep");
    writer.write("w", "two");
    await advance(0);
    assert.deepEqual(state.asked, [5000, 5000]);
  });

  it("lets a line whose read answers at 4999 ms be written", async () => {
    const { host, sleep, advance, lines } = rig({ readTakes: { 1: 4999 } });
    writerOver(host, sleep).write("w", "just in time");
    await advance(4999);
    assert.deepEqual(lines(), ["w: just in time"]);
  });

  it("drops a line whose read never answers once 5000 ms pass, and the next line has its own deadline", async () => {
    const { host, state, sleep, advance, lines } = rig({ readTakes: { 1: "never" } });
    const writer = writerOver(host, sleep);
    writer.write("w", "lost");
    writer.write("w", "kept");
    await advance(4999);
    assert.deepEqual(lines(), [], "nothing moves before the deadline");
    assert.equal(state.reads, 1);
    await advance(1);
    assert.deepEqual(lines(), ["w: kept"]);
    assert.deepEqual(state.asked, [5000, 5000]);
  });

  it("is spent by the read and the write of a line together", async () => {
    const { host, state, sleep, advance, lines } = rig({ readTakes: { 1: 3000 }, writeTakes: { 1: 3000 } });
    const writer = writerOver(host, sleep);
    writer.write("w", "too slow");
    writer.write("w", "next");
    await advance(4999);
    assert.equal(state.reads, 1, "the first line is still waiting for its write");
    await advance(1);
    assert.equal(state.reads, 2, "the deadline ended the first line and the next one started");
    await advance(1000);
    assert.deepEqual(lines(), ["w: next"]);
  });

  it("is shared by the retry: a retry that reads past 5000 ms since the line began drops the line", async () => {
    const { host, state, sleep, advance, lines } = rig({ readTakes: { 1: 2000, 2: 3001 }, changedAfterRead: [1] });
    writerOver(host, sleep).write("w", "late retry");
    await advance(5000);
    assert.equal(state.reads, 2);
    await advance(1);
    assert.equal(state.writes, 1, "only the first, stale write was tried");
    assert.deepEqual(lines(), ["another window 1"]);
    assert.deepEqual(state.asked, [5000]);
  });

  it("of an earlier line cannot cut a later line short", async () => {
    const { host, sleep, advance, lines } = rig({ readTakes: { 2: 3000 } });
    const writer = writerOver(host, sleep);
    writer.write("w", "early");
    await advance(3000);
    writer.write("w", "late");
    await advance(2000);
    assert.deepEqual(lines(), ["w: early"], "the earlier deadline ran out at 5000 ms; the later line still waits");
    await advance(1000);
    assert.deepEqual(lines(), ["w: early", "w: late"]);
  });

  it("is none for a line written before any sleep was given", async () => {
    const { host, advance, lines } = rig({ readTakes: { 1: 60_000 } });
    writerOver(host).write("w", "patient");
    await advance(60_000);
    assert.deepEqual(lines(), ["w: patient"]);
  });

  it("starts for the lines written after a sleep is given", async () => {
    const { host, state, sleep, advance, lines } = rig({ readTakes: { 2: "never" } });
    const writer = writerOver(host);
    writer.write("w", "before");
    await advance(0);
    writer.useSleep(sleep);
    writer.write("w", "after");
    await advance(5000);
    assert.deepEqual(state.asked, [5000]);
    assert.deepEqual(lines(), ["w: before"]);
  });

  it("is none for a line when the sleep throws", async () => {
    const { host, advance, lines } = rig({ readTakes: { 1: 60_000 } });
    writerOver(host, () => {
      throw new Error("the view is closed");
    }).write("w", "kept");
    await advance(60_000);
    assert.deepEqual(lines(), ["w: kept"]);
  });

  it("is none for a line when the sleep rejects", async () => {
    const { host, advance, lines } = rig({ readTakes: { 1: 60_000 } });
    writerOver(host, () => Promise.reject(new Error("the view is closed"))).write("w", "kept");
    await advance(60_000);
    assert.deepEqual(lines(), ["w: kept"]);
  });
});

describe("a call of the writer", () => {
  it("never throws when the app home cannot be told, and the next line lands", async () => {
    const { host, advance, lines } = rig();
    let broken = true;
    const flaky: LogHost = {
      ...host,
      appHome: () => {
        if (broken) throw new Error("no app home");
        return host.appHome();
      },
    };
    const writer = writerOver(flaky);
    assert.doesNotThrow(() => writer.write("w", "lost"));
    await advance(0);
    broken = false;
    writer.write("w", "kept");
    await advance(0);
    assert.deepEqual(lines(), ["w: kept"]);
  });

  it("never throws when a write throws at once instead of rejecting, and the next line lands", async () => {
    const { host, advance, lines } = rig();
    let broken = true;
    const flaky: LogHost = {
      ...host,
      writeTextFile: (path, text, expected) => {
        if (broken) throw new Error("no write");
        return host.writeTextFile(path, text, expected);
      },
    };
    const writer = writerOver(flaky);
    assert.doesNotThrow(() => writer.write("w", "lost"));
    await advance(0);
    broken = false;
    writer.write("w", "kept");
    await advance(0);
    assert.deepEqual(lines(), ["w: kept"]);
  });
});
