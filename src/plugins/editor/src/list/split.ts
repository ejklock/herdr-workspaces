/** The shared key holding the height in pixels of the lower panel under the divider. */
export const SPLIT_KEY = "editor-changes.split";

const DEFAULT_SIZE = 260,
  MIN_LOWER = 100,
  MIN_UPPER = 160;

/**
 * The lower panel's height: the stored value clamped between 100 px and the view height minus 160 px.
 *
 * A stored value that is not a finite non-negative number gives 260 px; an unknown view height (0 or
 * undefined) sets no upper bound; a view too short for both bounds keeps the 100 px minimum.
 *
 * @param stored - What the shared key returned, untyped.
 * @param viewHeight - The Changes view's height in pixels, when known.
 * @returns The height in pixels to give the lower panel.
 */
export function lowerPanelSize(stored: unknown, viewHeight: number | undefined): number {
  if (typeof stored !== "number" || !Number.isFinite(stored) || stored < 0) return DEFAULT_SIZE;
  const ceiling = viewHeight !== undefined && viewHeight > 0 ? Math.max(MIN_LOWER, viewHeight - MIN_UPPER) : Infinity;
  return Math.min(Math.max(stored, MIN_LOWER), ceiling);
}
