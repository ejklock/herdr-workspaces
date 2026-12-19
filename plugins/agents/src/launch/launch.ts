// Starting an agent from the chat: which "Start" buttons the chat offers in a tab with no agent, and what pressing one, or
// its key command, opens. The agent runs in a new tab with a session id the chat chose, which the chat's binding then
// finds in the session file the agent writes. Nothing here imports Herdr or names an agent: its calls come in through
// `StarterDeps` and the agents it can start are the `StartableAgent`s it is given.

import type { StartableAgent } from "../port/start.ts";

/** One entry of Herdr's known agents: the part the chat reads. */
export type KnownAgent = {
  key: string;
  name: string;
  icon: string | null;
  tint: boolean;
  /** The agent's own start command, as Herdr's program table gives it. */
  run: readonly string[];
  installed: boolean;
};

/** A button the chat offers: the agent it starts, its label and the icon of its program. */
export type StartChoice = { agent: string; label: string; icon: string | null; tint: boolean };

/** Where a new agent's tab opens, and the tab the person pressed the button in. */
export type StartPlace = {
  tab: string;
  space: string;
  /** The focused pane's folder; null when it has none. */
  folder: string | null;
  /** The machine the focused space lives on; null for this computer. */
  machine: string | null;
};

/** What the chat draws for the start buttons of the focused tab. */
export type StartView = {
  choices: readonly StartChoice[];
  /** True from the press until the tab is opened or the start failed; a second press does nothing meanwhile. */
  starting: boolean;
  /** Why the last start, or the last read of the known agents, failed; undefined when nothing failed. */
  problem: string | undefined;
};

/** The part of Herdr's focus the place is read from. */
export type LaunchFocus = { space: string; tab: string; cwd: string | null };

/** The arguments of Herdr's `tab.new` command that this module uses. */
export type TabNew = { space: string; argv: string[]; focus: true; folder?: string };

/** What the starter reaches outside the process through. */
export type StarterDeps = {
  /** Herdr's known agents on a machine (null: this computer); rejects when it cannot tell. */
  knownAgents(options: { on: string | null }): Promise<readonly KnownAgent[]>;
  /** Runs `tab.new`; throws when Herdr refuses. */
  openTab(args: TabNew): void;
  /** The tab Herdr reports focused, null when it names none. */
  focusedTab(): string | null;
  /** Called once, when the focus has moved to another tab than the one the start was made in, before the new terminal's argv is read. */
  tabFocused(): void;
  /** A fresh random (version 4) UUID. */
  newId(): string;
  /** The time in milliseconds. */
  now(): number;
  /** Called when what `view()` says changed because something finished or started on its own. */
  changed(): void;
  /** The terminal Herdr reports focused, null when it names none. */
  focusedTerminal(): string | null;
  /** The argv a terminal was started with; rejects when it cannot be read. */
  argvOf(terminal: string): Promise<readonly string[]>;
  /** Waits for a moment before the focus is looked at again. */
  pause(): Promise<void>;
  /** Called with a terminal whose argv holds the session id the chat chose for it. */
  started(terminal: string, sessionId: string): void;
};

/** How many times the focus is looked at for the terminal of a new tab, with a pause between the looks. */
const LOOKS = 20;

/** What the chat draws before the known agents are read, and when nothing is focused. */
export const NO_START: StartView = { choices: [], starting: false, problem: undefined };

/** How long a machine's known agents are trusted before they are read again: Herdr's own cache lasts as long. */
const FRESH_MS = 60_000;

const labelOf = (startable: StartableAgent): string => `Start ${startable.name}`;
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const where = (machine: string | null): string => machine ?? "this computer";

/**
 * The buttons to offer for the agents a machine knows: one for each startable agent that is installed there.
 *
 * @param {readonly KnownAgent[]} agents - Herdr's known agents on the focused tab's machine.
 * @param {readonly StartableAgent[]} startables - The agents the chat can start.
 * @returns {StartChoice[]} A choice for each startable agent that is installed, matched by its program key, in the order
 *   the startables are given; empty when none is.
 */
