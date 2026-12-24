// Reads from Herdr whether a view of the editor is on screen, for the views that rest while nobody sees them.
import { runHost } from "#adapters/host.ts";
import { inView, type LayoutNode } from "#kernel/in-view.ts";

/**
 * Whether anybody can see a view now.
 *
 * @param {string} mod - The view's mod.
 * @returns {boolean} False while the window is hidden or minimized, or shows another view or tab in the view's place.
 */
export const readShown = (mod: string): boolean =>
  runHost({ verb: "window" })?.visible !== false &&
  inView(
    {
      layout: (runHost({ verb: "layout" }) ?? undefined) as LayoutNode | undefined,
      panes: runHost({ verb: "panes" }),
      tab: runHost({ verb: "focused" })?.tab,
    },
    mod,
  );
