// The session of the terminal the chat shows: it finds out which conversation the terminal's agent is in, follows that
// conversation's transcript while the chat shows the terminal, and reports what the chat should draw. It names no agent:
// the adapter for the terminal's program supplies the binder, the follower and the conversation. It imports nothing
// from Herdr, so everything outside the process (`hc`, the helper, the clock) is a fake in its tests.
import type { BindableTerminal, Binding } from "../bind/bind.ts";
import type { Clock, EarlierAnswer, NextAnswer, OpenAnswer, TranscriptFollower } from "../follow/follow.ts";
import type { Foreground } from "../adapters/claude-code/recognize.ts";
import { UNSUPPORTED_MESSAGE, type HelperTarget } from "../helper/runner.ts";
import {
  subAgentsOf,
  type CommandsAnswer,
  type ConversationSource,
  type FilesAnswer,
  type SubAgent,
  type Turn,
} from "../port/conversation.ts";
import type { CommandsTarget } from "../adapters/claude-code/commands.ts";
import type { FollowLine } from "../follow/records.ts";
import type { ImageSource } from "./images.ts";
import type { Exec } from "../reader/read.ts";
import { listFolderFiles } from "./folder-files.ts";
import { SubAgentWatch, type SubAgentLive, type SubAgentSource } from "./subagents.ts";

/** What the session needs from the agent in a terminal: its binder, its follower and its conversation. */
export type SessionAdapter = {
  newConversation(): ConversationSource;
  /** Which session and transcript the terminal's agent is in; never rejects. */
  bind(terminal: BindableTerminal): Promise<Binding>;
  /** Drops what is kept of a terminal: one that closed, or one whose kept binding a send that did not land doubts. */
  forget(terminal: string): void;
  follow(target: HelperTarget, transcript: string): TranscriptFollower;
  /** The agent's commands, asked of the agent on its machine in its folder; never rejects. */
  commands(target: CommandsTarget): Promise<CommandsAnswer>;
  /** Where the agent keeps its sub-agents' transcripts and how to read them; absent for an agent the chat shows none of. */
  subAgents?: SubAgentSource;
};

/** What the session reaches outside the process through. */
export type SessionDeps = {
  /** Runs `hc` with the arguments; may reject when it cannot run. */
  hc(args: string[]): Promise<{ code: number; stdout: string; stderr: string }>;
  /** The adapter for the program Herdr names by its key; undefined for a program the chat cannot read. */
  adapterFor(programKey: string): SessionAdapter | undefined;
  /** Herdr's `exec`, which lists the shown terminal's folder on its machine. */
  exec: Exec;
  clock: Clock;
  /** Called when what `state()` says changed because of something that finished; never from `observe` itself. */
  changed(): void;
};

/** The terminal the chat shows: where its helper runs, the program Herdr detects in it and how many turns it has finished. */
export type ShownTerminal = {
  terminal: string;
  machine: string | null;
  local: boolean;
  programKey: string;
  turn: number;
};

/** What a frame sees: the terminal shown, if any, and the addresses of every terminal that exists. */
export type Observation = { shown: ShownTerminal | undefined; open: ReadonlySet<string> };

/** Whether earlier turns can be asked for: not yet loaded, askable, being asked, or the beginning is shown. */
export type EarlierState = "none" | "available" | "loading" | "beginning";

/**
 * What the chat draws. The states without a conversation carry the headline and the hint to show. `notice` is a line
 * to show under a conversation that is on screen, when its following has trouble or has stopped.
 */
export type SessionState =
  | { kind: "no-conversation" }
  | { kind: "finding" }
  | { kind: "cant-tell"; text: string; hint: string }
  | { kind: "unsupported"; text: string; hint: string }
  | { kind: "failed"; text: string; hint: string }
  | { kind: "stopped"; text: string; hint: string }
  | {
      kind: "conversation";
      /** Where the conversation's images lie; the same object for as long as the session is, another for another session. */
      source: ImageSource;
      turns: readonly Turn[];
      epoch: number;
      earlier: EarlierState;
      notice: string | undefined;
      /** The permission mode to show on the status line; undefined while the agent has said none and in its ordinary mode. */
      permissionLabel: string | undefined;
      /** What the agent expects in front of a message to run it as a shell command. */
      shellPrefix: string;
    };

