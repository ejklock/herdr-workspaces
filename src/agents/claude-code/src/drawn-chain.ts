// The lines a Claude Code conversation shows, out of all it holds: the branch up from the latest line and what belongs to
// it. Finding them walks every line held, so it is done once; a line that arrives after them joins what was found when it
// only continues it, which is what nearly every line of a working agent does.
import type { Turn } from "@herdr-ade/agent-port";
import { Branch } from "./branch.ts";
import { DrawnTurns, type ReadCalls } from "./drawn-turns.ts";
import type { Compaction, Node } from "./transcript-node.ts";

/** Adds a node to the list kept under a key, making the list the first time. */
function pushTo(lists: Map<string, Node[]>, key: string, node: Node): void {
  const list = lists.get(key);
  if (list === undefined) lists.set(key, [node]);
  else list.push(node);
}

/** The lines a compaction says it kept, and the one it hangs them under. */
const preservedBy = ({ messages, segment }: Compaction): string[] => [
  ...(messages === null ? [] : [messages.anchor, ...messages.uuids]),
  ...(segment === null ? [] : [segment.head, segment.anchor, segment.tail]),
];

/** Every line held, by what the chain looks lines up by. */
export class HeldLines {
  readonly nodes = new Map<string, Node>();
  readonly byMessage = new Map<string, Node[]>();
  /** The lines that carry a result of each call. */
  readonly answering = new Map<string, Node[]>();
  readonly boundaries: Node[] = [];
  /** The lines some compaction preserved or hung others under: what continues one of them is not what its line says. */
  readonly preserved = new Set<string>();
  /** The last line written that the chain can end at. */
  latest: Node | undefined;
  private readonly named = new Set<string>();

  /** Whether a line held already names this one: as the line it continues, or as one a compaction kept. */
  isNamed(uuid: string): boolean {
    return this.named.has(uuid) || this.preserved.has(uuid);
  }

  /** Holds a line that is not held yet. */
  hold(node: Node): void {
    this.nodes.set(node.uuid, node);
    if (node.parent !== null) this.named.add(node.parent);
    if (node.logicalParent !== null) this.named.add(node.logicalParent);
    if (node.compaction !== null) {
      this.boundaries.push(node);
      for (const uuid of preservedBy(node.compaction)) this.preserved.add(uuid);
    }
    if (node.messageId !== null) pushTo(this.byMessage, node.messageId, node);
    for (const { callId } of node.results) pushTo(this.answering, callId, node);
    if (node.ends && (this.latest === undefined || node.start > this.latest.start)) this.latest = node;
  }

  /** Whether one line and no other answers each call this line answers. */
  answersAlone(node: Node): boolean {
    return node.results.every(({ callId }) => this.answering.get(callId)?.length === 1);
  }
}

const blockKeyOf = (node: Node): string | undefined =>
  node.messageId !== null && node.blockIndex !== null ? `${node.messageId}:${node.blockIndex}` : undefined;

/** One line per block of a message: the one the branch walked through, else the newest. `nodes` are in the order they were written. */
function withoutDuplicateBlocks(nodes: readonly Node[], walked: ReadonlyMap<string, Node>): Node[] {
  const kept = new Map<string, Node>();
  for (const node of nodes) {
    const key = blockKeyOf(node);
    const earlier = key === undefined ? undefined : kept.get(key);
    if (key !== undefined && (earlier === undefined || walked.has(node.uuid) || !walked.has(earlier.uuid)))
      kept.set(key, node);
  }
  return nodes.filter((node) => {
    const key = blockKeyOf(node);
    return key === undefined || kept.get(key) === node;
  });
}

/**
 * The lines that belong to the branch but are not on it: the other lines of a message the branch holds a line of, and
 * the result of each of its tool calls that the branch does not pass (parallel calls each hang their result off their
 * own line, and only the last of them is on the branch).
 */
