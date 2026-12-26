// Puts a space in focus in the window: the one place the space menu, the space's card and the key command go through.
import { panes, shared, spaces } from "herdr";
import { LAST_FILES_SHARED } from "@herdr-ade/kernel";
import { runHost } from "#adapters/host.ts";
import { PROJECT_FOCUS_KEY, lastFileAction } from "#kernel/focus.ts";
import type { FocusSpaceCommand } from "#ui/switcher/host-commands.ts";

/**
 * Turns the window's switch on and shows the space. Coming from another space, or in a window opened for this one, the file
 * last open in it comes back; a space already shown keeps what the person is looking at, such as a chat. The file comes after
 * the space is shown, so a file the editor cannot open leaves the space in focus.
 *
 * @param {FocusSpaceCommand} command - The space, or none for the one the window shows; nothing happens when Herdr lists no such space.
 */
export function focusSpaceAdapter(command: FocusSpaceCommand): void {
  const space = spaces().find((one) => (command.space === undefined ? one.active : one.id === command.space));
  if (space === undefined) return;
  runHost({ verb: "setShared", key: PROJECT_FOCUS_KEY, value: true });
  runHost({ verb: "run", name: "space.select", args: { id: space.id } });
  if (space.active && command.newWindow !== true) return;
  const file = lastFileAction(space, shared(LAST_FILES_SHARED), panes());
  if (file !== undefined) runHost({ verb: "run", name: file.name, args: file.args });
}
