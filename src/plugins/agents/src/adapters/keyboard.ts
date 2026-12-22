// The keyboard's commands as the root program reaches the host: the keyboard given to what holds it, for an ask that a
// draw sent, while no press overtook it, no later draw found none waiting and, for one tied to a pane, no other pane has
// the focus; and whether the sub-agent's view that was left had the keyboard. No adapter throws: an ask whose focus threw
// or was refused for another pane's focus stays to be given by a later draw, a focused pane that cannot be read counts as
// none, and a read of the view that threw answers nothing. It imports nothing from Herdr or the kit, so a node test runs
// it against a focus that is a fake.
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
  /** The pane the host has focused now; undefined while none is. */
  readonly focusedPane: () => string | undefined;
  /** Which asks are still to be given, and that one was. */
  readonly watch: Pick<KeyboardWatch, "stands" | "made">;
  /** Where the line about a command that threw is written. */
  readonly report: (message: string) => void;
};

/**
 * Whether the host has another pane focused than the one an ask is tied to. A focus that cannot be read counts as none.
 *
 * @param {KeyboardDeps["focusedPane"]} read - Reads the pane focused now.
 * @param {string | undefined} tiedPane - The pane the ask is tied to; undefined for an ask tied to none, when nothing is
 *   read.
 * @param {(error: unknown) => void} failed - What is told of a read that threw.
 * @returns {boolean} True only when a pane is focused and it is not the one the ask is tied to.
 */
function focusedElsewhere(
  read: KeyboardDeps["focusedPane"],
  tiedPane: string | undefined,
  failed: (error: unknown) => void,
): boolean {
  if (tiedPane === undefined) return false;
  try {
    const focused = read();
    return focused !== undefined && focused !== tiedPane;
  } catch (error) {
    failed(error);
    return false;
  }
}

/**
 * The adapters of the keyboard's commands. An ask that is over, given already, overtaken by a press or followed by a
 * frame drawn with no ask waiting, is answered as applied and moves nothing. One tied to a pane while another pane has
 * the focus moves nothing and answers nothing, so it still waits: the person may have left with no draw to say so, or the
 * copy may hold another copy's pane, and the next look at the focus withdraws it or corrects the pane. The view that was
 * left is answered for only when it had the keyboard. A command that throws answers nothing, and its line is written only
 * when it is not the one written last; a focused pane that cannot be read is written the same way and refuses nothing.
 *
 * @param {KeyboardDeps} deps - The focus, the reads of the view's and of the focused pane, the watch over the asks and
 *   where a failure is written.
 * @returns {Adapters<KeyboardCommand, Msg>} The adapter of each command.
 */
export function keyboardAdapters(deps: KeyboardDeps): Adapters<KeyboardCommand, Msg> {
  const { focusHolder, viewHasKeyboard, focusedPane, watch, report } = deps;
  let failure: string | undefined;
  const failed = (type: KeyboardCommand["type"], error: unknown): void => {
    const line = `The command "${type}" failed: ${String(error)}`;
    if (failure !== line) report(line);
    failure = line;
  };
  return {
    "keyboard.give": ({ type, seq, tiedPane }) => {
      if (watch.stands(seq)) {
        try {
          if (focusedElsewhere(focusedPane, tiedPane, (error) => failed(type, error))) return undefined;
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
