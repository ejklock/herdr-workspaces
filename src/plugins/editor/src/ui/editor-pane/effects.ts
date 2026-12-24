// What the pane's commands do against the machine and Herdr: load and write the file, copy its image, hand it to a terminal, keep
// the shared claims and unsaved entries, draw diagrams and read their size, and reach the kit's objects through the ports. The
// host's calls are handed in, so nothing here imports Herdr or the kit.
import type { Exec, ExecResult } from "@herdr-ade/kernel";
import { LAST_FILES_SHARED, localMachines, machineToReach, withLastFile, withoutLastFile } from "@herdr-ade/kernel";
import { EditorDocument } from "#editor/document.ts";
import { createDiagramRenderer } from "#editor/mermaid.ts";
import { isImage, previewName } from "#editor/preview.ts";
import { fetchRemoteImage } from "#editor/remote-image.ts";
import { CLAIMS_KEY, type Claims } from "#editor/routing.ts";
import { svgSize } from "#editor/viewer.ts";
import { UNSAVED_KEY, nextUnsaved, type UnsavedEntry } from "#kernel/unsaved.ts";
import type { DiagramJob, DocFacts, EditorPaneCommand, EditorPaneMsg, LoadResult, Placement } from "./model.ts";
import type { PaneHandles } from "./ports.ts";

/** A window the pane asks Herdr to open. */
export type WindowRequest = {
  readonly mod: string;
  readonly kind: "window";
  readonly width: number;
  readonly height: number;
  readonly props: Record<string, unknown>;
};

/** The calls of Herdr and of the machine the commands make. */
export type EditorPaneEffects = {
  /** Runs a program on this machine or another, as Herdr's `exec` does. */
  readonly exec: Exec;
  /** Reads a text file, as Herdr's `readTextFile` does; null for a file that is absent or too large. */
  readonly readTextFile: (path: string, options?: { on?: string | null }) => Promise<string | null>;
  /** Writes a text file, as Herdr's `writeTextFile` does; rejects when the file no longer holds the expected text. */
  readonly writeTextFile: (path: string, text: string, expected: string | null) => Promise<null>;
  /** Writes bytes to a file on this computer. */
  readonly writeBinaryFile: (path: string, bytes: Uint8Array) => Promise<void>;
  /** The app's own folder, the only one the host draws images from. */
  readonly appHome: () => string;
  /** Runs the `hc` command line tool, as Herdr's `hc` does. */
  readonly hc: (args: string[]) => Promise<ExecResult>;
  /** Which panes show an editor, who claimed them and where the keyboard is, as Herdr holds them now. */
  readonly readPlacement: () => Placement;
  /** Reads a shared value. */
  readonly readShared: (key: string) => unknown;
  /** Writes a shared value. */
  readonly setShared: (key: string, value: unknown) => void;
  /** The ids of the panes that run the editor. */
  readonly editorPanes: () => string[];
  /** The id of the space a pane sits in; undefined for a pane no space lists. */
  readonly spaceOf: (pane: string) => string | undefined;
  /** Runs a Herdr command by name; throws when it fails. */
  readonly run: (name: string, args: Record<string, unknown>) => void;
  readonly openOverlay: (spec: WindowRequest) => void;
  readonly closeOverlay: (id: string) => void;
};

/** The share of the window a full screen diagram takes, on each side. */
const FULL_SCREEN_SHARE = 0.8;

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Publishes whether a pane's file has unsaved changes: the shared map without the panes that are no longer open, with the
 * pane's entry set or removed. It is written only when that differs from what is held.
 *
 * @param {EditorPaneEffects} effects - The calls of Herdr.
 * @param {string} pane - The pane.
 * @param {UnsavedEntry | undefined} entry - The unsaved file, or nothing to release the pane's entry.
 */
export function writeUnsaved(effects: EditorPaneEffects, pane: string, entry: UnsavedEntry | undefined): void {
  const next = nextUnsaved(effects.readShared(UNSAVED_KEY), pane, entry, effects.editorPanes());
  if (next !== undefined) effects.setShared(UNSAVED_KEY, next);
}

