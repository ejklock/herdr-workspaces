// The sub-agents of the conversation the chat shows, as they work: for each running sub-agent it follows the agent's
// own transcript, and the one the person opened whatever its state, and says what each has done so far (its tool
// calls, the one it runs now, when it began). It names no agent: the adapter lists the session's sub-agents and
// follows one's transcript.
//
// Cost: one waiting follow exec at a time per running sub-agent (and per opened one), the same long poll the session's
// own transcript uses; and, only while a running sub-agent has no id the parent has named (a waited-for one until it
// ends), one short listing exec at most every `LIST_EVERY_MS` (backing off after failures), which stops once each
// running one is named, or after `LIST_MISSES_MOST` listings in a row that left one unnamed (a call that never started
// a sub-agent, or a session that stopped while one ran) until the parent's conversation changes again.
import type { Clock, NextAnswer, OpenAnswer, TranscriptFollower } from "../follow/follow.ts";
import type { HelperTarget } from "../helper/runner.ts";
import type {
  ConversationSource,
  SubAgent,
  SubAgentIds,
  ToolCallItem,
  Turn,
} from "@herdr-ade/agent-port/conversation.ts";
import type { ImageSource } from "./images.ts";

/** What the watch asks of the agent's adapter. */
export type SubAgentSource = {
  /** The agent id of each of the session's sub-agents by the id of the call that started it; never rejects. */
  list(target: HelperTarget, transcript: string): Promise<SubAgentIds>;
  /** The path of a sub-agent's own transcript, from the session's and the agent's id; undefined when it cannot be made. */
  path(transcript: string, agentId: string): string | undefined;
  /** A follower of a sub-agent's own transcript. */
  follow(target: HelperTarget, path: string): TranscriptFollower;
  /** A conversation that reads a sub-agent's own transcript. */
  newConversation(): ConversationSource;
};

/** What a sub-agent did so far, from its own transcript. */
export type SubAgentLive = {
  /** Its conversation as far as it was read, oldest first. */
  turns: readonly Turn[];
  /** Whether its transcript was read at least once. */
  loaded: boolean;
  /** How many tool calls it made. */
  toolUses: number;
  /** The call it runs now: its last call that has no result yet. */
  current: ToolCallItem | undefined;
  /** When its first line was written, in milliseconds; null until read. */
  startedAt: number | null;
  /** Where its transcript is, for the images it holds; undefined when its path cannot be made. */
  source: ImageSource | undefined;
};

export type SubAgentWatchDeps = {
  source: SubAgentSource;
  /** The terminal the session runs in, and the session's transcript. */
  target: HelperTarget;
  transcript: string;
  clock: Clock;
  /** Called when what `live` says changed. */
  changed(): void;
};

/** The least time between two listings of the session's sub-agents; it doubles after each failed one, up to `LIST_MOST_MS`. */
const LIST_EVERY_MS = 1_000;
const LIST_MOST_MS = 10_000;
/** Listings in a row that leave a running sub-agent unnamed, failed ones too, after which the watch lists no more until the parent's conversation changes. */
const LIST_MISSES_MOST = 10;
/** The pause after a failed read of a sub-agent's transcript. */
const RETRY_AFTER_MS = 1_000;

/** A follower's answer to a call; a call that throws is a failed answer, so the read loop pauses and asks again. */
const asked = <Answer>(call: () => Promise<Answer>): Promise<Answer | { kind: "failed"; message: string }> =>
  call().catch(() => ({ kind: "failed", message: "the follower threw" }) as const);

/** One sub-agent's transcript as it is read: its follower while it is followed, and the conversation it fills. */
type Followed = {
  agentId: string;
  source: ImageSource | undefined;
  follower: TranscriptFollower | undefined;
  conversation: ConversationSource;
  loaded: boolean;
  live: SubAgentLive | undefined;
};

