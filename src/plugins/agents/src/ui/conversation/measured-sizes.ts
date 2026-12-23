// The sizes the layout gave the chat's rows and its column, to the half pixel at zoom 1. They are kept here and not in the
// program's model: a message that changes the model owes a draw, and the loop runs no command while one is owed, so a pane's
// divider dragged at a new width each frame would hold a send, or a turn's entrance, until the drag ends (1 s of holding
// measured for an Enter pressed 1 s before that end). Pure: it imports no Herdr and no kit.
import { MEDIUM_COLUMN } from "#kernel/options.ts";

/** A size as laid out, to the half pixel at zoom 1. */
const atZoomOne = (size: number, zoom: number): number => Math.round((size / zoom) * 2) / 2;

/** The sizes of one copy of the chat. */
export class MeasuredSizes {
  /** The height of each folded row's content, by the row's id. */
  readonly heights = new Map<string, number>();
  private width: number = MEDIUM_COLUMN;

  /** The width the column of either conversation was measured at; the medium one until it is. */
  get column(): number {
    return this.width;
  }

  /**
   * Takes the height a row's content was laid out at.
   *
   * @param {string} id - The row's id.
   * @param {number} height - The height, in the window's pixels.
   * @param {number} zoom - The app's zoom.
   * @returns {boolean} Whether it is another height than the one held, which the next draw then needs.
   */
  tookHeight(id: string, height: number, zoom: number): boolean {
    const measured = atZoomOne(height, zoom);
    if (this.heights.get(id) === measured) return false;
    this.heights.set(id, measured);
    return true;
  }

  /**
   * Takes the width a turn was laid out at, which is the column's.
   *
   * @param {number} width - The width, in the window's pixels.
   * @param {number} zoom - The app's zoom.
   * @returns {boolean} Whether it is another width than the one held, which the next draw then needs.
   */
  tookColumn(width: number, zoom: number): boolean {
    const measured = atZoomOne(width, zoom);
    if (this.width === measured) return false;
    this.width = measured;
    return true;
  }
}
