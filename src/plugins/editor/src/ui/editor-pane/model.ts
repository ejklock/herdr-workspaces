// The editor pane's model, the messages that change it and the commands it asks for. Pure: no Herdr, no kit.
import type { DiagramResult } from "#editor/mermaid.ts";
import type { Conflict, Status } from "#editor/document.ts";
import { initialView, isMarkdown, type FileView } from "#editor/language.ts";
import { isLocalPane, type Claims } from "#editor/routing.ts";
import type { Point, Size, ViewerKey, ViewerState } from "#editor/viewer.ts";
import type { UnsavedEntry } from "#kernel/unsaved.ts";
import type { FieldOptions } from "./ports.ts";

/** The app's named theme colors, as Herdr gives them. */
export type Theme = Record<string, string>;

/** The code font the person set: its family (empty for the theme's) and size in pixels. */
export type FontSettings = { readonly family: string; readonly size: number };

/** The theme's faces for text and for code. */
export type Typography = { readonly sans: string; readonly mono: string };

/** Which panes the app has, which of them show an editor, who claimed them, and where the keyboard is. */
export type Placement = {
  /** The ids of the panes that run the editor. */
  readonly editors: readonly string[];
  readonly claims: Claims;
  /** The pane the keyboard is in. */
  readonly focused: string | undefined;
  readonly panes: readonly { readonly pane: string; readonly tab: string }[];
  readonly spaces: readonly {
    readonly machine: string | null;
    readonly tabs: readonly { readonly id: string }[];
  }[];
};

/** What the document of the open file holds, as the view shows it. */
export type DocFacts = {
  readonly status: Status;
  /** The text last read or saved. */
  readonly snapshot: string;
  readonly conflict: Conflict | undefined;
  readonly failure: string | undefined;
  /** Why the last save wrote the text as typed instead of formatted. */
  readonly notice: string | undefined;
  /** Whether another program may be given this file. */
  readonly handOff: boolean;
  /** Whether the file is read-only only for being on another machine, so that Edit makes it editable. */
  readonly unlockable: boolean;
};

/** What a diagram shows: waiting for its turn or drawn, missing the renderer or failed. */
export type DiagramState = { readonly kind: "pending" } | DiagramResult;

/** A diagram waiting to be drawn; `key` is the name of its picture, which covers theme, font and source. */
export type DiagramJob = {
  readonly key: string;
  readonly source: string;
  readonly palette: Readonly<Record<string, string>>;
  readonly fontFamily: string;
};

/** What a viewer draws and acts on; `full` is the full screen window; `index` is the block's place among the file's segments. */
export type ViewerTarget = {
  readonly index: number;
  readonly path: string;
  readonly source: string;
  readonly label: string;
  readonly full: boolean;
};

/** A diagram's viewer: where its picture is, the box that shows it, and the part of a wheel step that is left. */
export type ViewerModel = {
  /** The picture the viewer shows. */
  readonly path: string;
  /** Whether the viewer is the full screen window's. */
  readonly full: boolean;
  readonly state: ViewerState;
  readonly viewport: Size;
  readonly measured: boolean;
  readonly wheel: number;
};

/** The diagram the full screen window shows, and the overlay it is. */
export type DiagramWindow = {
  readonly path: string;
  readonly source: string;
  readonly label: string;
  readonly overlay: string | undefined;
};