/** What a sub-agent's turns say it did. */
function liveOf(entry: Followed): SubAgentLive {
  const turns = entry.loaded ? entry.conversation.turns() : [];
  const calls = turns.flatMap((turn) => turn.items.filter((item): item is ToolCallItem => item.kind === "tool-call"));
  const current = [...calls].reverse().find((call) => call.result === null);
  return {
    turns,
    loaded: entry.loaded,
    toolUses: calls.length,
    current,
    startedAt: turns[0]?.startedAt ?? null,
    source: entry.source,
  };
}

/**
 * Watches the sub-agents of one session: `update` with the parent's sub-agents each time its conversation changes,
 * `open` the one the person looks at, and read `live`. Everything it starts ends with `close`.
 */
export class SubAgentWatch {
  private readonly deps: SubAgentWatchDeps;
  private agents: readonly SubAgent[] = [];
  /** Ids the listing found, by call id. */
  private readonly found = new Map<string, string>();
  /** The transcripts read, by call id; kept after their following stops, so what was read stays shown. */
  private readonly followed = new Map<string, Followed>();
  private opened: string | undefined;
  private listing = false;
  private listedAt = Number.NEGATIVE_INFINITY;
  private listAgain = false;
  /** Failed listings in a row: each one doubles the pause before the next, up to `LIST_MOST_MS`. */
  private listFailures = 0;
  /** Listings in a row that left a running sub-agent unnamed, since the parent's conversation last changed. */
  private listMisses = 0;
  private closed = false;

  /** @param {SubAgentWatchDeps} deps - The adapter's sub-agent source, the session's place, the clock and the change callback. */
  constructor(deps: SubAgentWatchDeps) {
    this.deps = deps;
  }

  /**
   * Takes the parent's sub-agents as they are now: follows each running one whose id is known and the opened one,
   * stops following the others, and lists the session's sub-agents when a running one has no id yet. Each update is a
   * change of the parent's conversation, so the listing starts again after it stopped.
   *
   * @param {readonly SubAgent[]} agents - The sub-agents the parent's conversation started, in order.
   */
  update(agents: readonly SubAgent[]): void {
    if (this.closed) return;
    this.agents = agents;
    this.listMisses = 0;
    for (const agent of agents) this.settle(agent);
    if (agents.some((agent) => agent.state === "running" && this.idOf(agent) === undefined)) this.list();
  }

  /**
   * The sub-agent the person looks at in full: it is followed whatever its state; the one opened before stops being
   * followed once it no longer runs.
   *
   * @param {string | undefined} callId - The id of the call that started it; undefined when the person left it.
   */
  open(callId: string | undefined): void {
    if (this.closed || callId === this.opened) return;
    const before = this.opened;
    this.opened = callId;
    for (const agent of this.agents) if (agent.callId === before || agent.callId === callId) this.settle(agent);
  }

  /**
   * @param {string} callId - The id of the call that started the sub-agent.
   * @returns {SubAgentLive | undefined} What it did so far; undefined while its transcript was never followed.
   */
  live(callId: string): SubAgentLive | undefined {
    const entry = this.followed.get(callId);
    if (entry === undefined) return undefined;
    entry.live ??= liveOf(entry);
    return entry.live;
  }

  /** Stops every follower and every listing. */
  close(): void {
    this.closed = true;
    for (const entry of this.followed.values()) this.stopFollowing(entry);
  }

  private idOf(agent: SubAgent): string | undefined {
    return agent.agentId ?? this.found.get(agent.callId);
  }

  /** Follows the sub-agent when it runs or is opened and its id is known; stops following it otherwise. */
  private settle(agent: SubAgent): void {
    const wanted = agent.state === "running" || agent.callId === this.opened;
    const agentId = this.idOf(agent);
    const entry = this.followed.get(agent.callId);
    if (!wanted || agentId === undefined) {
      if (entry !== undefined) this.stopFollowing(entry);
      return;
    }
    if (entry?.follower !== undefined && entry.agentId === agentId) return;
    if (entry !== undefined) this.stopFollowing(entry);
    this.startFollowing(agent.callId, agentId);
  }

