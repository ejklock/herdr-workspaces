// Which items of a scroll area a draw builds: those near the screen, with one space in place of each run of the others, as
// tall as the layout made them. Herdr draws every element of the chat again at each frame (a caret that blinks, a key, a
// step of a scroll), so what a frame costs grows with the elements built and not with what is on screen: 61 short turns
// took the main thread about 32 ms a frame (Herdr 0.1.21), and 60 frames a second leave 16. The kit's own lists take no
// copy button and no row that folds. An area cannot be put back where it was when something over the screen changes height,
// so a space stands only for a height that is known and at rest. An item may hold a list of its own, as a turn holds its
// rows and a group its calls, and is then cut the same way: one turn of 120 commands costs a frame as much as 61 turns.
//
// A conversation opens at its end, a part of each list at a time. No item has a height then, and with all of them built the
// draw of one turn of 200 commands took 30 to 42 ms of the about 50 after which Herdr stops a draw, and its layout held the
// main thread for 200 ms. So while the area goes to its end, the first draw builds the last items of each list, and each
// later one the items before them, whose blocks the draw before asked for: over the screen a space is then a guess, so the
// area is held by its end, which no guess moves, until every item was laid out once.
// Pure: it imports no Herdr and no kit.

/** How long an item keeps one height before it is taken as at rest: longer than a fold opens and a long text is read. */
export const REST_MS = 500;

/** How long an item an opening area built keeps its height before it is at rest, once another draw had it too: nothing folds then. */
const OPENED_REST_MS = 100;

/** How many items of a list an opening area builds at a time: at least two screens of the shortest rows. */
export const OPENED_AT_ONCE = 40;

/** How tall an item is taken to be while the layout gave no item of its list a height; then it is as tall as those are on average. */
const GUESS = 48;

/** What is built on each side of the screen, in screens. */
const BUILT = 1.5;

/** A draw is due when less than this is left on a side, in screens. */
const LEFT = 1;

/** One child of a list: its id, unique there, and what it is drawn from, told apart by `===`. */
export type WindowItem = { readonly id: string; readonly of: unknown };

/**
 * What a draw is built around: the area's end, an item it takes the area to, or where the area stands, from its top or by
 * how much of it is under the screen.
 */
export type Around = "end" | { readonly item: number } | { readonly offset: number } | { readonly fromEnd: number };

/** How the items of a list lie, and which of them may not rest. */
export type ListDraw = {
  /** The space between two children of the list. */
  readonly gap: number;
  /** Whether the item at an index may change height with no change of what it is drawn from. */
  readonly moves: (index: number) => boolean;
  /**
   * Whether the item at an index has its last height at its first layout, so that an opening area leaves it out by the very
   * next draw; without it no item has.
   */
  readonly atOnce?: (index: number) => boolean;
};

/** What one draw of the area says beside its items. */
export type WindowDraw = ListDraw & {
  readonly around: Around;
  /** How tall the area is on screen; 0 before it has a size, and every item is then built. */
  readonly viewport: number;
  /** What the height of every item depends on: with another one, the items not built are built and measured again. */
  readonly stamp: string;
  /** The time, in milliseconds since the epoch. */
  readonly now: number;
  /**
   * Whether the blocks the draw before asked for are made. An item drawn before its own takes less height than it will
   * have, which an opening area would keep.
   */
  readonly ready: boolean;
};

/**
 * One child of a list as a draw builds it: an item, which takes at least `least` while what it holds is still to be laid
 * out and has the list `within` for items of its own, or the space that stands for a run of items. An item `ahead` is no
 * child: the next draw builds it, and this one only asks for the blocks it holds.
 */
export type WindowPart =
  | {
      readonly kind: "item";
      readonly index: number;
      readonly least: number | undefined;
      readonly within: NearList;
    }
  | { readonly kind: "ahead"; readonly index: number; readonly within: NearList }
  | { readonly kind: "space"; readonly id: string; readonly height: number };

/** The part of an area on screen: how far it scrolled and how tall that part is. */
type Standing = { readonly offset: number; readonly viewport: number };

type Stretch = { readonly from: number; readonly to: number };

const EVERYTHING: Stretch = { from: -Infinity, to: Infinity };

