// The session of the terminal the chat shows: it finds out which conversation the terminal's agent is in, follows that
// conversation's transcript while the chat shows the terminal, and reports what the chat should draw. It names no agent:
// the adapter for the terminal's program supplies the binder, the follower and the conversation. It imports nothing
// from Herdr, so everything outside the process (`hc`, the helper, the clock) is a fake in its tests.
import type { BindableTerminal, Binding } from "../bind/bind.ts";
import type { Clock, EarlierAnswer, NextAnswer, OpenAnswer, TranscriptFollower } from "../follow/follow.ts";
import type { Foreground } from "../adapters/claude-code/recognize.ts";
import { UNSUPPORTED_MESSAGE, type HelperTarget } from "../helper/runner.ts";
import type { ConversationSource, Turn } from "../port/conversation.ts";
import type { FollowLine } from "../follow/records.ts";

/** What the session needs from the agent in a terminal: its binder, its follower and its conversation. */
export type SessionAdapter = {
  newConversation(): ConversationSource;
  /** Which session and transcript the terminal's agent is in; never rejects. */
  bind(terminal: BindableTerminal): Promise<Binding>;
  /** Drops what is kept of a terminal that closed. */
  forget(terminal: string): void;
  follow(target: HelperTarget, transcript: string): TranscriptFollower;
};

/** What the session reaches outside the process through. */
export type SessionDeps = {
  /** Runs `hc` with the arguments; may reject when it cannot run. */
  hc(args: string[]): Promise<{ code: number; stdout: string; stderr: string }>;
  /** The adapter for the program Herdr names by its key; undefined for a program the chat cannot read. */
  adapterFor(programKey: string): SessionAdapter | undefined;
  clock: Clock;
  /** Called when what `state()` says changed because of something that finished; never from `observe` itself. */
  changed(): void;
};