export function startChoicesOf(agents: readonly KnownAgent[], startables: readonly StartableAgent[]): StartChoice[] {
  return startables.flatMap(startable => {
    const known = agents.find(agent => agent.key === startable.key && agent.installed);
    return known === undefined ? [] : [{ agent: startable.key, label: labelOf(startable), icon: known.icon, tint: known.tint }];
  });
}

/**
 * Where a new agent's tab opens: the focused space and the focused pane's folder, on the machine the space lives on.
 *
 * @param {LaunchFocus | null} focus - Herdr's focus.
 * @param {readonly { id: string; machine: string | null }[]} spaces - Every space with the machine it lives on.
 * @returns {StartPlace | undefined} The place; undefined when nothing is focused.
 */
export function startPlaceOf(focus: LaunchFocus | null, spaces: readonly { id: string; machine: string | null }[]): StartPlace | undefined {
  if (focus === null) return undefined;
  const machine = spaces.find(space => space.id === focus.space)?.machine ?? null;
  return { tab: focus.tab, space: focus.space, folder: focus.cwd, machine };
}

/**
 * The argv a terminal was started with, from `hc get <terminal> --json`.
 *
 * @param {(args: string[]) => Promise<{ code: number; stdout: string }>} hc - Runs `hc` with the arguments.
 * @param {string} terminal - The terminal's address.
 * @returns {Promise<readonly string[]>} The argv's words; empty when the answer names none.
 * @throws {Error} When `hc get` exits non-zero, or a SyntaxError when its answer is not JSON.
 */
export async function argvOfTerminal(hc: (args: string[]) => Promise<{ code: number; stdout: string }>, terminal: string): Promise<readonly string[]> {
  const answer = await hc(["get", terminal, "--json"]);
  if (answer.code !== 0) throw new Error(`hc get ${terminal} exited with code ${answer.code}`);
  const parsed: unknown = JSON.parse(answer.stdout);
  const argv = typeof parsed === "object" && parsed !== null && "argv" in parsed ? parsed.argv : undefined;
  return Array.isArray(argv) ? argv.filter((word): word is string => typeof word === "string") : [];
}

/** What the chat knows of one machine's known agents: the choices they give, or why they could not be read. */
type Reading = { at: number; choices: readonly StartChoice[]; problem: string | undefined };

/**
 * The start buttons of the chat and what they do. It reads which agents each machine can start, starts one in a new tab
 * with a session id of its own choosing, and keeps what the chat draws: the choices, a start under way, and why a start failed.
 */
export class AgentStarter {
  private readonly readings = new Map<string | null, Reading>();
  private readonly reading = new Set<string | null>();
  private starting = false;
  private failure: { tab: string; text: string } | undefined;

  private readonly deps: StarterDeps;
  private readonly startables: readonly StartableAgent[];

  /**
   * @param {StarterDeps} deps - What the starter reaches outside the process through.
   * @param {readonly StartableAgent[]} startables - The agents the chat can start, each described by its adapter.
   */
  constructor(deps: StarterDeps, startables: readonly StartableAgent[]) {
    this.deps = deps;
    this.startables = startables;
  }

  /**
   * Reads the machine's known agents when they were never read or were read a minute ago; a read under way is not repeated.
   *
   * @param {StartPlace | undefined} place - The focused place; nothing is read when there is none.
   * @returns {Promise<void>} Resolves once the read ended, and the view was asked to draw again.
   */
  async watch(place: StartPlace | undefined): Promise<void> {
    if (place === undefined) return;
    const { machine } = place;
    const seen = this.readings.get(machine);
    if (this.reading.has(machine) || (seen !== undefined && this.deps.now() - seen.at < FRESH_MS)) return;
    this.reading.add(machine);
    try {
      const agents = await this.deps.knownAgents({ on: machine });
      this.readings.set(machine, { at: this.deps.now(), choices: startChoicesOf(agents, this.startables), problem: undefined });
    } catch (error) {
      this.readings.set(machine, { at: this.deps.now(), choices: [], problem: `Could not list the agents: ${messageOf(error)}` });
    }
    this.reading.delete(machine);
    this.deps.changed();
  }

