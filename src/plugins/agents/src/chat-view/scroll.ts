// What the chat keeps beside its main scroll area's handle, outside the root program's model: where the look before found
// the area, so that a look during a scroll or a stream changes the model only when the model has to know, which of the
// scrolls the model asks a draw has made, and whether the look before found the session's recheck due.
import type { AreaLook, AreaStanding, ScrollIntent } from "#ui/scroll/model.ts";

/** The part of a scroll handle a look reads. */
export type WatchedArea = {
  offset(): { y: number };
  viewport_size(): { height: number };
  content_size(): { height: number };
};

/** Remembers the last sample of the main area, for one state of the session, and the last scroll asked of it. */
export class AreaWatch {
  private session: string | undefined;
  private before: AreaStanding | undefined;
  private made: number | undefined;
  private recheckDue = false;

  /**
   * @param {ScrollIntent | undefined} intent - The last scroll the model asks of a draw.
   * @returns {ScrollIntent["target"] | undefined} Where this draw is to take the area; undefined when the model asks none
   *   or the one it asks was made.
   */
  due(intent: ScrollIntent | undefined): ScrollIntent["target"] | undefined {
    if (intent === undefined || intent.seq === this.made) return undefined;
    this.made = intent.seq;
    return intent.target;
  }

  /**
   * @param {boolean} due - Whether the session is due to be asked about its terminal at this look.
   * @returns {boolean} Whether the look before found it due.
   */
  dueBefore(due: boolean): boolean {
    const before = this.recheckDue;
    this.recheckDue = due;
    return before;
  }

  /**
   * @param {string} session - The session's kind and epoch; another one starts with no sample before.
   * @param {WatchedArea | undefined} area - The main area's handle; undefined while the area is not the one drawn.
   * @returns {AreaLook} The area now and where the look before found it. An area that is not drawn, or has no size yet,
   *   leaves the sample remembered as it was.
   */
  look(session: string, area: WatchedArea | undefined): AreaLook {
    if (session !== this.session) {
      this.session = session;
      this.before = undefined;
    }
    const { before } = this;
    if (area === undefined) return { offset: 0, viewport: 0, content: 0, before, tracked: false };
    const stands = {
      offset: area.offset().y,
      viewport: area.viewport_size().height,
      content: area.content_size().height,
    };
    if (stands.viewport > 0) this.before = stands;
    return { ...stands, before, tracked: true };
  }
}