/** What every list of an area shares: the stretch the draw builds, and what the draw leaves for the next one. */
type Build = {
  stretch: Stretch;
  stamp: string;
  now: number;
  /** Whether the blocks the draw before asked for are made. */
  ready: boolean;
  /** Whether the draw left an item out. */
  leftOut: boolean;
  /** Whether the area opens: each list builds the items the layout never saw a part at a time, the last ones first. */
  opens: boolean;
  /** Whether this is the first draw of it, which the last items of each list are in at once. */
  first: boolean;
  /** Whether the draw left out an item the layout never saw. */
  unseen: boolean;
  /** When an item the draw built will be at rest, for the next draw to leave it out or to free its height. */
  restsAt: number | undefined;
};

const restsBy = (build: Build, at: number): void => {
  build.restsAt = Math.min(build.restsAt ?? Infinity, at);
};

/** What is kept of an item. */
type Held = {
  of: unknown;
  /** The height the layout gave it last; 0 until it did. */
  height: number;
  /** Whether that is its height still, and not one from before the layout, or before it changed while left out. */
  known: boolean;
  /** When it was built, changed or measured last. */
  since: number;
  /** The height it takes at least since it came back. */
  least: number | undefined;
  built: boolean;
  near: boolean;
  /** Whether an opening area asked for the blocks it holds, so that the next draw builds it. */
  asked: boolean;
  /** How it came with an opening area: measured once, then in another draw at that height; undefined for any other item. */
  opened: "measured" | "again" | undefined;
  readonly within: NearList;
};

/** Whether the layout never gave an item a height. */
const neverSeen = ({ known, height }: Held): boolean => !known && height === 0;

const NOTHING_WAITS: ReadonlyMap<Held, "ahead" | "later"> = new Map();

/** A list whose items are cut to those near the screen: the area's own, or one an item of another list holds. */
export class NearList {
  private readonly build: Build;
  private held = new Map<string, Held>();
  private stamp: string | undefined;
  /** How tall an item is taken to be that the layout never saw. */
  private guess = GUESS;
  /** Where the item that holds the list starts, from the top of the area's first item. */
  private top = 0;

  /**
   * @param {Build} build - What the lists of one area share.
   */
  constructor(build: Build) {
    this.build = build;
  }

  /**
   * The children a draw builds.
   *
   * @param {readonly WindowItem[]} items - Every child of the list, in order.
   * @param {ListDraw} draw - How they lie.
   * @param {number} [inset] - What stands over the first one in the item that holds the list.
   * @returns {readonly WindowPart[]} The items to build and the spaces between them. An item far from the screen is left
   *   out only when its height is known and at rest.
   */
  parts(items: readonly WindowItem[], draw: ListDraw, inset = 0): readonly WindowPart[] {
    const held = this.taken(items);
    const { stretch, opens } = this.build;
    const waits = opens ? this.opening(held) : NOTHING_WAITS;
    const parts: WindowPart[] = [];
    let run: { id: string; height: number } | undefined;
    const closeRun = (): void => {
      if (run !== undefined) parts.push({ kind: "space", ...run });
      run = undefined;
    };
    let top = this.top + inset;
    held.forEach((item, index) => {
      const height = this.heightOf(item);
      const waiting = waits.get(item);
      item.within.top = top;
      item.near = top + height >= stretch.from && top <= stretch.to;
      top += height + draw.gap;
      if (waiting === "ahead") parts.push({ kind: "ahead", index, within: item.within });
      if (waiting !== undefined || (!item.near && this.leaves(item, draw, index))) {
        run = {
          id: run?.id ?? `far-${items[index]?.id}`,
          height: run === undefined ? height : run.height + draw.gap + height,
        };
        return;
      }
      closeRun();
      this.enters(item);
      parts.push({ kind: "item", index, least: item.least, within: item.within });
    });
    closeRun();
    return parts;
  }

  /**
   * Takes the height an item was laid out at.
   *
   * @param {string} id - The item's id.
   * @param {number} height - Its height, in the pixels a script writes.
   * @param {number} now - The time, in milliseconds since the epoch.
   */
  measured(id: string, height: number, now: number): void {
    const item = this.held.get(id);
    if (item === undefined) return;
    // Which items are far from the screen is only known once each has a height.
    const opened = this.build.opens && neverSeen(item);
    if (!item.near || !item.known) restsBy(this.build, now + (opened ? OPENED_REST_MS : REST_MS));
    item.opened = opened ? "measured" : undefined;
    item.height = height;
    item.known = true;
    item.since = now;
  }

  /**
   * How tall the first items are with the gaps after them, as far as their heights are known.
   *
   * @param {readonly WindowItem[]} items - The items, in order.
   * @param {number} gap - The space between two of them.
   * @returns {number} Where the item after them starts.
   */
  tall(items: readonly WindowItem[], gap: number): number {
    this.guessAgain();
    return items.reduce((sum, { id }) => {
      const item = this.held.get(id);
      return sum + (item === undefined ? 0 : this.heightOf(item)) + gap;
    }, 0);
  }

