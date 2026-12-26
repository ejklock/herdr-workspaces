// What a pane's header says of what its pane runs, a chat's agent included. Pure: it imports nothing of Herdr or the kit.
import type { Status } from "#chat-view/state.ts";
import type { ChatTerminal } from "#chat/chat-terminals.ts";
import type { ProgramIcon } from "#ui/program-icon.ts";

/** A pane as Herdr lists it, as far as its header reads it. */
export type HeaderPane = {
  readonly name: string | null;
  readonly title: string;
  readonly status: Status | null;
  readonly program?: {
    readonly name: string;
    readonly agent: boolean;
    readonly shell: boolean;
    readonly icon: string | null;
    readonly tint: boolean;
  } | null;
};

/** What a header says of what its pane runs. */
export type Shown = {
  readonly name: string;
  readonly icon: ProgramIcon | undefined;
  readonly status: Status | null;
};

/**
 * Names what a chat pane stands for: the name someone gave the pane, else the agent's.
 *
 * @param {HeaderPane} pane - The chat pane.
 * @param {ChatTerminal} chat - The terminal behind it.
 * @returns {Shown} The name, the icon and the status the header shows.
 */
export function chatShown(pane: HeaderPane, { program, title, status }: ChatTerminal): Shown {
  return { name: pane.name || program?.name || title || pane.title, icon: program?.icon, status: status ?? null };
}

/**
 * Names what a pane runs: the name someone gave the pane, else the agent's or the shell's program name, else the terminal's
 * title, else the program's name, else "shell".
 *
 * @param {HeaderPane} pane - The pane.
 * @returns {Shown} The name, the icon and the status the header shows.
 */
export function paneShown({ name, title, status, program }: HeaderPane): Shown {
  const named = (program?.agent || program?.shell) && program.name;
  return {
    name: name || named || title || program?.name || "shell",
    icon: program?.icon ? { path: program.icon, tint: program.tint } : undefined,
    status,
  };
}
