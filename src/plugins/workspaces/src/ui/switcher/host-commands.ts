// The commands the chrome and the switcher ask of Herdr, as plain data: `update` returns them and the adapters in
// `adapters/host-adapters.ts` run them after the screen is drawn.
import type { Store } from "#kernel/store.ts";

/** What an overlay (a popup or a dialog) is opened with. */
export type OverlayRequest = {
  readonly mod: string;
  readonly kind: "popup" | "dialog";
  readonly width: number;
  readonly height: number;
  readonly props: Record<string, unknown>;
};

/** Sets a shared value; every mod reads it again. */
export type SetSharedCommand = { readonly type: "setShared"; readonly key: string; readonly value: unknown };

/** Runs one of Herdr's named actions, such as `layout.select` or `app.settings`. */
export type RunCommand = { readonly type: "run"; readonly name: string; readonly args?: Record<string, unknown> };

/** Opens an overlay above the window. */
export type OpenOverlayCommand = { readonly type: "openOverlay"; readonly spec: OverlayRequest };

/** Closes an overlay by its id. */
export type CloseOverlayCommand = { readonly type: "closeOverlay"; readonly id: string };

/** Turns the sidebar into the rail, or back to the width it had. */
export type ToggleSidebarCommand = { readonly type: "toggleSidebar" };

/** Puts a space in focus, with the file last open in it when the window showed another one. */
export type FocusSpaceCommand = {
  readonly type: "focusSpace";
  /** The space's id; none for the one the window shows. */
  readonly space?: string;
  /** Set in a window opened for the space, which shows it already but not yet its file. */
  readonly newWindow?: boolean;
};

/**
 * Closes a popup's overlay and then does what was chosen in it: runs a Herdr action, opens another overlay or puts a space in
 * focus. It is one command because Herdr may end the view inside the close, which would drop a command that came after it in
 * the list.
 */
export type CloseThenCommand = {
  readonly type: "closeThen";
  /** The id of the overlay to close. */
  readonly id: string;
  /** What was chosen, done once the overlay is closed. */
  readonly action: RunCommand | OpenOverlayCommand | FocusSpaceCommand;
};

/** Reads the store file when the followed store holds no workspace yet, and answers with the store to make a space against. */
export type SettleStoreCommand = { readonly type: "settleStore"; readonly store: Store; readonly path: string };

/** Every command the chrome and the switcher have in common. */
export type HostCommand = SetSharedCommand | RunCommand | OpenOverlayCommand | CloseOverlayCommand;
