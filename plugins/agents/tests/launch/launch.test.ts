import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { claudeCodeStart } from "../../src/adapters/claude-code/start.ts";
import { AgentStarter, argvOfTerminal, startChoicesOf, startPlaceOf, type KnownAgent, type StartPlace, type TabNew } from "../../src/launch/launch.ts";
import type { StartableAgent } from "../../src/port/start.ts";

// What the chat offers when the focused tab has no agent: which "Start" buttons show, and what pressing one (or the key
// command) opens. Herdr's own calls (the known agents, `tab.new`) are the fakes: they are outside the process.

const SESSION = "3f2a9c1e-5b7d-4e8a-9c0f-1d2e3f4a5b6c";
const VERSION_4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const agent = (over: Partial<KnownAgent> = {}): KnownAgent => ({
  key: "claude",
  name: "Claude Code",
  icon: "icons/claude.svg",
  tint: false,
  run: ["claude"],
  installed: true,
  ...over,
});
const pi = (over: Partial<KnownAgent> = {}): KnownAgent => agent({ key: "pi", name: "Pi", icon: "icons/pi.svg", run: ["pi"], ...over });
const opencode = (over: Partial<KnownAgent> = {}): KnownAgent => agent({ key: "opencode", name: "OpenCode", icon: null, run: ["opencode"], ...over });

const PLACE: StartPlace = { tab: "tab-2", space: "space-1", folder: "/work/app", machine: null };
const CLAUDE_CHOICE = { agent: "claude", label: "Start Claude Code", icon: "icons/claude.svg", tint: false };

type Setup = {
  starter: AgentStarter;
  /** What the next known-agents ask answers; a function is called with the machine asked about. */
  known: { next: readonly KnownAgent[] | Error | ((on: string | null) => Promise<readonly KnownAgent[]>) };
  asked: (string | null)[];
  opened: TabNew[];
  /** Makes opening a tab fail with this error. */
  openFails: { error: Error | undefined };
  changes: () => number;
  clock: { now: number };
  /** The terminals Herdr reports focused, one per look (the last one stays); the terminal holding the new session is `holder`. */
  focus: { sequence: (string | null)[]; tabs: (string | null)[]; holder: string; argvFails: boolean };
  /** What the starter said about terminals it started: the terminal and the session id. */
  paired: [string, string][];
  /** How many times the starter paused before looking at the focus again. */
  pauses: () => number;
  /** What happened, in order: "open" for the new tab, "toggle" for the chat's toggle, "look" for each look at the focused terminal, "argv" for each read of a terminal's argv. */
  events: string[];
  /** When set, every pause waits for it, so a start stays under way. */
  hold: { pause: Promise<void> | undefined };
};

function setup(newId: () => string = () => SESSION, starters: readonly StartableAgent[] = [claudeCodeStart]): Setup {
  const events: string[] = [];
  const hold: Setup["hold"] = { pause: undefined };
  const known: Setup["known"] = { next: [agent(), pi(), opencode()] };
  const asked: Setup["asked"] = [];
  const opened: TabNew[] = [];
  const openFails: Setup["openFails"] = { error: undefined };
  const clock = { now: 1_000 };
  const focus: Setup["focus"] = { sequence: ["t9"], tabs: ["tab-7"], holder: "t9", argvFails: false };
  let tabLooks = 0;
  const paired: Setup["paired"] = [];
  let looks = 0;
  let pauses = 0;
  let changed = 0;
  const starter = new AgentStarter(
    {
    knownAgents: async ({ on }) => {
      asked.push(on);
      const next = known.next;
      if (next instanceof Error) throw next;
      return typeof next === "function" ? next(on) : next;
    },
    openTab: args => {
      if (openFails.error !== undefined) throw openFails.error;
      opened.push(args);
      events.push("open");
    },
    focusedTab: () => focus.tabs[Math.min(tabLooks++, focus.tabs.length - 1)] ?? null,
    tabFocused: () => void events.push("toggle"),
    newId,
    now: () => clock.now,
    changed: () => void (changed += 1),
    focusedTerminal: () => {
      events.push("look");
      return focus.sequence[Math.min(looks++, focus.sequence.length - 1)] ?? null;
    },
    argvOf: async terminal => {
      events.push("argv");
      if (focus.argvFails) throw new Error("no such terminal");
      return terminal === focus.holder ? (opened.at(-1)?.argv ?? []) : ["bash"];
    },
    pause: async () => {
      pauses += 1;
      await hold.pause;
    },
    started: (terminal, sessionId) => void paired.push([terminal, sessionId]),
    },
    starters,
  );
  return { starter, known, asked, opened, openFails, changes: () => changed, clock, focus, paired, pauses: () => pauses, events, hold };
}

