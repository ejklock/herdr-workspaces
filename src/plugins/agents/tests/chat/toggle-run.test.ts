// The toggle's block run whole on the virtual clock of `virtual-host.ts`: one toggle at a time and the press that starts
// over a stuck one, what is stored before each command, a keep that lands beside the wrong pane, what the block shares, what
// it tells and logs, and that no press waits for a draw, which Herdr makes only of a block it shows.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CLAUDE_CODE_KEY } from "../../src/adapters/chat-programs.ts";
import { PANE_BUTTONS_SHARED } from "../../src/chat/pane-buttons.ts";
import { STUCK_TOGGLE_MS } from "../../src/chat/toggle-lock.ts";
import { LATENCIES, TABS, UNCUT, uncutToggles, VirtualHost, type Setup } from "./virtual-host.ts";

const reference: unknown = JSON.parse(readFileSync(new URL("./uncut-toggles.json", import.meta.url), "utf8"));

/** Long enough for a toggle whose steps all land. */
const ENDED_MS = 2000;

/** A window whose block has looked at the pane list twice. */
async function started(setup: Setup, change: (run: VirtualHost) => void = () => undefined): Promise<VirtualHost> {
  const run = new VirtualHost(setup);
  change(run);
  run.start();
  await run.pass(250);
  return run;
}

/** The names of the commands run, in order. */
const ran = (run: VirtualHost): string[] => run.commands.map((line) => line.split(" ")[1] ?? "");

describe("a block Herdr does not draw", () => {
  for (const [name, draws] of [
    ["at all", 0],
    ["after its first draw", 1],
    ["after its second draw", 2],
  ] as const)
    it(`runs the recorded commands at the recorded times when it is not drawn ${name}`, async () => {
      const seen: Record<string, string[]> = {};
      for (const [tab, rows] of Object.entries(TABS))
        for (const [latency, latencies] of Object.entries(UNCUT)) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- one run at a time: the runs share the clock and the storage
          seen[`${tab}, ${latency}`] = await uncutToggles({ rows, latencies }, { draws });
        }
      assert.deepEqual(seen, reference);
    });

  it("runs the first step at the press itself, however early the press comes", async () => {
    const run = new VirtualHost({ rows: TABS.second });
    run.draws = 0;
    run.start();
    await run.pass(1);
    run.press();
    await run.pass(0);
    assert.deepEqual(run.commands, ['1 terminal.park {"terminal":"m/t1"}']);
  });

  it("repairs a terminal at its first look", async () => {
    const stored = { "chat-pending": '[{"terminal":"m/t1","anchor":"p2"}]' };
    const run = new VirtualHost({ rows: [TABS.second[0]], focus: "z", parked: ["m/t1"], stored });
    run.draws = 0;
    run.start();
    await run.pass(100);
    assert.equal(run.commands[0], '100 pane.focus {"pane":"p2"}');
  });
});

describe("a press while a toggle runs", () => {
  it("does nothing, at any moment of the toggle, and the press after it ended starts one", async () => {
    const run = await started({ rows: TABS.second });
    run.press();
    await run.pass(50);
    run.press();
    await run.pass(100);
    run.press("pane:p2");
    await run.pass(ENDED_MS);
    assert.deepEqual(ran(run), ["terminal.park", "pane.split", "pane.focus"]);
    run.press();
    await run.pass(ENDED_MS);
    assert.equal(run.layout(), "A:m/t2 A:m/t1 Z:t0");
    assert.deepEqual(run.logLines().filter((line) => line.includes("ended")).length, 2);
  });

  it("does nothing when two come at the same moment", async () => {
    const run = await started({ rows: TABS.second });
    run.press();
    await run.pass(0);
    run.press();
    await run.pass(ENDED_MS);
    assert.deepEqual(ran(run), ["terminal.park", "pane.split", "pane.focus"]);
  });
});

