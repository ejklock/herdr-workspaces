// The keyboard's command as the root program reaches the host: the keyboard given to what holds it, for an ask that a draw
// sent, while no press overtook it and no later draw found none waiting. No adapter throws: an ask whose focus threw
// stays to be given by a later draw. It imports nothing from Herdr or the kit, so a node test runs it against a focus
// that is a fake.
import type { Adapters } from "@herdr-ade/view-program";
import type { KeyboardWatch } from "#chat-view/scroll.ts";
import type { KeyboardCommand, Msg } from "#ui/conversation/model.ts";

/** What the keyboard's command needs of the host. */
export type KeyboardDeps = {
  /** Gives the keyboard to what holds it in the frame drawn last. */
  readonly focusHolder: () => void;
  /** Which asks are still to be given, and that one was. */
  readonly watch: Pick<KeyboardWatch, "stands" | "made">;
  /** Where the line about a focus that threw is written. */
  readonly report: (message: string) => void;
};

/**
 * The adapter of the keyboard's command. An ask that is over, given already, overtaken by a press or followed by a
 * frame drawn with no ask waiting, is answered as applied and moves nothing. A focus that throws answers nothing, and its reason is written
 * only when it is not the one written last.
 *
 * @param {KeyboardDeps} deps - The focus, the watch over the asks and where a failure is written.
 * @returns {Adapters<KeyboardCommand, Msg>} The adapter of the command.
 */
export function keyboardAdapters({ focusHolder, watch, report }: KeyboardDeps): Adapters<KeyboardCommand, Msg> {
  let failure: string | undefined;
  return {
    "keyboard.give": ({ type, seq }) => {
      if (watch.stands(seq)) {
        try {
          focusHolder();
        } catch (error) {
          const reason = String(error);
          if (failure !== reason) report(`The command "${type}" failed: ${reason}`);
          failure = reason;
          return undefined;
        }
        watch.made(seq);
      }
      return { type: "keyboard", msg: { type: "applied", seq } };
    },
  };
}
