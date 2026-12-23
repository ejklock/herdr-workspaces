// The toggle's wiring under mods reloads, restarts and failing writes, on the virtual clock of `virtual-host.ts`: whatever
// millisecond a reload cuts a toggle at, its terminal ends with a pane or a chat pane of its own, and no keep that was
// still on its way is sent twice. `uncut-toggles.json` holds the commands a toggle that is not cut runs, each with its
// time, so a change that moves, adds or delays one shows.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  LATENCIES,
  TABS,
  UNCUT,
  uncutToggles,
  VirtualHost,
  type Latencies,
  type ReloadKind,
  type Setup,
} from "./virtual-host.ts";

const reference: unknown = JSON.parse(readFileSync(new URL("./uncut-toggles.json", import.meta.url), "utf8"));

/** Long enough after a reload for the landing limit and a slow keep to pass. */
const SETTLE_MS = 7000;
/** The cuts, in milliseconds after the press: a toggle with the slowest latencies ends within 900 ms. */
const CUTS = Array.from({ length: 91 }, (_, index) => index * 10);

type Sweep = Setup & {
  /** The commands pressed, and let finish, before the press that is cut. */
  first?: readonly string[];
  cuts?: readonly number[];
};

/**
 * Cuts one toggle of `m/t1` with a reload at each millisecond given, each in a run of its own.
 *
 * @param {Sweep} sweep - The tab, the latencies, the presses before the cut one and the cuts.
 * @returns {Promise<object>} The cuts that stranded the terminal, sent its keep twice or left an intent stored.
 */
async function cutAt({ first = [], cuts = CUTS, ...setup }: Sweep) {
  const failed = { stranded: [] as number[], keptTwice: [] as number[], intentLeft: [] as number[] };
  for (const cut of cuts) {
    const run = new VirtualHost(setup);
    run.start();
    await run.pass(250);
    for (const command of first) {
      run.press(command);
      // oxlint-disable-next-line eslint/no-await-in-loop -- the cut press follows the end of the one before
      await run.pass(2000);
    }
    run.press();
    // oxlint-disable-next-line eslint/no-await-in-loop -- one run at a time: the runs share the clock and the storage
    await run.pass(cut);
    // oxlint-disable-next-line eslint/no-await-in-loop -- as above
    await run.reload();
    // oxlint-disable-next-line eslint/no-await-in-loop -- as above
    await run.pass(SETTLE_MS);
    if (run.stranded("m/t1")) failed.stranded.push(cut);
    if (run.keeps("m/t1") > 1) failed.keptTwice.push(cut);
    if (run.intents() !== "[]") failed.intentLeft.push(cut);
  }
  return failed;
}

const none = { stranded: [], keptTwice: [], intentLeft: [] };
const SLOW = [94, 222, 400];
const slowed = (changed: Latencies): Latencies => ({ ...LATENCIES, ...changed });

/** The ways a mods reload may end the block it cuts. */
const RELOADS = [
  { how: "stops the block", reloadKind: "stops" },
  { how: "closes the block", reloadKind: "closes" },
  { how: "makes the block's context throw", reloadKind: "throws" },
] as const;

for (const { how, reloadKind } of RELOADS) {
  describe(`a reload that ${how} and cuts a toggle turning a terminal into its chat`, () => {
    for (const park of SLOW)
      for (const [tab, rows] of Object.entries(TABS))
        it(`strands nothing, with a park of ${park} ms and the terminal ${tab} in its tab`, async () => {
          assert.deepEqual(await cutAt({ rows, latencies: slowed({ "terminal.park": park }), reloadKind }), none);
        });
  });

  describe(`a reload that ${how} and cuts a toggle turning a chat pane back`, () => {
    const tabs = { first: TABS.first, second: TABS.second };
    for (const [tab, rows] of Object.entries(tabs))
      for (const close of SLOW)
        for (const keep of [101, 222, 400])
          it(`keeps the terminal once, with a close of ${close} ms, a keep of ${keep} ms and the chat ${tab}`, async () => {
            const latencies = slowed({ "pane.close": close, "terminal.keep": keep });
            assert.deepEqual(await cutAt({ rows, latencies, reloadKind, first: ["toggle"] }), none);
          });
  });
}

