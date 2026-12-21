// The command that opens a workspace in its own Herdr window. Everything the adapter needs from Herdr's state travels in the
// command, so the adapter reads nothing: the program knew these values from its readings when it asked.

/** Opens the workspace `id` (none or null for Default) in a new Herdr window of its own. */
export type OpenWindowCommand = {
  readonly type: "openWindow";
  /** The workspace to open; none or null for Default. */
  readonly id: string | null | undefined;
  /** The user's home folder, which holds the folders of the windows. */
  readonly userHome: string;
  /** This window's own app home. */
  readonly appHome: string;
  /** The app home that holds the workspace store and the settings the new window mirrors. */
  readonly mainHome: string;
};
