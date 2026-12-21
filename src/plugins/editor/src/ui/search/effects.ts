// What the panel's commands do against the machine and Herdr: run rg and read what it found, open a match in the diff pane, count
// and make a replace. The host's calls are handed in, so nothing here imports Herdr or the kit: the entry gives `exec`, the file
// reads and writes and the rest.
import { localMachines, machineToReach, type Exec, type ExecResult } from "@herdr-ade/kernel";
import { diffTarget, nextTargets, paneProps, renamedKey } from "#kernel/diff-pane.ts";
import { UNSAVED_KEY } from "#kernel/unsaved.ts";
import { EARLIER_TARGETS_KEY, TARGETS_KEY } from "#kernel/view-targets.ts";
import {
  replaceAllCounts,
  replaceFiles,
  replaceSummaryNote,
  unsavedPathsOf,
  type ReplacePorts,
} from "#search/replace-run.ts";
import { resolvePathsThroughExec } from "#search/resolve-paths.ts";
import { SearchRun, type SearchOutcome } from "#search/run.ts";
import type {
  OpenMatchCommand,
  PollSearchCommand,
  ReplaceCommand,
  ResolveCountsCommand,
  SearchCommand,
  SearchMsg,
  StartSearchCommand,
} from "./model.ts";
import type { FocusPort } from "./ports.ts";

type Heard = Extract<SearchMsg, { type: "searchHeard" }>;
type Opened = Extract<SearchMsg, { type: "matchOpened" }>;
type Counted = Extract<SearchMsg, { type: "countsResolved" }>;
type Replaced = Extract<SearchMsg, { type: "replaceFinished" }>;

/** The calls of Herdr and of the machine the commands make. */
export type SearchEffects = {
  /** Runs a program on this machine or another, as Herdr's `exec` does. */
  readonly exec: Exec;
  /** Reads a text file, as Herdr's `readTextFile` does; null for a file that is absent. */
  readonly readTextFile: ReplacePorts["readTextFile"];
  /** Writes a text file that must still hold what was read, as Herdr's `writeTextFile` does. */
  readonly writeTextFile: ReplacePorts["writeTextFile"];
  /** Runs Herdr's `hc` command line tool. */
  readonly hc: (args: string[]) => Promise<ExecResult>;
  /** Reads a shared value. */
  readonly readShared: (key: string) => unknown;
  /** Writes a shared value. */
  readonly setShared: (key: string, value: unknown) => void;
  /** Where the focus is now. */
  readonly readFocus: () => { space: string; tab: string; pane: string | null } | null;
  /** The open spaces and the ids of their tabs. */
  readonly readSpaces: () => readonly { id: string; tabs: readonly { id: string }[] }[];
  /** The open panes and which mod each shows. */
  readonly readPanes: () => readonly { pane: string; mod?: string; tab: string }[];
  /** Runs a Herdr command by name; throws when it fails. */
  readonly run: (name: string, args: Record<string, unknown>) => void;
};

/** The search that runs now: the run, the number that tells its answers apart, and whether a poll of it is out. */
type Running = { readonly generation: number; readonly run: SearchRun; polling: boolean };

/** The one search that runs for a view: starting another stops it, and an answer of one that was replaced or stopped is dropped. */
class Searches {
  private running: Running | undefined;
  private readonly exec: Exec;

  constructor(exec: Exec) {
    this.exec = exec;
  }

  /** Stops the search that runs and forgets it, so nothing it still says is kept. */
  halt(): Promise<void> {
    const stopped = this.running?.run;
    this.running = undefined;
    return stopped === undefined ? Promise.resolve() : stopped.stop();
  }

  /** What a search said, for the model: nothing when the search was replaced or stopped meanwhile. */
  private heard(search: Running, outcome: SearchOutcome): Heard | undefined {
    return this.running === search ? { type: "searchHeard", generation: search.generation, outcome } : undefined;
  }

  /** Stops the search before this one and starts this one, answering with what the machine says at once. */
  async start(command: StartSearchCommand): Promise<Heard | undefined> {
    void this.halt();
    const search: Running = {
      generation: command.generation,
      run: new SearchRun(this.exec, command.place, command.request),
      polling: false,
    };
    this.running = search;
    return this.heard(search, await search.run.start());
  }

  /** Reads what rg wrote since the last poll; a poll asked while one is out, or for a search that is gone, answers nothing. */
  async poll(command: PollSearchCommand): Promise<Heard | undefined> {
    const search = this.running;
    if (search === undefined || search.generation !== command.generation || search.polling) return undefined;
    search.polling = true;
    try {
      return this.heard(search, await search.run.poll());
    } finally {
      search.polling = false;
    }
  }
}

/** The machines that run on this computer, asked of `hc` once; a failed ask is not kept, so the next one asks again. */
class Machines {
  private local: ReadonlySet<string> | undefined;
  private readonly hc: SearchEffects["hc"];

  constructor(hc: SearchEffects["hc"]) {
    this.hc = hc;
  }

