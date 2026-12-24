// The branch of a Claude Code transcript that a conversation shows, found by walking up from its latest line, through what
// each compaction kept.
import type { Compaction, Node } from "./transcript-node.ts";

type Reparent = (child: string, parent: string) => void;

/** The lines that continue `parent`, other than `except`, as they stand now. */
const otherChildren = (
  children: ReadonlyMap<string, ReadonlySet<string>>,
  parent: string,
  except: readonly string[],
): string[] => [...(children.get(parent) ?? [])].filter((child) => !except.includes(child));

/** Chains the preserved messages one under the next, the first under the summary; what hung under the summary hangs under the last. */
function relinkMessages(
  messages: NonNullable<Compaction["messages"]>,
  children: ReadonlyMap<string, ReadonlySet<string>>,
  reparent: Reparent,
): void {
  let previous = messages.anchor;
  for (const uuid of messages.uuids) {
    reparent(uuid, previous);
    previous = uuid;
  }
  for (const child of otherChildren(children, messages.anchor, messages.uuids.slice(0, 1))) reparent(child, previous);
}

/** Hangs the head of the preserved run under the summary; what hung under the summary hangs under the run's tail. */
function relinkSegment(
  segment: NonNullable<Compaction["segment"]>,
  children: ReadonlyMap<string, ReadonlySet<string>>,
  reparent: Reparent,
): void {
  reparent(segment.head, segment.anchor);
  for (const child of otherChildren(children, segment.anchor, [segment.head, segment.tail]))
    reparent(child, segment.tail);
}

/** Hangs the lines a compaction preserved under its summary, so the chain after the compaction runs through them. */
function relinkPreserved(
  compaction: Compaction,
  nodes: ReadonlyMap<string, Node>,
  children: ReadonlyMap<string, ReadonlySet<string>>,
  reparent: Reparent,
): void {
  const { messages, segment } = compaction;
  const held = (...uuids: readonly string[]): boolean => uuids.every((uuid) => nodes.has(uuid));
  if (
    messages !== null &&
    messages.uuids.length > 0 &&
    !messages.uuids.includes(messages.anchor) &&
    held(messages.anchor, ...messages.uuids)
  ) {
    relinkMessages(messages, children, reparent);
  } else if (segment !== null && segment.head !== segment.anchor && held(segment.head, segment.anchor, segment.tail)) {
    relinkSegment(segment, children, reparent);
  }
}

/** The line each held line continues, with the lines each compaction preserved relinked under its summary. */
function relinkedParents(nodes: ReadonlyMap<string, Node>, boundaries: readonly Node[]): Map<string, string> {
  const parents = new Map<string, string>();
  const children = new Map<string, Set<string>>();
  const reparent: Reparent = (child, parent) => {
    const old = parents.get(child);
    if (old !== undefined) children.get(old)?.delete(child);
    parents.set(child, parent);
    children.set(parent, (children.get(parent) ?? new Set<string>()).add(child));
  };
  for (const node of nodes.values()) if (node.parent !== null) reparent(node.uuid, node.parent);
  for (const boundary of boundaries)
    if (boundary.compaction !== null) relinkPreserved(boundary.compaction, nodes, children, reparent);
  return parents;
}

/**
 * The branch of the conversation that ends at one line: the lines up its parents, and past each compaction boundary
 * to the history the boundary kept. A line whose parent is not held ends the walk there.
 */
export class Branch {
  readonly selected = new Map<string, Node>();
  /**
   * The lines where a search of all the lines held found the history above a boundary, as nothing the boundary says names
   * it; undefined when no boundary needed one. A search that found nothing leaves the set empty.
   */
  found: Set<string> | undefined;
  private readonly nodes: ReadonlyMap<string, Node>;
  private readonly parents: ReadonlyMap<string, string>;
  private readonly expanded = new Set<string>();
  private terminals: Node[] | undefined;

  constructor(nodes: ReadonlyMap<string, Node>, boundaries: readonly Node[]) {
    this.nodes = nodes;
    this.parents = relinkedParents(nodes, boundaries);
  }

