// Whether anything in the chat's state waits for the next look at the app. Pure: it imports no Herdr and no kit.
import type { Model } from "#ui/conversation/model.ts";

/**
 * Whether a chat on screen has nothing under way that a look moves on: its pane is known and holds the keyboard it asked
 * for, no completion menu is open, no message sent waits to be shown, and the pill shows no mark, so no turn runs, no
 * request waits for the person and no Done is about to fade.
 *
 * @param {Model} model - The chat's state.
 * @returns {boolean} True when only a change of the app or a press gives a look something to do.
 */
export function settled({
  laidOut,
  onScreen,
  ownPane,
  keyboard,
  keyboardLanding,
  composer,
  scroll,
  pill,
}: Model): boolean {
  if (!laidOut || !onScreen) return false;
  if (ownPane.own === undefined || ownPane.arrived !== undefined) return false;
  if (keyboard.due !== undefined || keyboardLanding !== undefined) return false;
  if (composer.menu.shownKind !== undefined || scroll.pending.length > 0) return false;
  return pill.mark.kind === "hidden" || !pill.mark.visible;
}
