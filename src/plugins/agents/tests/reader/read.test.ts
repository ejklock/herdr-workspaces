import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Exec, ExecResult } from "@herdr-ade/agent-port";
import { parseWant, readSnapshot, readWanted, UsagePublisher } from "../../src/reader/read.ts";

type Call = { command: string; args: string[]; on: string | null | undefined };

const snapshot = (terminal: string) => ({
  version: 1,
  agent: "pi",
  terminal,
  at: "2026-12-16T10:00:00Z",
  model: null,
  context: { used: 10, size: 100 },
  tokens: null,
  costUsd: null,
  windows: [],
});

let home: string;
let calls: Call[];
let env: Record<string, string>;

/**
 * Runs the command for real with the scratch home as HOME, as Herdr runs it with the user's environment. A command
 * for the machine "box" runs as that machine's core runs it, with HC_SESSION=box; this computer's core sets none.
 */
const realExec: Exec = (command, args = [], options = {}) => {
  calls.push({ command, args, on: options.on });
  const core = options.on === "box" ? { ...env, HC_SESSION: "box" } : env;
  return new Promise<ExecResult>((resolve) => {
    execFile(command, args, { env: core }, (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
      resolve({ code, stdout, stderr });
    });
  });
};

const write = (folder: string, name: string, content: string) => {
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, name), content);
};

/** The folder of one core's snapshots: its HC_SESSION, or "default" for a core that sets none. */
const stateDir = (session = "default") => join(home, ".local", "state", "herdr-usage", session);

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "usage-read-"));
  calls = [];
  env = { HOME: home, PATH: process.env.PATH ?? "/usr/bin:/bin" };
});

afterEach(() => rmSync(home, { recursive: true, force: true }));

describe("reading a terminal's usage snapshot", () => {
  it("reads a terminal of this computer from the default core's state folder under HOME, in one exec on no machine", async () => {
    write(stateDir(), "t3.json", JSON.stringify(snapshot("t3")));
    assert.deepEqual(await readSnapshot({ exec: realExec }, { terminal: "t3", machine: null }), snapshot("t3"));
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.on, null);
  });

  it("reads from XDG_STATE_HOME when the machine sets it", async () => {
    const state = join(home, "xdg");
    env.XDG_STATE_HOME = state;
    write(join(state, "herdr-usage", "default"), "t3.json", JSON.stringify(snapshot("t3")));
    write(stateDir(), "t3.json", JSON.stringify({ ...snapshot("t3"), agent: "elsewhere" }));
    assert.equal((await readSnapshot({ exec: realExec }, { terminal: "t3", machine: null }))?.agent, "pi");
  });

  it("reads a terminal of another core on that machine, from the file of that core's session named after its own id", async () => {
    write(stateDir("box"), "t3.json", JSON.stringify(snapshot("t3")));
    assert.deepEqual(await readSnapshot({ exec: realExec }, { terminal: "box/t3", machine: "box" }), snapshot("t3"));
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.on, "box");
  });

  it("passes the id to the shell as an argument, so a quote or dollar in the script's text is never the id's", async () => {
    write(stateDir(), "t3.json", JSON.stringify(snapshot("t3")));
    await readSnapshot({ exec: realExec }, { terminal: "t3", machine: null });
    assert.equal(calls[0]?.args.at(-1), "t3");
    assert.ok(!calls[0]?.args.slice(0, -1).some((arg) => arg.includes("t3")));
  });

  for (const [title, terminal, machine] of [
    ["a slash beyond the machine prefix", "box/a/t3", "box"],
    ["a slash in a terminal of this computer", "a/t3", null],
    ["a terminal of another machine without that machine's prefix", "t3", "box"],
    ["a prefix of another machine", "other/t3", "box"],
    ["..", "..", null],
    [".. after the machine prefix", "box/..", "box"],
    ["a leading -", "-t3", null],
    ["a space", "t 3", null],
    ["an empty id", "", null],
    ["an empty id after the machine prefix", "box/", "box"],
    ["a shell expansion", "$(touch x)", null],
  ] as const) {
    it(`runs nothing and reads nothing for an id with ${title}`, async () => {
      assert.equal(await readSnapshot({ exec: realExec }, { terminal, machine }), undefined);
      assert.equal(calls.length, 0);
    });
  }

  it("reads two cores' terminals with the same id from different files, by each core's session", async () => {
    write(stateDir(), "t1.json", JSON.stringify({ ...snapshot("t1"), agent: "local-agent" }));
    write(stateDir("box"), "t1.json", JSON.stringify({ ...snapshot("t1"), agent: "box-agent" }));
    assert.equal((await readSnapshot({ exec: realExec }, { terminal: "t1", machine: null }))?.agent, "local-agent");
    assert.equal((await readSnapshot({ exec: realExec }, { terminal: "box/t1", machine: "box" }))?.agent, "box-agent");
  });

  it("reads nothing for a terminal of another core whose file is only in this computer's default folder", async () => {
    write(stateDir(), "t3.json", JSON.stringify(snapshot("t3")));
    assert.equal(await readSnapshot({ exec: realExec }, { terminal: "box/t3", machine: "box" }), undefined);
  });

  it("reads nothing when the terminal has no snapshot file", async () => {
    assert.equal(await readSnapshot({ exec: realExec }, { terminal: "t9", machine: null }), undefined);
    assert.equal(calls.length, 1);
  });

  it("reads nothing when the machine cannot be reached", async () => {
    const failing: Exec = () => Promise.reject(new Error("machine box is unreachable"));
    assert.equal(await readSnapshot({ exec: failing }, { terminal: "box/t3", machine: "box" }), undefined);
  });

  it("reads nothing when the exec exits non-zero, even with output", async () => {
    const partial: Exec = () => Promise.resolve({ code: 1, stdout: JSON.stringify(snapshot("t3")), stderr: "" });
    assert.equal(await readSnapshot({ exec: partial }, { terminal: "t3", machine: null }), undefined);
  });

  it("reads nothing from a file that is not a snapshot", async () => {
    write(stateDir(), "t3.json", "not json");
    assert.equal(await readSnapshot({ exec: realExec }, { terminal: "t3", machine: null }), undefined);
  });

  it("reads nothing from a file far over the size cap", async () => {
    write(stateDir(), "t3.json", JSON.stringify({ ...snapshot("t3"), padding: "x".repeat(2 * 1024 * 1024) }));
    assert.equal(await readSnapshot({ exec: realExec }, { terminal: "t3", machine: null }), undefined);
  });
});

