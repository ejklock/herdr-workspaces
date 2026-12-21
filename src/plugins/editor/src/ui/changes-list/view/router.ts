// The class of the Changes mod's view: one role of the mod, chosen when the host starts the view. The mod is the list itself, or a
// confirmation dialog, or a row's popup menu; each is a delegate the view starts, draws and closes. The entry says which delegate a
// role is, because the entry is where the mod meets Herdr; this file is where it takes the host's view class, which an entry may not.
import { View } from "gpui-kit";
import type { AsyncContext, Context } from "gpui-kit";
import type { Delegate } from "@herdr-ade/view-program";

/**
 * The class of the mod's view.
 *
 * @param {(given: Record<string, unknown> | undefined) => Delegate} delegateFor - Makes the delegate of the role the props name.
 * @param {() => Record<string, unknown> | undefined} readProps - Reads the props Herdr holds for the view.
 * @returns {new (props?: Record<string, unknown>) => View} The class the mod entry default-exports.
 */
export function routerOf(
  delegateFor: (given: Record<string, unknown> | undefined) => Delegate,
  readProps: () => Record<string, unknown> | undefined,
): new (props?: Record<string, unknown>) => View {
  return class Router extends View {
    private role!: Delegate;

    override init(p: unknown, cx: AsyncContext): void {
      const given = readProps() ?? (p as Record<string, unknown> | undefined);
      this.role = delegateFor(given);
      this.role.init?.(given, cx);
    }

    override render(cx: Context) {
      return this.role.render(cx);
    }

    override close(cx: AsyncContext): void | Promise<void> {
      this.role.close?.(cx);
    }
  };
}
