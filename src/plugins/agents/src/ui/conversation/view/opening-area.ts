// A conversation's scroll area as it opens, a part of its rows at a time: each part changes how tall what is over the screen
// is, and what is on screen stays where it is.
//
// Herdr runs a scroll asked by a draw in the frame after it (0.1.21): the frame of the draw itself shows the area at its old
// offset, which is the top of a conversation just drawn, or the space over its rows once more of them came. An area with the
// kit's own scroll (`overflow_y_scroll`) keeps a scroll to a child it does not have, and runs it in the layout of the first
// frame that has it; one with a bar of its own (`overflow_y_scrollbar`) forgets it. So an area that opens is the first kind,
// and each draw of it asks for a child only the next one draws, which then stands where it should in its own first frame.
// The handle holds the offset, so the area takes its usual form, with the bar, where the last of those draws left it.
import { div, type Element } from "gpui-kit";
import { ScrollHandle, v_flex } from "gpui-base";
import { atEnd, standingOf } from "#chat-view/scroll.ts";
import type { AreaStanding } from "#ui/scroll/model.ts";
import { NearWindow, type Around } from "#ui/conversation/near-window.ts";

/** The child that marks the screen in the first draw with rows: after the box that holds them. */
const FIRST_MARK = 1;

/** What a draw puts in the area. */
export type AreaContent = {
  /** The area's id. */
  readonly id: string;
  /**
   * Whether the draw holds every block. The first draw of a conversation has no view for any of its blocks, which are made
   * right after it, and leaves the area empty: laid out without them, 120 commands took the main thread as long as the draw
   * that comes next with each in its place (Herdr 0.1.21).
   */
  readonly whole: boolean;
  /** The rows in a column, with the margins around them and the space under the last one. */
  readonly column: (rows: readonly Element[]) => Element;
  readonly rows: readonly Element[];
};

const underScreen = ({ offset, viewport, content }: AreaStanding): number => content - viewport - offset;

/** A conversation's scroll area: the kit's handle, what a draw of it builds, and where it stands while it opens. */
export class OpeningArea {
  readonly handle = ScrollHandle.new();
  readonly near = new NearWindow();
  /** Where the last draw found the area: how much of it was under the screen, and how tall the screen was. */
  private found = { under: 0, viewport: 0 };
  /** The child asked for that no draw has had yet; undefined while none is. */
  private asked: number | undefined;

  /** Whether the draw about to fill the area is one the area opens with, which stands where it should of itself. */
  get opens(): boolean {
    return this.asked !== undefined || this.near.unseen;
  }

  /** How far the person took the area up from its end while it opens; undefined for one that does not. */
  get scrolledUp(): number | undefined {
    return this.opens ? this.found.under : undefined;
  }

  /**
   * Where a draw builds the area. One that follows its newest row is at the end only once a draw took it there: after a
   * flick of the wheel up from the end it stands elsewhere, and the model says so at the chat's next look, up to 100 ms
   * later. One that opens is measured from its end, which is all that stays where it is.
   *
   * @param {boolean} takenToEnd - Whether the draw takes the area to its newest row.
   * @returns {Around} What the draw builds the area around.
   */
  around(takenToEnd: boolean): Around {
    const stands = standingOf(this.handle);
    const under = takenToEnd || atEnd(stands) || this.shrank(stands) ? 0 : underScreen(stands);
    this.found = { under, viewport: stands.viewport };
    if (this.near.unseen) return under === 0 ? "end" : { fromEnd: under };
    return takenToEnd ? "end" : { offset: stands.offset };
  }

  /**
   * The area as this draw has it.
   *
   * @param {AreaContent} content - What the draw built.
   * @returns {Element} The scroll area.
   */
  drawn({ id, whole, column, rows }: AreaContent): Element {
    const { near, handle, opens, asked: mark = FIRST_MARK } = this;
    const shown = near.laidOut || whole;
    if (!opens && !(near.opens && !shown))
      return column(shown ? rows : [])
        .id(id)
        .size_full()
        .overflow_y_scrollbar()
        .track_scroll(handle);
    this.asked = undefined;
    if (!shown) this.asks(mark);
    else if (near.unseen) this.asks(mark + 1);
    return v_flex()
      .id(id)
      .size_full()
      .overflow_y_scroll()
      .track_scroll(handle)
      .child(
        column(shown ? rows : [])
          .w_full()
          .flex_shrink_0(),
      )
      .children(shown ? this.marks(mark) : []);
  }

  /** Whether the area left its end because its screen is less tall than the draw before found it: the input card grew. */
  private shrank(stands: AreaStanding): boolean {
    const { under, viewport } = this.found;
    return under === 0 && atEnd({ ...stands, viewport });
  }

  private asks(child: number): void {
    this.asked = child;
    this.handle.scroll_to_item(child);
  }

  /**
   * The children after the box of the rows. The last one is as tall as the screen and over what is to be on it, so that
   * showing it takes the area right there, up or down; those before it only give it its index.
   */
  private marks(mark: number): Element[] {
    const { height } = this.handle.viewport_size();
    const over = height + this.found.under;
    const before = Array.from({ length: mark - FIRST_MARK }, () => div().absolute());
    return [...before, div().w_full().h(height).mt(-over).flex_shrink_0()];
  }
}
