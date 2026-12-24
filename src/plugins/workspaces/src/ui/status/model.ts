// The status bar's model, its messages and its starting state. Pure: no Herdr, no kit.
import type { RunCommand } from "#ui/switcher/host-commands.ts";
import { UNREAD_THEME, type Theme } from "#ui/switcher/workspace-look.ts";
import type { StatusFacts } from "./facts.ts";

/** What the status bar draws from: the theme, the platform and the facts about the agents and the active space. */
export type StatusModel = {
  readonly theme: Theme;
  /** `window()?.platform`, which picks the shortcut's modifier; null when there is no window. */
  readonly platform: string | null;
  readonly facts: StatusFacts;
};

/** What happens to the status bar: a reading changed, or the shortcut was clicked. */
export type StatusMsg =
  | { readonly type: "themeRead"; readonly theme: Theme }
  | { readonly type: "platformRead"; readonly platform: string | null }
  | { readonly type: "factsRead"; readonly facts: StatusFacts }
  | { readonly type: "paletteOpened" };

/** What the status bar asks of Herdr. */
export type StatusCommand = RunCommand;

/**
 * The status bar before any reading.
 *
 * @returns {readonly [StatusModel, readonly StatusCommand[]]} The starting model and no commands.
 */
export function init(): readonly [StatusModel, readonly StatusCommand[]] {
  return [
    { theme: UNREAD_THEME, platform: null, facts: { project: null, machine: null, branch: null, total: 0, needs: 0 } },
    [],
  ];
}
