// What the pane's commands do against the machine and Herdr: read the file or its diff, colour its lines, scroll the list, read where
// the focus is, and run Herdr's commands. The host's calls are handed in, so nothing here imports Herdr or the kit: the entry
// gives `exec`, the file reads and the rest.
import type { Exec } from "@herdr-ade/kernel";
import { WRAP_KEY, loadView, type Loader, type View as DiffView, type ViewTarget } from "#changes/rows.ts";
import { cachedSyntaxLines, type SyntaxSpan } from "#changes/syntax.ts";
import {
  colourTexts,
  type DiffPaneCommand,
  type DiffPaneMsg,
  type LoadViewCommand,
  type Placement,
  type RunCommand,
  type Tokens,
} from "./model.ts";
import type { ScrollPort } from "./scroll.ts";

/** The calls of Herdr and of the machine the commands make. */
export type DiffPaneEffects = {
  /** Runs a program on this machine or another, as Herdr's `exec` does. */
  readonly exec: Exec;
  /** Reads a text file, as Herdr's `readTextFile` does; null for a file that is absent or too large. */
  readonly readTextFile: Loader["readTextFile"];
  /** The syntax colors of a text, one list of spans per line. */
  readonly highlight: (text: string, path: string) => SyntaxSpan[][];
  /** Where the focus is and which pane shows which file, as Herdr holds them now. */
  readonly readPlacement: () => Placement;
  /** Runs a Herdr command by name; throws when it fails. */
  readonly run: (name: string, args: Record<string, unknown>) => void;
  /** Writes a shared value. */
  readonly setShared: (key: string, value: unknown) => void;
};

/** The colours of an answer's rows when both sides were computed before, so the rows can show them at once. */
function cachedTokens(target: ViewTarget, view: DiffView): Tokens | undefined {
  if (view.kind !== "rows") return undefined;
  const text = colourTexts(target, view.rows);
  const old = cachedSyntaxLines(text.old, target.path);
  const fresh = cachedSyntaxLines(text.new, target.path);
  return old && fresh ? { old, new: fresh } : undefined;
}

/**
 * The adapters of the pane's commands, for one view: the repositories known to have a HEAD are kept across its loads, so the
 * check runs once for each, and the list is scrolled through the view's own port.
 *
 * @param {DiffPaneEffects} effects - The calls of Herdr and of the machine.
 * @param {() => ScrollPort | undefined} scroll - The list of this view, once the view made it.
 * @returns {object} The adapters of `loadView`, `colourLines`, `scrollTo`, `readPlacement`, `run` and `writeWrap`.
 */
export function diffPaneAdapters(effects: DiffPaneEffects, scroll: () => ScrollPort | undefined) {
  const heads = new Set<string>();
  return {
    /** Every failure of a load is a message the view shows, so a load always answers. */
    loadView: async (command: LoadViewCommand): Promise<DiffPaneMsg> => {
      const view = await loadView({ exec: effects.exec, readTextFile: effects.readTextFile, heads }, command.target);
      return { type: "loaded", generation: command.generation, view, cached: cachedTokens(command.target, view) };
    },
    colourLines: (command: Extract<DiffPaneCommand, { type: "colourLines" }>): DiffPaneMsg => ({
      type: "coloured",
      generation: command.generation,
      tokens: {
        old: effects.highlight(command.old, command.path),
        new: effects.highlight(command.new, command.path),
      },
    }),
    scrollTo: (command: Extract<DiffPaneCommand, { type: "scrollTo" }>): void => {
      scroll()?.scrollTo(command.row, "center");
    },
    readPlacement: (): DiffPaneMsg => ({ type: "placementRead", ...effects.readPlacement() }),
    run: (command: RunCommand): void => {
      effects.run(command.name, command.args);
    },
    /** Writes the choice for every pane to read, and answers with it so the model shows what the host now holds. */
    writeWrap: (command: Extract<DiffPaneCommand, { type: "writeWrap" }>): DiffPaneMsg => {
      effects.setShared(WRAP_KEY, command.wrap);
      return { type: "wrapRead", wrap: command.wrap };
    },
  };
}

/**
 * What the loop does with a command whose adapter threw or rejected: a failed run is the notice the view shows and a failed load
 * ends its loading. Any other failure goes on to the host as the failure of the command's task.
 *
 * @param {DiffPaneCommand} command - The command that failed.
 * @param {unknown} error - What the adapter threw or rejected with.
 * @returns {DiffPaneMsg} The message that carries the failure to `update`.
 * @throws {unknown} The adapter's own error, for a command whose failure no message shows.
 */
export function commandFailed(command: DiffPaneCommand, error: unknown): DiffPaneMsg {
  if (command.type === "run" || command.type === "loadView") return { type: "commandFailed", command, error };
  throw error;
}
