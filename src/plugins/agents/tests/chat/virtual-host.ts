// The chat toggle's block as the mod ships it, on a stand-in for Herdr that runs on a virtual clock: a command applies
// after its latency, whether or not the block that sent it still runs, so a mods reload can cut a toggle at any
// millisecond. Importing this file registers the stand-ins and replaces `Date.now` and `localStorage`; each test file runs
// in a process of its own.
import { registerHooks } from "node:module";
import type { PaneRow } from "../../src/chat/pane-swap.ts";
import { host, wired, type Herdr } from "./host-herdr.ts";

const STANDINS: Record<string, string> = {
  herdr: new URL("./host-herdr.ts", import.meta.url).href,
  "gpui-kit": new URL("./host-kit.ts", import.meta.url).href,
};

registerHooks({
  resolve: (specifier, context, nextResolve) => {
    const standin = STANDINS[specifier];
    return standin === undefined ? nextResolve(specifier, context) : { url: standin, shortCircuit: true };
  },
});

Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (name: string): string | null => host().stored.get(name) ?? null,
    setItem: (name: string, value: string): void => host().write(name, value),
  },
});

/** A task or a timer of the block, as Herdr hands it back. */
type HostTask = { cancel: () => void; is_done: () => boolean };

/** A block or a task, which goes no further once it stopped. */
type Stoppable = { stopped: boolean; gone?: boolean };

/** What the block's context gives the toggle. */
type Context = {
  sleep: (ms: number) => Promise<void>;
  spawn: (task: (cx: Context) => unknown) => HostTask;
  notify: () => void;
  timer: {
    every: (ms: number, tick: (cx: Context) => void) => HostTask;
    after: (ms: number, run: (cx: Context) => void) => HostTask;
  };
};

/** What the entry's class gives Herdr. */
type Block = { init(props: unknown, cx: Context): void; render(cx: Context): unknown; close(): void };

/** A pane as the app lists it, with the program its terminal runs when one is known. */
export type HostPane = PaneRow & { program?: { key: string } };

// The entry's specifier is a variable so the test typecheck, which has no Herdr types, does not follow it.
const ENTRY = "#chat/main.ts";
const { default: ChatToggle } = (await import(ENTRY)) as {
  default: new () => Block;
};

/** How long each command takes to show, in milliseconds. */
export type Latencies = Readonly<Record<string, number>>;

/** Latencies of the size the harness logged. */
export const LATENCIES: Latencies = {
  "terminal.park": 94,
  "pane.split": 116,
  "pane.swap": 120,
  "terminal.keep": 101,
  "pane.close": 62,
};

/** The time between a block's ask for a draw and the draw, when it is drawn. */
const FRAME_MS = 16;

/** The time between a reload's cut and the start of the next block: its first look comes 100 ms later. */
const BOOT_MS = 41;

const terminalPane = (pane: string, terminal: string, tab = "A"): PaneRow => ({ pane, tab, terminal });

/** The pane of another tab on this computer, which keeps the pane list filled. */
export const OTHER = terminalPane("z", "t0", "Z");

/** The tabs a toggle of `m/t1`, a terminal of the machine `m`, is tried in. */
export const TABS = {
  alone: [terminalPane("p1", "m/t1")],
  first: [terminalPane("p1", "m/t1"), terminalPane("p2", "m/t2")],
  second: [terminalPane("p2", "m/t2"), terminalPane("p1", "m/t1")],
  middle: [terminalPane("p2", "m/t2"), terminalPane("p1", "m/t1"), terminalPane("p3", "m/t3")],
} as const;

const drained = (): Promise<unknown> => new Promise((resolve) => setImmediate(resolve));

/**
 * What a mods reload does to the block it replaces. Herdr 0.1.21 stops it where it waits (its log says "a reload stranded
 * script tasks"); the kit's types also say that a block is closed, and has to stop what it runs itself, and that the
 * context of a replaced build throws at its next use.
 */
export type ReloadKind = "stops" | "closes" | "throws";

export type Setup = {
  rows: readonly HostPane[];
  focus?: string;
  latencies?: Latencies;
  /** The terminals that exist and have no pane. */
  parked?: readonly string[];
  /** What `localStorage` holds before the first block starts. */
  stored?: Readonly<Record<string, string>>;
  /** What a mods reload does to the block it replaces; it stops it when not said. */
  reloadKind?: ReloadKind | undefined;
};