describe("a press over a toggle that stopped without finishing", () => {
  /** A window whose first toggle hangs in the wait for its split, 94 ms and a look after its start. */
  async function stuck(): Promise<VirtualHost> {
    const run = await started({ rows: TABS.middle, latencies: { ...LATENCIES, "terminal.park": 90 } });
    run.press();
    await run.pass(95);
    run.hold();
    await run.pass(5);
    assert.equal(ran(run).at(-1), "pane.split");
    return run;
  }

  it("does nothing before the limit since its last progress, and starts over it at the limit", async () => {
    const run = await stuck();
    await run.pass(STUCK_TOGGLE_MS - 1);
    run.press("pane:p3");
    await run.pass(0);
    assert.equal(ran(run).at(-1), "pane.split");
    await run.pass(1);
    run.press("pane:p3");
    await run.pass(0);
    assert.equal(run.commands.at(-1)?.endsWith('terminal.park {"terminal":"m/t3"}'), true);
    assert.ok(run.logLines().some((line) => line.startsWith("#2 ") && line.includes(`${STUCK_TOGGLE_MS}`)));
  });

  it("counts a step that never landed as progress too", async () => {
    const latencies = { ...LATENCIES, "pane.split": 9e9 };
    const run = await started({ rows: TABS.middle, latencies }, (host) => (host.lostKeep = "m/t1"));
    run.press();
    await run.pass(5090);
    run.hold();
    // The split, run 100 ms after the press, is given up 5000 ms later; the wait for the recovery's keep hangs from there.
    await run.pass(10);
    assert.equal(ran(run).at(-1), "terminal.keep");
    await run.pass(STUCK_TOGGLE_MS - 1);
    run.press("pane:p3");
    await run.pass(0);
    assert.equal(ran(run).at(-1), "terminal.keep");
    await run.pass(1);
    run.press("pane:p3");
    await run.pass(0);
    assert.equal(ran(run).at(-1), "terminal.park");
  });

  it("keeps the later one's claim when the earlier one ends late", async () => {
    const run = await stuck();
    await run.pass(STUCK_TOGGLE_MS);
    run.press("pane:p3");
    await run.pass(0);
    run.letGo();
    await run.pass(60);
    const lines = run.logLines();
    assert.ok(
      lines.some((line) => line.startsWith("#1 ended")),
      lines.join("\n"),
    );
    assert.ok(!lines.some((line) => line.startsWith("#2 ended")));
    run.press("pane:p2");
    await run.pass(0);
    assert.ok(!run.commands.some((line) => line.includes('terminal.park {"terminal":"m/t2"}')));
    await run.pass(ENDED_MS);
    run.press("pane:p2");
    await run.pass(0);
    assert.ok(run.commands.some((line) => line.includes('terminal.park {"terminal":"m/t2"}')));
  });

  it("leaves the later one's chat pane alone when the earlier one wakes after it, its own split lost", async () => {
    const run = await started({ rows: TABS.middle, latencies: { ...LATENCIES, "terminal.park": 90 } });
    run.lostSplit = "m/t1";
    run.press();
    await run.pass(95);
    run.hold();
    await run.pass(STUCK_TOGGLE_MS + 5);
    run.holdNoMore();
    run.press("pane:p3");
    await run.pass(ENDED_MS);
    const [chat] = run.chatPairs();
    assert.equal(chat?.[1], "m/t3");
    run.letGo();
    await run.pass(10_000);
    assert.deepEqual(run.chatPairs(), [chat]);
    assert.equal(run.stranded("m/t1"), false);
  });

  it("gives each its own chat pane when the earlier one's was listed before the later one's split", async () => {
    const run = await stuck();
    await run.pass(STUCK_TOGGLE_MS);
    run.holdNoMore();
    run.press("pane:p2");
    await run.pass(ENDED_MS);
    run.letGo();
    await run.pass(ENDED_MS);
    assert.deepEqual(
      new Map(run.chatPairs().map(([pane, terminal]) => [terminal, run.splitFor(pane)])),
      new Map([
        ["m/t2", "m/t2"],
        ["m/t1", "m/t1"],
      ]),
    );
  });
});