/** What the document holds, as the view shows it. */
function factsOf(doc: EditorDocument): DocFacts {
  return {
    status: doc.status,
    snapshot: doc.snapshot,
    conflict: doc.conflict,
    failure: doc.failure,
    notice: doc.notice,
    handOff: doc.canHandOff(),
    unlockable: doc.canUnlock(),
  };
}

type LoadCommand = Extract<EditorPaneCommand, { type: "loadFile" }>;

/**
 * Makes the open document editable, when it is the one of the load being shown and it can be unlocked.
 *
 * @param {EditorDocument | undefined} doc - The document of the newest load that finished, if any.
 * @param {number} latest - The number of the newest load that began.
 * @param {number} generation - The load the person pressed Edit in.
 * @returns {EditorPaneMsg | undefined} The document's facts once it is editable; nothing when no document, an older load or a file that cannot be unlocked.
 */
function unlockDocument(
  doc: EditorDocument | undefined,
  latest: number,
  generation: number,
): EditorPaneMsg | undefined {
  if (doc === undefined || latest !== generation || !doc.unlock()) return undefined;
  return { type: "unlocked", generation, facts: factsOf(doc) };
}

/**
 * Makes the pane's image visible to the host, which draws images only from the app's own folder: a local image is copied there
 * and another machine's image is read there and its bytes written there. It is copied under a name of its own, then renamed over
 * the final one, so another pane drawing the same image never reads a half-written file; the load's number and this copy's token
 * are in the name, so a Reload during a slow fetch never shares, or removes, the earlier load's staged file.
 *
 * @param {EditorPaneEffects} effects - The calls of the machine.
 * @param {LoadCommand} command - The image to show.
 * @param {string | null} machine - The machine that holds the file, or null when it is on this computer.
 * @returns {Promise<LoadResult>} The picture's name under the app home, or why there is none.
 */
async function showImage(
  effects: EditorPaneEffects,
  command: LoadCommand,
  machine: string | null,
): Promise<LoadResult> {
  const { path } = command;
  const home = effects.appHome();
  const name = previewName(path, machine);
  const copy = async (program: string, args: string[]): Promise<string | undefined> => {
    try {
      const done = await effects.exec(program, args);
      return done.code === 0
        ? undefined
        : `Could not copy the image: ${done.stderr.trim() || `${program} exited with ${done.code}`}`;
    } catch (error) {
      return `Could not copy the image: ${messageOf(error)}`;
    }
  };
  const staged = `${home}/${name}.${command.token}.${command.generation}.tmp`;
  const stage = (): Promise<string | undefined> =>
    machine === null
      ? copy("cp", ["--", path, staged])
      : fetchRemoteImage({ exec: effects.exec, writeFile: effects.writeBinaryFile }, { machine, path, target: staged });
  const failed =
    (await copy("mkdir", ["-p", "--", `${home}/editor-preview`])) ??
    (await stage()) ??
    (await copy("mv", ["-f", "--", staged, `${home}/${name}`]));
  // A copy that failed partway leaves no half-written file behind.
  if (failed !== undefined) await effects.exec("rm", ["-f", "--", staged]).catch(() => undefined);
  return failed === undefined ? { kind: "image", picture: name } : { kind: "imageFailed", notice: failed };
}

/** The machines that run on this computer, as the host lists them; none when it cannot list them. */
async function listLocalMachines(effects: EditorPaneEffects): Promise<ReadonlySet<string>> {
  try {
    const listing = await effects.hc(["machine", "ls", "--json"]);
    return listing.code === 0 ? localMachines(listing.stdout) : new Set<string>();
  } catch {
    return new Set<string>();
  }
}

/**
 * Opens the file in Fresh beside the pane and closes the pane; the message says why Fresh did not open. A pane that cannot be
 * closed leaves Fresh open and the pane in place, and still ends the hand-off so the next Fresh asks for it again.
 */
function openInFresh(
  effects: EditorPaneEffects,
  command: Extract<EditorPaneCommand, { type: "openInFresh" }>,
): EditorPaneMsg {
  const folder = command.path.slice(0, command.path.lastIndexOf("/")) || "/";
  try {
    effects.run("pane.focus", { pane: command.pane });
    effects.run("terminal.open", { argv: ["fresh", command.path], folder, place: "right" });
  } catch (error) {
    return { type: "freshFailed", message: messageOf(error) };
  }
  try {
    effects.run("pane.close", { pane: command.pane });
  } catch {
    // Fresh is open; a pane Herdr could not close stays on screen for the person to close, and shows no error.
  }
  return { type: "freshOpened" };
}