/** Lets what is waiting on a resolved promise run. */
const settle = () => new Promise<void>(resolve => setImmediate(resolve));

describe("which start choices the chat offers", () => {
  it("offers Start Claude Code, with Claude Code's icon, when it is installed", () => {
    assert.deepEqual(startChoicesOf([agent()], [claudeCodeStart]), [CLAUDE_CHOICE]);
  });

  it("offers nothing when Claude Code is listed but not installed", () => {
    assert.deepEqual(startChoicesOf([agent({ installed: false })], [claudeCodeStart]), []);
  });

  it("offers nothing when Claude Code is not among the known agents", () => {
    assert.deepEqual(startChoicesOf([], [claudeCodeStart]), []);
  });

  it("offers nothing for Pi and OpenCode although they are installed", () => {
    assert.deepEqual(startChoicesOf([pi(), opencode()], [claudeCodeStart]), []);
    assert.deepEqual(startChoicesOf([pi(), agent({ installed: false }), opencode()], [claudeCodeStart]), []);
  });

  it("offers only Claude Code's choice when it sits among installed Pi and OpenCode", () => {
    assert.deepEqual(startChoicesOf([pi(), agent(), opencode()], [claudeCodeStart]), [CLAUDE_CHOICE]);
  });

  it("matches Claude Code by its key, not by its display name", () => {
    assert.deepEqual(startChoicesOf([agent({ key: "other", name: "Claude Code" })], [claudeCodeStart]), []);
    assert.equal(startChoicesOf([agent({ name: "Claude" })], [claudeCodeStart]).length, 1);
  });
});

describe("where a new tab opens", () => {
  const spaces = [
    { id: "space-1", machine: null },
    { id: "box/space-4", machine: "box" },
  ];

  it("is the focused space and the focused pane's folder, on the machine the space lives on", () => {
    assert.deepEqual(startPlaceOf({ space: "space-1", tab: "tab-2", cwd: "/work/app" }, spaces), PLACE);
    assert.deepEqual(startPlaceOf({ space: "box/space-4", tab: "box/tab-9", cwd: "/srv" }, spaces), { tab: "box/tab-9", space: "box/space-4", folder: "/srv", machine: "box" });
  });

  it("has no folder when the focused pane has none", () => {
    assert.equal(startPlaceOf({ space: "space-1", tab: "tab-2", cwd: null }, spaces)?.folder, null);
  });

  it("is nowhere when nothing is focused", () => {
    assert.equal(startPlaceOf(null, spaces), undefined);
  });

  it("takes this computer's core for a space the list does not know", () => {
    assert.equal(startPlaceOf({ space: "space-9", tab: "tab-1", cwd: null }, spaces)?.machine, null);
  });
});