describe("a toggle started over that wakes before its own split is sent", () => {
  /** Where each terminal's chat pane is, by the terminal its split named, against the terminal the toggle knows it for. */
  const known = (run: VirtualHost): [string | undefined, string][] =>
    run.chatPairs().map(([pane, terminal]) => [run.splitFor(pane), terminal]);

  for (const split of [116, 150, 200, 400])
    it(`gives each its own chat pane whenever it wakes, with a split of ${split} ms`, async () => {
      const wrong: unknown[] = [];
      for (let wake = 0; wake <= 600; wake += 15) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- one run at a time: the runs share the clock and the storage
        const run = await started({ rows: TABS.middle, latencies: { ...LATENCIES, "pane.split": split } });
        run.press();
        // oxlint-disable-next-line eslint/no-await-in-loop -- as above
        await run.pass(10);
        run.hold();
        // oxlint-disable-next-line eslint/no-await-in-loop -- as above
        await run.pass(STUCK_TOGGLE_MS + 100);
        run.holdNoMore();
        run.press("pane:p3");
        // oxlint-disable-next-line eslint/no-await-in-loop -- as above
        await run.pass(wake);
        run.letGo();
        // oxlint-disable-next-line eslint/no-await-in-loop -- as above
        await run.pass(20_000);
        const pairs = known(run);
        const right = pairs.length === 2 && pairs.every(([named, terminal]) => named === terminal);
        if (!right || run.notes.length > 0) wrong.push({ wake, pairs, notes: run.notes });
      }
      assert.deepEqual(wrong, []);
    });
});

describe("splits sent one after another", () => {
  it("does not hold the next press's after one that threw", async () => {
    const run = await started({ rows: TABS.middle });
    run.refusesRun = (command) => (command === "pane.split" ? "no room" : undefined);
    run.press();
    await run.pass(500);
    run.refusesRun = () => undefined;
    await run.pass(500);
    run.press("pane:p3");
    await run.pass(600);
    assert.deepEqual(
      run.chatPairs().map(([, terminal]) => terminal),
      ["m/t3"],
    );
  });

  it("sends those of two older runs that wake together one at a time", async () => {
    for (const wake of [0, 30, 60, 90, 150, 300]) {
      const run = await started({ rows: [...TABS.middle, { pane: "p4", tab: "A", terminal: "m/t4" }] });
      for (const press of ["toggle", "pane:p2"]) {
        run.press(press);
        // oxlint-disable-next-line eslint/no-await-in-loop -- one run at a time: the runs share the clock and the storage
        await run.pass(10);
        run.hold();
        // oxlint-disable-next-line eslint/no-await-in-loop -- as above
        await run.pass(STUCK_TOGGLE_MS + 100);
        run.holdNoMore();
      }
      run.press("pane:p4");
      // oxlint-disable-next-line eslint/no-await-in-loop -- as above
      await run.pass(wake);
      run.letGo();
      // oxlint-disable-next-line eslint/no-await-in-loop -- as above
      await run.pass(30_000);
      const wrong = run.chatPairs().filter(([pane, terminal]) => run.splitFor(pane) !== terminal);
      const stranded = ["m/t1", "m/t2", "m/t4"].filter((terminal) => run.stranded(terminal));
      assert.deepEqual({ wake, wrong, stranded }, { wake, wrong: [], stranded: [] });
    }
  });
});