  /**
   * Whether the layout gave any of these items a height. O(1) once it did, as the last one has it first.
   *
   * @param {readonly WindowItem[]} items - Items of the list.
   * @returns {boolean} False while no draw showed one of them.
   */
  knows(items: readonly WindowItem[]): boolean {
    for (let at = items.length - 1; at >= 0; at -= 1) {
      const item = this.held.get(items[at]?.id ?? "");
      if (item !== undefined && !neverSeen(item)) return true;
    }
    return false;
  }

  /** The item that holds the list was left out: each of its own items comes back as one that was too. */
  leftOut(): void {
    for (const item of this.held.values()) {
      if (item.built) item.within.leftOut();
      item.built = false;
    }
  }

  /** What is kept of each item of this draw, in order; what is kept of an item that is gone is forgotten. */
  private taken(items: readonly WindowItem[]): readonly Held[] {
    const { stamp, now } = this.build;
    const restamped = this.stamp !== stamp;
    this.stamp = stamp;
    const held = new Map<string, Held>();
    const taken = items.map(({ id, of }) => {
      const item = this.held.get(id) ?? {
        of,
        height: 0,
        known: false,
        since: now,
        least: undefined,
        built: true,
        near: true,
        asked: false,
        opened: undefined,
        within: new NearList(this.build),
      };
      if (restamped || item.of !== of) changed(item, of, now);
      held.set(id, item);
      return item;
    });
    this.held = held;
    this.guessAgain();
    return taken;
  }

  /** Takes the mean of the heights the layout gave as that of an item it never saw. */
  private guessAgain(): void {
    let seen = 0;
    let sum = 0;
    for (const item of this.held.values()) {
      if (neverSeen(item)) continue;
      seen += 1;
      sum += item.height;
    }
    if (seen > 0) this.guess = sum / seen;
  }

  /** The height an item is taken to have. */
  private heightOf(item: Held): number {
    return neverSeen(item) ? this.guess : item.height;
  }

  /**
   * Which items an opening area leaves for a later draw, of those the layout never saw. From the last one up it builds as
   * many as it does at once, those whose blocks the draw before asked for, and asks for the blocks of as many before them.
   */
  private opening(held: readonly Held[]): ReadonlyMap<Held, "ahead" | "later"> {
    const { build } = this;
    const waits = new Map<Held, "ahead" | "later">();
    let builds = OPENED_AT_ONCE;
    let asks = build.first ? 0 : OPENED_AT_ONCE;
    for (let index = held.length - 1; index >= 0; index -= 1) {
      const item = held[index];
      if (item === undefined || !neverSeen(item)) continue;
      if (((item.asked && build.ready) || build.first) && builds > 0) {
        builds -= 1;
        item.asked = true;
        continue;
      }
      waits.set(item, asks > 0 ? "ahead" : "later");
      if (asks > 0) item.asked = true;
      asks -= 1;
      build.unseen = true;
    }
    return waits;
  }

  /** Whether an item far from the screen gives its place to a space, which leaves out all it holds. */
  private leaves(item: Held, { moves, atOnce }: ListDraw, index: number): boolean {
    if (!item.known) return false;
    const still = (): boolean => (item.opened !== undefined && atOnce?.(index) === true) || this.rested(item);
    if (item.built && (moves(index) || !still())) return false;
    this.build.leftOut = true;
    if (item.built) item.within.leftOut();
    item.built = false;
    return true;
  }

  private rested({ since, opened }: Held): boolean {
    const { build } = this;
    if (build.now - since >= REST_MS) return true;
    const restsAt = since + (opened === undefined ? REST_MS : OPENED_REST_MS);
    if (build.now >= restsAt && opened === "again") return true;
    restsBy(build, restsAt);
    return false;
  }

  /** Marks an item as built by this draw. One that comes back takes the height it left with until it is at rest. */
  private enters(item: Held): void {
    if (!item.built) {
      item.built = true;
      item.least = item.known ? item.height : undefined;
      item.since = this.build.now;
    }
    if (item.least !== undefined && this.rested(item)) item.least = undefined;
    if (item.opened === "measured") item.opened = "again";
  }
}