describe("a reload while a keep that is not a turn-back's is on its way", () => {
  it("keeps the terminal once when it cuts the keep that recovers a split that never landed", async () => {
    const latencies = slowed({ "pane.split": 9e9, "terminal.keep": 400 });
    const cuts = CUTS.map((cut) => cut + 5000);
    assert.deepEqual(await cutAt({ rows: TABS.second, latencies, cuts }), none);
  });

  for (const keep of [101, 300])
    it(`keeps the terminal once when it cuts a repair whose keep takes ${keep} ms`, async () => {
      const twice: number[] = [];
      const lost: number[] = [];
      for (const cut of CUTS.slice(10, 71)) {
        const run = leftParked(slowed({ "terminal.keep": keep }), ["m/t1"]);
        run.start();
        // oxlint-disable-next-line eslint/no-await-in-loop -- one run at a time: the runs share the clock and the storage
        await run.pass(cut);
        // oxlint-disable-next-line eslint/no-await-in-loop -- as above
        await run.reload();
        // oxlint-disable-next-line eslint/no-await-in-loop -- as above
        await run.pass(SETTLE_MS);
        if (run.keeps("m/t1") > 1) twice.push(cut);
        if (run.tabOf("m/t1") !== "A") lost.push(cut);
      }
      assert.deepEqual({ twice, lost }, { twice: [], lost: [] });
    });
});

/**
 * A window that starts with `m/t2` in a tab and intents an earlier block left, for terminals that have no pane.
 *
 * @param {Latencies} latencies - The latencies.
 * @param {readonly string[]} parked - The terminals the intents name, each to be kept beside `p2`.
 * @param {ReloadKind} [reloadKind] - What a reload does to the block; it stops it when not said.
 * @returns {VirtualHost} The host, with no block started.
 */
function leftParked(latencies: Latencies, parked: readonly string[], reloadKind?: ReloadKind): VirtualHost {
  const intents = JSON.stringify(parked.map((terminal) => ({ terminal, anchor: "p2" })));
  return new VirtualHost({
    rows: [TABS.second[0]],
    focus: "z",
    latencies,
    parked,
    stored: { "chat-pending": intents },
    reloadKind,
  });
}

/** The terminals the stored intents name. */
const terminalsIn = (intents: string): string[] =>
  (JSON.parse(intents) as { terminal: string }[]).map(({ terminal }) => terminal);

describe("a restart that lists the other machine a second late", () => {
  const late = {
    "its terminals": { panes: false, terminals: true },
    "its panes": { panes: true, terminals: false },
    "its panes and terminals": { panes: true, terminals: true },
  };
  const left = {
    parked: { rows: [TABS.second[0]], parked: ["m/t1"], keeps: 1 },
    "in its pane": { rows: TABS.second, parked: [], keeps: 0 },
  };
  for (const [listed, hidden] of Object.entries(late))
    for (const [where, { rows, parked, keeps }] of Object.entries(left))
      it(`leaves a terminal ${where} in its own tab, when ${listed} are late`, async () => {
        const stored = { "chat-pending": '[{"terminal":"m/t1","anchor":"p2"}]' };
        const run = new VirtualHost({ rows, focus: "z", parked, stored });
        run.late = hidden;
        run.start();
        await run.pass(1000);
        run.late = { panes: false, terminals: false };
        await run.pass(SETTLE_MS);
        const end = { tab: run.tabOf("m/t1"), keeps: run.keeps("m/t1"), intents: run.intents() };
        assert.deepEqual(end, { tab: "A", keeps, intents: "[]" });
      });
});