describe("what is stored as a command runs", () => {
  it("names the terminal before its park and its close, and says its keep is sent before the keep", async () => {
    const run = await started({ rows: TABS.second });
    run.press();
    await run.pass(ENDED_MS);
    run.press();
    await run.pass(ENDED_MS);
    const at = (name: string): unknown =>
      JSON.parse(run.intentsAt.find(({ command }) => command === name)?.intents ?? "null");
    const parked = 1_000_250;
    const closed = parked + ENDED_MS;
    assert.deepEqual(at("terminal.park"), [{ terminal: "m/t1", at: parked, anchor: "p2" }]);
    assert.deepEqual(at("pane.close"), [{ terminal: "m/t1", at: closed, anchor: "p2", closing: "c1" }]);
    const [kept] = at("terminal.keep") as { keptAt?: number }[];
    assert.equal(typeof kept?.keptAt, "number");
    assert.equal(run.intents(), "[]");
  });

  it("holds the new chat pane before it is focused", async () => {
    const run = await started({ rows: TABS.second });
    const stored: (string | undefined)[] = [];
    const runs = run.run.bind(run);
    run.run = (command, args) => {
      if (command === "pane.focus") stored.push(run.stored.get("chat-panes"));
      runs(command, args);
    };
    run.press();
    await run.pass(ENDED_MS);
    assert.deepEqual(stored, ['[["c1","m/t1"]]']);
  });
});

describe("a keep that lands beside the wrong pane", () => {
  /** Turns `m/t1` into its chat and back, the given number of keeps landing in the other tab. */
  async function turnedBack(strays: number): Promise<VirtualHost> {
    const run = await started({ rows: TABS.second });
    run.press();
    await run.pass(ENDED_MS);
    run.strayKeeps = strays;
    run.press("back:m/t1");
    await run.pass(5000);
    return run;
  }

  it("is put right by a park, a focus and a keep, twice at most", async () => {
    for (const strays of [1, 2]) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- one run at a time: the runs share the clock and the storage
      const run = await turnedBack(strays);
      assert.equal(run.layout(), "A:m/t2 A:m/t1 Z:t0");
      assert.equal(run.keeps("m/t1"), strays + 1);
      assert.deepEqual(run.notes, []);
    }
  });

  it("waits for the focus to show before the keep that puts it right", async () => {
    const run = await started({ rows: TABS.middle });
    run.press();
    await run.pass(ENDED_MS);
    run.strayKeeps = 1;
    run.focusTakes = 120;
    const runs = run.run.bind(run);
    run.run = (command, args) => {
      // A person who clicks another tab as the misplaced terminal is parked.
      if (command === "terminal.park") run.focusOn("z");
      runs(command, args);
    };
    run.press("back:m/t1");
    await run.pass(5000);
    assert.equal(run.layout(), "A:m/t2 A:m/t1 A:m/t3 Z:t0");
    assert.equal(run.keeps("m/t1"), 2);
  });

  it("stops the toggle with a warning the third time, the terminal left where it is", async () => {
    const run = await turnedBack(3);
    const warning =
      "Terminal m/t1 landed beside the wrong pane and was not put right after 2 tries; it stays where it is.";
    assert.deepEqual(run.notes, [warning]);
    assert.ok(run.logLines().includes(`#2 stopped: ${warning}`));
    assert.equal(run.tabOf("m/t1"), "Z");
    assert.equal(run.intents(), "[]");
  });
});

describe("a step that never lands after the park", () => {
  it("is followed by a keep, and the warning says whether the terminal got its pane back", async () => {
    const latencies = { ...LATENCIES, "pane.split": 9e9 };
    const back = await started({ rows: TABS.second, latencies });
    back.press();
    await back.pass(20_000);
    const lost = await started({ rows: TABS.second, latencies }, (run) => (run.lostKeep = "m/t1"));
    lost.press();
    await lost.pass(20_000);
    assert.deepEqual(back.notes, ["pane.split did not finish within 5 s. Its terminal was put back in the tab."]);
    assert.deepEqual(lost.notes, [
      "pane.split did not finish within 5 s. Its terminal has no pane yet: place it from the sidebar's Unplaced list.",
    ]);
  });
});