describe("starting Claude Code", () => {
  it("opens a tab in the focused space and folder, with focus, running Claude Code with the chosen session id", async () => {
    const { starter, opened, asked } = setup();
    assert.equal(await starter.start(PLACE, "claude"), true);
    assert.deepEqual(opened, [{ space: "space-1", folder: "/work/app", argv: ["claude", "--session-id", SESSION], focus: true }]);
    assert.deepEqual(asked, [null]);
  });

  it("puts the session id after every word of Claude Code's own start command", async () => {
    const { starter, opened, known } = setup();
    known.next = [agent({ run: ["claude", "--model", "opus"] })];
    await starter.start(PLACE, "claude");
    assert.deepEqual(opened[0]?.argv, ["claude", "--model", "opus", "--session-id", SESSION]);
  });

  it("asks the machine the focused space lives on", async () => {
    const { starter, asked } = setup();
    await starter.start({ ...PLACE, machine: "box" }, "claude");
    assert.deepEqual(asked, ["box"]);
  });

  it("leaves the folder out when the focused pane has none", async () => {
    const { starter, opened } = setup();
    await starter.start({ ...PLACE, folder: null }, "claude");
    assert.deepEqual(opened, [{ space: "space-1", argv: ["claude", "--session-id", SESSION], focus: true }]);
  });

  it("chooses a fresh version 4 session id for each start", async () => {
    const { starter, opened } = setup(randomUUID);
    await starter.start(PLACE, "claude");
    await starter.start(PLACE, "claude");
    const ids = opened.map(tab => String(tab.argv.at(-1)));
    assert.match(String(ids[0]), VERSION_4);
    assert.match(String(ids[1]), VERSION_4);
    assert.notEqual(ids[0], ids[1]);
    assert.equal(opened[0]?.argv.at(-2), "--session-id");
  });

  it("starts the same way when the key command is pressed", async () => {
    const { starter, opened } = setup();
    assert.equal(await starter.command("start-claude-code", PLACE), true);
    assert.deepEqual(opened, [{ space: "space-1", folder: "/work/app", argv: ["claude", "--session-id", SESSION], focus: true }]);
  });

  it("leaves any other command alone", async () => {
    const { starter, opened, asked } = setup();
    assert.equal(await starter.command("hidden", PLACE), false);
    assert.deepEqual([opened, asked], [[], []]);
  });

  it("does nothing for the key command when nothing is focused", async () => {
    const { starter, opened, asked } = setup();
    assert.equal(await starter.command("start-claude-code", undefined), false);
    assert.deepEqual([opened, asked], [[], []]);
  });
});

describe("the agents the starter is given", () => {
  const PI: StartableAgent = {
    key: "pi",
    name: "Pi",
    command: "start-pi",
    sessionArgs: id => ["--session", id],
    choosesSession: run => run.includes("--session"),
    sessionFlags: "--session",
  };

  it("offers a button for each given agent that is installed, in the order given", () => {
    assert.deepEqual(startChoicesOf([agent(), pi()], [PI, claudeCodeStart]).map(choice => choice.label), ["Start Pi", "Start Claude Code"]);
    assert.deepEqual(startChoicesOf([pi()], [claudeCodeStart]), []);
  });

  it("starts the agent a button names with that agent's own session arguments", async () => {
    const { starter, opened } = setup(() => SESSION, [claudeCodeStart, PI]);
    assert.equal(await starter.start(PLACE, "pi"), true);
    assert.deepEqual(opened[0]?.argv, ["pi", "--session", SESSION]);
  });

  it("starts the agent a key command names", async () => {
    const { starter, opened } = setup(() => SESSION, [claudeCodeStart, PI]);
    assert.equal(await starter.command("start-pi", PLACE), true);
    assert.deepEqual(opened[0]?.argv, ["pi", "--session", SESSION]);
  });

  it("refuses with the agent's own name and flags when its start command already chooses a session", async () => {
    const { starter, opened, known } = setup(() => SESSION, [PI]);
    known.next = [pi({ run: ["pi", "--session", "x"] })];
    assert.equal(await starter.start(PLACE, "pi"), false);
    assert.deepEqual(opened, []);
    assert.equal(starter.view(PLACE).problem, "Pi's start command already chooses a session (--session), so the chat cannot give it one.");
  });

  it("starts nothing for an agent it was not given", async () => {
    const { starter, opened } = setup(() => SESSION, [PI]);
    assert.equal(await starter.start(PLACE, "claude"), false);
    assert.equal(await starter.command("start-claude-code", PLACE), false);
    assert.deepEqual(opened, []);
  });
});