function belongingTo(selected: ReadonlyMap<string, Node>, { byMessage, answering }: HeldLines): Node[] {
  const siblings = [...selected.values()]
    .flatMap((node) => byMessage.get(node.messageId ?? "") ?? [])
    .filter((node) => !selected.has(node.uuid));
  const members = [...selected.values(), ...siblings];
  const answered = new Set(members.flatMap((node) => node.results.map(({ callId }) => callId)));
  const unanswered = members.flatMap((node) =>
    node.items.flatMap((item) => (item.kind === "tool-call" && !answered.has(item.callId) ? [item.callId] : [])),
  );
  const answers = unanswered.flatMap(
    (callId) =>
      answering
        .get(callId)
        ?.filter((node) => !selected.has(node.uuid))
        .slice(-1) ?? [],
  );
  return [...new Map([...siblings, ...answers].map((node) => [node.uuid, node])).values()];
}

/**
 * The lines the conversation shows, in the order they were written, as turns: the branch up from the latest line, and
 * what belongs to it, with one line per block of a message and without the lines the agent took back.
 *
 * `extend` answers whether a line joined it. It refuses whatever it cannot prove would give the lines a new walk gives,
 * and is then of no use any more: the conversation makes another. A line that joins costs the same however many are held.
 */
export class DrawnChain {
  private readonly held: HeldLines;
  /** The lines on the branch itself. */
  private readonly branch: Set<string>;
  /** Those and the lines that belong to them, with the ones no turn draws: a block's other copies and what was taken back. */
  private readonly members: Set<string>;
  private readonly blocks = new Set<string>();
  /** The blocks more than one line carries: which of them is drawn depends on the branch. */
  private readonly repeated = new Set<string>();
  private readonly retracted: ReadonlySet<string>;
  /** Where a search of all the lines found the history above a boundary; undefined when none was needed. */
  private readonly found: ReadonlySet<string> | undefined;
  private tail: Node | undefined;
  /** Where the last line shown starts. */
  private end: number;
  private readonly drawn: DrawnTurns;

  /**
   * @param {HeldLines} held - Every line held; `extend` reads it again.
   * @param {ReadCalls} calls - The calls read so far.
   */
  constructor(held: HeldLines, calls: ReadCalls) {
    this.held = held;
    this.tail = held.latest;
    const branch = new Branch(held.nodes, held.boundaries);
    if (held.latest !== undefined) branch.walk(held.latest);
    const members = [...branch.selected.values(), ...belongingTo(branch.selected, held)].sort(
      (a, b) => a.start - b.start,
    );
    const ordered = withoutDuplicateBlocks(members, branch.selected);
    this.branch = new Set(branch.selected.keys());
    this.members = new Set(members.map((node) => node.uuid));
    this.found = branch.found;
    this.end = members.at(-1)?.start ?? -1;
    this.retracted = new Set(ordered.flatMap((node) => node.retracted));
    for (const node of members) this.noteBlock(node);
    this.drawn = new DrawnTurns(
      ordered.filter((node) => !this.retracted.has(node.uuid)),
      calls,
    );
  }

  /** The turns: the same array while no line joined, and the same object for a turn that did not change. */
  turns(): readonly Turn[] {
    return this.drawn.turns();
  }

  /**
   * Takes in a line that arrived after all those held, and is held now.
   *
   * @param {Node} node - The line; no line held before may name it.
   * @returns {boolean} True when the turns are those a new walk would give: the line joined them, or changes nothing yet as
   *   the conversation cannot end at it. False when the chain is to be made anew.
   */
  extend(node: Node): boolean {
    if (node.compaction !== null) return false;
    if (!node.ends) return this.found === undefined || this.leavesSearchAsWas(node, this.found);
    if (this.held.latest !== node) return false;
    const path = this.pathTo(node);
    return path !== undefined && this.turnTo(path.joint) && path.nodes.every((passed) => this.join(passed));
  }

  /**
   * Whether a search of all the lines for the history above a boundary still finds it where it did. The search takes the
   * newest line written before the boundary that no other continues, so only a line that continues such a line changes it:
   * the one it found, or one not shown.
   */
  private leavesSearchAsWas({ parent }: Node, found: ReadonlySet<string>): boolean {
    const continued = parent === null ? undefined : this.held.nodes.get(parent);
    if (continued === undefined || continued.start > this.end) return true;
    return this.members.has(continued.uuid) && !found.has(continued.uuid);
  }

  /** The lines from the first one after a line shown down to `node`, and that line; undefined when they lead to none. */
  private pathTo(node: Node): { nodes: Node[]; joint: Node } | undefined {
    const nodes: Node[] = [];
    for (let current = node; ;) {
      if (!this.continuesPlainly(current)) return undefined;
      nodes.push(current);
      const parent = this.earlierParent(current);
      if (parent === undefined) return undefined;
      if (this.members.has(parent.uuid))
        return current.start > this.end ? { nodes: nodes.reverse(), joint: parent } : undefined;
      current = parent;
    }
  }