/** What the pane shows and where it stands. */
export type EditorPaneModel = {
  /** Names this copy in the shared claims. */
  readonly token: string;
  readonly path: string;
  readonly on: string | null;
  readonly view: FileView;
  /** The machines that run on this computer, once the first load asked. */
  readonly local: ReadonlySet<string> | undefined;
  /** The number of the newest load; an answer for another number is ignored. */
  readonly generation: number;
  readonly placement: Placement;
  /** The editor pane this copy owns, once it is decided. */
  readonly pane: string | undefined;
  /** The pane and entry this copy last published as unsaved, so an unchanged state is never written again. */
  readonly published: { readonly pane: string; readonly entry: UnsavedEntry | undefined } | undefined;
  readonly doc: DocFacts;
  /** The text in the pane's field, as the last change reported it. */
  readonly text: string;
  /** Whether the text field is open. */
  readonly editing: boolean;
  readonly handingOff: boolean;
  /** Whether a write asked by a save or an overwrite has not answered yet. */
  readonly saving: boolean;
  /** The app-home-relative copy of an opened image, once made. */
  readonly picture: string | undefined;
  /** Why an image is not shown. */
  readonly pictureNotice: string | undefined;
  readonly theme: Theme;
  readonly font: FontSettings;
  readonly typography: Typography | undefined;
  /** What each diagram in the preview shows, by the name of its picture. */
  readonly diagrams: ReadonlyMap<string, DiagramState>;
  /** The diagrams not yet drawn; only one is drawn at a time. */
  readonly drawQueue: readonly DiagramJob[];
  /** The picture name of the diagram being drawn. */
  readonly drawing: string | undefined;
  /** The size of each picture read, by its path; undefined while it is unknown. */
  readonly sizes: ReadonlyMap<string, Size | undefined>;
  /** The viewer of each diagram that has been acted on, by `viewerKeyOf`. */
  readonly viewers: ReadonlyMap<string, ViewerModel>;
  /** The viewers whose focus target was asked for. */
  readonly focusAsked: ReadonlySet<string>;
  /** Counts the focus changes, so a focus the host moved draws the border again. */
  readonly focusCount: number;
  /** The diagram this copy was opened to show full screen, when it is that window. */
  readonly window: DiagramWindow | undefined;
};

/** How the load of a file ended. */
export type LoadResult =
  | { readonly kind: "document"; readonly facts: DocFacts }
  | { readonly kind: "image"; readonly picture: string }
  | { readonly kind: "imageFailed"; readonly notice: string };

/** What the person is doing to the pane when a placement is read, if it is a reason to take the pane the keyboard is in. */
export type Adopt = "focus" | "save" | "fresh";

/** What the program asks the host to do, after the screen is drawn. */
export type EditorPaneCommand =
  | {
      readonly type: "loadFile";
      readonly path: string;
      readonly on: string | null;
      readonly generation: number;
      readonly token: string;
    }
  | { readonly type: "write"; readonly mode: "save" | "overwrite"; readonly text: string; readonly generation: number }
  | { readonly type: "handOff"; readonly text: string; readonly generation: number }
  | { readonly type: "unlock"; readonly generation: number }
  | { readonly type: "openInFresh"; readonly pane: string; readonly path: string }
  | { readonly type: "openField"; readonly generation: number; readonly options: FieldOptions }
  | { readonly type: "releaseField" }
  | { readonly type: "setText"; readonly text: string }
  | { readonly type: "publishUnsaved"; readonly pane: string; readonly entry: UnsavedEntry | undefined }
  | {
      readonly type: "claimPane";
      readonly pane: string;
      readonly token: string;
      readonly path: string;
      readonly on: string | null;
    }
  | { readonly type: "forgetFile"; readonly path: string; readonly on: string | null }
  | { readonly type: "readPlacement"; readonly adopt: Adopt }
  | { readonly type: "readPictureSize"; readonly path: string }
  | { readonly type: "drawDiagram"; readonly job: DiagramJob }
  | { readonly type: "viewerFocus"; readonly key: string; readonly take: boolean }
  | { readonly type: "bindSave" }
  | { readonly type: "copyText"; readonly text: string }
  | { readonly type: "openWindow"; readonly path: string; readonly source: string; readonly label: string }
  | { readonly type: "closeWindow"; readonly id: string };

