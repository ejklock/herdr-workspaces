// The small view that draws one place's moving words (see `clock-slots.ts`): it looks at them four times a second and
// draws itself again only when they changed, so the chat around it is not drawn again. Its words take the style of the
// element the chat mounts it in.
import { View } from "gpui-kit";
import type { AsyncContext, Context, Entity, ViewClass } from "gpui-kit";
import type { ClockHandle } from "./clock-slots.ts";

/** How often a small view looks at its words, in milliseconds. */
const LOOK_MS = 250;

/** Each small view's words, by the name its props give; a view's props carry only that name. */
const wordsOf = new Map<string, () => string>();
let made = 0;

class ClockText extends View {
  private name = "";
  private shown = "";

  override init(props: Record<string, unknown> | undefined, cx: AsyncContext): void {
    this.name = String(props?.["name"] ?? "");
    // The timer belongs to this view (TaskOptions.owner defaults to the running view), so it ends when the view is released.
    cx.timer.every(LOOK_MS, (cx) => {
      if ((wordsOf.get(this.name)?.() ?? "") !== this.shown) cx.notify();
    });
  }

  render(_cx: Context): string {
    this.shown = wordsOf.get(this.name)?.() ?? "";
    return this.shown;
  }
}

/**
 * `cx.new` as Herdr's runtime has it (gpui-kit.d.ts, `Context.new`): the types write it as `new(...)` inside an interface,
 * which TypeScript reads as a construct signature, not as a method it can call.
 */
type ViewMaker = { "new"(Class: ViewClass, props?: Record<string, unknown>): Entity };

/** A small view mounted where moving words go, and the way to release it. */
export type ClockEntity = ClockHandle & { entity: Entity };

/**
 * Makes the small view of a place's moving words. Legal where Herdr allows making a view: in a timer, a task or `init`.
 *
 * @param {AsyncContext} cx - The chat's context.
 * @param {() => string} read - The words now.
 */
export function makeClockText(cx: AsyncContext, read: () => string): ClockEntity {
  made += 1;
  const name = `clock-${made}`;
  wordsOf.set(name, read);
  const entity = (cx as unknown as ViewMaker).new(ClockText, { name });
  return {
    entity,
    release: () => {
      wordsOf.delete(name);
      return entity.release();
    },
  };
}
