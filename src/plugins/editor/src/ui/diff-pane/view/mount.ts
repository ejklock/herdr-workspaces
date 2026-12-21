// The view class of one mod, mounted anew for each copy the host starts. This is where the loop gets the host's own view class,
// so a mod entry, which may not import the kit, hands over only the program and its options.
import { View, type AsyncContext, type Context, type Element, type Entity } from "gpui-kit";
import { mount, type CmdBase, type MountedView, type MountOptions, type Program } from "@herdr-ade/view-program";

/** The program of one copy, and what the loop needs to run it. */
export type Started<Model, Msg, Command extends CmdBase, Handles> = {
  readonly program: Program<Model, Msg, Command, Handles>;
  readonly options: MountOptions<Command, Msg>;
};

/**
 * The view class for a mod whose program keeps state of its own (a scroll handle, a repository cache): `start` is called when
 * each copy starts, so two copies never share what one of them holds.
 *
 * @param {() => Started<Model, Msg, Command, Handles>} start - Makes the program and the options of one copy.
 * @returns {new () => View} The class for the mod entry to default-export.
 */
export function mountEachCopy<Model, Msg, Command extends CmdBase, Handles>(
  start: () => Started<Model, Msg, Command, Handles>,
): new () => View {
  return class extends View {
    #mounted: InstanceType<MountedView> | undefined;

    override init(props: Record<string, unknown> | undefined, cx: AsyncContext): void {
      const { program, options } = start();
      const Mounted = mount(View, program, options);
      this.#mounted = new Mounted();
      this.#mounted.init(props, cx);
    }

    render(cx: Context): Element | Entity | string {
      if (this.#mounted === undefined) throw new Error("the view was drawn before the host started it");
      return this.#mounted.render(cx);
    }

    override close(cx: AsyncContext): void {
      this.#mounted?.close(cx);
    }
  };
}