/** The terminal the chat shows: where its helper runs, the program Herdr detects in it and how many turns it has finished. */
export type ShownTerminal = { terminal: string; machine: string | null; local: boolean; programKey: string; turn: number };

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
  /** A terminal this chat started, whose session has no transcript yet: an empty conversation that waits for the first message. */
  | {
      kind: "new-conversation";
      shellPrefix: string;
      /** Why the binder cannot name the session, once the card has sent a message; undefined while the card waits for the first one. */
      problem: { text: string; hint: string } | undefined;
    }
  | {
      kind: "conversation";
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

const backoffAfter = (failures: number): number => Math.min(BACKOFF_START_MS * 2 ** Math.max(0, failures - 1), BACKOFF_MAX_MS);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** The foreground process of an `hc get --json` answer; null when it names none or not one a binder can use. */
function foregroundOf(value: unknown): Foreground {
  if (!isRecord(value)) return null;
  const { pid, name, argv, cwd } = value;
  if (typeof pid !== "number" || typeof name !== "string" || !Array.isArray(argv) || !argv.every(item => typeof item === "string")) return null;
  const found = { pid, name, argv: argv.map(String) };
  return typeof cwd === "string" || cwd === null ? { ...found, cwd } : found;
}

/** What `hc get` says about the terminal, or why it could not. */
type Described = { kind: "described"; foreground: Foreground; turn: number } | { kind: "failed"; reason: string };

/** What one call of the follower came to, in one shape: the lines (`reset` for the first read and a reset), idle, or a stop. */
type Heard = NextAnswer;

const heardOpen = (answer: OpenAnswer): Heard => (answer.kind === "lines" ? { kind: "lines", lines: answer.lines, reset: true } : answer);

/**
 * The conversation of one terminal at a time: `observe` it from each frame, and draw `state()`.
 *
 * The session asks `hc get` for the terminal only when it is first shown and when its turn changes, however often
 * `observe` is called, binds it, opens one follower on the transcript the binding names and feeds the follower's
 * answers to the conversation. Everything it starts ends when the chat hides, another terminal is shown or the
 * terminal closes.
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
  private described: { foreground: Foreground; turn: number } | undefined;
  private sessionId: string | undefined;
  private follower: TranscriptFollower | undefined;
  private conversation: ConversationSource | undefined;
  private loaded = false;
  private problem: Extract<SessionState, { text: string }> | undefined;
  private notice: string | undefined;
  private earlier: EarlierState = "none";
  private earlierFailures = 0;
  private earlierNotBefore = 0;
  private finding = false;
  /** The terminals this chat started an agent in, kept while the view lives. */
  private readonly startedTerminals = new Set<string>();
  /** The started terminals the input card has sent a message to; the card stops promising a first message for them. */
  private readonly messagedTerminals = new Set<string>();
  /** The started terminals the app's list has shown at least once; one that is not listed yet is not taken for closed. */
  private readonly listedTerminals = new Set<string>();
  /** True while the binder, asked about the shown terminal, cannot name its session. */
  private unplaced = false;
  /** An empty conversation of the shown terminal's adapter, which says the shell prefix of a conversation that has no lines yet. */
  private fresh: ConversationSource | undefined;

  /** @param {SessionDeps} deps - `hc`, the adapter of each program, the clock and the function that says the state changed. */
  constructor(deps: SessionDeps) {
    this.deps = deps;
  }

  /**
   * Tells the session which terminal the chat shows. Cheap and idempotent: a frame may call it every time it draws.
   * A terminal that is not the one shown before, or whose program changed, replaces the earlier one and ends its
   * follower; a Claude Code terminal whose turn differs from the last one asked about is asked about again. It never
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
    if (this.shown !== undefined && (this.shown.terminal !== next.terminal || this.shown.programKey !== next.programKey)) this.detach();
    if (this.shown === undefined) {
      this.adapter = this.deps.adapterFor(next.programKey);
      this.finding = this.adapter !== undefined;
    }
    this.shown = next;
    if (this.adapter !== undefined && this.refreshedTurn !== next.turn) {
      this.refreshedTurn = next.turn;
      void this.refresh();
    }
  }

  /**
   * Says the chat started an agent in the terminal. Until the binder names its session, which it does only once the
   * agent has written its first line, the terminal shows as a new conversation that waits for a message, not as one the
   * chat cannot tell. A terminal the chat did not start keeps the binder's own words.
   *
   * @param {string} terminal - The address of the terminal the agent runs in.
   */
  startedHere(terminal: string): void {
    this.startedTerminals.add(terminal);
    this.deps.changed();
  }

  /**
   * Says the input card sent a message to the terminal. From then on a terminal the chat started no longer waits for a
   * first message: while the binder still cannot name its session, the card shows why above its input.
   *
   * @param {string} terminal - The address of the terminal the message went to; ignored unless the chat started its agent.
   */
  messageSent(terminal: string): void {
    if (!this.startedTerminals.has(terminal)) return;
    this.messagedTerminals.add(terminal);
    this.deps.changed();
  }

  /** Ends everything the session started, as when the chat is hidden; the next `observe` starts over. */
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
    if (follower === undefined || conversation === undefined || this.earlier !== "available" || this.deps.clock.now() < this.earlierNotBefore) return;
    this.earlier = "loading";
    void this.pageBack(this.generation, follower, conversation);
    this.deps.changed();
  }

  /** @returns {SessionState} What the chat draws now. */
  state(): SessionState {
    if (this.loaded && this.conversation !== undefined) {
      const { conversation } = this;
      return {
        kind: "conversation",
        turns: conversation.turns(),
        epoch: this.epochs,
        earlier: this.earlier,
        notice: this.notice,
        permissionLabel: conversation.permissionLabel(),
        shellPrefix: conversation.shellPrefix,
      };
    }
    if (this.unplaced && this.shown !== undefined && this.startedTerminals.has(this.shown.terminal) && this.adapter !== undefined) {
      this.fresh ??= this.adapter.newConversation();
      const { problem } = this;
      const said = this.messagedTerminals.has(this.shown.terminal) && problem?.kind === "cant-tell" ? { text: problem.text, hint: problem.hint } : undefined;
      return { kind: "new-conversation", shellPrefix: this.fresh.shellPrefix, problem: said };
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
    for (const terminal of this.startedTerminals) {
      if (open.has(terminal)) {
        this.listedTerminals.add(terminal);
        continue;
      }
      // The app's list can lag behind the focus, so a terminal is only forgotten once it was listed and then went.
      if (!this.listedTerminals.has(terminal)) continue;
      this.startedTerminals.delete(terminal);
      this.messagedTerminals.delete(terminal);
      this.listedTerminals.delete(terminal);
    }
  }

  /** Drops everything of the shown terminal: its follower is closed and every ask still running is told it is stale. */
  private detach(): void {
    this.generation += 1;
    this.follower?.close();
    this.shown = undefined;
    this.adapter = undefined;
    this.refreshedTurn = undefined;
    this.described = undefined;
    this.sessionId = undefined;
    this.follower = undefined;
    this.conversation = undefined;
    this.loaded = false;
    this.problem = undefined;
    this.notice = undefined;
    this.earlier = "none";
    this.earlierFailures = 0;
    this.earlierNotBefore = 0;
    this.finding = false;
    this.unplaced = false;
    this.fresh = undefined;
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
      this.unplaced = false;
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
    const binding = await this.binding(adapter, { terminal: shown.terminal, machine: shown.machine, local: shown.local, foreground: described.foreground, turn: described.turn });
    if (generation !== this.generation || refresh !== this.refreshes) return;
    if (binding.kind === "bound") {
      this.follow(adapter, shown, binding);
      return;
    }
    if (this.loaded) return;
    this.unplaced = true;
    this.cantTell(binding.reason);
    void this.askAgainLater(generation, refresh, () => this.bind(generation, refresh));
  }

  private cantTell(reason: string): void {
    this.problem = { kind: "cant-tell", text: CANT_TELL_HEADLINE, hint: `${sentence(reason)} Choosing a conversation by hand comes later.` };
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
    if (run.code !== 0) return { kind: "failed", reason: run.stderr.trim().split("\n")[0] || `hc exited with code ${run.code}` };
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
      return { kind: "cant-tell", reason: `the binder failed: ${error instanceof Error ? error.message : String(error)}` };
    }
  }

  /** Follows the bound transcript: the same session keeps its follower, a new one closes the old and starts anew. */
  private follow(adapter: SessionAdapter, shown: ShownTerminal, binding: Extract<Binding, { kind: "bound" }>): void {
    if (binding.sessionId === this.sessionId && this.follower !== undefined) return;
    this.follower?.close();
    const follower = adapter.follow({ terminal: shown.terminal, machine: shown.machine, local: shown.local }, binding.transcript);
    this.follower = follower;
    this.sessionId = binding.sessionId;
    this.unplaced = false;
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
    void this.run(follower);
  }

  /** Reads the transcript's first window, then waits for what the agent writes, for as long as `follower` is the one followed. */
  private async run(follower: TranscriptFollower): Promise<void> {
    const trouble: Trouble = { failures: 0, since: undefined };
    let first = true;
    for (;;) {
      const startedAt = this.deps.clock.now();
      const heard = await this.listen(follower, first);
      first = false;
      if (this.follower !== follower) return;
      if (!(await this.react(heard, startedAt, trouble))) return;
      if (this.follower !== follower) return;
    }
  }

  /** One call of the follower: the first window the first time, then what the agent writes. */
  private async listen(follower: TranscriptFollower, first: boolean): Promise<Heard> {
    return first ? heardOpen(await this.guarded(() => follower.open())) : this.guarded(() => follower.next());
  }

  /**
   * Takes what the follower answered: lines go to the conversation, idle and failed answers wait before the next call.
   *
   * @returns {Promise<boolean>} False when the follower will answer no more, so the loop ends.
   */
  private async react(heard: Heard, startedAt: number, trouble: Trouble): Promise<boolean> {
    switch (heard.kind) {
      case "lines":
        trouble.failures = 0;
        trouble.since = undefined;
        this.take(heard.lines, heard.reset);
        return true;
      case "idle":
        await this.pace(startedAt, IDLE_FLOOR_MS);
        return true;
      case "failed":
      case "unsupported":
        trouble.failures += 1;
        trouble.since ??= this.deps.clock.now();
        this.showTrouble(heard.kind === "unsupported" ? undefined : heard.message, this.deps.clock.now() - trouble.since);
        await this.pace(startedAt, backoffAfter(trouble.failures));
        return true;
      case "refused":
        this.stop(heard.reason);
        return false;
      case "closed":
        this.stop("the reader closed it");
        return false;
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

  /** Waits until `minimum` has passed since `startedAt`; no wait when the call itself took that long. */
  private async pace(startedAt: number, minimum: number): Promise<void> {
    const remaining = minimum - (this.deps.clock.now() - startedAt);
    if (remaining > 0) await this.deps.clock.sleep(remaining);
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
    this.deps.changed();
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
      this.notice = message === undefined ? sentence(UNSUPPORTED_MESSAGE) : `Can't reach the conversation: ${message}. Trying again.`;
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

  private async pageBack(generation: number, follower: TranscriptFollower, conversation: ConversationSource): Promise<void> {
    const answer: EarlierAnswer | { kind: "failed"; message: string } = await this.guarded(() => follower.earlier());
    if (generation !== this.generation || this.follower !== follower) return;
    switch (answer.kind) {
      case "lines":
        conversation.prepend(answer.lines);
        this.earlier = "available";
        this.earlierFailures = 0;
        this.epochs += 1;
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
