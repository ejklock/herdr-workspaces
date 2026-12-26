// The blocks a conversation is made of that cost the most to draw: a tool's call, a change to a file, a shell fence. Each
// gets a small view of its own, so a draw of the chat only mounts them, and a block is drawn again only when it changed.
// Herdr stops a draw that takes about 50 ms and shows an error in its place, and each view has that time for itself: with
// every block drawn in the chat's own draw, 29 commands of a working sub-agent never finished one; mounted, 960 take it
// about 12 ms (Herdr 0.1.21). Pure: the view passes in how a small view is made and drawn again.

/** A small view that draws one block, as the chat mounts it. */
export type BlockHandle = { release(): boolean };

/** Draws a block, from what its view keeps for it between draws; from none when it is drawn in place. */
export type BlockDraw<E, P> = (parts?: P) => E;

/** What the slots ask of the host, from a task: Herdr refuses both while drawing. */
export type BlockHost<H extends BlockHandle, E, P = undefined> = {
  /** Makes the small view that draws what `read` gives from its parts; `read` gives undefined once the view is released. */
  readonly make: (read: BlockDraw<E | undefined, P>) => H;
  /** Has a small view drawn again. */
  readonly refresh: (view: H) => void;
};

/** How many views one `settle` makes: a task has the same short time as a draw, and 480 took it 27 ms. */
const MOST_AT_ONCE = 200;

/**
 * How many views the newest draw does not use are kept: those of the turns far from the screen, and those of the main
 * conversation while a sub-agent's shows, which come back with their heights, so its folded rows do not close and open again.
 */
const KEPT_UNUSED = 500;

/**
 * The small views of the blocks, by place. A draw asks for each block with `slot`, with a stamp of what the block is drawn
 * from. While `due` says so, a task after the draw calls `settle`, which makes, refreshes and releases views to match it.
 */
export class BlockSlots<H extends BlockHandle, E, P = undefined> {
  private readonly draws = new Map<string, BlockDraw<E, P>>();
  /** The views by when a draw last mounted them, the longest ago first. */
  private readonly made = new Map<string, { view: H; stamp: string }>();
  /** The places the newest draw asked for, each with its stamp. */
  private asked = new Map<string, string>();
  private look = "";
  /** Whether the newest draw left out a block that has no view yet. */
  private lacking = false;
  /** Whether the blocks asked for now are those of a later draw. */
  private isAhead = false;
  private areSettled = true;
  /** Whether a view could not be made: the blocks without one are then drawn in place. */
  private refused = false;

  /**
   * Starts a draw: the places asked for from now on replace those of the draw before.
   *
   * @param {string} look - A stamp of what every block is drawn from: the theme, the fonts, the look.
   */
  begin(look: string): void {
    this.look = look;
    const without = [...this.asked.keys()].filter((place) => !this.made.has(place));
    for (const place of without) this.draws.delete(place);
    this.areSettled = without.length === 0;
    this.asked = new Map();
    this.lacking = false;
  }

  /**
   * What a draw mounts for a block. A block that changed keeps its view, which `settle` has drawn again.
   *
   * @param {string} place - The block's place, unique in one draw. One asked for twice is drawn in place the second time, as
   *   a view may be mounted once per draw.
   * @param {string} stamp - What this block alone is drawn from: another stamp draws it again.
   * @param {BlockDraw<E, P>} draw - Draws the block.
   * @returns {H | E | undefined} The block's view; undefined until `settle` made it, right after this draw.
   */
  slot(place: string, stamp: string, draw: BlockDraw<E, P>): H | E | undefined {
    if (this.asked.has(place)) return draw();
    const held = this.made.get(place);
    if (held === undefined && this.refused) return draw();
    this.asked.set(place, `${this.look}|${stamp}`);
    this.draws.set(place, draw);
    if (held === undefined) {
      if (!this.isAhead) this.lacking = true;
      return undefined;
    }
    this.made.delete(place);
    this.made.set(place, held);
    return held.view;
  }

  /**
   * Asks for the blocks of something the next draw is to hold and this one does not: `settle` makes their views after this
   * draw, which lacks nothing for them.
   *
   * @param {() => void} draw - Draws it, for the places it asks for alone.
   */
  ahead(draw: () => void): void {
    this.isAhead = true;
    try {
      draw();
    } finally {
      this.isAhead = false;
    }
  }

  /**
   * Whether every block the draw before this one asked for has its view. A draw may come before the task that makes them:
   * what was asked ahead is then still to be waited for.
   */
  get settled(): boolean {
    return this.areSettled;
  }

  /** Whether the newest draw holds every block it asked for. */
  get whole(): boolean {
    return !this.lacking;
  }

  /**
   * Whether `settle` has something to do.
   *
   * @returns {boolean} True when a block of the newest draw has no view or one drawn from something else, or when too
   *   many views are unused.
   */
  due(): boolean {
    return (
      this.made.size - this.asked.size > KEPT_UNUSED ||
      [...this.asked].some(([place, stamp]) => this.made.get(place)?.stamp !== stamp)
    );
  }

  /**
   * Has the views of changed blocks drawn again and makes the missing ones, at most `MOST_AT_ONCE`: the draw that mounts
   * them finds the rest due. Of the views the newest draw did not ask for it releases those
   * drawn the longest ago past `KEPT_UNUSED`.
   *
   * @param {BlockHost<H, E, P>} host - Makes a view and has one drawn again.
   * @returns {boolean} Whether it made a view, which the chat is then to mount.
   * @throws {unknown} What the host threw. When it could not make a view, later draws draw the blocks without one in place.
   */
  settle(host: BlockHost<H, E, P>): boolean {
    this.releaseUnused(KEPT_UNUSED);
    let made = 0;
    for (const [place, stamp] of this.asked) {
      const held = this.made.get(place);
      if (held === undefined && made < MOST_AT_ONCE) {
        this.made.set(place, { view: this.makeAt(place, host), stamp });
        made += 1;
      } else if (held !== undefined && held.stamp !== stamp) {
        held.stamp = stamp;
        host.refresh(held.view);
      }
    }
    return made > 0;
  }

  /** Releases every view, as the chat closes. */
  clear(): void {
    this.asked = new Map();
    this.releaseUnused(0);
    this.draws.clear();
  }

  private makeAt(place: string, { make }: BlockHost<H, E, P>): H {
    try {
      return make((parts) => this.draws.get(place)?.(parts));
    } catch (error) {
      this.refused = true;
      throw error;
    }
  }

  /** Releases the views the newest draw did not ask for, the longest ago drawn first, until `kept` of them are left. */
  private releaseUnused(kept: number): void {
    const unused = [...this.made].filter(([place]) => !this.asked.has(place));
    for (const [place, { view }] of unused.slice(0, Math.max(0, unused.length - kept))) {
      // Forgotten before it is released, so a release that throws is not asked again by every draw.
      this.made.delete(place);
      this.draws.delete(place);
      view.release();
    }
  }
}
