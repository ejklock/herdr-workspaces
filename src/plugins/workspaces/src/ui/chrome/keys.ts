// The shared keys the window chrome reads and writes. Shared state is how the mod copies, and Herdr's own blocks, talk.

/** Lists the tab bar's Files and Changes buttons, which the sidebar's views replace; the header empties it. */
export const PANELS_KEY = "workspace.panels";

/** Holds the width the sidebar had before it became the rail, so widening it again goes back to that width. */
export const SIDEBAR_WIDTH_KEY = "sidebar.width";

/** Holds whether the sidebar is the rail; mods edited before the rail went by width still read it. */
export const SIDEBAR_COLLAPSED_KEY = "sidebar.collapsed";
