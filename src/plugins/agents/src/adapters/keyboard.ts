// The keyboard's commands as the root program reaches the host: the keyboard given to what holds it, for an ask that a
// draw sent, while no press overtook it, no later draw found none waiting and, for one tied to a pane, the focus is not
// away from that pane; and whether what stood in place of the pane and was left had the keyboard. No adapter throws: an ask whose
// focus threw or was refused for the focus being away stays to be given by a later draw, a focus that cannot be read
// counts as nowhere, and a read of the view that threw answers nothing. It imports nothing from Herdr or the kit, so a
// node test runs it against a focus that is a fake.
import type { Adapters } from "@herdr-ade/view-program";
import type { KeyboardWatch } from "#chat-view/scroll.ts";
import type { SettleField } from "#ui/composer/field.ts";
import type { KeyboardCommand, Msg } from "#ui/conversation/model.ts";
import type { HostFocus } from "#ui/own-pane/model.ts";
import { focusIsAway } from "#ui/own-pane/update.ts";

/** What the keyboard's commands need of the host. */
export type KeyboardDeps = {
  /** Gives the keyboard to what holds it in the frame drawn last. */
  readonly focusHolder: () => void;
  /**
   * Whether what stands in place of the pane has the keyboard or, once a draw left it out, had it until then. A
   * "no" leaves the keyboard where it is until a click.
   */
  readonly viewHadKeyboard: () => boolean;
  /** The host's focus now, the pane and the terminal; null or undefined while the host names none. */
  readonly hostFocus: () => HostFocus | null | undefined;
  /** Which asks are still to be given, and that one was. */
  readonly watch: Pick<KeyboardWatch, "stands" | "made">;
  /** Where the line about a command that threw is written. */
  readonly report: (message: string) => void;
};

/**
 * Whether the host's focus is away from the pane an ask is tied to. A focus that cannot be read counts as nowhere.
 *
 * @param {KeyboardDeps["hostFocus"]} read - Reads the focus now.
 * @param {string | undefined} tiedPane - The pane the ask is tied to; undefined for an ask tied to none, when nothing is
 *   read.
 * @param {(error: unknown) => void} failed - What is told of a read that threw.
 * @returns {boolean} True only when another pane is focused, or a terminal in no pane.
 */
function focusedElsewhere(
  read: KeyboardDeps["hostFocus"],
  tiedPane: string | undefined,
  failed: (error: unknown) => void,
): boolean {
  if (tiedPane === undefined) return false;
  try {
    return focusIsAway(tiedPane, read());
  } catch (error) {
    failed(error);
    return false;
  }
}

/**
 * Settles the keyboard a remake gave the composer's field before any draw attached it, right after the draw that does.
 * The field gets it again unless the focus left the chat's pane. A chat that knows no pane of its own cannot tell, so it
 * settles nothing and the field's own word still counts. It throws nothing.
 *
 * @param {SettleField} settle - What settles that field's keyboard.
 * @param {Pick<KeyboardDeps, "hostFocus" | "report">} deps - The host's focus, and where a failure is written.
 * @param {string | undefined} ownPane - The chat's own pane; undefined while it knows none.
 */
export function settleField(
  settle: SettleField,
  { hostFocus, report }: Pick<KeyboardDeps, "hostFocus" | "report">,
  ownPane: string | undefined,
): void {
  const failed = (error: unknown): void => report(`The keyboard was not given again: ${String(error)}`);
  if (ownPane === undefined) return;
  const here = !focusedElsewhere(hostFocus, ownPane, failed);
  try {
    settle(here);
  } catch (error) {
    failed(error);
  }
}

/**
 * The adapters of the keyboard's commands. An ask that is over, given already, overtaken by a press or followed by a
 * frame drawn with no ask waiting, is answered as applied and moves nothing. One tied to a pane while the focus is away
 * from it moves nothing and answers nothing, so it still waits: the person may have left with no draw to say so, or the
 * copy may hold another copy's pane, and the next look at the focus withdraws it or corrects the pane. The view that was
 * left is answered for only when it had the keyboard. A command that throws answers nothing, and its line is written only
 * when it is not the one written last; a focus that cannot be read is written the same way and refuses nothing.
 *
 * @param {KeyboardDeps} deps - The holder's focus, the reads of the view's and of the host's focus, the watch over the
 *   asks and where a failure is written.
 * @returns {Adapters<KeyboardCommand, Msg>} The adapter of each command.
 */
export function keyboardAdapters(deps: KeyboardDeps): Adapters<KeyboardCommand, Msg> {
  const { focusHolder, viewHadKeyboard, hostFocus, watch, report } = deps;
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
          if (focusedElsewhere(hostFocus, tiedPane, (error) => failed(type, error))) return undefined;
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
        return viewHadKeyboard() ? { type: "keyboard", msg: { type: "viewHeld" } } : undefined;
      } catch (error) {
        failed(type, error);
        return undefined;
      }
    },
  };
}