  /** Whether the line continues its parent as written, and neither takes lines back nor was taken back. */
  private continuesPlainly({ uuid, compaction, retracted }: Node): boolean {
    return compaction === null && retracted.length === 0 && !this.held.preserved.has(uuid) && !this.retracted.has(uuid);
  }

  /** The line this one continues, when it is held and was written before it. */
  private earlierParent({ parent, start }: Node): Node | undefined {
    const node = parent === null ? undefined : this.held.nodes.get(parent);
    return node !== undefined && node.start < start ? node : undefined;
  }

  /**
   * Has the branch end at `joint`, a line shown, instead of at the one it ended at: the results of parallel calls hang off
   * their own calls, so each one moves it. The lines the branch then leaves have to belong to it still.
   *
   * @returns {boolean} Whether the lines shown stay the same.
   */
  private turnTo(joint: Node): boolean {
    if (this.held.preserved.has(joint.uuid)) return false;
    if (joint === this.tail) return true;
    if (this.found !== undefined) return false;
    const joining = this.climb(joint, (node) => this.branch.has(node.uuid));
    const meeting = joining?.meeting;
    if (joining === undefined || meeting === undefined || this.tail === undefined) return false;
    const leaving = this.climb(this.tail, (node) => node === meeting);
    if (leaving === undefined) return false;
    for (const { uuid } of leaving.passed) this.branch.delete(uuid);
    for (const { uuid } of joining.passed) this.branch.add(uuid);
    return (
      joining.passed.every((node) => this.members.has(node.uuid) && this.held.answersAlone(node)) &&
      leaving.passed.every((node) => this.belongs(node))
    );
  }

  /** The lines from `start` up to the first that `met` says yes to, and that one; undefined when a line on the way is not plain. */
  private climb(start: Node, met: (node: Node) => boolean): { passed: Node[]; meeting: Node } | undefined {
    const passed: Node[] = [];
    for (let current: Node | undefined = start; current !== undefined; current = this.earlierParent(current)) {
      if (met(current)) return this.held.preserved.has(current.uuid) ? undefined : { passed, meeting: current };
      const block = blockKeyOf(current);
      if (this.held.preserved.has(current.uuid) || (block !== undefined && this.repeated.has(block))) return undefined;
      passed.push(current);
    }
    return undefined;
  }

  /** Whether a line the branch left belongs to it: a line of a message it holds another line of, or the one answer to a call shown. */
  private belongs(node: Node): boolean {
    if (node.messageId !== null)
      return this.held.byMessage.get(node.messageId)?.some((other) => this.branch.has(other.uuid)) === true;
    return (
      node.results.length > 0 &&
      this.held.answersAlone(node) &&
      node.results.every(({ callId }) => this.drawn.holds(callId))
    );
  }

  /** Adds the line after the last one, at the end of the branch; false when it brings lines not shown with it or changes earlier ones. */
  private join(node: Node): boolean {
    if (!this.bringsNoOther(node) || !this.drawn.accepts(node)) return false;
    this.branch.add(node.uuid);
    this.members.add(node.uuid);
    this.noteBlock(node);
    this.tail = node;
    this.end = node.start;
    this.drawn.add(node);
    return true;
  }

  /** Whether the line is all that joins with it: its message's other lines are shown, its block is new, and each call has one answer. */
  private bringsNoOther(node: Node): boolean {
    const block = blockKeyOf(node);
    const ofMessage = node.messageId === null ? [] : (this.held.byMessage.get(node.messageId) ?? []);
    return (
      (block === undefined || !this.blocks.has(block)) &&
      ofMessage.every((other) => other === node || this.members.has(other.uuid)) &&
      this.held.answersAlone(node) &&
      node.items.every((item) => item.kind !== "tool-call" || !this.held.answering.has(item.callId))
    );
  }

  private noteBlock(node: Node): void {
    const block = blockKeyOf(node);
    if (block === undefined) return;
    if (this.blocks.has(block)) this.repeated.add(block);
    this.blocks.add(block);
  }
}