describe("what the block shares", () => {
  const program = { key: CLAUDE_CODE_KEY };
  const rows = TABS.second.map((row) => ({ ...row, program }));

  it("sets the pane buttons at the first look and again only when they change", async () => {
    const run = await started({ rows });
    const writes = (): number => run.sharedWrites.filter((name) => name === PANE_BUTTONS_SHARED).length;
    await run.pass(5000);
    assert.equal(writes(), 1);
    const buttons = run.shared.get(PANE_BUTTONS_SHARED) as Record<string, { label: string }>;
    assert.deepEqual(Object.keys(buttons).sort(), ["p1", "p2"]);
    run.press();
    await run.pass(5000);
    const after = run.shared.get(PANE_BUTTONS_SHARED) as Record<string, { label: string }>;
    assert.deepEqual([after["c1"]?.label, after["p2"]?.label, after["p1"]], ["Show terminal", "Show chat", undefined]);
    const settled = writes();
    await run.pass(5000);
    assert.equal(writes(), settled);
  });

  it("reads the panes twice a second while no toggle runs", async () => {
    const run = await started({ rows });
    await run.pass(ENDED_MS);
    const before = run.paneReads;
    await run.pass(5000);
    assert.equal(run.paneReads - before, 10);
  });

  it("gives the panes a toggle left their buttons as it ends, not at the next look", async () => {
    const run = await started({ rows });
    await run.pass(ENDED_MS);
    run.press();
    await run.pass(50);
    while (run.intents() !== "[]") await run.pass(10);
    await run.pass(50);
    const buttons = run.shared.get(PANE_BUTTONS_SHARED) as Record<string, { label: string }>;
    assert.deepEqual([buttons["c1"]?.label, buttons["p1"]], ["Show terminal", undefined]);
  });

  it("forgets no chat pane while the app restores its tabs, and forgets one closed since", async () => {
    const run = await started({ rows });
    run.press();
    await run.pass(ENDED_MS);
    run.restoring = true;
    await run.reload();
    await run.pass(3000);
    assert.equal(run.stored.get("chat-panes"), '[["c1","m/t1"]]');
    run.restoring = false;
    await run.pass(3000);
    assert.deepEqual(run.shared.get("chat.panes"), [["c1", "m/t1"]]);
    run.run("pane.close", { pane: "c1" });
    await run.pass(300);
    assert.deepEqual([run.stored.get("chat-panes"), run.shared.get("chat.panes")], ["[]", []]);
  });

  it("forgets no chat pane while a toggle runs", async () => {
    const run = await started({ rows: TABS.middle, latencies: { ...LATENCIES, "terminal.park": 900 } });
    run.press("pane:p3");
    await run.pass(ENDED_MS);
    run.press("pane:p1");
    await run.pass(50);
    run.run("pane.close", { pane: "c1" });
    await run.pass(500);
    assert.equal(run.stored.get("chat-panes"), '[["c1","m/t3"]]');
    await run.pass(ENDED_MS);
    assert.equal(run.stored.get("chat-panes"), '[["c2","m/t1"]]');
  });
});

