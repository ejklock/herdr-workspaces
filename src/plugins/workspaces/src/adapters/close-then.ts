// Closes a popup and then does what was chosen in it, for the popups that end with one action.
import { hostAdapters } from "#adapters/host-adapters.ts";
import { focusSpaceAdapter } from "#adapters/project-focus.ts";
import type { CloseThenCommand } from "#ui/switcher/host-commands.ts";

/**
 * Closes the overlay and runs the action. Herdr may end the view inside the close, so the action follows it in the same call.
 *
 * @param {CloseThenCommand} command - The overlay and the action.
 */
export function closeThenAdapter({ id, action }: CloseThenCommand): void {
  hostAdapters.closeOverlay({ type: "closeOverlay", id });
  if (action.type === "run") hostAdapters.run(action);
  else if (action.type === "openOverlay") hostAdapters.openOverlay(action);
  else focusSpaceAdapter(action);
}