describe("keeping the person in the chat after a start", () => {
  it("toggles the chat once the focus is on the new tab, before the new terminal's argv is asked for", async () => {
    const { starter, events, focus } = setup();
    focus.sequence = ["t1", "t1", "t9"];
    focus.tabs = [PLACE.tab, PLACE.tab, "tab-7"];
    await starter.start(PLACE, "claude");
    assert.deepEqual(events, ["open", "look", "argv", "look", "argv", "toggle", "look", "argv"]);
  });

  it("toggles only once, however many looks follow", async () => {
    const { starter, events, focus } = setup();
    focus.sequence = ["t1"];
    await starter.start(PLACE, "claude");
    assert.equal(events.filter(event => event === "toggle").length, 1);
  });

  it("toggles even when no terminal ever holds the session id", async () => {
    const { starter, events, focus, paired } = setup();
    focus.argvFails = true;
    assert.equal(await starter.start(PLACE, "claude"), true);
    assert.deepEqual(paired, []);
    assert.ok(events.includes("toggle"));
  });

  it("does not toggle while the focus stays in the tab the start was made in, which another tab's chat would be flipped for", async () => {
    const { starter, events, focus } = setup();
    focus.tabs = [PLACE.tab];
    await starter.start(PLACE, "claude");
    assert.equal(events.includes("toggle"), false);
  });

  it("does not toggle when the tab was not opened", async () => {
    const { starter, events, openFails, known } = setup();
    openFails.error = new Error("no such folder: /work/app");
    await starter.start(PLACE, "claude");
    known.next = [agent({ run: ["claude", "-c"] })];
    openFails.error = undefined;
    await starter.start(PLACE, "claude");
    assert.deepEqual(events, []);
  });

  it("keeps a second press from opening another tab for the whole start, pairing included", async () => {
    const { starter, opened, events, focus, hold } = setup();
    focus.sequence = ["t1"];
    let release: () => void = () => undefined;
    hold.pause = new Promise<void>(resolve => (release = resolve));
    const first = starter.start(PLACE, "claude");
    while (!events.includes("look")) await settle();
    await settle();
    assert.equal(starter.view(PLACE).starting, true);
    assert.equal(await starter.start(PLACE, "claude"), false);
    assert.equal(opened.length, 1);
    focus.sequence = ["t9"];
    release();
    await first;
    assert.equal(starter.view(PLACE).starting, false);
  });
});

describe("telling which terminal runs the session the chat chose", () => {
  it("pairs the focused terminal with the session id once its argv holds the id", async () => {
    const { starter, paired } = setup();
    await starter.start(PLACE, "claude");
    assert.deepEqual(paired, [["t9", SESSION]]);
  });

  it("waits for the new tab to take the focus: a terminal whose argv lacks the id is not the one", async () => {
    const { starter, paired, focus, pauses } = setup();
    focus.sequence = ["t1", "t1", "t9"];
    await starter.start(PLACE, "claude");
    assert.deepEqual(paired, [["t9", SESSION]]);
    assert.equal(pauses(), 2);
  });

  it("stops looking after a number of tries when no focused terminal holds the id, and still reports the start as done", async () => {
    const { starter, paired, focus, pauses } = setup();
    focus.sequence = ["t1"];
    assert.equal(await starter.start(PLACE, "claude"), true);
    assert.deepEqual(paired, []);
    assert.equal(pauses(), 19);
    assert.equal(starter.view(PLACE).problem, undefined);
  });

  it("takes a terminal whose argv cannot be read for one that does not hold the id", async () => {
    const { starter, paired, focus } = setup();
    focus.argvFails = true;
    assert.equal(await starter.start(PLACE, "claude"), true);
    assert.deepEqual(paired, []);
  });

  it("pairs nothing when the tab was not opened", async () => {
    const { starter, paired, openFails } = setup();
    openFails.error = new Error("no such folder: /work/app");
    await starter.start(PLACE, "claude");
    assert.deepEqual(paired, []);
  });
});

