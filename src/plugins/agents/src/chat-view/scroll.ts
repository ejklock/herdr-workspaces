// What the chat keeps beside a scroll area's handle, outside the root program's model. For the main area: where the look
// before found it, so that a look during a scroll or a stream changes the model only when the model has to know, which of
// the scrolls the model asks a draw has made, and the key of the due period of the session's recheck that the look before
// found. A sub-agent's view keeps only which of its scrolls a draw has made.
import type { AreaLook, AreaStanding, ScrollIntent } from "#ui/scroll/model.ts";

/** The part of a scroll handle a look reads. */
export type WatchedArea = {
  offset(): { y: number };
  viewport_size(): { height: number };
  content_size(): { height: number };
};

/** Remembers the last sample of an area, for one state of the session, and the last scroll asked of it that was made. */
export class AreaWatch {
  private session: string | undefined;
  private before: AreaStanding | undefined;
  private made: number | undefined;
  private dueKey: number | undefined;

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
   * @param {number | undefined} key - The key of the due period at this look; undefined while no recheck is due.
   * @returns {boolean} Whether the look before found this same period due: a period that follows another with no look
   *   between them was not found before.
   */
  dueBefore(key: number | undefined): boolean {
    const before = this.dueKey;
    this.dueKey = key;
    return key !== undefined && key === before;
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
