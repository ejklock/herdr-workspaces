// What a message does to the editor pane's model, and the commands it asks for. Pure: no Herdr, no kit.
import { textToShow } from "#editor/document.ts";
import { languageFor, syntaxColors } from "#editor/language.ts";
import { routePane } from "#editor/routing.ts";
import { viewerKey, wheelZoom, type ViewerAction, type ViewerKey } from "#editor/viewer.ts";
import { dropPendingDiagrams, planDiagrams, startNext } from "./diagrams.ts";
import {
  canHandOff,
  unsavedEntry,
  viewerKeyOf,
  type DiagramWindow,
  type DocFacts,
  type EditorPaneCommand,
  type EditorPaneModel,
  type EditorPaneMsg,
  type LoadResult,
  type ViewerModel,
  type ViewerTarget,
} from "./model.ts";
import { fitAction, fitted, stepViewer, viewerOf } from "./viewers.ts";

type Step = readonly [EditorPaneModel, readonly EditorPaneCommand[]];
type Msg<Type extends EditorPaneMsg["type"]> = Extract<EditorPaneMsg, { type: Type }>;

/** The step that changes nothing: the same model object asks for no redraw. */
const stay = (model: EditorPaneModel): Step => [model, []];

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** What the document shows while a file is being read. */
const LOADING: DocFacts = {
  status: { kind: "loading" },
  snapshot: "",
  conflict: undefined,
  failure: undefined,
  notice: undefined,
  handOff: false,
  unlockable: false,
};

/**
 * Whether the keyboard is in the pane this copy owns, which is when a command from the host is meant for it.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @returns {boolean} True when this copy owns a pane and the keyboard is in it.
 */
function active(model: EditorPaneModel): boolean {
  return model.pane !== undefined && model.placement.focused === model.pane;
}

/**
 * Decides which editor pane this copy owns, from what Herdr holds, and asks for its claim to be written when another copy
 * does not hold it already. A focus proof is the pane the keyboard is in.
 *
 * @param {EditorPaneModel} model - The pane's model, with the placement to decide from.
 * @param {string | undefined} proof - The pane the keyboard is in, when a focus proves it is this copy's.
 * @returns {Step} The model with its pane, and the claim to write.
 */
function route(model: EditorPaneModel, proof: string | undefined): Step {
  const { placement } = model;
  const pane = routePane({
    open: [...placement.editors],
    claims: placement.claims,
    token: model.token,
    path: model.path,
    current: model.pane,
    proof,
  });
  const routed = pane === model.pane ? model : { ...model, pane };
  if (pane === undefined || placement.claims[pane]?.token === model.token) return stay(routed);
  return [routed, [{ type: "claimPane", pane, token: model.token, path: model.path, on: model.on }]];
}

/**
 * The step after Herdr's placement was read: this copy's pane is decided again, from the pane the keyboard is in when the
 * read followed an action in the pane, then the action goes on.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @param {Msg<"placementRead">} msg - The placement and why it was read.
 * @returns {Step} The model with its pane, the claim, and the command the action asks for.
 */
function placementRead(model: EditorPaneModel, msg: Msg<"placementRead">): Step {
  const read = { ...model, placement: msg.placement };
  const proof = msg.adopt === undefined ? undefined : msg.placement.focused;
  const [routed, claim] = msg.adopt !== undefined && proof === undefined ? stay(read) : route(read, proof);
  const [done, asked] =
    msg.adopt === "save" ? requestSave(routed) : msg.adopt === "fresh" ? requestHandOff(routed) : stay(routed);
  return [done, [...claim, ...asked]];
}

/** The text is written as typed, when the file is editable, has not changed on disk and no write is waiting for its answer. */
function requestSave(model: EditorPaneModel): Step {
  if (model.saving || model.doc.status.kind !== "editable" || model.doc.conflict !== undefined) return stay(model);
  return [
    { ...model, saving: true },
    [{ type: "write", mode: "save", text: model.text, generation: model.generation }],
  ];
}

/** The text is written over the file that changed on disk, when no write is waiting for its answer. */
function requestOverwrite(model: EditorPaneModel): Step {
  if (model.saving || model.doc.status.kind !== "editable" || model.doc.conflict === undefined) return stay(model);
  return [
    { ...model, saving: true },
    [{ type: "write", mode: "overwrite", text: model.text, generation: model.generation }],
  ];
}

/** The file on another machine is made editable, when it was opened read-only only for being there. */
function requestEdit(model: EditorPaneModel): Step {
  if (!model.doc.unlockable) return stay(model);
  return [model, [{ type: "unlock", generation: model.generation }]];
}