  private startFollowing(callId: string, agentId: string): void {
    const path = this.deps.source.path(this.deps.transcript, agentId);
    const follower = path === undefined ? undefined : this.deps.source.follow(this.deps.target, path);
    const known = this.followed.get(callId);
    const source = path === undefined ? undefined : { target: this.deps.target, transcript: path };
    const entry: Followed =
      known?.agentId === agentId
        ? { ...known, follower }
        : {
            agentId,
            source,
            follower,
            conversation: this.deps.source.newConversation(),
            loaded: false,
            live: undefined,
          };
    this.followed.set(callId, entry);
    if (follower !== undefined) void this.read(entry, follower);
  }

  private stopFollowing(entry: Followed): void {
    entry.follower?.close();
    entry.follower = undefined;
  }

  /** Reads the sub-agent's transcript for as long as `follower` is the one its entry follows with. */
  private async read(entry: Followed, follower: TranscriptFollower): Promise<void> {
    const current = (): boolean => !this.closed && entry.follower === follower;
    let answer: OpenAnswer | NextAnswer = await asked(() => follower.open());
    while (current()) {
      if (answer.kind === "refused" || answer.kind === "closed") return;
      if (answer.kind === "lines") this.take(entry, answer.lines, !entry.loaded || ("reset" in answer && answer.reset));
      answer = await this.nextAnswer(entry, follower, answer, current);
    }
  }

  /**
   * The follower's answer after `last`: the next wait's; after a failure, a pause first, then the next wait's, or a new
   * open while the transcript was never read.
   */
  private async nextAnswer(
    entry: Followed,
    follower: TranscriptFollower,
    last: OpenAnswer | NextAnswer,
    current: () => boolean,
  ): Promise<OpenAnswer | NextAnswer> {
    if (last.kind === "lines" || last.kind === "idle") return asked(() => follower.next());
    await this.deps.clock.sleep(RETRY_AFTER_MS);
    if (!current()) return last;
    return entry.loaded ? asked(() => follower.next()) : asked(() => follower.open());
  }

  private take(entry: Followed, lines: Parameters<ConversationSource["append"]>[0], reset: boolean): void {
    if (reset) entry.conversation.reset(lines);
    else entry.conversation.append(lines);
    entry.loaded = true;
    entry.live = undefined;
    this.deps.changed();
  }

  /** Lists the session's sub-agents, at most once every `LIST_EVERY_MS`; a listing asked for meanwhile runs after it. */
  private list(): void {
    if (this.listing) {
      this.listAgain = true;
      return;
    }
    this.listing = true;
    void this.runListing();
  }

  private async runListing(): Promise<void> {
    const pause = Math.min(LIST_EVERY_MS * 2 ** Math.max(0, this.listFailures - 1), LIST_MOST_MS);
    const wait = this.listedAt + pause - this.deps.clock.now();
    if (wait > 0) await this.deps.clock.sleep(wait);
    if (this.closed) return;
    this.listedAt = this.deps.clock.now();
    this.listAgain = false;
    const answer = await this.deps.source.list(this.deps.target, this.deps.transcript);
    this.listing = false;
    if (!this.closed) this.listed(answer);
  }

  /**
   * Takes a listing's ids, follows the sub-agents they name, and lists again while a running one is still unnamed, up
   * to `LIST_MISSES_MOST` listings in a row.
   */
  private listed(answer: SubAgentIds): void {
    this.listFailures = answer.kind === "ids" ? 0 : this.listFailures + 1;
    if (answer.kind === "ids") for (const [callId, agentId] of answer.ids) this.found.set(callId, agentId);
    const unnamed = this.agents.some((agent) => agent.state === "running" && this.idOf(agent) === undefined);
    this.listMisses = unnamed ? this.listMisses + 1 : 0;
    for (const agent of this.agents) this.settle(agent);
    if ((unnamed && this.listMisses < LIST_MISSES_MOST) || this.listAgain) this.list();
  }
}
