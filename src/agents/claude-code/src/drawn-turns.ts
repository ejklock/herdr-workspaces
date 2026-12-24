// The turns a Claude Code conversation draws, built from the lines of its chain in the order they were written, and grown
// one line at a time while the agent works. A call shows its result once a line carries it, and a background sub-agent
// where the last line about it left it.
import {
  AnsweredCalls,
  TurnDrafts,
  isName,
  type ItemPlace,
  type ToolCallItem,
  type Turn,
  type TurnItem,
} from "@herdr-ade/agent-port";
import { toolViewOf } from "./tool-views.ts";
import type { Node, Notified, ResultOf } from "./transcript-node.ts";

/** A background sub-agent that a `SendMessage` resumed and no notification has ended since. */
const RESUMED = "resumed";

/**
 * Where a background sub-agent stands at the end of the lines: ended, as its last notification says, or `resumed` when
 * a `SendMessage` woke it after that and it has not ended since.
 */
type Standing = Notified | typeof RESUMED;

/** The calls of one conversation with their results, each read once however often the conversation is drawn anew. */
export type ReadCalls = AnsweredCalls<ResultOf>;

/** A call with its result, and its view read from the result and Claude Code's record of it. */
const readAnswer = (call: ToolCallItem, answer: ResultOf): ToolCallItem => ({
  ...call,
  result: answer.result,
  view: toolViewOf(call, answer),
});

/** @returns {ReadCalls} No call read yet. */
export const newReadCalls = (): ReadCalls => new AnsweredCalls(readAnswer);

/**
 * A sub-agent that ran on in the background, as its last notification says it ended, or running again when a
 * `SendMessage` resumed it; any other view as it is.
 */
function standingView(view: ToolCallItem["view"], standing: Standing | undefined): ToolCallItem["view"] {
  if (view.kind !== "agent" || standing === undefined) return view;
  if (standing === RESUMED) return { ...view, state: "running", toolUses: null, durationMs: null, summary: null };
  return {
    ...view,
    state: standing.failed ? "failed" : "done",
    toolUses: standing.toolUses,
    durationMs: standing.durationMs,
    summary: standing.summary,
  };
}

const isAgentCall = (item: TurnItem): item is ToolCallItem => item.kind === "tool-call" && item.view.kind === "agent";

/** Whether a line ends the turn it is in, or reopens it: an interrupt and an `end_turn` end it, another assistant message reopens it. */
function endsTurn(node: Node): boolean | undefined {
  if (node.items.some((item) => item.kind === "notice" && item.reason === "interrupted")) return true;
  return node.isAssistant ? node.stopReason === "end_turn" : undefined;
}

/**
 * The turns of the lines given, and of those added after them.
 *
 * Where each background sub-agent stands is read in the order the lines were written. A `SendMessage` to a sub-agent of
 * the lines puts it back to running until its next notification. A notification that names a call is matched to the
 * sub-agent that call started, or that a `SendMessage` call resumed. A notification that names no such call (a hand-back
 * names none, and one may name a call of no sub-agent) is matched by its task id against the agent id the launch result
 * recorded; one whose task id matches no sub-agent of the lines ends nothing.
 */
export class DrawnTurns {
  private readonly calls: ReadCalls;
  private readonly drafts = new TurnDrafts((turn) => turn.ended);
  private readonly results = new Map<string, ResultOf>();
  /** Each call as its line wrote it, with every place it lies at, by its id. */
  private readonly placed = new Map<string, { call: ToolCallItem; place: ItemPlace }[]>();
  /** The calls that start a sub-agent. */
  private readonly agentCalls = new Set<string>();
  /** The call that started each sub-agent, by the agent id its launch result recorded; the first call when two recorded one id. */
  private readonly callByAgent = new Map<string, string>();
  /** The Agent call each `SendMessage` call resumed the sub-agent of. */
  private readonly resumedBy = new Map<string, string>();
  private readonly standing = new Map<string, Standing>();
  /** The call ids and agent ids a line asked for and no sub-agent had: one that gets such an id later changes what that line meant. */
  private readonly missed = new Set<string>();

  /**
   * @param {readonly Node[]} nodes - The lines, in the order they were written.
   * @param {ReadCalls} calls - The calls read so far, shared by every drawing of the conversation.
   */
  constructor(nodes: readonly Node[], calls: ReadCalls) {
    this.calls = calls;
    for (const node of nodes) for (const answer of node.results) this.results.set(answer.callId, answer);
    for (const node of nodes) this.nameAgents(node);
    for (const node of nodes) this.lay(node);
  }

  /** The turns as they stand: the same array while no line was added, and the same object for a turn that did not change. */
  turns(): readonly Turn[] {
    return this.drafts.turns();
  }

  /** Whether a line holds the call. */
  holds(callId: string): boolean {
    return this.placed.has(callId);
  }