/** The first wait after a failed call, doubled with each failure in a row, as the follower's own backoff does. */
const BACKOFF_START_MS = 250;
const BACKOFF_MAX_MS = 10_000;

/** The least time an idle wait takes, so a follower that answers idle at once cannot make a busy loop. */
const IDLE_FLOOR_MS = 100;

/** A failure that passes is not shown; one that has lasted this long is. */
const FAILURE_SHOWN_AFTER_MS = 3_000;

/** How long a terminal the binder could not place waits before it is asked again. */
const REBIND_AFTER_MS = 10_000;

/**
 * How long the shown terminal goes without being asked about on one turn. Herdr counts a turn only when one ends, and
 * the agent can move to another session within a turn (`/resume`, a fork, `/clear` while a background command keeps
 * it working); asking again this often finds the new session's transcript.
 */
const RECHECK_AFTER_MS = 30_000;

/**
 * How long a sent message may stay out of the conversation before the shown terminal is asked about again, once: a
 * message that does not land likely went to a session the chat no longer follows.
 */
const UNSEEN_SEND_AFTER_MS = 3_000;

const CANT_TELL_HEADLINE = "Can't tell which conversation this is";
const NO_CONVERSATION_HEADLINE = "No conversation to show";

/** The text as a sentence: its first letter capital and a full stop at its end. */
const sentence = (text: string): string => {
  const trimmed = text.trim();
  const whole = trimmed.endsWith(".") ? trimmed : `${trimmed}.`;
  return whole.charAt(0).toUpperCase() + whole.slice(1);
};

/** How long the follower has been failing: the calls in a row and when the first of them was made. */
type Trouble = { failures: number; since: number | undefined };

const backoffAfter = (failures: number): number =>
  Math.min(BACKOFF_START_MS * 2 ** Math.max(0, failures - 1), BACKOFF_MAX_MS);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The foreground process of an `hc get --json` answer; null when it names none or not one a binder can use. */
function foregroundOf(value: unknown): Foreground {
  if (!isRecord(value)) return null;
  const { pid, name, argv, cwd } = value;
  if (
    typeof pid !== "number" ||
    typeof name !== "string" ||
    !Array.isArray(argv) ||
    !argv.every((item) => typeof item === "string")
  )
    return null;
  const found = { pid, name, argv: argv.map(String) };
  return typeof cwd === "string" || cwd === null ? { ...found, cwd } : found;
}

/** Where an agent works: the machine to run on (null for this computer), its folder there and its foreground process; or why that is not known. */
type Place =
  | { kind: "at"; on: string | null; folder: string; foreground: Foreground }
  | { kind: "nowhere"; reason: string };

/** Where the shown terminal's agent works, from what `hc get` last said about it. */
function placeOf(shown: ShownTerminal, described: { foreground: Foreground } | undefined): Place {
  if (described === undefined) return { kind: "nowhere", reason: "the terminal is not described yet" };
  const folder = described.foreground?.cwd;
  if (typeof folder !== "string" || folder === "")
    return { kind: "nowhere", reason: "the terminal's folder is not known" };
  return { kind: "at", on: shown.local ? null : shown.machine, folder, foreground: described.foreground };
}

/** What `hc get` says about the terminal, or why it could not. */
type Described = { kind: "described"; foreground: Foreground; turn: number } | { kind: "failed"; reason: string };

/** What one call of the follower came to, in one shape: the lines (`reset` for the first read and a reset), idle, or a stop. */
type Heard = NextAnswer;

const heardOpen = (answer: OpenAnswer): Heard =>
  answer.kind === "lines" ? { kind: "lines", lines: answer.lines, reset: true } : answer;

/**
 * The conversation of one terminal at a time: `observe` it from each frame, and draw `state()`.
 *
 * The session asks `hc get` for the terminal when it is first shown, when its turn changes, and at its next draw once 30 s have passed on one turn, however often
 * `observe` is called, binds it, opens one follower on the transcript the binding names and feeds the follower's
 * answers to the conversation. Everything it starts ends when the chat hides, another terminal is shown or the
 * terminal closes. `commands` and `files` tell the composer's menu what the agent offers, and `folder` tells the card
 * where the agent works, all from the same description; only `files` of a terminal whose program has no adapter asks
 * `hc get`, for the folder, when it is called.
 */
