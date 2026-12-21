import type { AsyncContext, View } from "gpui-kit";
import { ViewLoop } from "#view-program/loop.ts";
import type { CmdBase, Drawn, MountOptions, Program, ViewBase } from "#view-program/program.ts";

/** The view class `mount` makes: its `init`, `render` and `close` are the loop's. */
export type MountedView = new (props?: Record<string, unknown>) => View & Required<Pick<View, "init" | "close">>;

/**
 * Runs one program as a mod's root: the class it returns starts the loop in `init`, draws the program in `render` and
 * releases everything in `close`.
 *
 * @param {ViewBase} Base - The host's `View` class, taken from `gpui-kit` by the mod entry.
 * @param {Program<Model, Msg, Command, Handles>} program - The program to run.
 * @param {MountOptions<Command, Msg>} options - The adapters that run its commands, what to do when one fails and, optionally, what to run with the root context when the view starts.
 * @returns {MountedView} The class for the mod entry to default-export.
 */
export function mount<Model, Msg, Command extends CmdBase, Handles>(
  Base: ViewBase,
  program: Program<Model, Msg, Command, Handles>,
  options: MountOptions<Command, Msg>,
): MountedView {
  return class extends Base {
    #loop: ViewLoop<Model, Msg, Command, Handles> | null = null;

    override init(props: Record<string, unknown> | undefined, cx: AsyncContext): void {
      options.started?.(cx);
      this.#loop = new ViewLoop(program, options, cx, props);
    }

    render(): Drawn {
      if (this.#loop === null) throw new Error("the view was drawn before the host started it");
      return this.#loop.render();
    }

    override close(): void {
      this.#loop?.close();
    }
  };
}
