// The editor pane as a program for the shared loop, and the adapters of its own commands. What it reads from Herdr and runs on the
// machine is handed in; nothing here calls Herdr.
import type { AsyncContext } from "gpui-kit";
import { reading, type Adapters, type Program, type SourceSub, type Sub } from "@herdr-ade/view-program";
import { editorFontSize } from "#editor/language.ts";
import { commandFailed, editorPaneAdapters, writeUnsaved, type EditorPaneEffects } from "./effects.ts";
import {
  init,
  type EditorPaneCommand,
  type EditorPaneModel,
  type EditorPaneMsg,
  type FontSettings,
  type Theme,
} from "./model.ts";
import { update } from "./update.ts";
import { view } from "./view.ts";
import type { EditorPaneHandles } from "./view/handles.ts";

/** What the pane is given: what it reads from Herdr, the calls its commands make, and how its handles are made. */
export type EditorPaneWorld = EditorPaneEffects & {
  /** Names this copy in the shared claims. */
  readonly token: string;
  /** What Herdr gave this copy: a file to open, or the diagram a window shows. */
  readonly readProps: () => unknown;
  readonly readTheme: () => Theme;
  /** The person's settings, of which the code font and its size are read. */
  readonly readSettings: () => Record<string, unknown>;
  /** Waits for the next command Herdr sends to the pane the keyboard is in. */
  readonly nextCommand: () => PromiseLike<string>;
  /** Makes the text field, the focus targets and the window's context, once, when the view starts. */
  readonly makeHandles: (cx: AsyncContext) => EditorPaneHandles;
};

/** The program and the adapters of its own commands, which share the view's handles. */
export type EditorPane = {
  readonly program: Program<EditorPaneModel, EditorPaneMsg, EditorPaneCommand, EditorPaneHandles>;
  readonly adapters: Adapters<EditorPaneCommand, EditorPaneMsg>;
};

/**
 * The source that waits for what Herdr sends to the pane, one command after the other, and sends a message for each with where
 * the panes and the keyboard are at that moment. It ends with the view.
 *
 * @param {EditorPaneWorld} world - What waits for the commands and reads the placement.
 * @returns {SourceSub<EditorPaneMsg>} The subscription of a pane that shows a file.
 */
function commandSource(world: EditorPaneWorld): SourceSub<EditorPaneMsg> {
  return {
    key: "commands",
    kind: "source",
    start: (send, host) => {
      let live = true;
      host.spawn(async () => {
        while (live) {
          const command = await world.nextCommand();
          if (live) send({ type: "hostCommand", command, placement: world.readPlacement() });
        }
      });
      return () => {
        live = false;
      };
    },
  };
}

/**
 * The source that tells the program what the text field reports: each change of its text, and the keyboard coming into it.
 *
 * @param {EditorPaneWorld} world - What reads the placement when the keyboard comes into the field.
 * @param {() => EditorPaneHandles} handles - The view's handles.
 * @returns {SourceSub<EditorPaneMsg>} The subscription of a pane that shows a file.
 */
function fieldSource(world: EditorPaneWorld, handles: () => EditorPaneHandles): SourceSub<EditorPaneMsg> {
  return {
    key: "field",
    kind: "source",
    start: (send) =>
      handles().field.listen((event) =>
        send(
          event.type === "changed"
            ? { type: "textEdited", text: event.text }
            : { type: "placementRead", placement: world.readPlacement(), adopt: "focus" },
        ),
      ),
  };
}

/**
 * The source that holds a pane's unsaved entry for as long as the pane is this copy's: stopping it, because the copy left the
 * pane or the view closed, releases the entry.
 *
 * @param {EditorPaneWorld} world - What writes the shared values.
 * @param {string} pane - The pane the entry belongs to.
 * @returns {SourceSub<EditorPaneMsg>} The subscription for the pane.
 */
function unsavedSource(world: EditorPaneWorld, pane: string): SourceSub<EditorPaneMsg> {
  return {
    key: `unsaved:${pane}`,
    kind: "source",
    start: () => () => writeUnsaved(world, pane, undefined),
  };
}

/** The code font the person set: its family, and its size in pixels. */
function fontOf(settings: Record<string, unknown>): FontSettings {
  return { family: String(settings["font_family"] ?? ""), size: editorFontSize(settings) };
}

/**
 * The subscriptions wanted for a model: what Herdr holds that the pane shows, the wait for its commands and the text field's
 * events for a file's pane, and the hold on the pane's unsaved entry.
 *
 * @param {EditorPaneWorld} world - What the readings read and the sources wait on.
 * @param {() => EditorPaneHandles} handles - The view's handles.
 * @returns {(model: EditorPaneModel) => readonly Sub<EditorPaneMsg>[]} The subscriptions wanted for a model.
 */
function subscriptionsOf(
  world: EditorPaneWorld,
  handles: () => EditorPaneHandles,
): (model: EditorPaneModel) => readonly Sub<EditorPaneMsg>[] {
  return (model) => [
    reading("theme", world.readTheme, (theme): EditorPaneMsg => ({ type: "themeRead", theme })),
    ...(model.window === undefined
      ? [
          reading("placement", world.readPlacement, (placement): EditorPaneMsg => ({
            type: "placementRead",
            placement,
          })),
          reading(
            "font",
            () => fontOf(world.readSettings()),
            (font): EditorPaneMsg => ({ type: "fontRead", font }),
          ),
          reading(
            "typography",
            () => handles().surface.typography(),
            (typography): EditorPaneMsg => ({ type: "typographyRead", typography }),
          ),
          commandSource(world),
          fieldSource(world, handles),
        ]
      : []),
    ...(model.published === undefined ? [] : [unsavedSource(world, model.published.pane)]),
  ];
}

/**
 * The pane for one view: its program and the adapters of its commands, which share the view's handles and the document of the
 * file it has open. Make one for each view that starts, so two panes never share a document.
 *
 * @param {EditorPaneWorld} world - What the pane reads, the calls it makes and the handle maker.
 * @returns {EditorPane} The program to mount and the adapters to run its commands.
 */
export function editorPane(world: EditorPaneWorld): EditorPane {
  const held: { handles?: EditorPaneHandles } = {};
  const handles = (): EditorPaneHandles => {
    if (held.handles === undefined) throw new Error("the pane's handles are used before the view started");
    return held.handles;
  };
  return {
    program: {
      init: () => init(world.readProps(), world.token),
      update,
      view,
      subscriptions: subscriptionsOf(world, handles),
      handles: (cx) => {
        held.handles = world.makeHandles(cx);
        return held.handles;
      },
    },
    adapters: editorPaneAdapters(world, handles),
  };
}

export { commandFailed };