describe("the argv of a terminal, from what hc get says", () => {
  // The answer is `hc get <terminal> --json` as Herdr 0.1.21 printed it for a terminal started through the login shell.
  const GOT = JSON.stringify({
    address: "t6",
    argv: ["/bin/sh", "-ic", '"$@"; exec "$0" -i', "/bin/sh", "claude", "--session-id", SESSION],
    cwd: "/work",
    foreground: { argv: ["claude", "--session-id", SESSION], name: "claude", pid: 403 },
  });

  it("is the argv the terminal was started with, session id included", async () => {
    const calls: string[][] = [];
    const argv = await argvOfTerminal(async args => (calls.push(args), { code: 0, stdout: GOT }), "t6");
    assert.deepEqual(calls, [["get", "t6", "--json"]]);
    assert.deepEqual(argv, ["/bin/sh", "-ic", '"$@"; exec "$0" -i', "/bin/sh", "claude", "--session-id", SESSION]);
  });

  it("is empty when the answer names no argv", async () => {
    assert.deepEqual(await argvOfTerminal(async () => ({ code: 0, stdout: "{}" }), "t6"), []);
  });

  it("rejects with hc's reason when hc get fails", async () => {
    await assert.rejects(argvOfTerminal(async () => ({ code: 1, stdout: "" }), "t6"), { message: "hc get t6 exited with code 1" });
  });

  it("rejects when the answer is not JSON", async () => {
    await assert.rejects(argvOfTerminal(async () => ({ code: 0, stdout: "nope" }), "t6"), SyntaxError);
  });
});

describe("a start whose own command already chooses a session", () => {
  const REASON = "Claude Code's start command already chooses a session (--session-id, --resume, --continue or --fork-session), so the chat cannot give it one.";
  const commands = [["claude", "--session-id", "abc"], ["claude", "--session-id=abc"], ["claude", "--resume"], ["claude", "--resume=abc"], ["claude", "-r", "abc"], ["claude", "--continue"], ["claude", "-c"], ["claude", "--fork-session"], ["claude", "--fork-session=abc"]];

  for (const run of commands) {
    it(`is refused with its reason when the command is "${run.join(" ")}"`, async () => {
      const { starter, opened, known } = setup();
      known.next = [agent({ run })];
      assert.equal(await starter.start(PLACE, "claude"), false);
      assert.deepEqual(opened, []);
      assert.equal(starter.view(PLACE).problem, REASON);
    });
  }

  it("is not refused for a flag that only starts with the same letters", async () => {
    const { starter, opened, known } = setup();
    known.next = [agent({ run: ["claude", "--session-title", "x", "--resumable"] })];
    assert.equal(await starter.start(PLACE, "claude"), true);
    assert.equal(opened.length, 1);
  });
});

describe("a start that cannot happen", () => {
  it("says Claude Code is not installed when the machine lacks it at the moment of the press", async () => {
    const { starter, opened, known } = setup();
    known.next = [agent({ installed: false })];
    assert.equal(await starter.start(PLACE, "claude"), false);
    assert.deepEqual(opened, []);
    assert.equal(starter.view(PLACE).problem, "Claude Code is not installed on this computer.");
  });

  it("names the machine when Claude Code is missing on another one", async () => {
    const { starter, known } = setup();
    known.next = [];
    await starter.start({ ...PLACE, machine: "box" }, "claude");
    assert.equal(starter.view({ ...PLACE, machine: "box" }).problem, "Claude Code is not installed on box.");
  });

  it("shows why when the known agents cannot be listed, and opens no tab", async () => {
    const { starter, opened, known } = setup();
    known.next = new Error("the shell did not answer");
    assert.equal(await starter.start(PLACE, "claude"), false);
    assert.deepEqual(opened, []);
    assert.equal(starter.view(PLACE).problem, "Could not start Claude Code: the shell did not answer");
  });

  it("shows why when Herdr refuses the new tab", async () => {
    const { starter, openFails } = setup();
    openFails.error = new Error("no such folder: /work/app");
    assert.equal(await starter.start(PLACE, "claude"), false);
    assert.equal(starter.view(PLACE).problem, "Could not start Claude Code: no such folder: /work/app");
  });

  it("clears the reason when the next start works", async () => {
    const { starter, openFails } = setup();
    openFails.error = new Error("no such folder: /work/app");
    await starter.start(PLACE, "claude");
    openFails.error = undefined;
    assert.equal(await starter.start(PLACE, "claude"), true);
    assert.equal(starter.view(PLACE).problem, undefined);
  });

  it("shows the reason only in the tab where the start failed", async () => {
    const { starter, openFails } = setup();
    openFails.error = new Error("no such folder: /work/app");
    await starter.start(PLACE, "claude");
    assert.equal(starter.view({ ...PLACE, tab: "tab-5" }).problem, undefined);
  });
});

