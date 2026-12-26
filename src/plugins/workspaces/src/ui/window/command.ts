// The command that opens a workspace or a space in its own Herdr window. It carries what the program knew from its readings when
// it asked; the adapter reads by itself only what it hands on to the new window.

/** Opens the workspace `id` (none or null for Default), or one space of it, in a new Herdr window of its own. */
export type OpenWindowCommand = {
  readonly type: "openWindow";
  /** The workspace to open; none or null for Default. */
  readonly id: string | null | undefined;
  /** The space the window is for, in focus from the start; none for a window of the whole workspace. */
  readonly space?: string;
  /** The user's home folder, which holds the folders of the windows. */
  readonly userHome: string;
  /** This window's own app home. */
  readonly appHome: string;
  /** The app home that holds the workspace store and the settings the new window mirrors. */
  readonly mainHome: string;
};