export class ChatSession {
  private readonly deps: SessionDeps;
  /** The terminals the binder was asked about, with the adapter that was asked, so a closed one is forgotten there. */
  private readonly asked = new Map<string, SessionAdapter>();
  /** Counts every drop of the shown terminal's state: what an earlier ask finds after one is told to stop. */
  private generation = 0;
  private refreshes = 0;
  private epochs = 0;
  private shown: ShownTerminal | undefined;
  private adapter: SessionAdapter | undefined;
  private refreshedTurn: number | undefined;
  /** When the terminal was last asked about, by the session's clock. */
  private refreshedAt = 0;
  /** When the newest message the conversation does not show yet was sent; undefined while it shows every one. */
  private unseenSince: number | undefined;
  private described: { foreground: Foreground; turn: number } | undefined;
  private sessionId: string | undefined;
  /** The transcript the terminal's binding names, which tells the agent's config root. */
  private transcript: string | undefined;
  private follower: TranscriptFollower | undefined;
  private conversation: ConversationSource | undefined;
  private source: ImageSource | undefined;
  private loaded = false;
  private problem: Extract<SessionState, { text: string }> | undefined;
  private notice: string | undefined;
  private earlier: EarlierState = "none";
  private earlierFailures = 0;
  private earlierNotBefore = 0;
  private finding = false;
  /** The watch over the followed conversation's sub-agents, and the turns it was last given. */
  private watch: SubAgentWatch | undefined;
  private watchedTurns: readonly Turn[] | undefined;

  /** @param {SessionDeps} deps - `hc`, the adapter of each program, the clock and the function that says the state changed. */
  constructor(deps: SessionDeps) {
    this.deps = deps;
  }

  /**
   * Tells the session which terminal the chat shows. Cheap and idempotent: a frame may call it every time it draws.
   * A terminal that is not the one shown before, or whose program changed, replaces the earlier one and ends its
   * follower; a Claude Code terminal whose turn differs from the last one asked about, that was last asked about 30 seconds ago or more, or that holds a message sent 3 seconds ago or more that the conversation does not show yet (once per send, past the kept binding), is asked about again at that draw. It never
   * calls `changed`, so it is safe to call while drawing.
   *
   * @param {Observation} observation - The terminal shown, if any, and the address of every terminal that exists.
   */
  observe(observation: Observation): void {
    this.forgetClosed(observation.open);
    const next = observation.shown;
    if (next === undefined) {
      this.detach();
      return;
    }
    if (
      this.shown !== undefined &&
      (this.shown.terminal !== next.terminal || this.shown.programKey !== next.programKey)
    )
      this.detach();
    if (this.shown === undefined) {
      this.adapter = this.deps.adapterFor(next.programKey);
      this.finding = this.adapter !== undefined;
    }
    this.shown = next;
    const now = this.deps.clock.now();
    if (this.adapter !== undefined && (this.refreshedTurn !== next.turn || this.due(now))) {
      // The binder keeps a session for 20 s; a send that did not land asks the helper itself.
      if (this.unseenSendDue(now)) this.adapter.forget(next.terminal);
      this.refreshedTurn = next.turn;
      this.refreshedAt = now;
      void this.refresh();
    }
  }

  /**
   * Whether the shown terminal is due to be asked about again: 30 s have passed on one turn since it last was, or 3 s since a send the conversation does not show yet. The chat
   * draws once when this turns true, so its `observe` asks even while nothing else redraws it.
   *
   * @returns {boolean} True when the next `observe` would ask Herdr about the terminal again.
   */
  recheckDue(): boolean {
    return this.adapter !== undefined && this.shown !== undefined && this.due(this.deps.clock.now());
  }

  /**
   * Tells the session when the messages the conversation does not show yet were sent, so it asks about the terminal
   * again 3 s after the newest of them, once: each later send asks again.
   *
   * @param {readonly number[]} sentAt - Each such send, by the session's clock; empty while the conversation shows every message sent.
   */
  awaitSent(sentAt: readonly number[]): void {
    this.unseenSince = sentAt.length === 0 ? undefined : Math.max(...sentAt);
  }

  /**
   * Whether the terminal is due to be asked about again: 30 s since it last was, or 3 s after a send the conversation
   * does not show yet when it was not asked since then.
   *
   * @param {number} now - The time now, by the session's clock.
   * @returns {boolean} True when it is due.
   */
  private due(now: number): boolean {
    return now - this.refreshedAt >= RECHECK_AFTER_MS || this.unseenSendDue(now);
  }