/** What reaches the program: what Herdr holds, what a command answered, and what the person did. */
export type EditorPaneMsg =
  | { readonly type: "placementRead"; readonly placement: Placement; readonly adopt?: Adopt }
  | { readonly type: "themeRead"; readonly theme: Theme }
  | { readonly type: "fontRead"; readonly font: FontSettings }
  | { readonly type: "typographyRead"; readonly typography: Typography }
  | { readonly type: "hostCommand"; readonly command: string; readonly placement: Placement }
  | {
      readonly type: "fileLoaded";
      readonly generation: number;
      readonly local: ReadonlySet<string>;
      readonly result: LoadResult;
    }
  | { readonly type: "fieldOpened"; readonly generation: number }
  | { readonly type: "textEdited"; readonly text: string }
  | { readonly type: "saveKeyPressed" }
  | { readonly type: "overwritePressed" }
  | { readonly type: "editPressed" }
  | { readonly type: "reloadPressed" }
  | { readonly type: "freshPressed" }
  | { readonly type: "viewChosen"; readonly view: FileView }
  | {
      readonly type: "written";
      readonly generation: number;
      readonly sent: string;
      readonly written: string | undefined;
      readonly facts: DocFacts;
    }
  | {
      readonly type: "handedOff";
      readonly generation: number;
      readonly open: boolean;
      readonly shown: string | undefined;
      readonly facts: DocFacts;
    }
  | { readonly type: "unlocked"; readonly generation: number; readonly facts: DocFacts }
  | { readonly type: "freshOpened" }
  | { readonly type: "freshFailed"; readonly message: string }
  | { readonly type: "diagramDrawn"; readonly key: string; readonly result: DiagramResult }
  | { readonly type: "pictureSized"; readonly path: string; readonly size: Size | undefined }
  | { readonly type: "viewerFocused" }
  | { readonly type: "viewerBoxSized"; readonly target: ViewerTarget; readonly size: Size }
  | { readonly type: "viewerPressed"; readonly target: ViewerTarget; readonly at: Point }
  | { readonly type: "viewerBlockPressed"; readonly target: ViewerTarget }
  | { readonly type: "viewerDragged"; readonly target: ViewerTarget; readonly at: Point }
  | { readonly type: "viewerReleased"; readonly target: ViewerTarget }
  | {
      readonly type: "viewerWheeled";
      readonly target: ViewerTarget;
      readonly dx: number;
      readonly dy: number;
      readonly zoom: boolean;
    }
  | { readonly type: "viewerKeyed"; readonly target: ViewerTarget; readonly keystroke: string }
  | { readonly type: "viewerToolbarPressed"; readonly target: ViewerTarget; readonly key: ViewerKey }
  | { readonly type: "windowClosePressed" }
  | { readonly type: "commandFailed"; readonly command: EditorPaneCommand; readonly error: unknown };

const NO_PLACEMENT: Placement = { editors: [], claims: {}, focused: undefined, panes: [], spaces: [] };

const LOADING: DocFacts = {
  status: { kind: "loading" },
  snapshot: "",
  conflict: undefined,
  failure: undefined,
  notice: undefined,
  handOff: false,
  unlockable: false,
};

const START: EditorPaneModel = {
  token: "",
  path: "",
  on: null,
  view: "source",
  local: undefined,
  generation: 0,
  placement: NO_PLACEMENT,
  pane: undefined,
  published: undefined,
  doc: LOADING,
  text: "",
  editing: false,
  handingOff: false,
  saving: false,
  picture: undefined,
  pictureNotice: undefined,
  theme: {},
  font: { family: "", size: 12 },
  typography: undefined,
  diagrams: new Map(),
  drawQueue: [],
  drawing: undefined,
  sizes: new Map(),
  viewers: new Map(),
  focusAsked: new Set(),
  focusCount: 0,
  window: undefined,
};

/** What the document holds when there is no file to open. */
const NO_FILE: DocFacts = { ...LOADING, status: { kind: "unavailable", message: "No file to open" } };

/** The props Herdr gives a copy of the pane: a file to open, or one diagram to show full screen. */
type Props = {
  readonly path?: string;
  readonly on?: string | null;
  readonly role?: string;
  readonly overlay?: string;
  readonly source?: string;
  readonly label?: string;
};