  /**
   * Whether `add` with this line gives the turns that building them anew with it would. It does unless the line changes
   * what an earlier one meant: a second result of a call, a refused `SendMessage` that had resumed a sub-agent, or a
   * sub-agent that takes an id an earlier line asked for.
   */
  accepts(node: Node): boolean {
    const agents = node.results.filter(({ callId }) => this.agentCalls.has(callId));
    return (
      node.results.every(
        ({ callId, result }) => !this.results.has(callId) && !(result.isError && this.resumedBy.has(callId)),
      ) &&
      agents.length < 2 &&
      agents.every(({ record }) => !this.isAsked(record?.agentId)) &&
      node.items.every((item) => item.kind !== "tool-call" || !this.results.has(item.callId)) &&
      node.items.every((item) => !isAgentCall(item) || !this.missed.has(item.callId))
    );
  }

  /** Adds a line written after every other one; `accepts` says whether it may be. */
  add(node: Node): void {
    for (const answer of node.results) this.results.set(answer.callId, answer);
    this.nameAgents(node);
    for (const { callId } of node.results) {
      if (this.agentCalls.has(callId)) this.nameAgent(callId);
      this.show(callId);
    }
    this.lay(node);
  }

  private isAsked(agentId: string | undefined): boolean {
    return agentId !== undefined && (this.callByAgent.has(agentId) || this.missed.has(agentId));
  }

  private nameAgents(node: Node): void {
    for (const item of node.items) {
      if (!isAgentCall(item)) continue;
      this.agentCalls.add(item.callId);
      this.nameAgent(item.callId);
    }
  }

  private nameAgent(callId: string): void {
    const agentId = this.results.get(callId)?.record?.agentId;
    if (agentId !== undefined && !this.callByAgent.has(agentId)) this.callByAgent.set(agentId, callId);
  }

  private lay(node: Node): void {
    for (const item of node.items) this.place(item, node.at);
    for (const item of node.items) this.resume(item);
    for (const ended of node.notified) this.end(ended);
    this.drafts.touch(node.at, endsTurn(node));
  }

  private place(item: TurnItem, at: number | null): void {
    if (item.kind !== "tool-call") {
      this.drafts.add(item, at);
      return;
    }
    const place = this.drafts.add(this.answered(item), at);
    const places = this.placed.get(item.callId);
    if (places === undefined) this.placed.set(item.callId, [{ call: item, place }]);
    else places.push({ call: item, place });
  }

  /** A call as the conversation shows it now: with its result once it has one, and where its background sub-agent stands. */
  private answered(call: ToolCallItem): ToolCallItem {
    const answer = this.results.get(call.callId);
    const read = answer === undefined ? call : this.calls.of(call, answer);
    const view = standingView(read.view, this.standing.get(call.callId));
    return view === read.view ? read : { ...read, view };
  }

  /** Puts a call as it is now where it lies. */
  private show(callId: string): void {
    for (const { call, place } of this.placed.get(callId) ?? []) this.drafts.replace(place, this.answered(call));
  }

  private stand(callId: string, standing: Standing): void {
    this.standing.set(callId, standing);
    this.show(callId);
  }

  /** The Agent call that started the sub-agent with this agent id. */
  private callOf(agentId: string): string | undefined {
    const call = this.callByAgent.get(agentId);
    if (call === undefined) this.missed.add(agentId);
    return call;
  }

  /** A `SendMessage` call that was not refused and names a sub-agent of the lines puts that sub-agent back to running. */
  private resume(item: TurnItem): void {
    if (item.kind !== "tool-call" || item.name !== "SendMessage") return;
    if (this.results.get(item.callId)?.result.isError === true || !isName(item.input.to)) return;
    const call = this.callOf(item.input.to);
    if (call === undefined) return;
    this.resumedBy.set(item.callId, call);
    this.stand(call, RESUMED);
  }

  /**
   * A notification ends the sub-agent it is for, when it is one of the lines. The call it names decides first: an Agent
   * call of the lines, or a `SendMessage` call that resumed one. When it names no such call (none at all, or a call of
   * no sub-agent), its task id decides, matched against the agent id each launch recorded. A task id that matches no
   * agent id, such as a background shell task's, ends nothing.
   */
  private end(ended: Notified): void {
    const call = this.startedBy(ended.callId) ?? this.callOf(ended.agentId ?? "");
    if (call !== undefined) this.stand(call, ended);
  }

  /** The Agent call a call id names: itself, or the one whose sub-agent that `SendMessage` call resumed. */
  private startedBy(callId: string | null): string | undefined {
    if (callId === null) return undefined;
    if (this.agentCalls.has(callId)) return callId;
    this.missed.add(callId);
    return this.resumedBy.get(callId);
  }
}