describe("a start that is already under way", () => {
  it("is shown as starting until it ends, and a second press opens nothing", async () => {
    const { starter, opened, known, changes } = setup();
    let release: (agents: readonly KnownAgent[]) => void = () => undefined;
    known.next = () => new Promise(resolve => (release = resolve));
    const first = starter.start(PLACE, "claude");
    assert.equal(starter.view(PLACE).starting, true);
    assert.equal(await starter.start(PLACE, "claude"), false);
    assert.equal(await starter.command("start-claude-code", PLACE), false);
    release([agent()]);
    assert.equal(await first, true);
    assert.equal(opened.length, 1);
    assert.equal(starter.view(PLACE).starting, false);
    assert.ok(changes() >= 2, "the view is asked to draw again when the start begins and when it ends");
  });

  it("can start again once a failed start ended", async () => {
    const { starter, opened, known } = setup();
    known.next = new Error("offline");
    await starter.start(PLACE, "claude");
    known.next = [agent()];
    assert.equal(await starter.start(PLACE, "claude"), true);
    assert.equal(opened.length, 1);
  });
});

describe("the choices the chat view draws", () => {
  it("has no choice until the machine's known agents are read, then offers Claude Code", async () => {
    const { starter, asked } = setup();
    assert.deepEqual(starter.view(PLACE).choices, []);
    await starter.watch(PLACE);
    assert.deepEqual(starter.view(PLACE).choices, [CLAUDE_CHOICE]);
    assert.deepEqual(asked, [null]);
  });

  it("offers nothing on a machine without Claude Code, whatever another machine has", async () => {
    const { starter, known } = setup();
    known.next = async on => (on === "box" ? [pi()] : [agent()]);
    await starter.watch(PLACE);
    await starter.watch({ ...PLACE, machine: "box" });
    assert.equal(starter.view(PLACE).choices.length, 1);
    assert.deepEqual(starter.view({ ...PLACE, machine: "box" }).choices, []);
  });

  it("asks a machine once while its answer is fresh, and again when a minute has passed", async () => {
    const { starter, asked, clock } = setup();
    await starter.watch(PLACE);
    await starter.watch(PLACE);
    clock.now += 59_000;
    await starter.watch(PLACE);
    assert.equal(asked.length, 1);
    clock.now += 1_000;
    await starter.watch(PLACE);
    assert.equal(asked.length, 2);
  });

  it("does not ask again while the first ask has not answered", async () => {
    const { starter, asked, known } = setup();
    known.next = () => new Promise(() => undefined);
    void starter.watch(PLACE);
    void starter.watch(PLACE);
    await settle();
    assert.equal(asked.length, 1);
  });

  it("asks the view to draw again when the answer arrives", async () => {
    const { starter, changes } = setup();
    await starter.watch(PLACE);
    assert.equal(changes(), 1);
  });

  it("shows why when the known agents cannot be listed", async () => {
    const { starter, known } = setup();
    known.next = new Error("the machine is unreachable");
    await starter.watch(PLACE);
    assert.deepEqual(starter.view(PLACE), { choices: [], starting: false, problem: "Could not list the agents: the machine is unreachable" });
  });

  it("shows nothing and asks nothing when nothing is focused", async () => {
    const { starter, asked } = setup();
    await starter.watch(undefined);
    assert.deepEqual(starter.view(undefined), { choices: [], starting: false, problem: undefined });
    assert.deepEqual(asked, []);
  });
});