export class VirtualHost implements Herdr {
  now = 1_000_000;
  private readonly began = this.now;
  private rows: HostPane[];
  private focus: string | undefined;
  private readonly latencies: Latencies;
  private readonly known: readonly string[];
  private queue: { at: number; order: number; run: () => void }[] = [];
  private order = 0;
  private opened = 0;
  private block: Stoppable = { stopped: true };
  private view: Block | undefined;
  /** The sleeps that end only once they are let go; undefined while a sleep ends at its time. */
  private held: (() => void)[] | undefined;
  /** The sleeps held before `holdNoMore`. */
  private stuck: (() => void)[] = [];
  private listeners: { heard: (command: string) => void; block: { stopped: boolean } }[] = [];
  readonly stored: Map<string, string>;
  readonly shared = new Map<string, unknown>();
  readonly notes: string[] = [];
  /** How often the block read the list of panes. */
  paneReads = 0;
  /** The key of every write of a shared value, in order. */
  readonly sharedWrites: string[] = [];
  /** What the block's timer threw. */
  readonly faults: string[] = [];
  /** Every command run, as `<ms since the host was made> <command> <arguments>`. */
  readonly commands: string[] = [];
  log: string | null = null;
  /** Why a write of this name is refused now; undefined lets it through. */
  refuses: (name: string) => string | undefined = () => undefined;
  /** Why a command of this name throws now; undefined runs it. */
  refusesRun: (command: string) => string | undefined = () => undefined;
  /** What of the machine `m` is not listed yet; its layout is not ready while its panes are not. */
  late = { panes: false, terminals: false };
  /** A terminal whose keep never applies. */
  lostKeep: string | undefined;
  /** A terminal whose chat pane never opens. */
  lostSplit: string | undefined;
  /** Each chat pane opened, with the terminal its split named. */
  private readonly splits = new Map<string, string>();
  /** How long the app takes to show a focus, in milliseconds. */
  focusTakes = 0;
  /** How many of the next keeps land beside the wrong pane: at the end of the other tab. */
  strayKeeps = 0;
  /** Whether the app still restores its tabs, when it lists no pane. */
  restoring = false;
  /** Why the pane list throws now; undefined while it answers. */
  panesFail: string | undefined;
  /** Why the wait for a command fails; undefined while it waits. */
  waitFails: string | undefined;
  /** How many of the block's asks for a draw are answered: Herdr draws no block it does not show. */
  draws = Number.POSITIVE_INFINITY;
  /** Why an ask for a draw throws now; undefined while it is taken. */
  drawFails: string | undefined;
  /** What `hc` answers; a core with no layout written when not said. */
  core: () => Promise<{ code: number; stdout: string; stderr: string }> = async () => ({
    code: 0,
    stdout: '{"id":1,"result":{"value":null,"version":0}}',
    stderr: "",
  });
  /** The arguments of each `hc` run, in order. */
  readonly coreCalls: string[][] = [];
  private readonly reloadKind: ReloadKind;
  /** Each command run, with the intents the storage held as it ran. */
  readonly intentsAt: { command: string; intents: string }[] = [];

  constructor({ rows, focus = "p1", latencies = LATENCIES, parked = [], stored = {}, reloadKind = "stops" }: Setup) {
    this.rows = [...rows, OTHER];
    this.focus = focus;
    this.latencies = latencies;
    this.reloadKind = reloadKind;
    this.known = [...this.rows.flatMap((row) => row.terminal ?? []), ...parked];
    this.stored = new Map(Object.entries(stored));
    wired.host = this;
    Date.now = () => this.now;
  }

  private at(delay: number, run: () => void): void {
    this.queue.push({ at: this.now + delay, order: this.order++, run });
  }

  /** Runs everything due up to the given milliseconds from now. */
  async pass(ms: number): Promise<void> {
    const until = this.now + ms;
    await drained();
    for (;;) {
      this.queue.sort((a, b) => a.at - b.at || a.order - b.order);
      const next = this.queue[0];
      if (next === undefined || next.at > until) break;
      this.queue.shift();
      this.now = next.at;
      next.run();
      // oxlint-disable-next-line eslint/no-await-in-loop -- what one event starts runs before the next event
      await drained();
    }
    this.now = until;
  }