/** Writes the claim beside the claims of the panes that are still open, as they are held now, and the file as the last one its space opened. */
function writeClaim(effects: EditorPaneEffects, command: Extract<EditorPaneCommand, { type: "claimPane" }>): void {
  const claims = (effects.readShared(CLAIMS_KEY) ?? {}) as Claims;
  const open = new Set(effects.editorPanes());
  const live = Object.fromEntries(Object.entries(claims).filter(([pane]) => open.has(pane)));
  effects.setShared(CLAIMS_KEY, { ...live, [command.pane]: { token: command.token, path: command.path } });
  const space = effects.spaceOf(command.pane);
  if (space === undefined || command.path === "") return;
  const file = { path: command.path, on: command.on, pane: command.pane };
  effects.setShared(LAST_FILES_SHARED, withLastFile(effects.readShared(LAST_FILES_SHARED), space, file));
}

/** Forgets a file that did not open, so that putting its space in focus does not bring it back. */
function forgetFile(effects: EditorPaneEffects, file: Extract<EditorPaneCommand, { type: "forgetFile" }>): void {
  const kept = withoutLastFile(effects.readShared(LAST_FILES_SHARED), file);
  if (kept !== undefined) effects.setShared(LAST_FILES_SHARED, kept);
}

/** The picture's own size is read off the UI thread; a file that cannot be read leaves it unknown. */
async function readPictureSize(effects: EditorPaneEffects, path: string): Promise<EditorPaneMsg> {
  try {
    const text = await effects.readTextFile(`${effects.appHome()}/${path}`);
    return { type: "pictureSized", path, size: text === null ? undefined : svgSize(text) };
  } catch {
    return { type: "pictureSized", path, size: undefined };
  }
}

/** Draws one diagram with the local renderer; the result, whatever it is, is the message. */
async function drawDiagram(effects: EditorPaneEffects, job: DiagramJob): Promise<EditorPaneMsg> {
  const draw = createDiagramRenderer({
    appHome: effects.appHome(),
    exec: effects.exec,
    write: effects.writeTextFile,
  });
  return { type: "diagramDrawn", key: job.key, result: await draw(job.source, job.palette, job.fontFamily) };
}

/** Opens the full screen window for one diagram. */
function openDiagramWindow(
  effects: EditorPaneEffects,
  command: Extract<EditorPaneCommand, { type: "openWindow" }>,
): void {
  effects.openOverlay({
    mod: "editor",
    kind: "window",
    width: FULL_SCREEN_SHARE,
    height: FULL_SCREEN_SHARE,
    props: { role: "diagram", path: command.path, source: command.source, label: command.label },
  });
}

/**
 * The adapters of the pane's commands, for one view: the document of the open file and the machines that run on this computer are
 * kept across its loads, and the field, the focus targets and the window are reached through the view's own ports.
 *
 * @param {EditorPaneEffects} effects - The calls of Herdr and of the machine.
 * @param {() => PaneHandles} handles - The kit's objects of this view, once the view made them.
 * @returns {object} One adapter for each of the pane's commands.
 */
