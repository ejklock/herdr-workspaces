// Draws a list of the conversation as its window has it: each item near the screen, and a space in place of each run of the
// others. The conversation's turns, the rows of a turn, the rows a "Worked" row folds and the calls of a group are such
// lists, one inside the other.
import { div, type Element } from "gpui-kit";
import { v_flex } from "gpui-base";
import type { ImageReference } from "@herdr-ade/agent-port";
import type { ChatRow, FoldedRow } from "#chat-view/rows.ts";
import type { ListDraw, NearList, WindowPart } from "#ui/conversation/near-window.ts";

/** What the drawing of the lists asks of the view and tells it. */
export type NearEnv = {
  /** An item was laid out at another height than before, in the window's pixels. */
  readonly measured: (list: NearList, id: string, height: number) => void;
  /** Whether a row may take another height with what it is drawn from. */
  readonly moves: (row: ChatRow | FoldedRow) => boolean;
  /** Whether a picture is still to come, whose size is then unknown. */
  readonly loads: (picture: ImageReference) => boolean;
  /** Asks for the blocks of an item the next draw builds: what it draws is not shown. */
  readonly ahead: (draw: () => void) => void;
};

/** The items of a list inside a turn. */
export type InnerItems<Item> = Pick<ListDraw, "gap"> & {
  readonly items: readonly Item[];
  /** What stands over the first item in what holds the list. */
  readonly inset: number;
  /** What an item is drawn from, told apart by `===`. */
  readonly of: (item: Item) => unknown;
  readonly moves: (item: Item, near: NearEnv) => boolean;
  /** Whether an item has its last height at its first layout. */
  readonly atOnce: (item: Item) => boolean;
  /** Draws an item, with the list for items of its own. */
  readonly draw: (item: Item, within: NearList | undefined) => Element;
};

/** An item a window has a draw build. */
export type BuiltPart = Extract<WindowPart, { kind: "item" }>;

/**
 * Draws what a window has a draw build.
 *
 * @param {readonly WindowPart[]} parts - The items to build and the spaces between them.
 * @param {NearEnv["ahead"]} ahead - Asks for the blocks of an item the next draw builds.
 * @param {(part: BuiltPart) => Element | undefined} draw - Draws one item, which tells the window its height; undefined
 *   for an index past the items.
 * @returns {Element[]} One element per item built and per space.
 */
export const drawParts = (
  parts: readonly WindowPart[],
  ahead: NearEnv["ahead"],
  draw: (part: BuiltPart) => Element | undefined,
): Element[] =>
  parts.flatMap((part) => {
    if (part.kind === "space") return div().id(part.id).w_full().h(part.height).flex_shrink_0();
    if (part.kind === "item") return draw(part) ?? [];
    ahead(() => void draw({ ...part, kind: "item", least: undefined }));
    return [];
  });

/**
 * Draws the items of a list inside a turn that are near the screen, each in a box that tells its height.
 *
 * @param {NearEnv | undefined} near - What the lists ask of the view; undefined to draw every item.
 * @param {NearList | undefined} list - The list's window; undefined to draw every item.
 * @param {InnerItems<Item>} inner - The items and how they lie.
 * @returns {Element[]} The children of what holds the list.
 */
export function nearItems<Item extends { readonly id: string }>(
  near: NearEnv | undefined,
  list: NearList | undefined,
  { items, gap, inset, of, moves, atOnce, draw }: InnerItems<Item>,
): Element[] {
  if (near === undefined || list === undefined) return items.map((item) => draw(item, undefined));
  const parts = list.parts(
    items.map((item) => ({ id: item.id, of: of(item) })),
    {
      gap,
      moves: (index) => {
        const item = items[index];
        return item !== undefined && moves(item, near);
      },
      atOnce: (index) => {
        const item = items[index];
        return item !== undefined && atOnce(item);
      },
    },
    inset,
  );
  return drawParts(parts, near.ahead, ({ index, least, within }) => {
    const item = items[index];
    if (item === undefined) return undefined;
    const box = v_flex().id(`near-${item.id}`).w_full().flex_shrink_0();
    return (least === undefined ? box : box.min_h(least))
      .on_size_change(({ height }) => near.measured(list, item.id, height))
      .child(draw(item, within));
  });
}
