// Which items of a scroll area a draw builds: those near the screen, with one space in place of each run of the others, as
// tall as the layout made them. Herdr draws every element of the chat again at each frame (a caret that blinks, a key, a
// step of a scroll), so what a frame costs grows with the elements built and not with what is on screen: 61 short turns
// took the main thread about 32 ms a frame (Herdr 0.1.21), and 60 frames a second leave 16. The kit's own lists take no
// copy button and no row that folds. An area cannot be put back where it was when something over the screen changes height,
// so a space stands only for a height that is known and at rest. Pure: it imports no Herdr and no kit.

/** How long an item keeps one height before it is taken as at rest: longer than a fold opens and a long text is read. */
export const REST_MS = 500;

/** What is built on each side of the screen, in screens. */
const BUILT = 1.5;

/** A draw is due when less than this is left on a side, in screens. */
const LEFT = 1;

/** One child of the area: its id and what it is drawn from, told apart by identity. */
export type WindowItem = { readonly id: string; readonly of: unknown };

/** What a draw is built around: the area's end, an item it takes the area to, or where the area stands. */
export type Around = "end" | { readonly item: number } | { readonly offset: number };

/** What one draw of the area says beside its items. */
export type WindowDraw = {
  readonly around: Around;
  /** How tall the area is on screen; 0 before it has a size, and every item is then built. */
  readonly viewport: number;
  /** The space between two children of the area. */
  readonly gap: number;
  /** What the height of every item depends on: with another one, the items not built are built and measured again. */
  readonly stamp: string;
  /** The time, in milliseconds since the epoch. */
  readonly now: number;
  /** Whether the item at an index may change height with no change of what it is drawn from. */
  readonly moves: (index: number) => boolean;
};

/**
 * One child of the area as a draw builds it: an item, which takes at least `least` while what it holds is still to be laid
 * out, or the space that stands for a run of items.
 */
export type WindowPart =
  | { readonly kind: "item"; readonly index: number; readonly least: number | undefined }
  | { readonly kind: "space"; readonly id: string; readonly height: number };

/** The part of an area on screen: how far it scrolled and how tall that part is. */
type Standing = { readonly offset: number; readonly viewport: number };

/** What is kept of an item. */
type Held = {
  of: unknown;
  /** The height the layout gave it last; undefined until it did. */
  height: number | undefined;
  /** When it was built, changed or measured last. */
  since: number;
  /** The height it takes at least since it came back. */
  least: number | undefined;
  built: boolean;
  near: boolean;
};

type Stretch = { readonly from: number; readonly to: number };

const EVERYTHING: Stretch = { from: -Infinity, to: Infinity };

/** The window of one scroll area. A draw takes O(items) sums and builds the items near the screen alone. */
export class NearWindow {
  private held = new Map<string, Held>();
  private parts: readonly WindowPart[] = [];
  private stamp: string | undefined;
  /** What the last draw built around, from the top of the first item; everything while it left no item out. */
  private built = EVERYTHING;
  private total = 0;
  /** When an item the last draw built will be at rest, for the next draw to leave it out or to free its height. */
  private restsAt: number | undefined;

  /**
   * The children a draw builds.
   *
   * @param {readonly WindowItem[]} items - Every child of the area, in order, each with an id of its own.
   * @param {WindowDraw} draw - Where the area is to be, and what its items depend on.
   * @returns {readonly WindowPart[]} The items to build and the spaces between them. An item far from the screen is left
   *   out only when its height is known and at rest.
   */
  draw(items: readonly WindowItem[], draw: WindowDraw): readonly WindowPart[] {
    const held = this.taken(items, draw);
    const tops = this.topsOf(held, draw.gap);
    const stretch = this.stretchAround(tops, draw);
    const parts: WindowPart[] = [];
    let run: { id: string; height: number } | undefined;
    const closeRun = (): void => {
      if (run !== undefined) parts.push({ kind: "space", ...run });
      run = undefined;
    };
    this.restsAt = undefined;
    held.forEach((item, index) => {
      const top = tops[index] ?? 0;
      const height = item.height ?? 0;
      item.near = top + height >= stretch.from && top <= stretch.to;
      if (!item.near && this.leaves(item, draw, index)) {
        item.built = false;
        run = {
          id: run?.id ?? `far-${items[index]?.id}`,
          height: run === undefined ? height : run.height + draw.gap + height,
        };
        return;
      }
      closeRun();
      this.build(item, draw.now);
      parts.push({ kind: "item", index, least: item.least });
    });
    closeRun();
    this.built = parts.some(({ kind }) => kind === "space") ? stretch : EVERYTHING;
    this.parts = parts;
    return parts;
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
    if (!item.near || item.height === undefined) this.restsAt ??= now + REST_MS;
    item.height = height;
    item.since = now;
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
    if (this.restsAt !== undefined && now >= this.restsAt) return true;
    const { from, to } = this.built;
    const over = from > 0 && offset - LEFT * viewport < from;
    return over || (to < this.total && offset + (1 + LEFT) * viewport > to);
  }

  /** What is kept of each item of this draw, in order; what is kept of an item that is gone is forgotten. */
  private taken(items: readonly WindowItem[], { stamp, now }: WindowDraw): readonly Held[] {
    const restamped = this.stamp !== stamp;
    this.stamp = stamp;
    const held = new Map<string, Held>();
    const taken = items.map(({ id, of }) => {
      const item = this.held.get(id) ?? {
        of,
        height: undefined,
        since: now,
        least: undefined,
        built: true,
        near: true,
      };
      if (restamped || item.of !== of) changed(item, of, now);
      held.set(id, item);
      return item;
    });
    this.held = held;
    return taken;
  }

  private topsOf(held: readonly Held[], gap: number): readonly number[] {
    let top = 0;
    const tops = held.map(({ height }) => {
      const at = top;
      top += (height ?? 0) + gap;
      return at;
    });
    this.total = Math.max(0, top - gap);
    return tops;
  }

  private stretchAround(tops: readonly number[], { around, viewport }: WindowDraw): Stretch {
    if (viewport <= 0) return EVERYTHING;
    const side = BUILT * viewport;
    if (around === "end") return { from: this.total - viewport - side, to: Infinity };
    const at = "item" in around ? (tops[around.item] ?? 0) : around.offset;
    return { from: at - side, to: at + viewport + side };
  }

  /** Whether an item far from the screen gives its place to a space. */
  private leaves(item: Held, { now, moves }: WindowDraw, index: number): boolean {
    if (item.height === undefined) return false;
    if (!item.built) return true;
    if (moves(index)) return false;
    if (now - item.since >= REST_MS) return true;
    this.rests(item);
    return false;
  }

  /** Marks an item as built by this draw. One that comes back takes the height it left with until it is at rest. */
  private build(item: Held, now: number): void {
    if (!item.built) {
      item.built = true;
      item.least = item.height;
      item.since = now;
    } else if (now - item.since >= REST_MS) item.least = undefined;
    if (item.least !== undefined) this.rests(item);
  }

  private rests({ since }: Held): void {
    this.restsAt = Math.min(this.restsAt ?? Infinity, since + REST_MS);
  }
}

/** An item drawn from something else: one that is built is at rest again later, and the height of another is not known. */
function changed(item: Held, of: unknown, now: number): void {
  item.of = of;
  item.since = now;
  item.least = undefined;
  if (item.built) return;
  item.height = undefined;
  item.built = true;
}
