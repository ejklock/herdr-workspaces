// Reads from Herdr where the focus is, for the sidebar's views that follow it.
import { CHAT_FOLDERS_SHARED, CHAT_PANES_SHARED } from "@herdr-ade/kernel";
import { runHost } from "#adapters/host.ts";
import { focusedPlace, type FocusedPlace } from "#kernel/focused-place.ts";

/**
 * Where the focus is now, a chat pane read as the terminal it stands in for.
 *
 * @returns {FocusedPlace} The focus, its pane and the shown space.
 */
export const readFocusedPlace = (): FocusedPlace =>
  focusedPlace({
    focus: runHost({ verb: "focused" }),
    panes: runHost({ verb: "panes" }),
    spaces: runHost({ verb: "spaces" }),
    chatPanes: runHost({ verb: "shared", key: CHAT_PANES_SHARED }),
    chatFolders: runHost({ verb: "shared", key: CHAT_FOLDERS_SHARED }),
    terminals: () => runHost({ verb: "terminals" }),
  });