  /** Walks up from `start`, through the parents as relinked; then, at each boundary, through the older history it kept, by the parents as written. */
  walk(start: Node): void {
    let segment: { start: Node; written: boolean } | undefined = { start, written: false };
    while (segment !== undefined) segment = this.walkSegment(segment.start, segment.written);
  }

  /** Walks one run of lines; answers where the history above a boundary at its top continues, if it does. */
  private walkSegment(start: Node, written: boolean): { start: Node; written: true } | undefined {
    const walked = new Set<string>();
    for (let current: Node | undefined = start; current !== undefined && !walked.has(current.uuid);) {
      walked.add(current.uuid);
      this.selected.set(current.uuid, current);
      const parent = written ? current.parent : (this.parents.get(current.uuid) ?? null);
      if (parent !== null) {
        current = this.nodes.get(parent);
        continue;
      }
      const older = current.compaction === null ? undefined : this.olderSegment(current);
      return older === undefined ? undefined : { start: older, written: true };
    }
    return undefined;
  }

  /**
   * Where the history continues above a boundary: the line it logically follows when that was written before it,
   * else the last preserved line written before it, else the newest line before it that leads to a message not shown.
   * When the logical parent is not held and nothing preserved says otherwise, the history waits for an earlier page.
   */
  private olderSegment(boundary: Node): Node | undefined {
    if (this.expanded.has(boundary.uuid)) return undefined;
    this.expanded.add(boundary.uuid);
    const before = (uuid: string): Node | undefined => {
      const node = this.nodes.get(uuid);
      return node !== undefined && node.start < boundary.start ? node : undefined;
    };
    const preserved = preservedBefore(boundary.compaction, before);
    const { logicalParent } = boundary;
    if (logicalParent !== null) {
      const earlier = before(logicalParent);
      if (earlier !== undefined) return earlier;
      if (!this.nodes.has(logicalParent) && preserved === undefined) return undefined;
    }
    return preserved ?? this.newestUnshownBefore(boundary);
  }

  /** The newest line written before `boundary` that no line continues and that leads to a message not on the branch yet. */
  private newestUnshownBefore(boundary: Node): Node | undefined {
    this.found ??= new Set();
    const claimed = new Set<string>();
    for (const candidate of this.leaves()) {
      if (
        candidate.start < boundary.start &&
        !this.selected.has(candidate.uuid) &&
        this.firstMessage(candidate, claimed) !== undefined
      ) {
        this.found.add(candidate.uuid);
        return candidate;
      }
    }
    return undefined;
  }

  /** The lines of the conversation that no other line of it continues, newest first. */
  private leaves(): Node[] {
    if (this.terminals === undefined) {
      const eligible = [...this.nodes.values()].filter((node) => node.eligible);
      const continued = new Set(eligible.flatMap((node) => this.parents.get(node.uuid) ?? []));
      this.terminals = eligible.filter((node) => !continued.has(node.uuid)).sort((a, b) => b.start - a.start);
    }
    return this.terminals;
  }

  /** The first user or assistant line on the way up from `start` that is not on the branch; lines walked in vain are `claimed`. */
  private firstMessage(start: Node, claimed: Set<string>): Node | undefined {
    const walked: string[] = [];
    const visited = new Set<string>();
    let found: Node | undefined;
    for (
      let current: Node | undefined = start;
      current !== undefined &&
      !claimed.has(current.uuid) &&
      !this.selected.has(current.uuid) &&
      !visited.has(current.uuid);
    ) {
      visited.add(current.uuid);
      if (current.ends) {
        found = current;
        break;
      }
      walked.push(current.uuid);
      const parent = this.parents.get(current.uuid);
      current = parent === undefined ? undefined : this.nodes.get(parent);
    }
    if (found === undefined) for (const uuid of walked) claimed.add(uuid);
    return found;
  }
}

/** The last preserved line written before the boundary: of the preserved messages, else the head of the preserved run. */
function preservedBefore(compaction: Compaction | null, before: (uuid: string) => Node | undefined): Node | undefined {
  if (compaction === null) return undefined;
  const lastMessage = [...(compaction.messages?.uuids ?? [])]
    .reverse()
    .map(before)
    .find((node) => node !== undefined);
  return lastMessage ?? (compaction.segment === null ? undefined : before(compaction.segment.head));
}