describe("intents a starting toggle cannot settle at once", () => {
  it("repairs the second of two when the first one's keep never lands", async () => {
    const run = leftParked(LATENCIES, ["m/t1", "m/t5"]);
    run.lostKeep = "m/t1";
    run.start();
    await run.pass(20_000);
    const end = { panes: run.layout(), keeps: [run.keeps("m/t1"), run.keeps("m/t5")], intents: run.intents() };
    assert.deepEqual(end, { panes: "A:m/t2 A:m/t5 Z:t0", keeps: [1, 1], intents: "[]" });
  });

  it("counts an intent stored an hour ahead of the clock as stored when it is first looked at", async () => {
    const at = 1_000_000 + 3_600_000;
    const stored = { "chat-pending": JSON.stringify([{ terminal: "m/t1", anchor: "p2", at }]) };
    const run = new VirtualHost({ rows: TABS.second, stored });
    run.start();
    await run.pass(4000);
    assert.notEqual(run.intents(), "[]");
    await run.pass(2000);
    assert.equal(run.intents(), "[]");
  });

  it("counts a keep stored an hour ahead of the clock as sent when it is first looked at", async () => {
    const at = 1_000_000 + 3_600_000;
    const stored = { "chat-pending": JSON.stringify([{ terminal: "m/t1", anchor: "p2", at, keptAt: at }]) };
    const run = new VirtualHost({ rows: [TABS.second[0]], focus: "z", parked: ["m/t1"], stored });
    run.start();
    await run.pass(4000);
    assert.equal(run.keeps("m/t1"), 0);
    await run.pass(2000);
    assert.deepEqual([run.keeps("m/t1"), run.tabOf("m/t1")], [1, "A"]);
  });
});

describe("a repair that throws before its keep goes out", () => {
  /** Two terminals left parked, the first one's repair throwing at its focus step. */
  async function thrown(): Promise<VirtualHost> {
    const run = leftParked(LATENCIES, ["m/t1", "m/t5"]);
    run.refusesRun = (command) => (command === "pane.focus" ? "no such pane" : undefined);
    run.start();
    await run.pass(100);
    run.refusesRun = () => undefined;
    return run;
  }

  it("is not tried again by the same block, which goes on to the next terminal", async () => {
    const run = await thrown();
    await run.pass(SETTLE_MS);
    assert.deepEqual([run.keeps("m/t1"), run.tabOf("m/t5")], [0, "A"]);
    assert.equal(run.notes.length, 1);
    assert.deepEqual(terminalsIn(run.intents()), ["m/t1"]);
  });

  it("is made by the next block", async () => {
    const run = await thrown();
    await run.pass(SETTLE_MS);
    await run.reload();
    await run.pass(SETTLE_MS);
    assert.deepEqual([run.keeps("m/t1"), run.tabOf("m/t1"), run.intents()], [1, "A", "[]"]);
  });

  it("is made by the next block when the reload itself is what throws, while the focus is waited for", async () => {
    for (const cut of [110, 200, 390]) {
      const run = leftParked(LATENCIES, ["m/t1"], "throws");
      run.focusTakes = 300;
      run.start();
      // oxlint-disable-next-line eslint/no-await-in-loop -- one run at a time: the runs share the clock and the storage
      await run.pass(cut);
      assert.equal(run.keeps("m/t1"), 0);
      // oxlint-disable-next-line eslint/no-await-in-loop -- as above
      await run.reload();
      // oxlint-disable-next-line eslint/no-await-in-loop -- as above
      await run.pass(SETTLE_MS);
      assert.deepEqual([cut, run.keeps("m/t1"), run.tabOf("m/t1"), run.intents()], [cut, 1, "A", "[]"]);
    }
  });

  it("is not made once the terminal had a pane again, so a park the person makes later stays", async () => {
    const run = await thrown();
    await run.pass(SETTLE_MS);
    run.place("m/t1", "p2");
    await run.pass(SETTLE_MS);
    assert.equal(run.intents(), "[]");
    run.run("terminal.park", { terminal: "m/t1" });
    await run.pass(SETTLE_MS);
    await run.reload();
    await run.pass(SETTLE_MS);
    assert.deepEqual([run.keeps("m/t1"), run.tabOf("m/t1")], [0, undefined]);
  });

  it("does not keep the same block from repairing a toggle of that terminal that throws later", async () => {
    const run = await thrown();
    await run.pass(SETTLE_MS);
    run.place("m/t1", "p2");
    run.press(`pane:${run.paneOf("m/t1") ?? ""}`);
    run.refusesRun = (command) => (command === "pane.split" ? "no room" : undefined);
    await run.pass(1000);
    run.refusesRun = () => undefined;
    await run.pass(SETTLE_MS);
    assert.deepEqual([run.tabOf("m/t1"), run.intents()], ["A", "[]"]);
  });
});