  /**
   * What the chat draws for the start buttons of a place.
   *
   * @param {StartPlace | undefined} place - The focused place.
   * @returns {StartView} The choices read for its machine, whether a start is under way and why the last one failed in this tab.
   */
  view(place: StartPlace | undefined): StartView {
    if (place === undefined) return NO_START;
    const reading = this.readings.get(place.machine);
    const failed = this.failure?.tab === place.tab ? this.failure.text : undefined;
    return { choices: reading?.choices ?? [], starting: this.starting, problem: failed ?? reading?.problem };
  }

  /**
   * Opens a tab running the agent with a session id chosen now. The known agents are asked again, so an agent installed or
   * removed since they were read is seen; Herdr answers from its own cache for a minute.
   *
   * @param {StartPlace} place - Where the tab opens.
   * @param {string} agent - The program key of the agent to start.
   * @returns {Promise<boolean>} True when the tab was opened; false when a start was already under way, the agent cannot
   *   be started, or it failed, in which case `view()` says why.
   */
  async start(place: StartPlace, agent: string): Promise<boolean> {
    const startable = this.startables.find(candidate => candidate.key === agent);
    if (this.starting || startable === undefined) return false;
    this.starting = true;
    this.failure = undefined;
    this.deps.changed();
    try {
      await this.open(place, startable);
    } catch (error) {
      this.fail(place, `Could not start ${startable.name}: ${messageOf(error)}`);
    }
    this.starting = false;
    this.deps.changed();
    return this.failure === undefined;
  }

  /**
   * Starts the agent a key command names.
   *
   * @param {string} name - The command Herdr delivered to the chat view.
   * @param {StartPlace | undefined} place - The focused place; nothing starts without one.
   * @returns {Promise<boolean>} True when a tab was opened; false for any other command and for a start that did not happen.
   */
  async command(name: string, place: StartPlace | undefined): Promise<boolean> {
    const startable = this.startables.find(candidate => candidate.command === name);
    return startable === undefined || place === undefined ? false : this.start(place, startable.key);
  }

  private async open(place: StartPlace, startable: StartableAgent): Promise<void> {
    const known = (await this.deps.knownAgents({ on: place.machine })).find(agent => agent.key === startable.key && agent.installed);
    if (known === undefined) return this.fail(place, `${startable.name} is not installed on ${where(place.machine)}.`);
    if (startable.choosesSession(known.run)) {
      return this.fail(place, `${startable.name}'s start command already chooses a session (${startable.sessionFlags}), so the chat cannot give it one.`);
    }
    const sessionId = this.deps.newId();
    const argv = [...known.run, ...startable.sessionArgs(sessionId)];
    this.deps.openTab(place.folder === null ? { space: place.space, argv, focus: true } : { space: place.space, folder: place.folder, argv, focus: true });
    await this.pair(place, sessionId);
  }

  /**
   * Waits for the tab just opened to take the focus, then finds its terminal by the session id in its argv and reports
   * the pairing. The moment the focus is on another tab, the chat is toggled on for it, before the argv is read, so a
   * slow or failed pairing cannot leave the person out of the chat; the toggle is never sent while the focus is still on
   * the tab of the press, where it would flip that tab's chat. A terminal whose argv lacks the id, or cannot be read, is
   * not the one; when none is found the start still counts.
   */
  private async pair(place: StartPlace, sessionId: string): Promise<void> {
    let toggled = false;
    for (let look = 0; look < LOOKS; look += 1) {
      if (look > 0) await this.deps.pause();
      const tab = this.deps.focusedTab();
      if (!toggled && tab !== null && tab !== place.tab) {
        toggled = true;
        this.deps.tabFocused();
      }
      const terminal = this.deps.focusedTerminal();
      if (terminal !== null && (await this.holds(terminal, sessionId))) return this.deps.started(terminal, sessionId);
    }
  }

  private async holds(terminal: string, sessionId: string): Promise<boolean> {
    try {
      return (await this.deps.argvOf(terminal)).includes(sessionId);
    } catch {
      return false;
    }
  }

  private fail(place: StartPlace, text: string): void {
    this.failure = { tab: place.tab, text };
  }
}