/**
 * Asks for the file to be read again, as the newest load: the field is released, the file's notices and diagrams not drawn are
 * forgotten and every older answer is ignored from now on.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @returns {Step} The model waiting for the answer, and the commands that ask for it.
 */
function requestLoad(model: EditorPaneModel): Step {
  const generation = model.generation + 1;
  const reset = {
    ...dropPendingDiagrams(model),
    generation,
    text: "",
    editing: false,
    picture: undefined,
    pictureNotice: undefined,
    doc:
      model.path === ""
        ? { ...LOADING, status: { kind: "unavailable", message: "No file to open" } as const }
        : LOADING,
  };
  const load: EditorPaneCommand[] =
    model.path === "" ? [] : [{ type: "loadFile", path: model.path, on: model.on, generation, token: model.token }];
  return [reset, [{ type: "releaseField" }, ...load]];
}

/**
 * Saves first; only when the disk then holds the pane's text does a Fresh terminal take this pane's place.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @returns {Step} The model handing off, and the save that comes first; nothing for a pane that cannot hand its file off.
 */
function requestHandOff(model: EditorPaneModel): Step {
  if (model.pane === undefined || model.handingOff || !canHandOff(model)) return stay(model);
  return [{ ...model, handingOff: true }, [{ type: "handOff", text: model.text, generation: model.generation }]];
}

/** What each command the host sends does. */
const HOST_COMMANDS: Readonly<Record<string, (model: EditorPaneModel) => Step>> = {
  save: requestSave,
  overwrite: requestOverwrite,
  reload: requestLoad,
  fresh: requestHandOff,
};

/**
 * A command the host sent to the pane the keyboard is in: the placement it came with decides which pane this copy owns first,
 * and a command for a pane that does not hold the keyboard is not acted on.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @param {Msg<"hostCommand">} msg - The command's name and the placement when it arrived.
 * @returns {Step} The model and what the command asks for.
 */
function hostCommand(model: EditorPaneModel, msg: Msg<"hostCommand">): Step {
  const [routed, claim] = route({ ...model, placement: msg.placement }, undefined);
  if (!active(routed) || !Object.hasOwn(HOST_COMMANDS, msg.command)) return [routed, claim];
  const [done, asked] = HOST_COMMANDS[msg.command]?.(routed) ?? stay(routed);
  return [done, [...claim, ...asked]];
}

/** The options of the text field a document opens. */
function fieldCommand(model: EditorPaneModel, generation: number, facts: DocFacts): EditorPaneCommand[] {
  if (facts.status.kind !== "editable" && facts.status.kind !== "readonly") return [];
  return [
    {
      type: "openField",
      generation,
      options: {
        language: languageFor(model.path),
        value: facts.snapshot,
        readonly: facts.status.kind === "readonly",
        fontFamily: model.font.family,
        fontSize: model.font.size,
        syntax: syntaxColors(model.theme),
      },
    },
  ];
}

/** The load's answer, unless a newer load has begun. */
function fileLoaded(model: EditorPaneModel, msg: Msg<"fileLoaded">): Step {
  if (msg.generation !== model.generation) return stay(model);
  const known = { ...model, local: msg.local };
  const result: LoadResult = msg.result;
  switch (result.kind) {
    case "image":
      return stay({ ...known, picture: result.picture });
    case "imageFailed":
      return stay({ ...known, pictureNotice: result.notice });
    case "document":
      return [
        { ...known, doc: result.facts, text: result.facts.snapshot },
        result.facts.status.kind === "unavailable"
          ? [{ type: "forgetFile", path: model.path, on: model.on }]
          : fieldCommand(model, msg.generation, result.facts),
      ];
    default: {
      const unreachable: never = result;
      return unreachable;
    }
  }
}

/** The model with no write waiting for its answer; the same model when none was. */
function released(model: EditorPaneModel): EditorPaneModel {
  return model.saving ? { ...model, saving: false } : model;
}

/**
 * A write's answer: the file's facts, and the text a formatter wrote when the pane was not edited meanwhile. The write is over
 * whichever load it was asked for, so a save can be asked again; the answer of an older load changes nothing else.
 */
function written(model: EditorPaneModel, msg: Msg<"written">): Step {
  if (msg.generation !== model.generation) return stay(released(model));
  const shown = model.editing ? textToShow(msg.sent, model.text, msg.written) : undefined;
  const next = { ...model, doc: msg.facts, text: shown ?? model.text, saving: false };
  return [next, shown === undefined ? [] : [{ type: "setText", text: shown }]];
}

