// The project in focus: one switch per window, and the space the window shows. Pure: it imports no Herdr.

/** The shared key of a window's focus switch: true while the window shows one project at a time, null otherwise. */
export const PROJECT_FOCUS_KEY = "workspaces.project-focus";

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