  /**
   * Whether 3 s passed since a send the conversation does not show yet, and the terminal was not asked about since then.
   *
   * @param {number} now - The time now, by the session's clock.
   * @returns {boolean} True when that send calls for asking again.
   */
  private unseenSendDue(now: number): boolean {
    const sent = this.unseenSince;
    return sent !== undefined && now - sent >= UNSEEN_SEND_AFTER_MS && this.refreshedAt < sent + UNSEEN_SEND_AFTER_MS;
  }

  /** Ends everything the session started, as when the chat pane closes; the next `observe` starts over. */
  hide(): void {
    this.detach();
  }

  /**
   * Asks for the turns before the earliest one shown. Ignored until the conversation is loaded, while an ask runs,
   * after the beginning is shown, and within the backoff that follows a failed ask.
   */
  loadEarlier(): void {
    const follower = this.follower;
    const conversation = this.conversation;
    if (
      follower === undefined ||
      conversation === undefined ||
      this.earlier !== "available" ||
      this.deps.clock.now() < this.earlierNotBefore
    )
      return;
    this.earlier = "loading";
    void this.pageBack(this.generation, follower, conversation);
    this.deps.changed();
  }

  /**
   * Asks the shown terminal's agent for its commands, through the terminal's adapter, on the agent's machine and in the
   * folder `hc get` last said it works in. Runs nothing, and says why, when no terminal is shown, its program has no
   * adapter, `hc get` has not answered about it yet or names no folder for it. Never rejects and never calls `changed`.
   *
   * @returns {Promise<CommandsAnswer>} The commands, or the reason they are not known.
   */
  async commands(): Promise<CommandsAnswer> {
    const { shown, adapter, described } = this;
    if (shown === undefined) return { kind: "unknown", reason: "no terminal is shown" };
    if (adapter === undefined) return { kind: "unknown", reason: "this terminal's program has no commands to list" };
    const place = placeOf(shown, described);
    if (place.kind === "nowhere") return { kind: "unknown", reason: place.reason };
    const transcript = this.transcript;
    try {
      return await adapter.commands({
        on: place.on,
        folder: place.folder,
        foreground: place.foreground,
        ...(transcript === undefined ? {} : { transcript }),
      });
    } catch (error) {
      return { kind: "unknown", reason: error instanceof Error ? error.message : String(error) };
    }
  }

  /**
   * Lists the files of the folder the shown terminal works in, on its machine. The folder is the one `hc get` last said;
   * for a program with no adapter, which is never asked about otherwise, `hc get` is asked now. Runs nothing, and says
   * why, when no terminal is shown, `hc get` has not answered about it yet or names no folder for it. Never rejects and
   * never calls `changed`.
   *
   * @returns {Promise<FilesAnswer>} The paths, or the reason they are not known.
   */
  async files(): Promise<FilesAnswer> {
    const shown = this.shown;
    if (shown === undefined) return { kind: "unknown", reason: "no terminal is shown" };
    let described = this.described;
    if (this.adapter === undefined) {
      const answer = await this.describe(shown);
      if (answer.kind === "failed")
        return { kind: "unknown", reason: `hc get ${shown.terminal} failed: ${answer.reason}` };
      described = { foreground: answer.foreground, turn: answer.turn };
    }
    const place = placeOf(shown, described);
    if (place.kind === "nowhere") return { kind: "unknown", reason: place.reason };
    return listFolderFiles(this.deps.exec, { on: place.on, folder: place.folder });
  }

  /**
   * The folder the shown terminal's agent works in, as `hc get` last said it.
   *
   * @returns {string | undefined} The folder's path; undefined when no terminal is shown, it is not described yet or
   *   the description names no folder.
   */
  folder(): string | undefined {
    const folder = this.described?.foreground?.cwd;
    return typeof folder === "string" && folder !== "" ? folder : undefined;
  }

  /**
   * The sub-agents the conversation started, in the order it started them, as its transcript says them.
   *
   * @returns {readonly SubAgent[]} None while no conversation is loaded.
   */
  subAgents(): readonly SubAgent[] {
    const conversation = this.conversation;
    return this.loaded && conversation !== undefined ? subAgentsOf(conversation.turns()) : [];
  }

