// The chat toggle's state and what happens to it. The state is the lock, the toggles whose steps run and whether an intent
// left by an earlier instance of the block, or by a toggle that threw, may still wait. The chat panes are not in it: they
// are written the moment a step lands, before the next one runs, so a mods reload at any step still finds them, and each
// message carries them as they are then.
import type { PaneLink } from "#chat/layout-links.ts";
import type { PaneButton } from "#chat/pane-buttons.ts";
import type { FocusRow, PaneRow, PendingSwap, Step } from "#chat/pane-swap.ts";
import type { MachineState, PendingToggle } from "#chat/toggle-intent.ts";
import { FREE_LOCK, type ToggleLock } from "#chat/toggle-lock.ts";

/** Every pane and each chat pane the toggle opened with its terminal, as they are when a message is sent. */
export type SeenPanes = {
  readonly panes: readonly PaneRow[];
  readonly chats: ReadonlyMap<string, string>;
};

/** One toggle whose steps run. */
export type ToggleRun = {
  /** Its number in the log and in the lock. */
  readonly id: number;
  /** The commands the decision gave, in order. */
  readonly steps: readonly (Step | PendingSwap)[];
  /** When the press that started it came, in milliseconds. */
  readonly startedAt: number;
  /** How long the toggle it started over had shown no progress, in milliseconds; undefined when none held the lock. */
  readonly overriddenAfter: number | undefined;
  /** The terminal an earlier instance or a toggle that threw left with no pane, for a run that gives it one; undefined for a press's. */
  readonly repairs: string | undefined;
};

/** The state of the chat toggle. */
export type ToggleModel = {
  readonly lock: ToggleLock;
  /** The toggles that have not ended: the lock's holder, and any it was started over. */
  readonly runs: readonly ToggleRun[];
  /** Whether an intent that an earlier instance or a toggle that threw left may still wait to be decided or repaired. */
  readonly repairDue: boolean;
  /** What the layouts read so far say of the chat panes no pair named. A pane's props never change, so each is read once. */
  readonly links: ReadonlyMap<string, PaneLink>;
  /** When a chat pane no layout told of yet may be asked for again, in milliseconds. */
  readonly askAgainAt: ReadonlyMap<string, number>;
};

/** What the toggle hears. */
export type ToggleMsg =
  | {
      readonly type: "heard";
      /** The command as sent to the mod. */
      readonly command: string;
      readonly focus: FocusRow | undefined;
      readonly seen: SeenPanes;
      readonly now: number;
    }
  | {
      /** A look at the pane list. */
      readonly type: "looked";
      readonly seen: SeenPanes;
      /** The pane headers' chat buttons when the shared ones differ; undefined when they are the same. */
      readonly buttons: Readonly<Record<string, PaneButton>> | undefined;
      /** Whether the storage or the shared value holds other chat panes than the ones known. */
      readonly unsaved: boolean;
      /** The terminals with a pane again whose intent a repair that threw left to the next instance. */
      readonly placed: readonly string[];
      /** The machines, each with its layout state: the panes of one that is not ready are not listed. */
      readonly machines: readonly MachineState[];
      readonly now: number;
    }
  /** What a machine's layout says of the chat panes asked for; one it does not hold, or could not be read for, is left out. */
  | { readonly type: "linksRead"; readonly links: ReadonlyMap<string, PaneLink> }
  | {
      /** A look at the intents left. */
      readonly type: "intentsLooked";
      readonly seen: SeenPanes;
      readonly pending: readonly PendingToggle[];
      /** The addresses of the terminals that exist. */
      readonly terminals: readonly string[];
      readonly machines: readonly MachineState[];
      readonly now: number;
    }
  | { readonly type: "progressed"; readonly id: number; readonly now: number }
  /** A toggle's steps are over; `intentsLeft` when it threw and left its intents, which are looked at as an earlier instance's are. */
  | { readonly type: "ended"; readonly id: number; readonly intentsLeft: boolean }
  | { readonly type: "commandFailed"; readonly why: string };

/** What the toggle asks for beside its runs, which are subscriptions. */
export type ToggleCommand =
  /** Forgets chat panes, by their ids, and writes the ones left where they are not written yet. */
  | { readonly type: "chats.forget"; readonly panes: readonly string[] }
  /** Reads from the core of a machine which terminals some of its chat panes stand in for. */
  | { readonly type: "links.read"; readonly machine: string | null; readonly panes: readonly string[] }
  /** Keeps chat panes found again, each with its terminal. */
  | { readonly type: "chats.link"; readonly pairs: readonly (readonly [string, string])[] }
  | { readonly type: "buttons.share"; readonly buttons: Readonly<Record<string, PaneButton>> }
  /** Drops the intents left for terminals that have a pane again. */
  | { readonly type: "intents.drop"; readonly terminals: readonly string[] }
  /** Drops the intents that need nothing more, and stores the times of the others as they are counted. */
  | { readonly type: "intents.settle"; readonly done: readonly PendingToggle[] }
  | { readonly type: "failure.log"; readonly why: string };

/** The state as the block starts: nothing runs, and the intents of an earlier instance are still to be looked at. */
export const initialModel: ToggleModel = {
  lock: FREE_LOCK,
  runs: [],
  repairDue: true,
  links: new Map(),
  askAgainAt: new Map(),
};
