// The sidebar's rail, shared by the sidebar's roles: finding a block in the layout, whether the sidebar is the narrow rail,
// and toggling it between the rail and the width it had. It reads the layout and the shared width from Herdr and asks
// Herdr to resize, so it lives with the adapters.

import { run, shared, setShared, window, layout } from "herdr";

/** A block of the layout as far as the sidebar reads it: its id, its children and its width in pixels. */
export type LayoutBlock = {
  readonly id?: string;
  readonly children?: readonly LayoutBlock[];
  readonly size?: { readonly px?: number };
};

/** Below this width in pixels the sidebar is the rail. */
const RAIL_BELOW_PX = 160;

/** The width the sidebar goes back to when none was kept. */
const DEFAULT_WIDTH_PX = 268;

/** The rail's width in pixels on macOS, where it leaves the traffic lights room. */
const MACOS_RAIL_PX = 76;

/** The rail's width in pixels everywhere else. */
const RAIL_PX = 44;

/**
 * Finds a block of the layout by its id, depth first.
 *
 * @param {LayoutBlock | undefined} node - The layout node to search from.
 * @param {string} id - The block id.
 * @returns {LayoutBlock | null} The block, or null when no block has that id.
 */
export function find(node: LayoutBlock | undefined, id: string): LayoutBlock | null {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

/** The sidebar block of the shown layout, when it has one. */
const sidebar = (): LayoutBlock | null => find(layout() as LayoutBlock | undefined, "sidebar");

/**
 * Whether the sidebar is the narrow rail. It goes by the sidebar's width, not a flag: dragging its edge narrows it too.
 *
 * @returns {boolean} True when the sidebar is narrower than 160 px.
 */
export const narrow = (): boolean => (sidebar()?.size?.px ?? Infinity) < RAIL_BELOW_PX;

/**
 * Turns the sidebar into the rail (on macOS wide enough for the traffic lights), or back to the width it had.
 *
 * @returns {void}
 */
export function toggleSidebar(): void {
  const width = sidebar()?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", {
    id: "sidebar",
    px: narrow()
      ? (shared("sidebar.width") ?? DEFAULT_WIDTH_PX)
      : window()?.platform === "macos"
        ? MACOS_RAIL_PX
        : RAIL_PX,
  });
}