describe("what the block tells", () => {
  it("writes a toggle's start, steps and end to the log, and those of a repair", async () => {
    const run = await started({ rows: TABS.second });
    run.press();
    await run.pass(ENDED_MS);
    assert.deepEqual(run.logLines(), [
      "#1 started: terminal m/t1; steps terminal.park, pane.split",
      "#1 terminal.park landed after 100 ms",
      "#1 pane.split landed after 150 ms",
      "#1 ended after 250 ms",
    ]);
    const stored = { "chat-pending": '[{"terminal":"m/t1","anchor":"p2"}]' };
    const repaired = await started({ rows: [TABS.second[0]], focus: "z", parked: ["m/t1"], stored });
    await repaired.pass(ENDED_MS);
    assert.deepEqual(repaired.logLines(), [
      "repair: terminal m/t1 had no pane and no chat pane; runs pane.focus, terminal.keep",
      "#1 started: terminal m/t1; steps pane.focus, terminal.keep",
      "#1 pane.focus landed after 0 ms",
      "#1 terminal.keep landed after 150 ms",
      "#1 ended after 150 ms",
    ]);
  });

  it("tells of a wait for a command that fails once until it recovers, tries each second and hears the next press", async () => {
    const run = await started({ rows: TABS.second }, (host) => (host.waitFails = "no window"));
    await run.pass(5000);
    assert.deepEqual(run.logLines(), ["the wait for a command failed: no window"]);
    assert.deepEqual(run.notes, ["no window. Presses are not heard until it recovers; it tries again every second."]);
    run.waitFails = undefined;
    await run.pass(1000);
    run.press();
    await run.pass(ENDED_MS);
    assert.deepEqual(ran(run), ["terminal.park", "pane.split", "pane.focus"]);
  });

  it("tells of a press whose reading of the panes throws, and the next press works", async () => {
    const run = await started({ rows: TABS.second });
    run.panesFail = "the app is busy";
    run.press();
    await run.pass(0);
    run.panesFail = undefined;
    assert.deepEqual(run.notes, ["the app is busy. The next press still works."]);
    assert.deepEqual(run.logLines(), ["error: the app is busy"]);
    run.press();
    await run.pass(ENDED_MS);
    assert.deepEqual(ran(run), ["terminal.park", "pane.split", "pane.focus"]);
  });

  it("tells of a toggle that throws midway, which ends it, gives its terminal a pane again, and the next press works", async () => {
    const run = await started({ rows: TABS.second });
    run.press();
    await run.pass(10);
    run.panesFail = "the app is busy";
    await run.pass(45);
    run.panesFail = undefined;
    await run.pass(2000);
    assert.deepEqual(run.notes, ["the app is busy. The next press still works."]);
    assert.deepEqual(run.logLines().slice(0, 3), [
      "#1 started: terminal m/t1; steps terminal.park, pane.split",
      "#1 error: the app is busy",
      "#1 ended after 50 ms",
    ]);
    assert.deepEqual([run.stranded("m/t1"), run.keeps("m/t1"), run.intents()], [false, 1, "[]"]);
    run.press("pane:p2");
    await run.pass(0);
    assert.ok(run.commands.at(-1)?.includes('"m/t2"'));
  });

  it("finishes a toggle while Herdr refuses to draw the block, and tells the log why", async () => {
    const run = await started({ rows: TABS.second.map((row) => ({ ...row, program: { key: CLAUDE_CODE_KEY } })) });
    run.press();
    await run.pass(10);
    run.drawFails = "the build is gone";
    await run.pass(2000);
    run.drawFails = undefined;
    await run.pass(ENDED_MS);
    assert.equal(run.stranded("m/t1"), false);
    assert.equal(run.stored.get("chat-panes"), '[["c1","m/t1"]]');
    assert.deepEqual(run.notes, []);
    assert.ok(run.logLines().includes("the host refused a redraw: the build is gone"));
    const buttons = run.shared.get(PANE_BUTTONS_SHARED) as Record<string, { label: string }>;
    assert.deepEqual([buttons["c1"]?.label, buttons["p1"]], ["Show terminal", undefined]);
    run.press();
    await run.pass(ENDED_MS);
    assert.equal(run.tabOf("m/t1"), "A", "the next press did not turn the chat back");
  });

  it("shows no notice for a press whose redraw Herdr refuses, since its toggle runs", async () => {
    const run = await started({ rows: TABS.second });
    run.drawFails = "the app is busy";
    run.press();
    await run.pass(5);
    run.drawFails = undefined;
    await run.pass(ENDED_MS);
    assert.deepEqual(run.notes, []);
    assert.equal(run.stored.get("chat-panes"), '[["c1","m/t1"]]');
  });

  it("does nothing for a command that is not the toggle's", async () => {
    const run = await started({ rows: TABS.second });
    for (const command of ["", "toggles", "back:", "pane:", "back:m/t9", "pane:p9"]) {
      run.press(command);
      // oxlint-disable-next-line eslint/no-await-in-loop -- each press waits for the block to listen again
      await run.pass(10);
    }
    assert.deepEqual([run.commands, run.notes, run.logLines()], [[], [], []]);
  });
});
