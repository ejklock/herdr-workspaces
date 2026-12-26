// The list of projects as a program for the shared view loop, and the adapter of its own command. What it reads from Herdr is
// handed in; nothing here calls Herdr.
import { reading, type Program } from "@herdr-ade/view-program";
import type { AsyncContext } from "gpui-kit";
import type { Project } from "#kernel/projects.ts";
import { fieldSource } from "#ui/field/index.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";
import { init, type ProjectsCommand, type ProjectsModel, type ProjectsMsg, type RevealRowCommand } from "./model.ts";
import { update } from "./update.ts";
import { view, type ProjectsHandles } from "./view.ts";

/** What the list is given: the values it reads from Herdr, and how the view's handles are made. */
export type ProjectsWorld = {
  readonly theme: () => Theme;
  /** The projects of the active workspace, as the sidebar orders them. */
  readonly projects: () => readonly Project[];
  /** Makes the field, the frame's focus handle and the rows' scroll, once, when the view starts. */
  readonly makeHandles: (cx: AsyncContext) => ProjectsHandles;
};

/** The program and the adapter of the command only it has; the role adds the host's own. */
export type ProjectsList = {
  readonly program: Program<ProjectsModel, ProjectsMsg, ProjectsCommand, ProjectsHandles>;
  readonly adapters: { readonly revealRow: (command: RevealRowCommand) => void };
};

/**
 * The list for one view: its program and the adapter of its own command, which share the view's handles. Make one for each view
 * that starts, so two popups never share a field.
 *
 * @param {ProjectsWorld} world - What the readings read, and the handle maker.
 * @returns {ProjectsList} The program to mount and the adapter to run its command.
 */
export function projectsList(world: ProjectsWorld): ProjectsList {
  let held: ProjectsHandles | undefined;
  return {
    program: {
      init,
      update,
      view,
      subscriptions: () => [
        reading("theme", world.theme, (theme): ProjectsMsg => ({ type: "themeRead", theme })),
        reading("projects", world.projects, (projects): ProjectsMsg => ({ type: "projectsRead", projects })),
        fieldSource("field", () => held?.field, {
          changed: (text): ProjectsMsg => ({ type: "typed", text }),
          submitted: (): ProjectsMsg => ({ type: "submitted" }),
          focused: (): ProjectsMsg => ({ type: "fieldFocusChanged" }),
        }),
      ],
      handles: (cx) => {
        held = world.makeHandles(cx);
        return held;
      },
    },
    adapters: { revealRow: ({ index }) => held?.scroll.scroll_to_item(index) },
  };
}
