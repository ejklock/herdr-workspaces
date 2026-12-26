// The list of projects' model, its messages, its commands and its starting state. Pure: no Herdr, no kit.
import { foundProjects, type Project } from "#kernel/projects.ts";
import type { CloseOverlayCommand, CloseThenCommand } from "#ui/switcher/host-commands.ts";
import { UNREAD_THEME, type Theme } from "#ui/switcher/workspace-look.ts";

/** What the list knows: the projects, the order they keep, what was typed and which row the keyboard is on. */
export type ProjectsModel = {
  /** The id of this popup's overlay, which choosing and leaving close. */
  readonly overlay: string;
  readonly theme: Theme;
  readonly projects: readonly Project[];
  /** The ids in the order they are listed, which stays while the popup is open. */
  readonly order: readonly string[];
  /** What the field holds. */
  readonly query: string;
  /** The project the arrows moved to; none until an arrow is pressed for what the field holds. */
  readonly picked: string | undefined;
};

/** What happens to the list: a reading changed, the field was used, or the person chose or left. */
export type ProjectsMsg =
  | { readonly type: "themeRead"; readonly theme: Theme }
  | { readonly type: "projectsRead"; readonly projects: readonly Project[] }
  | { readonly type: "typed"; readonly text: string }
  /** The field gained or lost the keyboard, which the list draws no different. */
  | { readonly type: "fieldFocusChanged" }
  | { readonly type: "submitted" }
  | { readonly type: "arrowPressed"; readonly direction: "up" | "down" }
  | { readonly type: "projectChosen"; readonly id: string }
  | { readonly type: "left" };

/** Scrolls the list to a row. */
export type RevealRowCommand = { readonly type: "revealRow"; readonly index: number };

/** What the list asks of Herdr and of its own scroll area. */
export type ProjectsCommand = RevealRowCommand | CloseOverlayCommand | CloseThenCommand;

/**
 * The list before any reading.
 *
 * @param {unknown} props - The props of the overlay: `{ role: "projects", overlay }`.
 * @returns {readonly [ProjectsModel, readonly ProjectsCommand[]]} The starting model and no commands.
 */
export function init(props: unknown): readonly [ProjectsModel, readonly ProjectsCommand[]] {
  const overlay: unknown = typeof props === "object" && props !== null ? Reflect.get(props, "overlay") : undefined;
  return [
    {
      overlay: typeof overlay === "string" ? overlay : "",
      theme: UNREAD_THEME,
      projects: [],
      order: [],
      query: "",
      picked: undefined,
    },
    [],
  ];
}

/** The rows drawn, and the one Enter chooses. */
export type Rows = { readonly list: readonly Project[]; readonly at: number };

/**
 * The rows the list draws, and which one the keyboard is on: the one the arrows moved to, else the first that is not the
 * project shown, so opening the list and pressing Enter goes somewhere.
 *
 * @param {ProjectsModel} model - The list's model.
 * @returns {Rows} The rows, and the position of the one Enter chooses; -1 with no row.
 */
export function rowsOf(model: ProjectsModel): Rows {
  const list = foundProjects(model.projects, model.order, model.query);
  const picked = list.findIndex((project) => project.id === model.picked);
  if (picked >= 0 || list.length === 0) return { list, at: picked };
  return {
    list,
    at: Math.max(
      0,
      list.findIndex((project) => !project.shown),
    ),
  };
}
