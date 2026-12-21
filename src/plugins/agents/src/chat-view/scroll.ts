// What the chat does as its scroll area moves, decided from the area's own numbers so it can be tested as data: stay
// pinned to the newest row while it arrives, show the jump-to-latest button once the person scrolled up, and ask for
// earlier turns when the top is reached.

/** Where the scroll area is, in the pixels a script writes: how far it scrolled, the part on screen and the whole content. */
export type Sample = { offset: number; viewport: number; content: number };

/** What to do after a sample. */
export type Decision = {
  /** Whether the jump-to-latest button shows. */
  jump: boolean;
  /** The content grew under a pinned area: scroll to the bottom again. */
  scrollToBottom: boolean;
  /** The top was reached: ask for earlier turns. */
  askEarlier: boolean;
};

/** A view within this many pixels of the end is at the end, as the handle's own rule says. */
const END_TOLERANCE = 1;

/** A move up of less than this is the layout settling, not the person scrolling. */
const MOVE_TOLERANCE = 0.5;

/** The top is reached within this many pixels of it. */
const TOP_REACH = 8;

const NOTHING: Decision = { jump: false, scrollToBottom: false, askEarlier: false };

/** Follows one conversation's scroll area, sample by sample. */
export class ScrollFollow {
  /** Whether the area follows the newest row. */
  pinned = true;
  private lastOffset: number | undefined;
  private lastViewport: number | undefined;
  private sampled = false;

  /**
   * @param {Sample} sample - The area's position now.
   * @param {boolean} earlierAvailable - Whether earlier turns can be asked for now.
   * @returns {Decision} The button, a scroll to the bottom and an ask for earlier turns. An area with no size yet
   *   decides nothing. A move up unpins; reaching the end, or pressing the button, pins again; an area that grew
   *   while pinned is scrolled to the bottom; the first sample of a conversation never asks for earlier turns, for the
   *   area has not been scrolled to the end yet.
   */
  sample(sample: Sample, earlierAvailable: boolean): Decision {
    const { offset, viewport, content } = sample;
    if (viewport <= 0) return { ...NOTHING, jump: !this.pinned };
    const atEnd = offset + viewport >= content - END_TOLERANCE;
    if (atEnd) this.pinned = true;
    else if (this.lastOffset !== undefined && offset < this.lastOffset - MOVE_TOLERANCE && !this.grewTaller(viewport))
      this.pinned = false;
    const askEarlier = earlierAvailable && this.sampled && offset <= TOP_REACH;
    this.lastOffset = offset;
    this.lastViewport = viewport;
    this.sampled = true;
    return { jump: !this.pinned, scrollToBottom: this.pinned && !atEnd, askEarlier };
  }

  /** An area that grew taller (the input card shrank) is moved up by the layout, not by the person. */
  private grewTaller(viewport: number): boolean {
    return this.lastViewport !== undefined && viewport > this.lastViewport + MOVE_TOLERANCE;
  }

  /** The person pressed the jump-to-latest button: the area follows the newest row again. */
  jumped(): void {
    this.pinned = true;
  }

  /** Another conversation takes the area: it starts at its newest row. */
  reset(): void {
    this.pinned = true;
    this.lastOffset = undefined;
    this.lastViewport = undefined;
    this.sampled = false;
  }
}
