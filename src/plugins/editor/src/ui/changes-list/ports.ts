// What the program reaches without the kit and without Herdr: its commit field, the list that hosts it, and the calls of Herdr and of the
// machine its commands make. The kit's text state sits behind the field port in `view/handles.ts`, and the hosting list gives the
// seam, so the program and its tests never load either.
import type { Exec } from "@herdr-ade/kernel";
import type { LegacyClick, ChangesMsg, Legacy, Snapshot } from "./model.ts";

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

/** The repository a command works in, as the list held it when the command was given the list's busy mark. */
export type Claim = {
  readonly root: string;
  readonly on: string | null;
  /** Names the folder and machine; what the command's note is kept for, until the list shows another one. */
  readonly context: string | undefined;
};

/**
 * What the list that hosts the column lends it. The list owns the load of the repository and the one busy mark that keeps a
 * read from running over a git command, so every command that works in the repository goes through it.
 */
export type Seam = {
  /** A plain copy of what the list holds and the column shows. */
  readonly readSnapshot: () => Snapshot;
  /** Gives the list's busy mark to the command and clears the note; none when a read or command runs, or no repository is read. */
  readonly claim: () => Claim | undefined;
  /** Ends what `claim` began; with `reload`, the list reads the repository again, its history logs too. */
  readonly release: (reload: boolean) => void;
  /** Sets the note under the files; none clears it. */
  readonly say: (note: string | null) => void;
  /** Whether the list still shows the folder and machine named by `context`. */
  readonly still: (context: string | undefined) => boolean;
  /** Gives the keyboard back to the list's frame, so its arrow keys keep working. */
  readonly focusFrame: () => void;
  /** Turns the files column back into the working-tree changes. */
  readonly closeCommit: () => void;
  /**
   * Runs what the column does not handle itself, with the list's own handler, only while the list is idle and still shows the
   * repository the request or the pick names.
   *
   * @param {Legacy} run - The confirmed action or the picked item.
   * @returns {boolean} False when the list refused it and nothing ran.
   */
  readonly runLegacy: (run: Legacy) => boolean;
  /** Runs what a click on a row of the Commits or Graph section asks: the list's own handler of the fold, the commit or "Load more". */
  readonly runSectionClick: (click: LegacyClick) => void;
  /** Puts a text on the clipboard. */
  readonly copy: (text: string) => void;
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