describe("a storage that fails", () => {
  it("logs one line for each reason over 10 s of an intent waiting", async () => {
    // One intent waits for its machine's panes; the other names a terminal that is gone, so each look tries to drop it.
    const stored = {
      "chat-pending": JSON.stringify([
        { terminal: "m/t1", anchor: "p2", at: 1_000_000 },
        { terminal: "t9", at: 1_000_000 },
      ]),
    };
    const run = new VirtualHost({ rows: TABS.second, focus: "z", stored });
    run.late = { panes: true, terminals: false };
    run.refuses = () => "quota exceeded";
    run.start();
    await run.pass(5000);
    run.refuses = () => "storage is locked";
    await run.pass(5000);
    assert.deepEqual(run.errorLines(), ["error: quota exceeded", "error: storage is locked"]);
  });
});

/**
 * A window with `m/t1` second in its tab, its block running, whose writes of the chat panes are counted.
 *
 * @param {(write: number) => string | undefined} [refusal] - Why the write of that number, from 1, is refused; none is by default.
 * @returns {Promise<object>} The host and the count of the writes tried.
 */
async function countedPairs(refusal: (write: number) => string | undefined = () => undefined) {
  const run = new VirtualHost({ rows: TABS.second });
  const tried = { writes: 0 };
  run.refuses = (name) => (name === "chat-panes" ? refusal(++tried.writes) : undefined);
  run.start();
  await run.pass(250);
  return { run, tried };
}

/** The pairs of the chat pane a first toggle opens for `m/t1`. */
const PAIRS = [["c1", "m/t1"]];

describe("a storage that refuses the chat panes", () => {
  it("stores them at the next looks once it works again, so the terminal turns back after a reload", async () => {
    const run = new VirtualHost({ rows: TABS.second });
    run.start();
    await run.pass(250);
    run.refuses = (name) => (name === "chat-panes" ? "quota exceeded" : undefined);
    run.press();
    await run.pass(2000);
    run.refuses = () => undefined;
    await run.pass(200);
    const stored: unknown = JSON.parse(run.stored.get("chat-panes") ?? "[]");
    assert.deepEqual([stored, run.shared.get("chat.panes")], [PAIRS, PAIRS]);
    await run.pass(60_000);
    await run.reload();
    await run.pass(SETTLE_MS);
    assert.deepEqual([run.stranded("m/t1"), run.shared.get("chat.panes")], [false, PAIRS]);
    run.press("back:m/t1");
    await run.pass(2000);
    assert.equal(run.layout(), "A:m/t2 A:m/t1 Z:t0");
  });

  it("completes every toggle and logs one line for each reason while they are never stored", async () => {
    let reason = "quota exceeded";
    const { run } = await countedPairs(() => reason);
    const layouts: string[] = [];
    for (const [command, refusal] of [
      ["toggle", "quota exceeded"],
      ["back:m/t1", "quota exceeded"],
      ["toggle", "storage is locked"],
    ] as const) {
      reason = refusal;
      run.press(command);
      // oxlint-disable-next-line eslint/no-await-in-loop -- each press follows the end of the one before
      await run.pass(20_000);
      layouts.push(run.layout());
    }
    assert.deepEqual(layouts, ["A:m/t2 A:chat-view Z:t0", "A:m/t2 A:m/t1 Z:t0", "A:m/t2 A:chat-view Z:t0"]);
    assert.deepEqual(run.errorLines(), ["error: quota exceeded", "error: storage is locked"]);
  });

  it("writes them one more time after a single refused write, and at no look after that", async () => {
    const { run, tried } = await countedPairs((write) => (write === 1 ? "quota exceeded" : undefined));
    run.press();
    await run.pass(60_000);
    assert.deepEqual([tried.writes, run.stored.get("chat-panes")], [2, JSON.stringify(PAIRS)]);
  });

  it("writes them once for one change, and at no look or reload after that", async () => {
    const { run, tried } = await countedPairs();
    run.press();
    await run.pass(60_000);
    await run.reload();
    await run.pass(60_000);
    assert.equal(tried.writes, 1);
  });
});