  /** Starts a block of the toggle; one that ran before must have been stopped. */
  start(): void {
    const block: Stoppable = { stopped: false };
    this.block = block;
    const view = new ChatToggle();
    this.view = view;
    const cx = this.contextOf(block, () => {
      if (this.drawFails !== undefined) throw new Error(this.drawFails);
      if (this.draws <= 0) return;
      this.draws -= 1;
      this.at(FRAME_MS, () => {
        if (!block.stopped && block.gone !== true) view.render(cx);
      });
    });
    view.init({}, cx);
    // Herdr draws a block it shows once it started, asked or not.
    cx.notify();
  }

  /** A timer of the block, which no longer runs once the block stopped or it was cancelled. */
  private timed(ms: number, tick: () => void, { block, repeats }: { block: Stoppable; repeats: boolean }): HostTask {
    const timer = { over: false };
    const due = (): void => {
      if (block.stopped || block.gone === true || timer.over) return;
      timer.over = !repeats;
      this.guarded(tick);
      if (repeats) this.at(ms, due);
    };
    this.at(ms, due);
    return { cancel: () => void (timer.over = true), is_done: () => timer.over };
  }

  /** Runs what a timer runs, and keeps what it threw. */
  private guarded(tick: () => void): void {
    try {
      tick();
    } catch (error) {
      this.faults.push(String(error));
    }
  }

  /** Starts a task of the block, and keeps what it threw. */
  private started(body: (cx: Context) => unknown, block: Stoppable, notify: () => void): HostTask {
    const task = { stopped: false, done: false };
    const settle = (): void => void (task.done = true);
    void (async () => body(this.contextOf(block, notify, task)))()
      .catch((error: unknown) => void this.faults.push(String(error)))
      .then(settle);
    return { cancel: () => void (task.stopped = true), is_done: () => task.done };
  }

  /** The context of a task: what it waits for never ends once the block stopped or the task was cancelled. */
  private contextOf(block: Stoppable, notify: () => void, task: Stoppable = block): Context {
    const tickWith = (tick: (cx: Context) => void) => () => tick(this.contextOf(block, notify));
    const sleep = (ms: number, resolve: () => void): void => {
      const wake = (): void => {
        if (!block.stopped && !task.stopped) resolve();
      };
      if (this.held === undefined) this.at(ms, wake);
      else this.held.push(wake);
    };
    const live = (): void => {
      if (block.gone === true) throw new Error("the build is gone");
    };
    return {
      sleep: (ms) => {
        live();
        return new Promise((resolve) => sleep(ms, resolve));
      },
      spawn: (body) => {
        live();
        return this.started(body, block, notify);
      },
      notify: () => {
        live();
        notify();
      },
      timer: {
        every: (ms, tick) => {
          live();
          return this.timed(ms, tickWith(tick), { block, repeats: true });
        },
        after: (ms, tick) => {
          live();
          return this.timed(ms, tickWith(tick), { block, repeats: false });
        },
      },
    };
  }

  /** From now on a sleep does not end, as when a task stops without finishing, until `letGo`. */
  hold(): void {
    this.held ??= [];
  }

  /** From now on a new sleep ends at its time; the ones held stay held until `letGo`. */
  holdNoMore(): void {
    this.stuck = [...this.stuck, ...(this.held ?? [])];
    this.held = undefined;
  }

  /** Ends the sleeps held, and holds none from now on. */
  letGo(): void {
    const held = [...this.stuck, ...(this.held ?? [])];
    this.stuck = [];
    this.held = undefined;
    for (const wake of held) wake();
  }

  /** Places a parked terminal beside a pane as a person does from the sidebar, at once. */
  place(terminal: string, beside: string): void {
    this.insert(beside, { pane: `n${++this.opened}`, terminal });
  }

  /** @returns {string | undefined} The pane that shows a terminal. */
  paneOf(terminal: string): string | undefined {
    return this.rows.find((row) => row.terminal === terminal)?.pane;
  }

  /** Focuses a pane as a person does, at once. */
  focusOn(pane: string): void {
    this.focus = pane;
  }

  /** A mods reload: the running block ends as the setup says, and the next one starts. */
  async reload(): Promise<void> {
    if (this.reloadKind === "closes") this.view?.close();
    else if (this.reloadKind === "throws") this.block.gone = true;
    else this.block.stopped = true;
    await this.pass(BOOT_MS);
    this.start();
  }