/** The window of one scroll area. A draw takes O(items) sums and builds the items near the screen alone. */
export class NearWindow {
  private readonly build: Build = {
    stretch: EVERYTHING,
    stamp: "",
    now: 0,
    ready: true,
    leftOut: false,
    opens: false,
    first: false,
    unseen: false,
    restsAt: undefined,
  };
  private readonly list = new NearList(this.build);
  private parts: readonly WindowPart[] = [];
  private total = 0;
  private items: readonly WindowItem[] = [];

  /**
   * The children a draw of the area builds. The lists its items hold are drawn after it, with `within`.
   *
   * @param {readonly WindowItem[]} items - Every child of the area, in order.
   * @param {WindowDraw} draw - Where the area is to be, and what its items depend on.
   * @returns {readonly WindowPart[]} The items to build and the spaces between them.
   */
  draw(items: readonly WindowItem[], draw: WindowDraw): readonly WindowPart[] {
    this.total = Math.max(0, this.list.tall(items, draw.gap) - draw.gap);
    const stretch = this.stretchAround(items, draw);
    const first = !this.list.knows(items);
    const opens = this.build.unseen || (first && draw.around === "end");
    const { stamp, now, ready } = draw;
    Object.assign(this.build, {
      stretch,
      stamp,
      now,
      ready,
      first,
      opens,
      leftOut: false,
      unseen: false,
      restsAt: undefined,
    });
    this.items = items;
    this.parts = this.list.parts(items, draw);
    return this.parts;
  }

  /** Whether the layout gave any item of the last draw a height: false for a conversation that no draw has shown yet. */
  get laidOut(): boolean {
    return this.list.knows(this.items);
  }

  /** Whether the last draw is one of those a conversation opens with, which hold the area by its end. */
  get opens(): boolean {
    return this.build.opens;
  }

  /** Whether the last draw left items out that the layout never saw, for the next one to build. */
  get unseen(): boolean {
    return this.build.unseen;
  }

  /**
   * Which child of the area an item is.
   *
   * @param {number} index - The item's index among those given to the last draw.
   * @returns {number | undefined} Its place among the parts that draw built; undefined when it was left out.
   */
  childOf(index: number): number | undefined {
    const children = this.parts.filter(({ kind }) => kind !== "ahead");
    const at = children.findIndex((part) => part.kind === "item" && part.index === index);
    return at === -1 ? undefined : at;
  }

  /**
   * Takes the height a child of the area was laid out at.
   *
   * @param {string} id - The item's id.
   * @param {number} height - Its height, in the pixels a script writes.
   * @param {number} now - The time, in milliseconds since the epoch.
   */
  measured(id: string, height: number, now: number): void {
    this.list.measured(id, height, now);
  }

  /**
   * Whether another draw would build other items: the area came near the edge of what is built, or an item came to rest.
   *
   * @param {Standing} area - The part of the area on screen now.
   * @param {number} now - The time, in milliseconds since the epoch.
   * @returns {boolean} True when the area is to be drawn again.
   */
  due({ offset, viewport }: Standing, now: number): boolean {
    if (viewport <= 0) return false;
    const { stretch, leftOut, restsAt, unseen } = this.build;
    if ((unseen && this.laidOut) || (restsAt !== undefined && now >= restsAt)) return true;
    if (!leftOut) return false;
    const over = stretch.from > 0 && offset - LEFT * viewport < stretch.from;
    return over || (stretch.to < this.total && offset + (1 + LEFT) * viewport > stretch.to);
  }

  private stretchAround(items: readonly WindowItem[], { around, viewport, gap }: WindowDraw): Stretch {
    if (viewport <= 0) return EVERYTHING;
    const side = BUILT * viewport;
    if (around === "end") return { from: this.total - viewport - side, to: Infinity };
    const at = this.topOf(items, around, { viewport, gap });
    return { from: at - side, to: at + viewport + side };
  }

  private topOf(
    items: readonly WindowItem[],
    around: Exclude<Around, "end">,
    { viewport, gap }: Pick<WindowDraw, "viewport" | "gap">,
  ): number {
    if ("item" in around) return this.list.tall(items.slice(0, around.item), gap);
    return "fromEnd" in around ? this.total - viewport - around.fromEnd : around.offset;
  }
}

/**
 * An item drawn from something else: one that is built is at rest again later, and one left out is built to be measured
 * again. Until then its old height still says where the items after it are.
 */
function changed(item: Held, of: unknown, now: number): void {
  item.of = of;
  item.since = now;
  item.least = undefined;
  item.opened = undefined;
  if (item.built) return;
  item.known = false;
  item.built = true;
}
