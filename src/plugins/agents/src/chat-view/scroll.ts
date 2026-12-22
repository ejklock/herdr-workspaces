// What the chat keeps beside its main scroll area's handle, outside the root program's model: where the look before found
// the area, so that a look during a scroll or a stream changes the model only when following or the button back changes,
// which of the scrolls the model asks a draw has made, and where the area stood when a follow last asked for a draw.
import type { AreaLook, AreaSample, ScrollIntent } from "#ui/scroll/model.ts";

/** The part of a scroll handle a look reads. */
export type WatchedArea = {
  offset(): { y: number };
  viewport_size(): { height: number };
  content_size(): { height: number };
};

/** An area's offset, the height of its part on screen and of its content, as one value to compare. */
const standing = (offset: number, viewport: number, content: number): string => `${offset} ${viewport} ${content}`;

/** Remembers the last sample of the main area, for one state of the session, and the last scroll and draw asked of it. */
export class AreaWatch {
  private session: string | undefined;
  private before: AreaSample | undefined;
  private made: number | undefined;
  private followedAt: string | undefined;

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
   * A follow is asked of the handle outside a draw, so it asks for one. An area that the draw leaves where it was, short
   * of its end, is followed again at each look, and must not be drawn each time.
   *
   * @param {WatchedArea} area - The main area's handle, just asked to show the newest row.
   * @returns {boolean} Whether to ask for a draw: not when one was asked for the area as it stands, until a look finds it
   *   standing elsewhere.
   */
  drawsFollow(area: WatchedArea): boolean {
    const stands = standing(area.offset().y, area.viewport_size().height, area.content_size().height);
    if (stands === this.followedAt) return false;
    this.followedAt = stands;
    return true;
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
    const sample = { offset: area.offset().y, viewport: area.viewport_size().height };
    if (sample.viewport > 0) this.before = sample;
    const content = area.content_size().height;
    if (standing(sample.offset, sample.viewport, content) !== this.followedAt) this.followedAt = undefined;
    return { ...sample, content, before, tracked: true };
  }
}