export function editorPaneAdapters(effects: EditorPaneEffects, handles: () => PaneHandles) {
  let doc: EditorDocument | undefined;
  let latest = 0;
  let local: ReadonlySet<string> | undefined;

  const machinesHere = async (): Promise<ReadonlySet<string>> => {
    local ??= await listLocalMachines(effects);
    return local;
  };

  return {
    loadFile: async (command: LoadCommand): Promise<EditorPaneMsg> => {
      latest = command.generation;
      const here = await machinesHere();
      const machine = machineToReach(command.on, here);
      if (isImage(command.path))
        return {
          type: "fileLoaded",
          generation: command.generation,
          local: here,
          result: await showImage(effects, command, machine),
        };
      const opened = new EditorDocument(
        { readTextFile: effects.readTextFile, writeTextFile: effects.writeTextFile, exec: effects.exec },
        command.path,
        machine,
      );
      await opened.open();
      if (latest === command.generation) doc = opened;
      return {
        type: "fileLoaded",
        generation: command.generation,
        local: here,
        result: { kind: "document", facts: factsOf(opened) },
      };
    },
    write: async (command: Extract<EditorPaneCommand, { type: "write" }>): Promise<EditorPaneMsg | undefined> => {
      const current = doc;
      if (current === undefined) return undefined;
      const written =
        command.mode === "save" ? await current.save(command.text) : await current.overwrite(command.text);
      return { type: "written", generation: command.generation, sent: command.text, written, facts: factsOf(current) };
    },
    unlock: (command: Extract<EditorPaneCommand, { type: "unlock" }>): EditorPaneMsg | undefined =>
      unlockDocument(doc, latest, command.generation),
    handOff: async (command: Extract<EditorPaneCommand, { type: "handOff" }>): Promise<EditorPaneMsg> => {
      const current = doc;
      if (current === undefined) return { type: "freshFailed", message: "the file is not open" };
      const done = await current.handOff(command.text, () => handles().field.value());
      return {
        type: "handedOff",
        generation: command.generation,
        open: done.open,
        shown: done.shown,
        facts: factsOf(current),
      };
    },
    openInFresh: (command: Extract<EditorPaneCommand, { type: "openInFresh" }>): EditorPaneMsg =>
      openInFresh(effects, command),
    openField: (command: Extract<EditorPaneCommand, { type: "openField" }>): EditorPaneMsg => {
      handles().field.open(command.options);
      return { type: "fieldOpened", generation: command.generation };
    },
    releaseField: (): void => {
      handles().field.release();
    },
    setText: (command: Extract<EditorPaneCommand, { type: "setText" }>): void => {
      handles().field.setValue(command.text);
    },
    publishUnsaved: (command: Extract<EditorPaneCommand, { type: "publishUnsaved" }>): void => {
      writeUnsaved(effects, command.pane, command.entry);
    },
    claimPane: (command: Extract<EditorPaneCommand, { type: "claimPane" }>): void => {
      writeClaim(effects, command);
    },
    forgetFile: (command: Extract<EditorPaneCommand, { type: "forgetFile" }>): void => {
      forgetFile(effects, command);
    },
    readPlacement: (command: Extract<EditorPaneCommand, { type: "readPlacement" }>): EditorPaneMsg => ({
      type: "placementRead",
      placement: effects.readPlacement(),
      adopt: command.adopt,
    }),
    readPictureSize: (command: Extract<EditorPaneCommand, { type: "readPictureSize" }>): Promise<EditorPaneMsg> =>
      readPictureSize(effects, command.path),
    drawDiagram: (command: Extract<EditorPaneCommand, { type: "drawDiagram" }>): Promise<EditorPaneMsg> =>
      drawDiagram(effects, command.job),
    viewerFocus: (command: Extract<EditorPaneCommand, { type: "viewerFocus" }>): EditorPaneMsg => {
      if (command.take) handles().focus.focus(command.key);
      else handles().focus.ensure(command.key);
      return { type: "viewerFocused" };
    },
    bindSave: (): void => {
      handles().surface.bindSave();
    },
    copyText: (command: Extract<EditorPaneCommand, { type: "copyText" }>): void => {
      handles().surface.copy(command.text);
    },
    openWindow: (command: Extract<EditorPaneCommand, { type: "openWindow" }>): void => {
      openDiagramWindow(effects, command);
    },
    closeWindow: (command: Extract<EditorPaneCommand, { type: "closeWindow" }>): void => {
      effects.closeOverlay(command.id);
    },
  };
}

/**
 * What the loop does with a command whose adapter threw or rejected: a failed load, write, hand-off or drawing is a message the
 * view shows. Any other failure goes on to the host as the failure of the command's task.
 *
 * @param {EditorPaneCommand} command - The command that failed.
 * @param {unknown} error - What the adapter threw or rejected with.
 * @returns {EditorPaneMsg} The message that carries the failure to `update`.
 * @throws {unknown} The adapter's own error, for a command whose failure no message shows.
 */
export function commandFailed(command: EditorPaneCommand, error: unknown): EditorPaneMsg {
  switch (command.type) {
    case "loadFile":
    case "write":
    case "handOff":
    case "drawDiagram":
      return { type: "commandFailed", command, error };
    default:
      throw error;
  }
}
