// The words that move with the clock while the chat is drawn: the turn's time on the input card and each running
// sub-agent's time. Each place that writes such words gets a small view of its own that draws them again when they change,
// so the chat itself, with every turn's rows, is not drawn again each second only because a clock ticked. Pure: the view
// passes in how a small view is made, and this keeps which ones the last draw used.

/** A small view made for one place, as the chat mounts it; released once no draw uses its place. */
export type ClockHandle = { release(): boolean };

/**
 * Makes the small view of a place, which draws `read()` and draws it again when it changes.
 *
 * @param {string} key - The place, unique in one draw: "card-elapsed", "sub-agent-list-<call id>-stats".
 * @param {() => string} read - The place's words now; it reads what the newest draw gave for the place.
 */
export type ClockMaker<H extends ClockHandle> = (key: string, read: () => string) => H;

/**
 * The small views of the chat's moving words, by place. A draw asks for each place it writes moving words in with
 * `slot`. While `due` says those places are not the ones that have a view, a command calls `settle`, which releases the
 * views no longer asked for and makes those the draw asked for. Only `settle` makes a view, as Herdr allows that from a
 * task and not while drawing.
 */
export class ClockSlots<H extends ClockHandle> {
  private readonly reads = new Map<string, () => string>();
  private readonly made = new Map<string, H>();
  /** The places the newest draw asked for. */
  private asked = new Set<string>();
  /** The places the draw going on now asked for; undefined between draws. */
  private drawing: Set<string> | undefined;

  /** Starts a draw: the places asked for from now on replace those of the draw before. */
  begin(): void {
    this.drawing = new Set();
  }

  /** Ends a draw: its places are what `settle` keeps. */
  end(): void {
    if (this.drawing !== undefined) this.asked = this.drawing;
    this.drawing = undefined;
  }

  /**
   * What a draw mounts for a place's moving words: its small view once one is made, else the words now. A place asked for
   * a second time in one draw gets the words, as one view may be mounted once per draw.
   *
   * @param {string} key - The place.
   * @param {() => string} read - The place's words now, read again by its view each time it looks.
   * @returns {H | string} The place's view, or its words while it has none.
   */
  slot(key: string, read: () => string): H | string {
    const drawing = this.drawing ?? this.asked;
    if (drawing.has(key)) return read();
    drawing.add(key);
    this.reads.set(key, read);
    return this.made.get(key) ?? read();
  }

  /**
   * Whether `settle` has something to do.
   *
   * @returns {boolean} True when the places the newest draw asked for are not the ones that have a view.
   */
  due(): boolean {
    return this.made.size !== this.asked.size || [...this.asked].some((key) => !this.made.has(key));
  }

  /**
   * Releases the views of the places the newest draw did not ask for, and makes a view for each place it asked for that
   * has none. A view that cannot be made leaves its place due, with those made before it kept.
   *
   * @param {ClockMaker<H>} make - Makes a place's view.
   * @throws {unknown} What `make` threw.
   */
  settle(make: ClockMaker<H>): void {
    for (const [key, handle] of this.made) {
      if (this.asked.has(key)) continue;
      handle.release();
      this.made.delete(key);
      this.reads.delete(key);
    }
    for (const key of this.asked) {
      if (this.made.has(key)) continue;
      this.made.set(
        key,
        make(key, () => this.reads.get(key)?.() ?? ""),
      );
    }
  }

  /** Releases every view, as the chat closes. */
  clear(): void {
    this.made.forEach((handle) => handle.release());
    this.made.clear();
    this.reads.clear();
    this.asked = new Set();
  }
}
