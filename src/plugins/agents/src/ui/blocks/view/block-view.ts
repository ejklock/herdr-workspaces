// The small view that draws one block of a conversation (see `../slots.ts`): it draws what the chat's newest draw gave for
// the block, and again only when it is asked to.
import { View, div } from "gpui-kit";
import type { AsyncContext, Context, Element, Entity, ViewClass } from "gpui-kit";
import type { BlockHandle } from "#ui/blocks/slots.ts";

type Draw = () => Element | undefined;

/** What each small view draws, by the name its props give; a view's props carry only that name. */
const drawsOf = new Map<string, Draw>();
let made = 0;

class Block extends View {
  private name = "";

  override init(props: Record<string, unknown> | undefined): void {
    this.name = String(props?.["name"] ?? "");
  }

  render(_cx: Context): Element {
    return drawsOf.get(this.name)?.() ?? div();
  }
}

/** `cx.new` as Herdr's runtime has it, which the types write as a construct signature (see `#ui/clocks/view/clock-text.ts`). */
type ViewMaker = { "new"(Class: ViewClass, props?: Record<string, unknown>): Entity };

/** A small view mounted where a block goes, and the way to release it. */
export type BlockEntity = BlockHandle & { entity: Entity };

/**
 * Makes the small view of a block. Legal where Herdr allows making a view: in a timer, a task or `init`.
 *
 * @param {AsyncContext} cx - The chat's context.
 * @param {() => Element | undefined} draw - Draws the block; undefined once the chat draws it no more.
 * @returns {BlockEntity} The view.
 */
export function makeBlock(cx: AsyncContext, draw: Draw): BlockEntity {
  made += 1;
  const name = `block-${made}`;
  drawsOf.set(name, draw);
  const entity = (cx as unknown as ViewMaker).new(Block, { name });
  return {
    entity,
    release: () => {
      drawsOf.delete(name);
      return entity.release();
    },
  };
}
