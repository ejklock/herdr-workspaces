// The sidebar's rail: whether the sidebar is narrow enough to be the rail, and the views the rail lists. Pure: it imports no Herdr.
import { shownSidebarView, sidebarViews, type SidebarViews } from "#kernel/window.ts";

/** The sidebar is the rail when it is narrower than this, in pixels: dragging its edge narrows it too. */
export const RAIL_BELOW_PX = 160;

/** The views of the rail and the one it treats as shown. */
export type Rail = { readonly views: SidebarViews; readonly shown: string };

/** What the chrome reads from the shown layout: the sidebar's width and its views. */
export type LayoutFacts = {
  /** The width of the `sidebar` block, when the layout gives one. */
  readonly sidebarPx: number | undefined;
  readonly rail: Rail;
};

/** The `sidebar-views` stack of the shown layout, as far as the rail reads it. */
export type ViewsStack = {
  readonly children?: readonly ({ readonly id?: string } | null | undefined)[];
  readonly active?: unknown;
};

/**
 * The rail's views for the sidebar's views stack: the shipped ones, Search when the stack has its block, and the one shown.
 *
 * @param {ViewsStack | undefined} stack - The `sidebar-views` node of the shown layout; none when the layout has no such block.
 * @returns {Rail} The views in rail order and the shown one; an id the layout no longer has leaves the first shown.
 */
export function railOf(stack: ViewsStack | undefined): Rail {
  const views = sidebarViews(stack);
  return { views, shown: shownSidebarView(stack?.active, views) };
}

/**
 * Whether the sidebar is the narrow rail.
 *
 * @param {number | undefined} sidebarPx - The sidebar's width; none when the layout gives none.
 * @returns {boolean} True when the sidebar is narrower than the rail's limit; a sidebar with no width is wide.
 */
export const isRail = (sidebarPx: number | undefined): boolean => (sidebarPx ?? Infinity) < RAIL_BELOW_PX;