describe("the terminals a consumer wants", () => {
  it("keeps each entry with a terminal and a machine, null for this computer", () => {
    assert.deepEqual(
      parseWant([
        { terminal: "t3", machine: null },
        { terminal: "box/t1", machine: "box" },
      ]),
      [
        { terminal: "t3", machine: null },
        { terminal: "box/t1", machine: "box" },
      ],
    );
  });

  it("reads an entry with no machine as this computer", () => {
    assert.deepEqual(parseWant([{ terminal: "t3" }]), [{ terminal: "t3", machine: null }]);
  });

  it("drops an entry with no terminal, a machine that is not a name, or one that is not an object", () => {
    assert.deepEqual(
      parseWant([{ machine: "box" }, { terminal: "t1", machine: 3 }, "t2", null, { terminal: "t3", machine: null }]),
      [{ terminal: "t3", machine: null }],
    );
  });

  it("keeps a terminal asked for twice once", () => {
    assert.deepEqual(
      parseWant([
        { terminal: "t3", machine: null },
        { terminal: "t3", machine: null },
      ]),
      [{ terminal: "t3", machine: null }],
    );
  });

  it("wants nothing when the value is not a list", () => {
    assert.deepEqual(parseWant(undefined), []);
    assert.deepEqual(parseWant({ terminal: "t3" }), []);
  });
});

