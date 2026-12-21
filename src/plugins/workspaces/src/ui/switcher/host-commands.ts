// The commands the chrome and the switcher ask of Herdr, as plain data: `update` returns them and the adapters in
// `host-adapters.ts` run them after the screen is drawn.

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

/** Every command the chrome and the switcher have in common. */
export type HostCommand = SetSharedCommand | RunCommand | OpenOverlayCommand | CloseOverlayCommand;
