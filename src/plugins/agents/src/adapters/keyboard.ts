// The keyboard's commands as the root program reaches the host: the keyboard given to what holds it, for an ask that a
// draw sent, while no press overtook it and no later draw found none waiting; and whether the sub-agent's view that was
// left had the keyboard. No adapter throws: an ask whose focus threw stays to be given by a later draw, and a read that
// threw answers nothing. It imports nothing from Herdr or the kit, so a node test runs it against a focus that is a fake.
import type { Adapters } from "@herdr-ade/view-program";
import type { KeyboardWatch } from "#chat-view/scroll.ts";
import type { KeyboardCommand, Msg } from "#ui/conversation/model.ts";

/** What the keyboard's commands need of the host. */
export type KeyboardDeps = {
  /** Gives the keyboard to what holds it in the frame drawn last. */
  readonly focusHolder: () => void;
  /**
   * Whether the keyboard is on the sub-agent's view in place of the pane. It is read after a draw that may have left the
   * view out; the kit does not say what it answers then, and a "no" leaves the keyboard where it is until a click.
   */
  readonly viewHasKeyboard: () => boolean;
  /** Which asks are still to be given, and that one was. */
  readonly watch: Pick<KeyboardWatch, "stands" | "made">;
  /** Where the line about a command that threw is written. */
  readonly report: (message: string) => void;
};

/**
 * The adapters of the keyboard's commands. An ask that is over, given already, overtaken by a press or followed by a
 * frame drawn with no ask waiting, is answered as applied and moves nothing. The view that was left is answered for only
 * when it had the keyboard. A command that throws answers nothing, and its line is written only when it is not the one
 * written last.
 *
 * @param {KeyboardDeps} deps - The focus, the read of the view's, the watch over the asks and where a failure is written.
 * @returns {Adapters<KeyboardCommand, Msg>} The adapter of each command.
 */
export function keyboardAdapters(deps: KeyboardDeps): Adapters<KeyboardCommand, Msg> {
  const { focusHolder, viewHasKeyboard, watch, report } = deps;
  let failure: string | undefined;
  const failed = (type: KeyboardCommand["type"], error: unknown): void => {
    const line = `The command "${type}" failed: ${String(error)}`;
    if (failure !== line) report(line);
    failure = line;
  };
  return {
    "keyboard.give": ({ type, seq }) => {
      if (watch.stands(seq)) {
        try {
          focusHolder();
        } catch (error) {
          failed(type, error);
          return undefined;
        }
        watch.made(seq);
      }
      return { type: "keyboard", msg: { type: "applied", seq } };
    },
    "keyboard.viewLeft": ({ type }) => {
      try {
        return viewHasKeyboard() ? { type: "keyboard", msg: { type: "viewHeld" } } : undefined;
      } catch (error) {
        failed(type, error);
        return undefined;
      }
    },
  };
}
