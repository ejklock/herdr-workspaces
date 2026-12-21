// The sidebar's rail, shared by the sidebar's mods: finding a block in the layout, whether the sidebar is the narrow
// rail, and toggling it between the rail and the width it had.

import { run, shared, setShared, window, layout } from "herdr";

/**
 * Finds a block of the layout by its id, depth first.
 *
 * @param {object | undefined} node - The layout node to search from.
 * @param {string} id - The block id.
 * @returns {object | null} The block, or null when no block has that id.
 */
export function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

/**
 * Whether the sidebar is the narrow rail. It goes by the sidebar's width, not a flag: dragging its edge narrows it too.
 *
 * @returns {boolean} True when the sidebar is narrower than 160 px.
 */
export const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

/**
 * Turns the sidebar into the rail (on macOS wide enough for the traffic lights), or back to the width it had.
 *
 * @returns {void}
 */
export function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", {
    id: "sidebar",
    px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44,
  });
}