/** The unlock's answer: the field is opened again, editable, on the text it held; an answer of an older load, or for a file already editable, changes nothing. */
function unlocked(model: EditorPaneModel, msg: Msg<"unlocked">): Step {
  if (msg.generation !== model.generation || model.doc.status.kind !== "readonly") return stay(model);
  return [{ ...model, doc: msg.facts }, fieldCommand(model, msg.generation, msg.facts)];
}

/** The hand-off's answer: the file's facts, the text a formatter wrote, and the terminal that takes the pane's place when the disk holds the text. */
function handedOff(model: EditorPaneModel, msg: Msg<"handedOff">): Step {
  if (msg.generation !== model.generation) return stay({ ...model, handingOff: false });
  const next = { ...model, doc: msg.facts, text: msg.shown ?? model.text };
  const text: EditorPaneCommand[] = msg.shown === undefined ? [] : [{ type: "setText", text: msg.shown }];
  if (!msg.open || model.pane === undefined) return [{ ...next, handingOff: false }, text];
  return [next, [...text, { type: "openInFresh", pane: model.pane, path: model.path }]];
}

/** A write that could not run: the save can be asked again, and the error is shown when the write was for the load being shown. */
function writeFailed(model: EditorPaneModel, generation: number, error: unknown): Step {
  if (generation !== model.generation) return stay(released(model));
  return stay({ ...model, saving: false, doc: { ...model.doc, failure: `Could not save: ${messageOf(error)}` } });
}

/** A command that could not run: a load shows why the file did not open, a write why it did not save, a drawing why it failed. */
function commandFailed(model: EditorPaneModel, msg: Msg<"commandFailed">): Step {
  const { command } = msg;
  switch (command.type) {
    case "loadFile":
      return command.generation !== model.generation
        ? stay(model)
        : stay({
            ...model,
            doc: {
              ...LOADING,
              status: { kind: "unavailable", message: `Could not open the file: ${messageOf(msg.error)}` },
            },
          });
    case "write":
      return writeFailed(model, command.generation, msg.error);
    case "handOff":
      return command.generation !== model.generation
        ? stay({ ...model, handingOff: false })
        : stay({
            ...model,
            handingOff: false,
            doc: { ...model.doc, failure: `Could not save: ${messageOf(msg.error)}` },
          });
    case "drawDiagram":
      return diagramDrawn(model, {
        type: "diagramDrawn",
        key: command.job.key,
        result: { kind: "failed", message: messageOf(msg.error) },
      });
    default:
      return stay(model);
  }
}

/** A diagram's picture, or why there is none, and the next diagram's turn. */
function diagramDrawn(model: EditorPaneModel, msg: Msg<"diagramDrawn">): Step {
  const diagrams = new Map(model.diagrams).set(msg.key, msg.result);
  return startNext({ ...model, diagrams, drawing: undefined });
}

/** A picture's size, once read; each viewer of it is fitted to it. */
function pictureSized(model: EditorPaneModel, msg: Msg<"pictureSized">): Step {
  const { size } = msg;
  if (
    model.sizes.has(msg.path) &&
    model.sizes.get(msg.path)?.width === size?.width &&
    model.sizes.get(msg.path)?.height === size?.height
  )
    return stay(model);
  const sizes = new Map(model.sizes).set(msg.path, size);
  if (size === undefined) return stay({ ...model, sizes });
  const viewers = new Map(
    [...model.viewers].map(([key, viewer]) => [key, viewer.path === msg.path ? fitted(viewer, size) : viewer]),
  );
  return stay({ ...model, sizes, viewers });
}

/** The model with the viewer of a target replaced by what `change` makes of it; the same model when it changes nothing. */
function changeViewer(
  model: EditorPaneModel,
  target: ViewerTarget,
  change: (viewer: ViewerModel, natural: ReturnType<EditorPaneModel["sizes"]["get"]>) => ViewerModel,
): EditorPaneModel {
  const before = viewerOf(model, target);
  const next = change(before, model.sizes.get(target.path));
  if (next === before) return model;
  return { ...model, viewers: new Map(model.viewers).set(viewerKeyOf(target), next) };
}

/** The model with one step done to a target's viewer. */
function stepped(model: EditorPaneModel, target: ViewerTarget, action: ViewerAction): EditorPaneModel {
  return changeViewer(model, target, (viewer, natural) => stepViewer(viewer, natural, action));
}

/** The commands that close the full screen window, when this copy is one. */
function closeWindow(window: DiagramWindow | undefined): EditorPaneCommand[] {
  return window?.overlay === undefined ? [] : [{ type: "closeWindow", id: window.overlay }];
}