  /**
   * @param {string} callId - The id of the call that started the sub-agent.
   * @returns {SubAgentLive | undefined} What the sub-agent did so far, from its own transcript; undefined while it was
   *   never read, and for an agent the chat shows no sub-agents of.
   */
  subAgentLive(callId: string): SubAgentLive | undefined {
    return this.watch?.live(callId);
  }

  /**
   * The sub-agent the person looks at in full, which is followed whatever its state; undefined when they went back to
   * the conversation. A conversation followed anew starts with none open.
   *
   * @param {string | undefined} callId - The id of the call that started it.
   */
  openSubAgent(callId: string | undefined): void {
    this.watch?.open(callId);
  }

  /** @returns {SessionState} What the chat draws now. */
  state(): SessionState {
    const { conversation, source } = this;
    if (this.loaded && conversation !== undefined && source !== undefined) {
      return {
        kind: "conversation",
        source,
        turns: conversation.turns(),
        epoch: this.epochs,
        earlier: this.earlier,
        notice: this.notice,
        permissionLabel: conversation.permissionLabel(),
        shellPrefix: conversation.shellPrefix,
      };
    }
    if (this.problem !== undefined) return this.problem;
    return this.finding ? { kind: "finding" } : { kind: "no-conversation" };
  }

  private forgetClosed(open: ReadonlySet<string>): void {
    for (const [terminal, adapter] of this.asked) {
      if (open.has(terminal)) continue;
      this.asked.delete(terminal);
      adapter.forget(terminal);
    }
  }

  /** Drops everything of the shown terminal: its follower is closed and every ask still running is told it is stale. */
  private detach(): void {
    this.generation += 1;
    this.follower?.close();
    this.closeWatch();
    this.shown = undefined;
    this.adapter = undefined;
    this.refreshedTurn = undefined;
    this.described = undefined;
    this.sessionId = undefined;
    this.transcript = undefined;
    this.follower = undefined;
    this.conversation = undefined;
    this.source = undefined;
    this.loaded = false;
    this.problem = undefined;
    this.notice = undefined;
    this.earlier = "none";
    this.earlierFailures = 0;
    this.earlierNotBefore = 0;
    this.finding = false;
  }

  /** Asks Herdr about the terminal and binds it. */
  private async refresh(): Promise<void> {
    const generation = this.generation;
    const refresh = (this.refreshes += 1);
    const shown = this.shown;
    if (shown === undefined) return;
    const stale = (): boolean => generation !== this.generation || refresh !== this.refreshes;
    const answer = await this.describe(shown);
    if (stale()) return;
    if (answer.kind === "failed") {
      this.cantTell(`hc get ${shown.terminal} failed: ${answer.reason}`);
      void this.askAgainLater(generation, refresh, () => this.refresh());
      return;
    }
    this.described = { foreground: answer.foreground, turn: answer.turn };
    await this.bind(generation, refresh);
  }

  /** Binds the terminal with what Herdr last said about it. */
  private async bind(generation: number, refresh: number): Promise<void> {
    const { shown, adapter, described } = this;
    if (shown === undefined || adapter === undefined || described === undefined) return;
    this.asked.set(shown.terminal, adapter);
    const binding = await this.binding(adapter, {
      terminal: shown.terminal,
      machine: shown.machine,
      local: shown.local,
      foreground: described.foreground,
      turn: described.turn,
    });
    if (generation !== this.generation || refresh !== this.refreshes) return;
    if (binding.kind === "bound") {
      this.follow(adapter, shown, binding);
      return;
    }
    if (this.loaded) return;
    this.cantTell(binding.reason);
    void this.askAgainLater(generation, refresh, () => this.bind(generation, refresh));
  }

  private cantTell(reason: string): void {
    this.problem = {
      kind: "cant-tell",
      text: CANT_TELL_HEADLINE,
      hint: `${sentence(reason)} Choosing a conversation by hand comes later.`,
    };
    this.deps.changed();
  }

  /** Runs `again` after the wait, unless the shown terminal was dropped or asked about anew meanwhile. */
  private async askAgainLater(generation: number, refresh: number, again: () => Promise<void>): Promise<void> {
    await this.deps.clock.sleep(REBIND_AFTER_MS);
    if (generation === this.generation && refresh === this.refreshes) await again();
  }

