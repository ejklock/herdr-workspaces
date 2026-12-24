// The sidebar while one project is in focus: what the header reads about it, and what the layout needs so its blocks match.
// Pure: no Herdr, no kit.
import { SPACES_VIEW, type SidebarViews } from "#kernel/window.ts";
import type { RunCommand } from "#ui/switcher/host-commands.ts";
import type { Rail } from "./rail.ts";

/** The project in focus, as the header draws it. */
export type FocusedProject = {
  readonly id: string;
  readonly name: string;
  /** The color stored for the space's badge; none when the person chose none. */
  readonly color: string | undefined;
};

/** What the header reads about the focus: the project, and the height of the two blocks that follow it. */
export type FocusFacts = {
  /** None while the window shows every space. */
  readonly project: FocusedProject | undefined;
  /** The height of `sidebar-header`; none when the layout gives none. */
  readonly headerPx: number | undefined;
  /** The height of `focus-agents`; none when the layout has no such block. */
  readonly agentsPx: number | undefined;
};

/** The header's height: one row, and two in focus, the project over the views. The first is the layout's own. */
const HEADER_PX = 64;
const FOCUS_HEADER_PX = 88;

/** How tall the agents and the terminals of the project open under its files, in pixels: about two cards and three rows. */
const FOCUS_AGENTS_PX = 300;

const resize = (id: string, px: number): RunCommand => ({ type: "run", name: "layout.resize", args: { id, px } });

/** Shows a view of the sidebar's stack. */
export const selectView = (child: string): RunCommand => ({
  type: "run",
  name: "layout.select",
  args: { stack: "sidebar-views", child },
});

/**
 * The views the header lists: all of them, or in focus every one but Spaces, which lists the other projects.
 *
 * @param {Rail} rail - The sidebar's views.
 * @param {boolean} inFocus - Whether a project is in focus.
 * @returns {SidebarViews} The views, in rail order.
 */
export function viewsOf(rail: Rail, inFocus: boolean): SidebarViews {
  if (!inFocus) return rail.views;
  const [first, ...rest] = rail.views.filter((view) => view.id !== SPACES_VIEW);
  return first === undefined ? rail.views : [first, ...rest];
}

/** The height the agents block should take; none when it is right. A person may have dragged it, so any height counts as open. */
function agentsHeight(px: number, inFocus: boolean): number | undefined {
  if (inFocus) return px === 0 ? FOCUS_AGENTS_PX : undefined;
  return px === 0 ? undefined : 0;
}

/**
 * What the layout still needs to match the focus. It is worked out from what the layout holds, not from the click, so a window
 * that starts in focus, or whose space closed, comes right by itself.
 *
 * @param {FocusFacts | undefined} focus - What the header read about the focus; none before the first reading.
 * @param {Rail} rail - The sidebar's views and the shown one.
 * @returns {readonly RunCommand[]} The commands; none when the layout matches.
 */
export function layoutFor(focus: FocusFacts | undefined, rail: Rail): readonly RunCommand[] {
  if (focus === undefined) return [];
  const inFocus = focus.project !== undefined;
  const headerPx = inFocus ? FOCUS_HEADER_PX : HEADER_PX;
  const agentsPx = focus.agentsPx === undefined ? undefined : agentsHeight(focus.agentsPx, inFocus);
  return [
    ...(inFocus && rail.shown === SPACES_VIEW ? [selectView(viewsOf(rail, true)[0].id)] : []),
    ...(focus.headerPx === undefined || focus.headerPx === headerPx ? [] : [resize("sidebar-header", headerPx)]),
    ...(agentsPx === undefined ? [] : [resize("focus-agents", agentsPx)]),
  ];
}