  nextCommand(): Promise<string> {
    if (this.waitFails !== undefined) return Promise.reject(new Error(this.waitFails));
    return new Promise((heard) => this.listeners.push({ heard, block: this.block }));
  }

  /** Sends one command to the running block. */
  press(command = "toggle"): void {
    const listener = this.listeners.find((entry) => entry.block === this.block);
    if (listener === undefined) throw new Error("the block waits for no command");
    this.listeners = this.listeners.filter((entry) => entry !== listener);
    listener.heard(command);
  }

  write(name: string, value: string): void {
    const refusal = this.refuses(name);
    if (refusal !== undefined) throw new Error(refusal);
    this.stored.set(name, value);
  }

  panes(): HostPane[] {
    this.paneReads += 1;
    if (this.panesFail !== undefined) throw new Error(this.panesFail);
    if (this.restoring) return [];
    const listed = this.late.panes ? this.rows.filter((row) => row.tab === OTHER.tab) : this.rows;
    return listed.map((row) => ({ ...row }));
  }

  terminals(): { address: string }[] {
    const listed = this.late.terminals ? this.known.filter((address) => !address.startsWith("m/")) : this.known;
    return listed.map((address) => ({ address }));
  }

  hc(args: string[]): Promise<unknown> {
    this.coreCalls.push(args);
    return this.core();
  }

  machines(): { name: string | null; layout: string }[] {
    return [
      { name: null, layout: "ready" },
      { name: "m", layout: this.late.panes ? "loading" : "ready" },
    ];
  }

  focused(): { pane: string; terminal: string | null } | undefined {
    const row = this.rows.find((other) => other.pane === this.focus);
    return row === undefined ? undefined : { pane: row.pane, terminal: row.terminal };
  }

  run(command: string, args: Record<string, unknown>): void {
    const refusal = this.refusesRun(command);
    if (refusal !== undefined) throw new Error(refusal);
    this.commands.push(`${this.now - this.began} ${command} ${JSON.stringify(args)}`);
    this.intentsAt.push({ command, intents: this.intents() });
    if (command === "pane.focus") this.focusSoon(args["pane"] as string);
    else this.at(this.latencies[command] ?? 0, () => this.apply(command, args));
  }

  /** What a command does to the panes once it applies. */
  private apply(command: string, args: Record<string, unknown>): void {
    const { pane, terminal } = args as { pane: string; terminal: string };
    if (command === "terminal.park") this.remove(this.paneOf(terminal));
    if (command === "pane.close") this.remove(pane);
    if (command === "terminal.keep" && terminal !== this.lostKeep && !this.shows(terminal))
      this.insert(this.keptBeside(), { pane: `n${++this.opened}`, terminal });
    if (command === "pane.split") this.split(pane, (args as { props: { terminal: string } }).props.terminal);
    if (command === "pane.swap") this.moveLeft(pane);
  }

  private split(beside: string, terminal: string): void {
    if (terminal === this.lostSplit) return;
    const pane = `c${++this.opened}`;
    this.splits.set(pane, terminal);
    this.insert(beside, { pane, terminal: null, mod: "chat-view" });
  }

  /** @returns {string | undefined} The terminal the split that opened a chat pane named. */
  splitFor(pane: string): string | undefined {
    return this.splits.get(pane);
  }

  /** @returns {readonly (readonly [string, string])[]} The chat panes stored, each with its terminal. */
  chatPairs(): readonly (readonly [string, string])[] {
    return JSON.parse(this.stored.get("chat-panes") ?? "[]") as [string, string][];
  }

  /** Focuses a pane once the app shows a focus: at once, unless `focusTakes` says when. */
  private focusSoon(pane: string): void {
    if (this.focusTakes === 0) this.focus = pane;
    else this.at(this.focusTakes, () => void (this.focus = pane));
  }

  /** The pane a keep lands beside: the focused one, but for a stray keep. */
  private keptBeside(): string | undefined {
    if (this.strayKeeps === 0) return this.focus;
    this.strayKeeps -= 1;
    return OTHER.pane;
  }

  private remove(pane: string | undefined): void {
    const row = this.rows.find((other) => other.pane === pane);
    if (row === undefined) return;
    const tab = this.rows.filter((other) => other.tab === row.tab);
    const at = tab.indexOf(row);
    const heir = tab[at - 1] ?? tab[at + 1];
    this.rows.splice(this.rows.indexOf(row), 1);
    if (this.focus === pane) this.focus = heir?.pane ?? this.rows[0]?.pane;
  }

