// A view of a mod starts a program from script code in two ways, and neither constructs a `View` subclass: Herdr's `View`
// constructor calls `init` itself when script code constructs a view, before the subclass's fields exist, so a delegate a view
// starts is a plain object, or a program copy the view holds.
import type { AsyncContext, Context } from "gpui-kit";
import { ViewLoop } from "#view-program/loop.ts";
import type { CmdBase, Drawn, MountOptions, Program } from "#view-program/program.ts";

/** One started program, as a view that delegates to it draws and ends it. */
export type ProgramCopy = {
  render(): Drawn;
  close(): void;
};

/**
 * What a view starts, draws and ends for the role it delegates to: a plain object, never a `View` subclass. The view that
 * delegates calls `init` once, as the host does for the view it creates.
 */
export type Delegate = {
  init?(props: Record<string, unknown> | undefined, cx: AsyncContext): void;
  render(cx: Context): Drawn;
  close?(cx: AsyncContext): void | Promise<void>;
};

/**
 * Starts a program as a plain copy: runs `options.started`, then makes the loop that starts its sources and runs its first
 * commands.
 *
 * @param {Program<Model, Msg, Command, Handles>} program - The program to run.
 * @param {MountOptions<Command, Msg>} options - The adapters that run its commands, what to do when one fails and, optionally, what to run with the root context first.
 * @param {Record<string, unknown> | undefined} props - What the host gave the view that starts the copy.
 * @param {AsyncContext} cx - The context the host gave that view's `init`.
 * @returns {ProgramCopy} The copy, drawn and closed by the view that started it.
 */
export function startProgram<Model, Msg, Command extends CmdBase, Handles>(
  program: Program<Model, Msg, Command, Handles>,
  options: MountOptions<Command, Msg>,
  props: Record<string, unknown> | undefined,
  cx: AsyncContext,
): ProgramCopy {
  options.started?.(cx);
  const loop = new ViewLoop(program, options, cx, props);
  return { render: () => loop.render(), close: () => loop.close() };
}

/**
 * The class of a delegate that runs one program: `init` starts it, `render` draws it and `close` ends it. It is not a `View`,
 * so a view can construct it and call its `init` once.
 *
 * @param {string} what - What the delegate is, as its sentence starts: "the spaces list".
 * @param {(props: Record<string, unknown> | undefined, cx: AsyncContext) => ProgramCopy} start - Starts the copy of the program.
 * @returns {new () => Delegate} The class a view constructs for one copy.
 */
export function programDelegate(
  what: string,
  start: (props: Record<string, unknown> | undefined, cx: AsyncContext) => ProgramCopy,
): new () => Delegate {
  return class implements Delegate {
    #copy: ProgramCopy | undefined;

    init(props: Record<string, unknown> | undefined, cx: AsyncContext): void {
      this.#copy = start(props, cx);
    }

    render(): Drawn {
      if (this.#copy === undefined) throw new Error(`${what} was drawn before the host started it`);
      return this.#copy.render();
    }

    close(): void {
      this.#copy?.close();
    }
  };
}