/** What a viewer's control or key does: copy the source, open or close the full screen window, or move the picture. */
function perform(model: EditorPaneModel, key: ViewerKey, target: ViewerTarget): Step {
  if (key.kind === "copy") return [model, [{ type: "copyText", text: target.source }]];
  if (key.kind === "fullScreen")
    return target.full
      ? [model, closeWindow(model.window)]
      : [model, [{ type: "openWindow", path: target.path, source: target.source, label: target.label }]];
  return stay(stepped(model, target, key.kind === "fit" ? fitAction(target.full) : key));
}

/** A key in a viewer: escape closes the full screen window, a key the viewer knows is acted on, any other is left alone. */
function viewerKeyed(model: EditorPaneModel, msg: Msg<"viewerKeyed">): Step {
  if (msg.target.full && msg.keystroke === "escape") return [model, closeWindow(model.window)];
  const key = viewerKey(msg.keystroke);
  return key === undefined ? stay(model) : perform(model, key, msg.target);
}

/** The wheel: with Ctrl or Cmd one zoom step per 50 px of delta, keeping the part of a step that is left; otherwise it pans. */
function viewerWheeled(model: EditorPaneModel, msg: Msg<"viewerWheeled">): Step {
  const { target } = msg;
  if (!msg.zoom) return stay(stepped(model, target, { kind: "pan", dx: msg.dx, dy: msg.dy }));
  return stay(
    changeViewer(model, target, (viewer, natural) => {
      const wheel = wheelZoom(viewer.wheel, msg.dy);
      let next: ViewerModel = wheel.remainder === viewer.wheel ? viewer : { ...viewer, wheel: wheel.remainder };
      for (let done = 0; done < Math.abs(wheel.steps); done++)
        next = stepViewer(next, natural, { kind: wheel.steps > 0 ? "in" : "out" });
      return next;
    }),
  );
}

/** The box's measured size; the first measure fits a picture whose size is already known. */
function viewerBoxSized(model: EditorPaneModel, msg: Msg<"viewerBoxSized">): Step {
  const { size } = msg;
  return stay(
    changeViewer(model, msg.target, (viewer, natural) => {
      if (viewer.measured && size.width === viewer.viewport.width && size.height === viewer.viewport.height)
        return viewer;
      const measured = { ...viewer, viewport: size, measured: true };
      return viewer.measured || natural === undefined ? measured : fitted(measured, natural);
    }),
  );
}

/** The step for a message that is about one viewer; undefined for any other message. */
function viewerMsg(model: EditorPaneModel, msg: EditorPaneMsg): Step | undefined {
  switch (msg.type) {
    case "viewerBoxSized":
      return viewerBoxSized(model, msg);
    case "viewerPressed": {
      const key = viewerKeyOf(msg.target);
      const focusAsked = new Set(model.focusAsked).add(key);
      return [
        { ...stepped(model, msg.target, { kind: "dragStart", at: msg.at }), focusAsked },
        [{ type: "viewerFocus", key, take: true }],
      ];
    }
    case "viewerBlockPressed":
      return [model, [{ type: "viewerFocus", key: viewerKeyOf(msg.target), take: true }]];
    case "viewerDragged":
      return stay(stepped(model, msg.target, { kind: "dragMove", at: msg.at }));
    case "viewerReleased":
      return stay(stepped(model, msg.target, { kind: "dragEnd" }));
    case "viewerWheeled":
      return viewerWheeled(model, msg);
    case "viewerKeyed":
      return viewerKeyed(model, msg);
    case "viewerToolbarPressed":
      return perform(model, msg.key, msg.target);
    default:
      return undefined;
  }
}

/** The step for a message that reads what Herdr holds, or brings the file. */
function readingMsg(model: EditorPaneModel, msg: EditorPaneMsg): Step | undefined {
  switch (msg.type) {
    case "placementRead":
      return placementRead(model, msg);
    case "themeRead":
      return stay({ ...model, theme: msg.theme });
    case "fontRead":
      return stay({ ...model, font: msg.font });
    case "typographyRead":
      return stay({ ...model, typography: msg.typography });
    case "hostCommand":
      return hostCommand(model, msg);
    case "fileLoaded":
      return fileLoaded(model, msg);
    default:
      return undefined;
  }
}