/** The props as a record; anything else is no props. */
function propsOf(props: unknown): Props {
  return typeof props === "object" && props !== null ? (props as Props) : {};
}

/**
 * The model the pane starts from, and the commands that begin its work: the diagram window asks for its focus and its
 * picture's size, a file's pane asks for the save key and the file.
 *
 * @param {unknown} props - What Herdr gave the view: a path and machine, or the diagram a window shows.
 * @param {string} token - Names this copy in the shared claims.
 * @returns {readonly [EditorPaneModel, readonly EditorPaneCommand[]]} The starting model and the commands to run first.
 */
export function init(props: unknown, token: string): readonly [EditorPaneModel, readonly EditorPaneCommand[]] {
  const given = propsOf(props);
  if (given.role === "diagram") {
    const shown = { path: given.path ?? "", source: given.source ?? "", label: given.label ?? "" };
    const target: ViewerTarget = { index: 0, ...shown, full: true };
    const key = viewerKeyOf(target);
    return [
      {
        ...START,
        token,
        window: { ...shown, overlay: given.overlay },
        sizes: new Map([[shown.path, undefined]]),
        focusAsked: new Set([key]),
      },
      [
        { type: "viewerFocus", key, take: true },
        { type: "readPictureSize", path: shown.path },
      ],
    ];
  }
  const path = given.path ?? "";
  const on = given.on ?? null;
  const model: EditorPaneModel = {
    ...START,
    token,
    path,
    on,
    view: initialView(path),
    generation: 1,
    doc: path === "" ? NO_FILE : LOADING,
  };
  return [
    model,
    [{ type: "bindSave" }, ...(path === "" ? [] : [{ type: "loadFile", path, on, generation: 1, token } as const])],
  ];
}

/**
 * Whether the pane's file has unsaved changes.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @returns {boolean} True while an editable file's text differs from the text last read or saved.
 */
export function isDirty(model: EditorPaneModel): boolean {
  return model.doc.status.kind === "editable" && model.text !== model.doc.snapshot;
}

/**
 * Whether a save would write the pane's text: the file has unsaved changes, has not changed on disk since it was opened, and no
 * write is waiting for its answer.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @returns {boolean} True while an editable file's text is unsaved, no conflict is waiting for Reload or Overwrite and no save is running.
 */
export function canSave(model: EditorPaneModel): boolean {
  return isDirty(model) && model.doc.conflict === undefined && !model.saving;
}

/**
 * The entry this pane publishes as unsaved, when it has one.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @returns {UnsavedEntry | undefined} The file's path and machine while the pane owns a pane and its text field has unsaved changes.
 */
export function unsavedEntry(model: EditorPaneModel): UnsavedEntry | undefined {
  return model.pane !== undefined && model.editing && isDirty(model) ? { path: model.path, on: model.on } : undefined;
}

/**
 * Whether the open file may be handed to a terminal: the file allows it and the pane sits on this computer.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @returns {boolean} True for an editor pane on this machine whose file can be given to another program.
 */
export function canHandOff(model: EditorPaneModel): boolean {
  const { placement, pane } = model;
  return model.doc.handOff && pane !== undefined && isLocalPane(pane, placement.panes, placement.spaces, model.local);
}

/**
 * Whether the pane draws a Markdown file's preview.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @returns {boolean} True for a Markdown file with its text open, shown as the preview.
 */
export function previewing(model: EditorPaneModel): boolean {
  return model.view === "preview" && model.editing && isMarkdown(model.path);
}

/**
 * The name a viewer is kept under.
 *
 * @param {ViewerTarget} target - What the viewer shows.
 * @returns {string} The block's place, its picture and whether it is the full screen window.
 */
export function viewerKeyOf(target: ViewerTarget): string {
  return `${target.index}:${target.path}${target.full ? ":full" : ""}`;
}