describe("reading every wanted terminal", () => {
  it("keys each snapshot by Herdr's terminal id and leaves out a terminal whose read fails", async () => {
    write(stateDir(), "t1.json", JSON.stringify(snapshot("t1")));
    write(stateDir("box"), "t1.json", JSON.stringify({ ...snapshot("t1"), agent: "opencode" }));
    write(stateDir(), "t2.json", JSON.stringify({ ...snapshot("t2"), version: 2 }));
    const read = await readWanted({ exec: realExec }, [
      { terminal: "t1", machine: null },
      { terminal: "box/t1", machine: "box" },
      { terminal: "t2", machine: null },
      { terminal: "t4", machine: null },
    ]);
    assert.deepEqual(read, { t1: snapshot("t1"), "box/t1": { ...snapshot("t1"), agent: "opencode" } });
    assert.equal(calls.length, 4);
  });

  it("runs nothing when nothing is wanted", async () => {
    assert.deepEqual(await readWanted({ exec: realExec }, []), {});
    assert.equal(calls.length, 0);
  });
});

/** Herdr's shared state as a store: what any mod reads back, and how many sets made every mod redraw. */
class SharedStore {
  readonly values = new Map<string, unknown>();
  sets = 0;
  shared = (key: string): unknown => this.values.get(key);
  setShared = (key: string, value: unknown): null => {
    this.sets += 1;
    // Herdr hands each mod its own copy of a shared value, so a later change to the set object is not seen.
    this.values.set(key, structuredClone(value));
    return null;
  };
}

/** An exec whose every run waits until `finish` answers it with the given snapshot file, or with no file. */
class HeldExec {
  runs = 0;
  private pending: ((result: ExecResult) => void)[] = [];
  exec: Exec = () => {
    this.runs += 1;
    return new Promise<ExecResult>((resolve) => this.pending.push(resolve));
  };
  finish(file: string | undefined): void {
    for (const resolve of this.pending.splice(0))
      resolve(file === undefined ? { code: 3, stdout: "", stderr: "" } : { code: 0, stdout: file, stderr: "" });
  }
}

describe("publishing the wanted terminals' snapshots", () => {
  const want = [{ terminal: "t1", machine: null }];

  const setUp = () => {
    const store = new SharedStore();
    const held = new HeldExec();
    store.values.set("usage.want", want);
    const publisher = new UsagePublisher({ exec: held.exec, shared: store.shared, setShared: store.setShared });
    return { store, held, publisher };
  };

  it("starts no second read while one still runs", async () => {
    const { held, publisher } = setUp();
    const first = publisher.refresh();
    const second = publisher.refresh();
    assert.equal(held.runs, 1);
    held.finish(JSON.stringify(snapshot("t1")));
    await Promise.all([first, second]);
    const third = publisher.refresh();
    assert.equal(held.runs, 2);
    held.finish(JSON.stringify(snapshot("t1")));
    await third;
  });

  it("sets the snapshots once when they changed, keyed by Herdr's terminal id", async () => {
    const { store, held, publisher } = setUp();
    const refresh = publisher.refresh();
    held.finish(JSON.stringify(snapshot("t1")));
    await refresh;
    assert.equal(store.sets, 1);
    assert.deepEqual(store.values.get("usage.byTerminal"), { t1: snapshot("t1") });
  });

  it("sets nothing when the snapshots are the ones already shared", async () => {
    const { store, held, publisher } = setUp();
    store.values.set("usage.byTerminal", { t1: snapshot("t1") });
    const refresh = publisher.refresh();
    held.finish(JSON.stringify(snapshot("t1")));
    await refresh;
    assert.equal(store.sets, 0);
  });

  it("sets the new snapshot when the agent wrote another one", async () => {
    const { store, held, publisher } = setUp();
    store.values.set("usage.byTerminal", { t1: snapshot("t1") });
    const refresh = publisher.refresh();
    held.finish(JSON.stringify({ ...snapshot("t1"), costUsd: 2 }));
    await refresh;
    assert.equal(store.sets, 1);
    assert.deepEqual(store.values.get("usage.byTerminal"), { t1: { ...snapshot("t1"), costUsd: 2 } });
  });

  it("runs no exec when nothing is wanted, and clears what was shared", async () => {
    const { store, held, publisher } = setUp();
    store.values.set("usage.want", []);
    store.values.set("usage.byTerminal", { t1: snapshot("t1") });
    await publisher.refresh();
    assert.equal(held.runs, 0);
    assert.deepEqual(store.values.get("usage.byTerminal"), {});
  });
});
