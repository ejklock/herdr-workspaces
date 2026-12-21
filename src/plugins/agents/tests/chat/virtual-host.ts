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

/** What the block's context gives the toggle. */
type Context = {
  sleep: (ms: number) => Promise<void>;
  spawn: (task: (cx: Context) => unknown) => void;
  notify: () => void;
  timer: { every: (ms: number, tick: (cx: Context) => void) => void };
};

// The entry's specifier is a variable so the test typecheck, which has no Herdr types, does not follow it.
const ENTRY = "#chat/main.ts";
const { default: ChatToggle } = (await import(ENTRY)) as {
  default: new () => { init(props: unknown, cx: Context): void };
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

export type Setup = {
  rows: readonly PaneRow[];
  focus?: string;
  latencies?: Latencies;
  /** The terminals that exist and have no pane. */
  parked?: readonly string[];
  /** What `localStorage` holds before the first block starts. */
  stored?: Readonly<Record<string, string>>;
};

export class VirtualHost implements Herdr {
  now = 1_000_000;
  private readonly began = this.now;
  private rows: PaneRow[];
  private focus: string | undefined;
  private readonly latencies: Latencies;
  private readonly known: readonly string[];
  private queue: { at: number; order: number; run: () => void }[] = [];
  private order = 0;
  private opened = 0;
  private block = { stopped: true };
  private listeners: { heard: (command: string) => void; block: { stopped: boolean } }[] = [];
  readonly stored: Map<string, string>;
  readonly shared = new Map<string, unknown>();
  readonly notes: string[] = [];
  /** What the block's timer threw. */
  readonly faults: string[] = [];
  /** Every command run, as `<ms since the host was made> <command> <arguments>`. */
  readonly commands: string[] = [];
  log: string | null = null;
  /** Why a write of this name is refused now; undefined lets it through. */
  refuses: (name: string) => string | undefined = () => undefined;
  /** What of the machine `m` is not listed yet; its layout is not ready while its panes are not. */
  late = { panes: false, terminals: false };
  /** A terminal whose keep never applies. */
  lostKeep: string | undefined;

  constructor({ rows, focus = "p1", latencies = LATENCIES, parked = [], stored = {} }: Setup) {
    this.rows = [...rows, OTHER];
    this.focus = focus;
    this.latencies = latencies;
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
    const block = { stopped: false };
    this.block = block;
    const cx: Context = {
      sleep: (ms) =>
        new Promise((resolve) => {
          this.at(ms, () => {
            if (!block.stopped) resolve();
          });
        }),
      spawn: (task) => void task(cx),
      notify: () => undefined,
      timer: {
        every: (ms, tick) => {
          const again = (): void => {
            if (block.stopped) return;
            try {
              tick(cx);
            } catch (error) {
              this.faults.push(String(error));
            }
            this.at(ms, again);
          };
          this.at(ms, again);
        },
      },
    };
    new ChatToggle().init({}, cx);
  }

  /** A mods reload: the running block stops where it waits, and the next one starts. */
  async reload(): Promise<void> {
    this.block.stopped = true;
    await this.pass(BOOT_MS);
    this.start();
  }

  nextCommand(): Promise<string> {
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

  panes(): PaneRow[] {
    const listed = this.late.panes ? this.rows.filter((row) => row.tab === OTHER.tab) : this.rows;
    return listed.map((row) => ({ ...row }));
  }

  terminals(): { address: string }[] {
    const listed = this.late.terminals ? this.known.filter((address) => !address.startsWith("m/")) : this.known;
    return listed.map((address) => ({ address }));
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
    this.commands.push(`${this.now - this.began} ${command} ${JSON.stringify(args)}`);
    const { pane, terminal } = args as { pane: string; terminal: string };
    if (command === "pane.focus") {
      this.focus = pane;
      return;
    }
    this.at(this.latencies[command] ?? 0, () => {
      if (command === "terminal.park") this.remove(this.rows.find((row) => row.terminal === terminal)?.pane);
      if (command === "pane.close") this.remove(pane);
      if (command === "terminal.keep" && terminal !== this.lostKeep && !this.shows(terminal))
        this.insert(this.focus, { pane: `n${++this.opened}`, terminal });
      if (command === "pane.split") this.insert(pane, { pane: `c${++this.opened}`, terminal: null, mod: "chat-view" });
      if (command === "pane.swap") this.moveLeft(pane);
    });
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
 * @param {VirtualHost["refuses"]} [refuses] - Which storage writes fail once the block runs; none by default.
 * @returns {Promise<string[]>} Every command with its time, then the panes, warnings and chat panes left, and what threw.
 */
export async function uncutToggles(setup: Setup, refuses?: VirtualHost["refuses"]): Promise<string[]> {
  const run = new VirtualHost(setup);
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
