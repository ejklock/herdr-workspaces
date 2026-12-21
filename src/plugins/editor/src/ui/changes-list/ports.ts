// What the program reaches without the kit and without Herdr: its commit field, the old view it shares the screen with, and the calls of
// Herdr and of the machine its commands make. The kit's text state sits behind the field port in `view/handles.ts`, and the old view
// gives the seam, so the program and its tests never load either.
import type { Exec } from "@herdr-ade/kernel";
import {
  placeKey,
  type ChangesMsg,
  type Claim,
  type InputRow,
  type Legacy,
  type LegacyDone,
  type Place,
} from "./model.ts";

/** A dialog or a popup Herdr opens over the window. */
export type Overlay = {
  readonly mod: string;
  readonly kind: "dialog" | "popup";
  readonly modal?: boolean;
  readonly width: number;
  readonly height: number;
  readonly props: Record<string, unknown>;
};

/** What the commit field tells the program: its text changed, it has or lost the keyboard, or Enter was pressed in it. */
export type FieldEvents = {
  readonly changed: (text: string) => void;
  readonly focused: (has: boolean) => void;
  readonly submitted: () => void;
};

/** The retained commit field: heard through its events, and given a text. */
export type TextField = {
  /**
   * Starts sending the field's events to `events`.
   *
   * @param {FieldEvents} events - Where the events go.
   * @returns {() => void} What stops them.
   */
  readonly listen: (events: FieldEvents) => () => void;
  /** Puts a text in the field. */
  readonly set: (text: string) => void;
};

/** One pending watch of a folder: it settles with the paths that changed, and `cancel` ends it. */
export type FolderWatch = PromiseLike<readonly string[]> & { readonly cancel: () => void };

/** What the old view takes from the program while the program runs: a git flow of its input rows to run, and a note to show. */
export type Inbox = {
  readonly ask: (run: Legacy) => void;
  readonly say: (note: string | null) => void;
};

/**
 * What the old view lends the program: the two reads of Herdr it still holds, the input rows and the git flows that end in them, the
 * keyboard and the clipboard. The program holds the busy mark, so a flow of the old view runs only when the program started it.
 */
export type Seam = {
  /** Where the focus is: the folder and machine the list shows. */
  readonly readLocation: () => Place;
  /** Waits for a change in a folder; the watch ends when its `cancel` is called. */
  readonly watchFolder: (path: string) => FolderWatch;
  /** Gives the keyboard back to the old view's frame, so its arrow keys keep working. */
  readonly focusFrame: () => void;
  /** Puts a text on the clipboard. */
  readonly copy: (text: string) => void;
  /** Closes the branch name and stash message rows, for another place. */
  readonly closeRows: () => void;
  /** Opens one of the input rows above the sections. */
  readonly openRow: (row: InputRow) => void;
  /**
   * Runs a git flow of the old view in the repository `at` names, while the program holds the list for it. It never rejects: a
   * failure comes back as the note.
   *
   * @param {Legacy} run - What to run.
   * @param {Claim} at - The repository it works in.
   * @returns {Promise<LegacyDone>} How it ended.
   */
  readonly runLegacy: (run: Legacy, at: Claim) => Promise<LegacyDone>;
  /**
   * Gives the old view its way into the program, once the program has started; none when it stops.
   *
   * @param {Inbox | undefined} inbox - What the old view may ask of the program.
   */
  readonly connect: (inbox: Inbox | undefined) => void;
};

/** The calls of Herdr and of the machine the commands make, and the list's seam. */
export type ChangesEffects = {
  /** Runs a program on this machine or another, as Herdr's `exec` does. */
  readonly exec: Exec;
  /** What the list that hosts the column lends it. */
  readonly seam: Seam;
  /** The commit field, once the view made it. */
  readonly field: () => TextField | undefined;
  /** Reads a shared value. */
  readonly readShared: (key: string) => unknown;
  /** Writes a shared value. */
  readonly setShared: (key: string, value: unknown) => void;
  /** Stores that Commit with nothing staged stages all without asking from now on. */
  readonly rememberAlways: () => void;
  /** Where the focus is now. */
  readonly readFocus: () => { space: string; tab: string; pane: string | null } | null;
  /** The open spaces, with the folder and machine each starts its terminals on and the ids of its tabs. */
  readonly readSpaces: () => readonly {
    id: string;
    folder: string;
    machine: string | null;
    tabs: readonly { id: string }[];
  }[];
  /** The open panes and which mod each shows. */
  readonly readPanes: () => readonly { pane: string; mod?: string; tab: string }[];
  /** Runs a Herdr command by name; throws when it fails. */
  readonly run: (name: string, args: Record<string, unknown>) => void;
  /** Opens a dialog or a popup. */
  readonly openOverlay: (spec: Overlay) => void;
};

/**
 * Whether the list still shows the place a command was decided for.
 *
 * @param {ChangesEffects} fx - The calls the command makes.
 * @param {Claim} at - The repository the command was decided for.
 * @returns {boolean} True while the focus is at the place the command's repository was read for.
 */
export const stillAt = (fx: ChangesEffects, at: Claim): boolean => placeKey(fx.seam.readLocation()) === at.context;

/** A key pressed in the list, as the host reports it. */
export type KeyPress = { readonly key: string; readonly keystroke: string };

/** A source subscription of the loop: started when its key is wanted, it sends messages until the function it returns is called. */
export type MsgSource = {
  readonly key: string;
  readonly kind: "source";
  readonly start: (send: (msg: ChangesMsg) => void) => () => void;
};

/**
 * A source that sends a message for each change, focus, blur and Enter of the commit field, in the order they happen. It stops with
 * the view.
 *
 * @param {() => TextField | undefined} field - The view's field, once the view made it.
 * @returns {MsgSource} The subscription to want for the life of the view.
 */
export function fieldSource(field: () => TextField | undefined): MsgSource {
  return {
    key: "commit-field",
    kind: "source",
    start: (send) => {
      const held = field();
      if (held === undefined) return () => {};
      return held.listen({
        changed: (text) => send({ type: "fieldChanged", text }),
        focused: (focused) => send({ type: "fieldFocused", focused }),
        submitted: () => send({ type: "fieldSubmitted" }),
      });
    },
  };
}