  private insert(after: string | undefined, row: Omit<PaneRow, "tab">): void {
    const at = this.rows.findIndex((other) => other.pane === after);
    const anchor = this.rows[at];
    if (anchor !== undefined) this.rows.splice(at + 1, 0, { ...row, tab: anchor.tab });
  }

  private moveLeft(pane: string): void {
    const at = this.rows.findIndex((row) => row.pane === pane);
    const [left, moved] = [this.rows[at - 1], this.rows[at]];
    if (left !== undefined && moved !== undefined) this.rows.splice(at - 1, 2, moved, left);
  }

  private shows(terminal: string): boolean {
    return this.rows.some((row) => row.terminal === terminal);
  }

  /** @returns {string} Each pane as `<tab>:<terminal or mod>`, in the order listed. */
  layout(): string {
    return this.rows.map((row) => `${row.tab}:${row.terminal ?? row.mod}`).join(" ");
  }

  /** @returns {string | undefined} The tab the terminal has a pane in; undefined when it has none. */
  tabOf(terminal: string): string | undefined {
    return this.rows.find((row) => row.terminal === terminal)?.tab;
  }

  /** @returns {boolean} True when the terminal has neither a pane nor a chat pane the toggle remembers as its own. */
  stranded(terminal: string): boolean {
    const pairs = JSON.parse(this.stored.get("chat-panes") ?? "[]") as [string, string][];
    const behind = pairs.some(([pane, of]) => of === terminal && this.rows.some((row) => row.pane === pane));
    return !this.shows(terminal) && !behind;
  }

  /** @returns {number} How many times `terminal.keep` was run for the terminal. */
  keeps(terminal: string): number {
    const sent = ` terminal.keep {"terminal":"${terminal}"`;
    return this.commands.filter((line) => line.includes(sent)).length;
  }

  /** @returns {string} The intents the storage holds, as text; `[]` when it holds none. */
  intents(): string {
    return this.stored.get("chat-pending") ?? "[]";
  }

  /** @returns {string[]} What each line of the toggle's log says, with no time and no writer. */
  logLines(): string[] {
    return (this.log ?? "")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => line.replace(/^\S+ chat-toggle: /, ""));
  }

  /** @returns {string[]} The messages of the errors the toggle's log holds. */
  errorLines(): string[] {
    return (this.log ?? "").split("\n").flatMap((line) => /error: .*$/.exec(line)?.[0] ?? []);
  }
}

/** The latencies a toggle that is not cut is tried with. */
export const UNCUT: Readonly<Record<string, Latencies>> = {
  "as measured": LATENCIES,
  "a park of 700 ms": { ...LATENCIES, "terminal.park": 700 },
  "a keep of 6 s": { ...LATENCIES, "terminal.keep": 6000 },
  "a split that never lands": { ...LATENCIES, "pane.split": 9e9 },
};

/**
 * Presses the toggle four times in a tab, 20 s apart, with no reload.
 *
 * @param {Setup} setup - The tab and the latencies.
 * @param {Partial<Pick<VirtualHost, "refuses" | "draws">>} [how] - Which storage writes fail once the block runs, none by
 *   default, and how many draws the block gets, all it asks for by default.
 * @returns {Promise<string[]>} Every command with its time, then the panes, warnings and chat panes left, and what threw.
 */
export async function uncutToggles(
  setup: Setup,
  { refuses, draws }: Partial<Pick<VirtualHost, "refuses" | "draws">> = {},
): Promise<string[]> {
  const run = new VirtualHost(setup);
  if (draws !== undefined) run.draws = draws;
  run.start();
  await run.pass(250);
  if (refuses !== undefined) run.refuses = refuses;
  for (const command of ["toggle", "toggle", "back:m/t1", "pane:p1"]) {
    run.press(command);
    // oxlint-disable-next-line eslint/no-await-in-loop -- each press follows the end of the one before
    await run.pass(20_000);
  }
  return [
    ...run.commands,
    `panes: ${run.layout()}`,
    ...run.notes.map((body) => `warned: ${body}`),
    `chats: ${run.stored.get("chat-panes") ?? "[]"}`,
    ...run.faults,
  ];
}
