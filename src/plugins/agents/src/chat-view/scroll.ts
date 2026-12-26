// What the chat keeps beside a scroll area's handle, outside the root program's model. For the main area: where the look
// before found it, so that a look during a scroll or a stream changes the model only when the model has to know, which of
// the scrolls the model asks a draw has made, and the key of the due period of the session's recheck that the look before
// found. A sub-agent's view keeps only which of its scrolls a draw has made. For the focus: the pane the look before found
// focused, and when the chat was clicked or first laid out since that look. For the keyboard: which of the asks the model
// numbers a draw has sent on their way, and which are over.
import type { PaneLook } from "#ui/own-pane/model.ts";
import type { AreaLook, AreaStanding, ScrollIntent } from "#ui/scroll/model.ts";

/** The part of a scroll handle a look reads. */
export type WatchedArea = {
  offset(): { y: number };
  viewport_size(): { height: number };
  content_size(): { height: number };
};

/**
 * Remembers the pane the last look found focused, so that the focus moving between other panes changes no model, and the
 * time of a click or a first layout until a look takes it.
 */
export class FocusWatch {
  private focused: string | undefined;
  private likelyAt: number | undefined;

  /**
   * @param {number} at - When the chat was clicked or first laid out, which makes the focused pane likely this copy's.
   */
  noteLikely(at: number): void {
    this.likelyAt = at;
  }

  /**
   * @param {string | undefined} focused - The pane focused now; undefined while none is.
   * @returns {Pick<PaneLook, "focused" | "before" | "likelyAt">} That pane, the one the look before found, and the time
   *   noted since that look, which no later look is given again.
   */
  look(focused: string | undefined): Pick<PaneLook, "focused" | "before" | "likelyAt"> {
    const taken = { focused, before: this.focused, likelyAt: this.likelyAt };
    this.focused = focused;
    this.likelyAt = undefined;
    return taken;
  }
}

/**
 * Which asks for the keyboard a draw has sent on their way and which are over, so that each gives it once. The asks are
 * numbered in the order they are made, so one that is over takes every earlier one with it.
 */
export class KeyboardWatch {
  private sent = 0;
  private over = 0;

  /**
   * @param {number | undefined} seq - The number of the ask the drawn model waits on; undefined when none waits, and
   *   then no ask already sent gives the keyboard any more.
   * @param {boolean} attached - Whether the draw attached what is to take the keyboard.
   * @returns {number | undefined} The number this draw is to send; undefined when none waits, when what is to take it is
   *   not drawn, which leaves it waiting, or when that ask is over.
   */
  due(seq: number | undefined, attached: boolean): number | undefined {
    if (seq === undefined) this.over = this.sent;
    if (seq === undefined || !attached || !this.stands(seq)) return undefined;
    this.sent = seq;
    return seq;
  }

  /** Whether the ask of the number is still to be given. */
  stands(seq: number): boolean {
    return seq > this.over;
  }

  /** The keyboard was given for the ask of the number. */
  made(seq: number): void {
    this.over = seq;
  }

  /** A press moved the keyboard to the own-words field: no ask already sent gives it after that. */
  pressed(): void {
    this.over = this.sent;
  }
}

/** A view within this many pixels of the end is at the end, as the handle's own rule says. */
const END_TOLERANCE = 1;

/**
 * @param {AreaStanding} area - Where an area stands.
 * @returns {boolean} Whether its part on screen reaches the end of its content.
 */
export const atEnd = ({ offset, viewport, content }: AreaStanding): boolean =>
  offset + viewport >= content - END_TOLERANCE;

/**
 * @param {WatchedArea} area - An area's handle.
 * @returns {AreaStanding} Where the area stands now.
 */
export const standingOf = (area: WatchedArea): AreaStanding => ({
  offset: area.offset().y,
  viewport: area.viewport_size().height,
  content: area.content_size().height,
});

/** Remembers the last sample of an area, for one state of the session, and the last scroll asked of it that was made. */
export class AreaWatch {
  private session: string | undefined;
  private before: AreaStanding | undefined;
  /** Whether that sample is of a conversation that opened since the last look, which is then no other session's. */
  private opened = false;
  private made: number | undefined;
  private dueKey: number | undefined;

  /**
   * @param {ScrollIntent | undefined} intent - The last scroll the model asks of a draw.
   * @returns {ScrollIntent["target"] | undefined} Where a draw is still to take the area; undefined when the model asks
   *   none or the one it asks was made.
   */
  asked(intent: ScrollIntent | undefined): ScrollIntent["target"] | undefined {
    return intent === undefined || intent.seq === this.made ? undefined : intent.target;
  }

  /**
   * @param {ScrollIntent | undefined} intent - The last scroll the model asks of a draw.
   * @returns {ScrollIntent["target"] | undefined} Where this draw is to take the area, which is then made; undefined when
   *   the model asks none or the one it asks was made.
   */
  due(intent: ScrollIntent | undefined): ScrollIntent["target"] | undefined {
    const target = this.asked(intent);
    this.made = intent?.seq ?? this.made;
    return target;
  }

  /**
   * @param {number | undefined} key - The key of the due period at this look; undefined while no recheck is due.
   * @returns {boolean} Whether the look before found this same period due: a period that follows another with no look
   *   between them was not found before.
   */
  dueBefore(key: number | undefined): boolean {
    const before = this.dueKey;
    this.dueKey = key;
    return key !== undefined && key === before;
  }

  /** Forgets where the look before found the area, so the next one compares it with nothing. */
  forget(): void {
    this.before = undefined;
  }

  /**
   * A draw finds the area. One at the end of its content is remembered as if a look had found it there: content that
   * shrinks takes the area up with its end, and where it grows again before the next look, that look would take the way
   * up for the person's. A message just sent does both as it lands, its "Sending…" row leaving 84 pixels less and its
   * group of calls unfolding 20 ms later (Herdr 0.1.21). One that opens goes down with all that comes over the screen,
   * so there each draw says how far the person took it from where it was.
   *
   * @param {WatchedArea} area - The area's handle.
   * @param {number} [scrolledUp] - How far an area that opens is up from its end; undefined for any other.
   */
  drawn(area: WatchedArea, scrolledUp?: number): void {
    const stands = standingOf(area);
    if (scrolledUp !== undefined) {
      this.before = { ...stands, offset: stands.offset + scrolledUp };
      this.opened = true;
    }
    if (this.before === undefined) return;
    if (stands.viewport > 0 && atEnd(stands)) this.before = stands;
  }

  /**
   * @param {string} session - The session's kind and epoch; another one starts with no sample before.
   * @param {WatchedArea | undefined} area - The main area's handle; undefined while the area is not the one drawn.
   * @returns {AreaLook} The area now and where the look before found it. An area that is not drawn, or has no size yet,
   *   leaves the sample remembered as it was.
   */
  look(session: string, area: WatchedArea | undefined): AreaLook {
    if (session !== this.session && !this.opened) this.before = undefined;
    this.session = session;
    this.opened = false;
    const { before } = this;
    if (area === undefined) return { offset: 0, viewport: 0, content: 0, before, tracked: false };
    const stands = standingOf(area);
    if (stands.viewport > 0) this.before = stands;
    return { ...stands, before, tracked: true };
  }
}