/** When the first look of a block comes, in milliseconds after its start. */
const FIRST_LOOK_MS = 100;
/** An hour after the time the virtual clock starts at. */
const AN_HOUR_AHEAD = 1_000_000 + 3_600_000;

describe("an intent stored ahead of the clock while every write is refused", () => {
  // The park sent before the reload has not applied: the terminal shows in its pane until the park lands.
  const parks = [
    ["repairs a terminal whose park lands less than 5 s after the first look", FIRST_LOOK_MS + 4999, 1],
    ["leaves a terminal parked once 5 s have passed since the first look", FIRST_LOOK_MS + 5001, 0],
  ] as const;
  for (const [name, lands, keeps] of parks)
    it(name, async () => {
      const intent = { terminal: "m/t1", anchor: "p2", at: AN_HOUR_AHEAD };
      const run = new VirtualHost({ rows: TABS.second, stored: { "chat-pending": JSON.stringify([intent]) } });
      run.refuses = () => "quota exceeded";
      run.start();
      await run.pass(lands - (LATENCIES["terminal.park"] ?? 0));
      run.run("terminal.park", { terminal: "m/t1" });
      await run.pass(60_000);
      assert.equal(run.keeps("m/t1"), keeps);
    });

  it("sends the keep once, 5 s after a keep stored ahead of the clock is first looked at", async () => {
    const intent = { terminal: "m/t1", anchor: "p2", at: AN_HOUR_AHEAD, keptAt: AN_HOUR_AHEAD };
    const stored = { "chat-pending": JSON.stringify([intent]) };
    const run = new VirtualHost({ rows: [TABS.second[0]], focus: "z", parked: ["m/t1"], stored });
    run.refuses = () => "quota exceeded";
    run.start();
    await run.pass(FIRST_LOOK_MS + 4999);
    assert.equal(run.keeps("m/t1"), 0);
    await run.pass(1);
    assert.equal(run.keeps("m/t1"), 1);
    await run.pass(60_000);
    assert.deepEqual([run.keeps("m/t1"), run.tabOf("m/t1")], [1, "A"]);
  });
});

describe("a toggle that is not cut", () => {
  const storages = {
    "a storage that works": undefined,
    "a storage that refuses the intents": (name: string) => (name === "chat-pending" ? "quota exceeded" : undefined),
    "a storage that refuses every write": () => "quota exceeded",
  };
  for (const [storage, refuses] of Object.entries(storages))
    it(`runs the recorded commands at the recorded times, with ${storage}`, async () => {
      const ran: Record<string, string[]> = {};
      for (const [tab, rows] of Object.entries(TABS))
        for (const [name, latencies] of Object.entries(UNCUT)) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- one run at a time: the runs share the clock and the storage
          ran[`${tab}, ${name}`] = await uncutToggles({ rows, latencies }, refuses && { refuses });
        }
      assert.deepEqual(ran, reference);
    });
});
