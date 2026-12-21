// The remote folder chooser as a program for the shared loop, and the adapters of its own commands. What it reads from Herdr
// and runs on the machine is handed in; nothing here calls Herdr.
import { reading, type Program, type Sub } from "@herdr-ade/view-program";
import { fieldSource, type FieldHandles, type TextField } from "#ui/field/index.ts";
import { folderChooserAdapters, type ExecOnMachine } from "./effects.ts";
import {
  LIST_TIMEOUT_MS,
  REFOCUS_MS,
  init,
  type FolderChooserCommand,
  type FolderChooserModel,
  type FolderChooserMsg,
  type Theme,
} from "./model.ts";
import { update } from "./update.ts";
import { view } from "./view.ts";
import type { AsyncContext } from "gpui-kit";

/** What the chooser is given: the theme to read, where listings run, and how the view's handles are made. */
export type FolderChooserWorld = {
  readonly theme: () => Theme;
  /** Runs the listing script on a machine. */
  readonly exec: ExecOnMachine;
  /** Makes the dialog's focus handle and path field, once, when the view starts. */
  readonly makeHandles: (cx: AsyncContext) => FieldHandles;
};

/** The program and the adapters of the commands only it has; the role adds the host's own. */
export type FolderChooser = {
  readonly program: Program<FolderChooserModel, FolderChooserMsg, FolderChooserCommand, FieldHandles>;
  readonly adapters: ReturnType<typeof folderChooserAdapters>;
};

/**
 * The subscriptions wanted for a model: the theme, the field's events, the one more focus after opening, and the time a
 * pending listing may wait. The wait is keyed by the listing, so each listing asked has its whole time.
 *
 * @param {FolderChooserWorld} world - What the readings read.
 * @param {() => TextField | undefined} field - The field of this view, once made.
 * @returns {(model: FolderChooserModel) => readonly Sub<FolderChooserMsg>[]} The subscriptions wanted for a model.
 */
function subscriptionsOf(
  world: FolderChooserWorld,
  field: () => TextField | undefined,
): (model: FolderChooserModel) => readonly Sub<FolderChooserMsg>[] {
  return (model) => [
    reading("theme", world.theme, (theme): FolderChooserMsg => ({ type: "themeRead", theme })),
    fieldSource("field", field, {
      changed: (text): FolderChooserMsg => ({ type: "typed", text }),
      submitted: (): FolderChooserMsg => ({ type: "submitted" }),
      focused: (focused): FolderChooserMsg => ({ type: "fieldFocusChanged", focused }),
    }),
    ...(model.refocusing
      ? [
          {
            key: "refocus",
            kind: "tick",
            ms: REFOCUS_MS,
            toMsg: (): FolderChooserMsg => ({ type: "refocusDue" }),
          } as const,
        ]
      : []),
    ...(model.pending
      ? [
          {
            key: `list-${model.request}`,
            kind: "tick",
            ms: LIST_TIMEOUT_MS,
            toMsg: (): FolderChooserMsg => ({ type: "listWaitedTooLong", request: model.request }),
          } as const,
        ]
      : []),
  ];
}

/**
 * The chooser for one view: its program and the adapters of its own commands, which share the view's path field. Make one
 * for each view that starts, so two dialogs never share a field.
 *
 * @param {FolderChooserWorld} world - The theme, the machine's `exec` and the handle maker.
 * @returns {FolderChooser} The program to mount and the adapters to run its commands.
 */
export function folderChooser(world: FolderChooserWorld): FolderChooser {
  const held: { handles?: FieldHandles } = {};
  const field = (): TextField | undefined => held.handles?.field;
  return {
    program: {
      init,
      update,
      view,
      subscriptions: subscriptionsOf(world, field),
      handles: (cx) => {
        held.handles = world.makeHandles(cx);
        return held.handles;
      },
    },
    adapters: folderChooserAdapters(world.exec, field),
  };
}
