// The project in focus: one switch per window, and the space the window shows. Pure: it imports no Herdr.
import { lastFileOf } from "@herdr-ade/kernel";
import type { Agent } from "#kernel/rows.ts";

/** The shared key of a window's focus switch: true while the window shows one project at a time, null otherwise. */
export const PROJECT_FOCUS_KEY = "workspaces.project-focus";

/**
 * The key command that turns the focus on for the shown space, or off, bound in keys.json as `workspaces.focus-space`. Never plain
 * "focus": Herdr sends that name to a copy the pane keys move onto.
 */
export const FOCUS_COMMAND = "focus-space";

/** The menu that lists the projects the focus can move to, by the `tab` its popup is opened with. */
export const PROJECTS_MENU = "projects";

/**
 * The space in focus. It is always the one the window shows, so the files, the changes and the tabs, which follow that
 * space, never disagree with it.
 *
 * @param {unknown} flag - What the shared state holds for the focus switch.
 * @param {readonly S[]} spaces - The spaces Herdr lists.
 * @returns {S | undefined} The shown space while the switch is on; undefined when it is off or no space is shown.
 */
export function focusedSpace<S extends { readonly active?: boolean }>(
  flag: unknown,
  spaces: readonly S[],
): S | undefined {
  return flag === true ? spaces.find((space) => space.active === true) : undefined;
}

/**
 * What brings back the file last open in a space: the pane it opened in while the space still holds it, else a tab of its own, named after the file.
 *
 * @param {{ readonly id: string, readonly tabs: readonly { readonly id: string }[] }} space - The space.
 * @param {unknown} lastFiles - What the shared state holds for the last files.
 * @param {readonly { readonly pane: string, readonly tab: string }[]} panes - The panes Herdr lists.
 * @returns {{ readonly name: string, readonly args: Record<string, unknown> } | undefined} Herdr's action; undefined when the space opened no file.
 */
export function lastFileAction(
  space: { readonly id: string; readonly tabs: readonly { readonly id: string }[] },
  lastFiles: unknown,
  panes: readonly { readonly pane: string; readonly tab: string }[],
): { readonly name: string; readonly args: Record<string, unknown> } | undefined {
  const file = lastFileOf(lastFiles, space.id);
  if (file === undefined) return undefined;
  const tab = panes.find((pane) => pane.pane === file.pane)?.tab;
  if (space.tabs.some((held) => held.id === tab)) return { name: "pane.focus", args: { pane: file.pane } };
  // Herdr names a tab with no name "Terminal", which a file is not.
  const name = file.path.split(/[\\/]/).pop();
  return { name: "tab.new", args: { name, space: space.id, mod: "editor", props: { path: file.path, on: file.on } } };
}

/** The agents of the projects out of focus that wait for the person. */
export type NeedsElsewhere = {
  readonly count: number;
  /** Where they are: the space's name when they share one, else how many spaces. */
  readonly place: string;
  /** The space and the pane of the first of them, where a click goes; no pane for an agent that has none. */
  readonly space: string;
  readonly pane: string | null;
};

/**
 * The agents of other spaces that need the person, for the notice a project in focus shows.
 *
 * @param {readonly Agent[]} agents - Every agent of the window, the ones parked behind a chat pane included.
 * @param {string} project - The id of the space in focus.
 * @returns {NeedsElsewhere | undefined} How many, where and which pane; undefined when none waits.
 */
export function needsElsewhere(agents: readonly Agent[], project: string): NeedsElsewhere | undefined {
  const waiting = agents.filter((agent) => agent.status === "blocked" && agent.space !== project);
  const [first] = waiting;
  if (first === undefined) return undefined;
  const spaces = new Set(waiting.map((agent) => agent.space)).size;
  return {
    count: waiting.length,
    place: spaces === 1 && first.space_name ? first.space_name : `${spaces} ${spaces === 1 ? "space" : "spaces"}`,
    space: first.space,
    pane: first.pane ?? null,
  };
}
