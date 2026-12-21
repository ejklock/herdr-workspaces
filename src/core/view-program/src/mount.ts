import type { AsyncContext, View } from "gpui-kit";
import { startProgram, type ProgramCopy } from "#view-program/program-copy.ts";
import type { CmdBase, Drawn, MountOptions, Program, ViewBase } from "#view-program/program.ts";

/** The view class `mount` makes: its `init`, `render` and `close` are the loop's. */
export type MountedView = new (props?: Record<string, unknown>) => View & Required<Pick<View, "init" | "close">>;

/** The program of one copy, and what the loop needs to run it. */
export type Started<Model, Msg, Command extends CmdBase, Handles> = {
  readonly program: Program<Model, Msg, Command, Handles>;
  readonly options: MountOptions<Command, Msg>;
};

/**
 * The copy each view holds. A view keeps it here and not in a field: Herdr's `View` constructor runs `init` when script code
 * constructs the view, before a subclass's fields exist, and a field initializer would overwrite what that `init` set.
 */
const copies = new WeakMap<object, ProgramCopy>();

/** The copy a view started, or the error of a view drawn before its host started it. */
function copyOf(view: object): ProgramCopy {
  const copy = copies.get(view);
  if (copy === undefined) throw new Error("the view was drawn before the host started it");
  return copy;
}

/**
 * The view class for a mod whose program keeps state of its own (a scroll handle, a repository cache): `start` is called when
 * each copy starts, so two copies never share what one of them holds.
 *
 * @param {ViewBase} Base - The host's `View` class, taken from `gpui-kit` by the mod's view file.
 * @param {() => Started<Model, Msg, Command, Handles>} start - Makes the program and the options of one copy.
 * @returns {MountedView} The class for the mod entry to default-export.
 */
export function mountEachCopy<Model, Msg, Command extends CmdBase, Handles>(
  Base: ViewBase,
  start: () => Started<Model, Msg, Command, Handles>,
): MountedView {
  return class extends Base {
    override init(props: Record<string, unknown> | undefined, cx: AsyncContext): void {
      const { program, options } = start();
      copies.set(this, startProgram(program, options, props, cx));
    }

    render(): Drawn {
      return copyOf(this).render();
    }

    override close(): void {
      copies.get(this)?.close();
    }
  };
}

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
    override init(props: Record<string, unknown> | undefined, cx: AsyncContext): void {
      copies.set(this, startProgram(program, options, props, cx));
    }

    render(): Drawn {
      return copyOf(this).render();
    }

    override close(): void {
      copies.get(this)?.close();
    }
  };
}