  private async describe(shown: ShownTerminal): Promise<Described> {
    let run: { code: number; stdout: string; stderr: string };
    try {
      run = await this.deps.hc(["get", shown.terminal, "--json"]);
    } catch (error) {
      return { kind: "failed", reason: error instanceof Error ? error.message : String(error) };
    }
    if (run.code !== 0)
      return { kind: "failed", reason: run.stderr.trim().split("\n")[0] || `hc exited with code ${run.code}` };
    let parsed: unknown;
    try {
      parsed = JSON.parse(run.stdout);
    } catch {
      return { kind: "failed", reason: "its answer is not JSON" };
    }
    if (!isRecord(parsed)) return { kind: "failed", reason: "its answer is not a terminal" };
    const turn = typeof parsed["turn"] === "number" && Number.isInteger(parsed["turn"]) ? parsed["turn"] : shown.turn;
    return { kind: "described", foreground: foregroundOf(parsed["foreground"]), turn };
  }

  private async binding(adapter: SessionAdapter, terminal: BindableTerminal): Promise<Binding> {
    try {
      return await adapter.bind(terminal);
    } catch (error) {
      return {
        kind: "cant-tell",
        reason: `the binder failed: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }

  /** Follows the bound transcript: the same session keeps its follower, a new one closes the old and starts anew. */
  private follow(adapter: SessionAdapter, shown: ShownTerminal, binding: Extract<Binding, { kind: "bound" }>): void {
    if (binding.sessionId === this.sessionId && this.follower !== undefined) return;
    this.follower?.close();
    this.closeWatch();
    const target = { terminal: shown.terminal, machine: shown.machine, local: shown.local };
    const follower = adapter.follow(target, binding.transcript);
    if (adapter.subAgents !== undefined) {
      this.watch = new SubAgentWatch({
        source: adapter.subAgents,
        target,
        transcript: binding.transcript,
        clock: this.deps.clock,
        changed: () => this.deps.changed(),
      });
    }
    this.follower = follower;
    this.source = { target, transcript: binding.transcript };
    this.sessionId = binding.sessionId;
    this.transcript = binding.transcript;
    this.conversation = adapter.newConversation();
    this.loaded = false;
    this.problem = undefined;
    this.notice = undefined;
    this.earlier = "none";
    this.earlierFailures = 0;
    this.earlierNotBefore = 0;
    this.finding = true;
    this.epochs += 1;
    this.deps.changed();
    this.run(follower).catch((error: unknown) => this.giveUp(follower, error));
  }

  /**
   * Ends the following with a notice when something inside its loop threw, so the chat does not freeze on its last
   * state; a throw that comes after another conversation took over shows nothing.
   */
  private giveUp(follower: TranscriptFollower, error: unknown): void {
    if (this.follower !== follower) return;
    try {
      this.stop(`reading it failed: ${error instanceof Error ? error.message : String(error)}`);
    } catch {
      // The notice is set before the view is told; a view that throws when told has nothing left to be told.
    }
  }

  /** Reads the transcript's first window, then waits for what the agent writes, for as long as `follower` is the one followed. */
  private async run(follower: TranscriptFollower): Promise<void> {
    const trouble: Trouble = { failures: 0, since: undefined };
    for (let first = true; this.follower === follower; first = false) {
      const startedAt = this.deps.clock.now();
      const heard = await this.listen(follower, first);
      const pause = this.follower === follower ? this.react(heard, startedAt, trouble) : undefined;
      if (pause === undefined) return;
      if (pause > 0) await this.deps.clock.sleep(pause);
    }
  }

  /** One call of the follower: the first window the first time, then what the agent writes. */
  private async listen(follower: TranscriptFollower, first: boolean): Promise<Heard> {
    return first ? heardOpen(await this.guarded(() => follower.open())) : this.guarded(() => follower.next());
  }

  /**
   * Takes what the follower answered: lines go to the conversation, idle and failed answers wait before the next call.
   *
   * @returns {number | undefined} The wait before the next call in milliseconds; undefined when the follower will answer no more.
   */
  private react(heard: Heard, startedAt: number, trouble: Trouble): number | undefined {
    switch (heard.kind) {
      case "lines":
        trouble.failures = 0;
        trouble.since = undefined;
        this.take(heard.lines, heard.reset);
        return 0;
      case "idle":
        return this.pace(startedAt, IDLE_FLOOR_MS);
      case "failed":
      case "unsupported":
        trouble.failures += 1;
        trouble.since ??= this.deps.clock.now();
        this.showTrouble(
          heard.kind === "unsupported" ? undefined : heard.message,
          this.deps.clock.now() - trouble.since,
        );
        return this.pace(startedAt, backoffAfter(trouble.failures));
      case "refused":
        this.stop(heard.reason);
        return undefined;
      case "closed":
        this.stop("the reader closed it");
        return undefined;
    }
  }

  /** Calls the follower, and takes a call that throws, which it should not, for a failed one. */
  private async guarded<T>(call: () => Promise<T>): Promise<T | { kind: "failed"; message: string }> {
    try {
      return await call();
    } catch (error) {
      return { kind: "failed", message: error instanceof Error ? error.message : String(error) };
    }
  }

  /** How long until `minimum` has passed since `startedAt`, in milliseconds; none when the call itself took that long. */
  private pace(startedAt: number, minimum: number): number {
    return Math.max(0, minimum - (this.deps.clock.now() - startedAt));
  }

  private take(lines: readonly FollowLine[], reset: boolean): void {
    const conversation = this.conversation;
    if (conversation === undefined) return;
    if (reset) {
      conversation.reset(lines);
      this.earlier = "available";
      this.earlierFailures = 0;
      this.earlierNotBefore = 0;
      this.epochs += 1;
    } else {
      conversation.append(lines);
    }
    this.loaded = true;
    this.finding = false;
    this.problem = undefined;
    this.notice = undefined;
    this.feedWatch(conversation);
    this.deps.changed();
  }

  /** Gives the watch the conversation's sub-agents when its turns changed. */
  private feedWatch(conversation: ConversationSource): void {
    const watch = this.watch;
    if (watch === undefined) return;
    const turns = conversation.turns();
    if (turns === this.watchedTurns) return;
    this.watchedTurns = turns;
    watch.update(subAgentsOf(turns));
  }

  /** Ends the watch over the sub-agents of the conversation that is no longer followed. */
  private closeWatch(): void {
    this.watch?.close();
    this.watch = undefined;
    this.watchedTurns = undefined;
  }

  /**
   * Shows what is wrong with the following once it is worth showing: a machine with no helper binary at once, any
   * other failure after it has lasted. Under a loaded conversation that is a line, otherwise it takes the chat's place.
   *
   * @param {string | undefined} message - The failure's message; undefined when the machine has no helper binary.
   * @param {number} lasted - How long the calls have been failing, in milliseconds.
   */
  private showTrouble(message: string | undefined, lasted: number): void {
    if (message !== undefined && lasted < FAILURE_SHOWN_AFTER_MS) return;
    if (this.loaded) {
      this.notice =
        message === undefined
          ? sentence(UNSUPPORTED_MESSAGE)
          : `Can't reach the conversation: ${message}. Trying again.`;
    } else if (message === undefined) {
      this.problem = { kind: "unsupported", text: NO_CONVERSATION_HEADLINE, hint: UNSUPPORTED_MESSAGE };
    } else {
      this.problem = { kind: "failed", text: "The conversation could not be read", hint: `${message}. Trying again.` };
    }
    this.deps.changed();
  }

  /** The follower will answer the same way for ever: stops asking it, and keeps showing what was read. */
  private stop(reason: string): void {
    this.earlier = "beginning";
    if (this.loaded) {
      this.notice = `Can't follow the conversation any more: ${reason}.`;
    } else {
      this.problem = { kind: "stopped", text: "The conversation can't be followed", hint: sentence(reason) };
    }
    this.deps.changed();
  }

  private async pageBack(
    generation: number,
    follower: TranscriptFollower,
    conversation: ConversationSource,
  ): Promise<void> {
    const answer: EarlierAnswer | { kind: "failed"; message: string } = await this.guarded(() => follower.earlier());
    if (generation !== this.generation || this.follower !== follower) return;
    switch (answer.kind) {
      case "lines":
        conversation.prepend(answer.lines);
        this.earlier = "available";
        this.earlierFailures = 0;
        this.epochs += 1;
        // An earlier page can name a sub-agent the window did not, such as the one a pane was opened for.
        this.feedWatch(conversation);
        break;
      case "beginning":
      case "refused":
      case "closed":
        this.earlier = "beginning";
        break;
      case "failed":
      case "unsupported":
        this.earlier = "available";
        this.earlierFailures += 1;
        this.earlierNotBefore = this.deps.clock.now() + backoffAfter(this.earlierFailures);
        break;
    }
    this.deps.changed();
  }
}