  async names(): Promise<ReadonlySet<string>> {
    if (this.local !== undefined) return this.local;
    try {
      const result = await this.hc(["machine", "ls", "--json"]);
      if (result.code === 0) {
        this.local = localMachines(result.stdout);
        return this.local;
      }
    } catch {
      // Transient hc failures stay uncached so the next replace can retry.
    }
    return new Set();
  }
}

/** Hands the match to the diff pane through the focused space's entry in the shared targets, then opens that pane when none shows. */
function openMatch(
  effects: SearchEffects,
  frame: () => FocusPort | undefined,
  command: OpenMatchCommand,
): Opened | undefined {
  const focus = effects.readFocus();
  if (!focus) return undefined;
  const spaces = effects.readSpaces();
  const targets = nextTargets(
    renamedKey(effects.readShared(TARGETS_KEY), effects.readShared(EARLIER_TARGETS_KEY)),
    focus.space,
    command.target,
    spaces.map((space) => space.id),
  );
  const entry = targets[focus.space]!;
  const tabs = spaces.find((space) => space.id === focus.space)?.tabs.map((tab) => tab.id) ?? [];
  const action = diffTarget({ panes: effects.readPanes(), focused: { tab: focus.tab, pane: focus.pane }, tabs });
  try {
    effects.setShared(TARGETS_KEY, targets);
    if (action?.kind === "focus") frame()?.focus();
    else if (action?.kind === "split")
      effects.run("pane.split", {
        direction: "right",
        pane: action.pane,
        mod: "editor-diff",
        props: paneProps(focus.space, entry),
      });
    else if (action?.kind === "tab")
      effects.run("tab.new", { mod: "editor-diff", props: paneProps(focus.space, entry) });
  } catch (error) {
    return { type: "matchOpened", failure: String(error) };
  }
  return { type: "matchOpened", failure: undefined };
}

/** Counts the occurrences and files a replace across all the results would write, resolving real paths where the files are on this computer. */
async function countFiles(effects: SearchEffects, machines: Machines, command: ResolveCountsCommand): Promise<Counted> {
  const resolvePaths =
    machineToReach(command.on, await machines.names()) === null
      ? (paths: readonly string[]) => resolvePathsThroughExec(effects.exec, paths)
      : undefined;
  const { occurrences, files, targets } = await replaceAllCounts({ resolvePaths }, command.targets);
  return { type: "countsResolved", id: command.id, counts: { occurrences, files }, targets };
}

/** Replaces the targets on disk, skipping the files an editor holds with unsaved changes. */
async function replaceOnDisk(effects: SearchEffects, machines: Machines, command: ReplaceCommand): Promise<Replaced> {
  const local = await machines.names();
  const unsaved = unsavedPathsOf(effects.readShared(UNSAVED_KEY), effects.readPanes(), command.place.on, local);
  const summary = await replaceFiles(
    {
      readTextFile: effects.readTextFile,
      writeTextFile: effects.writeTextFile,
      resolvePaths: (paths) => resolvePathsThroughExec(effects.exec, paths),
    },
    {
      files: command.targets,
      query: command.query,
      replace: command.replace,
      preserveCase: command.preserveCase,
      on: command.place.on,
      local,
      unsaved,
      targets: command.resolved,
    },
  );
  return { type: "replaceFinished", note: replaceSummaryNote(summary), done: summary.kind === "done" };
}

/**
 * The adapters of the panel's commands, for one view: the search that runs and the machines known to run on this computer are
 * kept between commands, and the keyboard goes to the view's own frame.
 *
 * @param {SearchEffects} effects - The calls of Herdr and of the machine.
 * @param {() => FocusPort | undefined} frame - The view's frame, once the view made it.
 * @returns {{ adapters: object; halt: () => Promise<void> }} The adapter of each command, by the command's type, and the function that stops the running search.
 */
export function searchAdapters(effects: SearchEffects, frame: () => FocusPort | undefined) {
  const searches = new Searches(effects.exec);
  const machines = new Machines(effects.hc);
  return {
    adapters: {
      startSearch: (command: StartSearchCommand) => searches.start(command),
      pollSearch: (command: PollSearchCommand) => searches.poll(command),
      stopSearch: () => searches.halt(),
      openMatch: (command: OpenMatchCommand) => openMatch(effects, frame, command),
      resolveCounts: (command: ResolveCountsCommand) => countFiles(effects, machines, command),
      replace: (command: ReplaceCommand) => replaceOnDisk(effects, machines, command),
    },
    halt: () => searches.halt(),
  };
}

/**
 * What the loop does with a command whose adapter threw or rejected: the update decides what each kind of command shows.
 *
 * @param {SearchCommand} command - The command that failed.
 * @param {unknown} error - What the adapter threw or rejected with.
 * @returns {SearchMsg} The message that carries the failure to `update`.
 */
export function commandFailed(command: SearchCommand, error: unknown): SearchMsg {
  return { type: "commandFailed", command, error };
}
