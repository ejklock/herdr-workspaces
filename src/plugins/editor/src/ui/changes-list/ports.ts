// What the program reaches without the kit and without Herdr: its text fields (the commit box and the two input rows), the keyboard's
// focus target and the clipboard, and the calls of Herdr and of the machine its commands make. The kit's text state, focus target and
// clipboard sit behind these ports in `view/handles.ts`, so the program and its tests never load the kit.
import type { Exec } from "@herdr-ade/kernel";
import { placeKey, type ChangesMsg, type Claim, type Place, type RowId } from "./model.ts";

/** A dialog or a popup Herdr opens over the window. */
export type Overlay = {
  readonly mod: string;
  readonly kind: "dialog" | "popup";
  readonly modal?: boolean;
  readonly width: number;
  readonly height: number;
  readonly props: Record<string, unknown>;
};

/** What a text field tells the program: its text changed, it has or lost the keyboard, or Enter was pressed in it. */
export type FieldEvents = {
  readonly changed: (text: string) => void;
  readonly focused: (has: boolean) => void;
  readonly submitted: () => void;
};

/** A retained text field: heard through its events, given a text, and given the keyboard. */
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
  /** Gives the field the keyboard. */
  readonly focus: () => void;
};

/** What the program keeps for the life of its view: its fields, the keyboard's home and the clipboard. */
export type Ports = {
  /** The commit message field. */
  readonly field: TextField;
  /** The branch name field and the stash message field of the input rows. */
  readonly rows: Readonly<Record<RowId, TextField>>;
  /** The frame the keyboard rests on while no field has it, so the list's arrow keys work. */
  readonly frame: { readonly focus: () => void };
  /** Puts a text on the clipboard. */
  readonly copy: (text: string) => void;
};

/** One pending watch of a folder: it settles with the paths that changed, and `cancel` ends it. */
export type FolderWatch = PromiseLike<readonly string[]> & { readonly cancel: () => void };

/** The calls of Herdr and of the machine the commands make. */
export type ChangesEffects = {
  /** Runs a program on this machine or another, as Herdr's `exec` does. */
  readonly exec: Exec;
  /** Where the focus is: the folder and machine the list shows. */
  readonly readPlace: () => Place;
  /** What the view keeps for its life, once the view made it. */
  readonly ports: () => Ports | undefined;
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
export const stillAt = (fx: ChangesEffects, at: Claim): boolean => placeKey(fx.readPlace()) === at.context;

/**
 * Gives the keyboard back to the frame, so the list's arrow keys keep working.
 *
 * @param {ChangesEffects} fx - The calls the command makes.
 */
export const focusFrame = (fx: ChangesEffects): void => fx.ports()?.frame.focus();

/** A source subscription of the loop: started when its key is wanted, it sends messages until the function it returns is called. */
export type MsgSource = {
  readonly key: string;
  readonly kind: "source";
  readonly start: (send: (msg: ChangesMsg) => void) => () => void;
};

/**
 * A source that sends a message for each change, focus, blur and Enter of the commit field and of the two input rows, in the order
 * they happen. It stops with the view.
 *
 * @param {() => Ports | undefined} ports - The view's fields, once the view made them.
 * @returns {MsgSource} The subscription to want for the life of the view.
 */
export function fieldsSource(ports: () => Ports | undefined): MsgSource {
  return {
    key: "fields",
    kind: "source",
    start: (send) => {
      const held = ports();
      if (held === undefined) return () => {};
      const stops = [
        held.field.listen({
          changed: (text) => send({ type: "fieldChanged", text }),
          focused: (focused) => send({ type: "fieldFocused", focused }),
          submitted: () => send({ type: "fieldSubmitted" }),
        }),
        ...(["name", "stash"] as const).map((row) =>
          held.rows[row].listen({
            changed: (text) => send({ type: "rowChanged", row, text }),
            focused: (focused) => send({ type: "rowFocused", row, focused }),
            submitted: () => send({ type: "rowSubmitted", row }),
          }),
        ),
      ];
      return () => {
        for (const stop of stops) stop();
      };
    },
  };
}