/** The step for a message that is what the person did in the pane. */
function pressedMsg(model: EditorPaneModel, msg: EditorPaneMsg): Step | undefined {
  switch (msg.type) {
    case "fieldOpened":
      return fieldOpened(model, msg.generation);
    case "textEdited":
      return textEdited(model, msg.text);
    case "saveKeyPressed":
      return [model, [{ type: "readPlacement", adopt: "save" }]];
    case "freshPressed":
      return [model, [{ type: "readPlacement", adopt: "fresh" }]];
    case "overwritePressed":
      return requestOverwrite(model);
    case "reloadPressed":
      return requestLoad(model);
    case "viewChosen":
      return viewChosen(model, msg.view);
    case "windowClosePressed":
      return [model, closeWindow(model.window)];
    default:
      return undefined;
  }
}

/** The step for a message that is about making a file on another machine editable: the press of Edit, and the answer of the unlock. */
function editMsg(model: EditorPaneModel, msg: EditorPaneMsg): Step | undefined {
  switch (msg.type) {
    case "editPressed":
      return requestEdit(model);
    case "unlocked":
      return unlocked(model, msg);
    default:
      return undefined;
  }
}

/** The step for a message that is the answer of a command. */
function answerMsg(model: EditorPaneModel, msg: EditorPaneMsg): Step | undefined {
  switch (msg.type) {
    case "written":
      return written(model, msg);
    case "handedOff":
      return handedOff(model, msg);
    case "freshOpened":
      return stay({ ...model, handingOff: false });
    case "freshFailed":
      return stay({
        ...model,
        handingOff: false,
        doc: { ...model.doc, failure: `Could not open Fresh: ${msg.message}` },
      });
    case "diagramDrawn":
      return diagramDrawn(model, msg);
    case "pictureSized":
      return pictureSized(model, msg);
    case "viewerFocused":
      return stay({ ...model, focusCount: model.focusCount + 1 });
    case "commandFailed":
      return commandFailed(model, msg);
    default:
      return undefined;
  }
}

/** The field of a generation is open: the pane edits only when it is the generation being shown. */
function fieldOpened(model: EditorPaneModel, generation: number): Step {
  return generation === model.generation ? stay({ ...model, editing: true }) : stay(model);
}

/** The field's text changed: the model holds it, or is left as it is when it already shows it. */
function textEdited(model: EditorPaneModel, text: string): Step {
  return text === model.text ? stay(model) : stay({ ...model, text });
}

/** The person chose the preview or the source. */
function viewChosen(model: EditorPaneModel, view: EditorPaneModel["view"]): Step {
  return view === model.view ? stay(model) : stay({ ...model, view });
}

/** The step for a message, from the first group that knows it; a message none knows changes nothing. */
function reduce(model: EditorPaneModel, msg: EditorPaneMsg): Step {
  return (
    viewerMsg(model, msg) ??
    readingMsg(model, msg) ??
    pressedMsg(model, msg) ??
    editMsg(model, msg) ??
    answerMsg(model, msg) ??
    stay(model)
  );
}

/**
 * Which entry this pane publishes as unsaved: it is written when it differs from the one last published. The entry of a pane
 * this copy no longer owns is released with the source that holds it, not here.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @returns {Step} The model that records what was published, and the command that publishes it.
 */
function publish(model: EditorPaneModel): Step {
  const { pane, published } = model;
  if (pane === undefined) return published === undefined ? stay(model) : stay({ ...model, published: undefined });
  const entry = unsavedEntry(model);
  if (published?.pane === pane && published.entry?.path === entry?.path && published.entry?.on === entry?.on)
    return stay(model);
  return [{ ...model, published: { pane, entry } }, [{ type: "publishUnsaved", pane, entry }]];
}

/** Whether something the preview's diagrams depend on changed. */
function previewChanged(before: EditorPaneModel, after: EditorPaneModel): boolean {
  return (
    before.text !== after.text ||
    before.view !== after.view ||
    before.theme !== after.theme ||
    before.typography !== after.typography ||
    before.editing !== after.editing ||
    before.diagrams !== after.diagrams
  );
}

/**
 * The model after one message and the commands it asks for. What a message changes decides, once it is done, which unsaved
 * entry the pane publishes and which diagrams the preview wants.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @param {EditorPaneMsg} msg - What happened.
 * @returns {readonly [EditorPaneModel, readonly EditorPaneCommand[]]} The next model, the same object when nothing changed, and the commands to run.
 */
export function update(model: EditorPaneModel, msg: EditorPaneMsg): Step {
  const [reduced, commands] = reduce(model, msg);
  const [published, unsaved] = publish(reduced);
  const [planned, diagrams] = previewChanged(model, published) ? planDiagrams(published) : stay(published);
  return [planned, [...commands, ...unsaved, ...diagrams]];
}
