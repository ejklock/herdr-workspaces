// Which items of a scroll area a draw builds: those near the screen, with one space in place of each run of the others, as
// tall as the layout made them. Herdr draws every element of the chat again at each frame (a caret that blinks, a key, a
// step of a scroll), so what a frame costs grows with the elements built and not with what is on screen: 61 short turns
// took the main thread about 32 ms a frame (Herdr 0.1.21), and 60 frames a second leave 16. The kit's own lists take no
// copy button and no row that folds. An area cannot be put back where it was when something over the screen changes height,
// so a space stands only for a height that is known and at rest. An item may hold a list of its own, as a turn holds its
// rows and a group its calls, and is then cut the same way: one turn of 120 commands costs a frame as much as 61 turns.
// Pure: it imports no Herdr and no kit.

/** How long an item keeps one height before it is taken as at rest: longer than a fold opens and a long text is read. */
export const REST_MS = 500;

/** What is built on each side of the screen, in screens. */
const BUILT = 1.5;

/** A draw is due when less than this is left on a side, in screens. */
const LEFT = 1;

/** One child of a list: its id, unique there, and what it is drawn from, told apart by `===`. */
export type WindowItem = { readonly id: string; readonly of: unknown };

/** What a draw is built around: the area's end, an item it takes the area to, or where the area stands. */
export type Around = "end" | { readonly item: number } | { readonly offset: number };

/** How the items of a list lie, and which of them may not rest. */
export type ListDraw = {
  /** The space between two children of the list. */
  readonly gap: number;
  /** Whether the item at an index may change height with no change of what it is drawn from. */
  readonly moves: (index: number) => boolean;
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
};

/**
 * One child of a list as a draw builds it: an item, which takes at least `least` while what it holds is still to be laid
 * out and has the list `within` for items of its own, or the space that stands for a run of items.
 */
export type WindowPart =
  | {
      readonly kind: "item";
      readonly index: number;
      readonly least: number | undefined;
      readonly within: NearList;
    }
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
  /** Whether the draw left an item out. */
  leftOut: boolean;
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
  readonly within: NearList;
};

/** A list whose items are cut to those near the screen: the area's own, or one an item of another list holds. */
export class NearList {
  private readonly build: Build;
  private held = new Map<string, Held>();
  private stamp: string | undefined;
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
    const { stretch } = this.build;
    const parts: WindowPart[] = [];
    let run: { id: string; height: number } | undefined;
    const closeRun = (): void => {
      if (run !== undefined) parts.push({ kind: "space", ...run });
      run = undefined;
    };
    let top = this.top + inset;
    held.forEach((item, index) => {
      const { height } = item;
      item.within.top = top;
      item.near = top + height >= stretch.from && top <= stretch.to;
      top += height + draw.gap;
      if (!item.near && this.leaves(item, draw, index)) {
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
    if (!item.near || !item.known) this.build.restsAt ??= now + REST_MS;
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
    return items.reduce((sum, { id }) => sum + (this.held.get(id)?.height ?? 0) + gap, 0);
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
        within: new NearList(this.build),
      };
      if (restamped || item.of !== of) changed(item, of, now);
      held.set(id, item);
      return item;
    });
    this.held = held;
    return taken;
  }

  /** Whether an item far from the screen gives its place to a space, which leaves out all it holds. */
  private leaves(item: Held, { moves }: ListDraw, index: number): boolean {
    if (!item.known) return false;
    if (item.built && (moves(index) || !this.rested(item))) return false;
    this.build.leftOut = true;
    if (item.built) item.within.leftOut();
    item.built = false;
    return true;
  }

  private rested({ since }: Held): boolean {
    const { build } = this;
    if (build.now - since >= REST_MS) return true;
    restsBy(build, since + REST_MS);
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
  }
}

/** The window of one scroll area. A draw takes O(items) sums and builds the items near the screen alone. */
export class NearWindow {
  private readonly build: Build = { stretch: EVERYTHING, stamp: "", now: 0, leftOut: false, restsAt: undefined };
  private readonly list = new NearList(this.build);
  private parts: readonly WindowPart[] = [];
  private total = 0;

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
    Object.assign(this.build, { stretch, stamp: draw.stamp, now: draw.now, leftOut: false, restsAt: undefined });
    this.parts = this.list.parts(items, draw);
    return this.parts;
  }

  /**
   * Which child of the area an item is.
   *
   * @param {number} index - The item's index among those given to the last draw.
   * @returns {number | undefined} Its place among the parts that draw built; undefined when it was left out.
   */
  childOf(index: number): number | undefined {
    const at = this.parts.findIndex((part) => part.kind === "item" && part.index === index);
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
    const { stretch, leftOut, restsAt } = this.build;
    if (restsAt !== undefined && now >= restsAt) return true;
    if (!leftOut) return false;
    const over = stretch.from > 0 && offset - LEFT * viewport < stretch.from;
    return over || (stretch.to < this.total && offset + (1 + LEFT) * viewport > stretch.to);
  }

  private stretchAround(items: readonly WindowItem[], { around, viewport, gap }: WindowDraw): Stretch {
    if (viewport <= 0) return EVERYTHING;
    const side = BUILT * viewport;
    if (around === "end") return { from: this.total - viewport - side, to: Infinity };
    const at = "item" in around ? this.list.tall(items.slice(0, around.item), gap) : around.offset;
    return { from: at - side, to: at + viewport + side };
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
  if (item.built) return;
  item.known = false;
  item.built = true;
}
