// What a message does to the chooser's model, and the commands it asks for. Pure: no Herdr, no kit.
import { folderListMessage, parseFolderList } from "#kernel/folders.ts";
import { canCreate, createFolder, entriesOf } from "./entries.ts";
import { START_FOLDER, type FolderChooserCommand, type FolderChooserModel, type FolderChooserMsg } from "./model.ts";

type Step = readonly [FolderChooserModel, readonly FolderChooserCommand[]];

/** The step that changes nothing: the same model object asks for no redraw. */
const stay = (model: FolderChooserModel): Step => [model, []];

/**
 * Asks for a listing of `path`: it becomes the newest request, so every older answer is ignored from now on.
 *
 * @param {FolderChooserModel} model - The chooser's model.
 * @param {string} path - `~` or a path on the machine.
 * @returns {Step} The model waiting for the listing, and the command that asks for it.
 */
function list(model: FolderChooserModel, path: string): Step {
  const request = model.request + 1;
  return [
    { ...model, request, requested: path, pending: true },
    [{ type: "listFolder", machine: model.machine, path, hidden: model.hidden, request }],
  ];
}

/** What a listing's answer wrote, as the text `parseFolderList` takes. */
function stdoutOf(outcome: unknown): unknown {
  return typeof outcome === "object" && outcome !== null && "stdout" in outcome ? outcome.stdout : undefined;
}

/**
 * Applies the answer of the newest listing: a listing shows its folder and fills the field; a failure keeps the last listing
 * and says why. An answer for an older request, or one that comes after the listing was given up, changes nothing.
 *
 * @param {FolderChooserModel} model - The chooser's model.
 * @param {number} request - The number of the listing that answered, or ran out of time.
 * @param {unknown} outcome - What `exec` resolved with or rejected with; nothing when the listing ran out of time.
 * @returns {Step} The model and the command that puts the resolved folder in the field.
 */
function listed(model: FolderChooserModel, request: number, outcome: unknown): Step {
  if (request !== model.request || !model.pending) return stay(model);
  const path = model.requested;
  const message = folderListMessage(outcome, model.machine, path);
  const parsed = message === undefined ? parseFolderList(stdoutOf(outcome)) : undefined;
  if (parsed === undefined) {
    return [{ ...model, pending: false, message: message ?? `Could not list ${path} on ${model.machine}` }, []];
  }
  return [
    {
      ...model,
      pending: false,
      message: undefined,
      folder: parsed.folder,
      rows: parsed.rows,
      more: parsed.more,
      at: -1,
      text: parsed.folder,
    },
    [{ type: "setField", text: parsed.folder }],
  ];
}

/**
 * The person changed the field's text: a listing still pending must not overwrite it, and the text was not listed.
 *
 * @param {FolderChooserModel} model - The chooser's model.
 * @param {string} text - What the field holds now.
 * @returns {Step} The model, the same object when the field already held the text.
 */
function typed(model: FolderChooserModel, text: string): Step {
  if (text === model.text) return stay(model);
  const edited = { ...model, text, at: -1 };
  return [model.pending ? { ...edited, request: model.request + 1, pending: false } : edited, []];
}

/**
 * The field gained or lost the keyboard.
 *
 * @param {FolderChooserModel} model - The chooser's model.
 * @param {boolean} focused - Whether the field has the keyboard now.
 * @returns {Step} The model, the same object when the field already was in that state.
 */
function focusMoved(model: FolderChooserModel, focused: boolean): Step {
  return focused === model.fieldFocused ? stay(model) : [{ ...model, fieldFocused: focused }, []];
}

/**
 * The selection after an arrow key: down to the last row, up to none.
 *
 * @param {FolderChooserModel} model - The chooser's model.
 * @param {"up" | "down"} direction - The arrow pressed.
 * @returns {Step} The model, the same object when the selection stays.
 */
function arrowed(model: FolderChooserModel, direction: "up" | "down"): Step {
  const count = entriesOf(model).length;
  if (count === 0) return stay(model);
  const at = direction === "down" ? Math.min(model.at + 1, count - 1) : Math.max(model.at - 1, -1);
  return at === model.at ? stay(model) : [{ ...model, at }, []];
}

/**
 * Makes the space in the folder "Create space" would use, then closes the dialog. The space is asked for before the dialog
 * closes, since Herdr cancels an overlay's unfinished tasks once it closes.
 *
 * @param {FolderChooserModel} model - The chooser's model.
 * @returns {Step} The model marked as made and the two commands; nothing when creating is refused or already done.
 */
function makeSpace(model: FolderChooserModel): Step {
  const folder = createFolder(model);
  if (!canCreate(model) || folder === undefined) return stay(model);
  return [
    { ...model, made: true },
    [
      { type: "run", name: "space.new", args: { ...model.create, folder } },
      { type: "closeOverlay", id: model.overlay },
    ],
  ];
}

/** What a person chooses with a click or a key, as against what the field and the machine report. */
type Choice = Extract<
  FolderChooserMsg,
  { type: "hiddenToggled" | "arrowPressed" | "rowSelected" | "folderEntered" | "spaceRequested" | "cancelled" }
>;

/**
 * The model after a person's choice and the commands it asks for.
 *
 * @param {FolderChooserModel} model - The chooser's model.
 * @param {Choice} msg - The choice.
 * @returns {Step} The model, the same object when nothing changed, and the commands.
 */
function choose(model: FolderChooserModel, msg: Choice): Step {
  switch (msg.type) {
    case "hiddenToggled":
      // The path still being listed is listed again with the new setting; else the path in the field.
      return list(
        { ...model, hidden: !model.hidden },
        model.pending ? model.requested : model.text.trim() || START_FOLDER,
      );
    case "arrowPressed":
      return arrowed(model, msg.direction);
    case "rowSelected":
      return [{ ...model, at: msg.index }, []];
    case "folderEntered":
      return list(model, msg.path);
    case "spaceRequested":
      return makeSpace(model);
    case "cancelled":
      return [model, [{ type: "closeOverlay", id: model.overlay }]];
  }
}

/**
 * The model after one message and the commands it asks for.
 *
 * @param {FolderChooserModel} model - The chooser's model.
 * @param {FolderChooserMsg} msg - The message.
 * @returns {readonly [FolderChooserModel, readonly FolderChooserCommand[]]} The model, the same object when nothing changed, and the commands.
 */
export function update(model: FolderChooserModel, msg: FolderChooserMsg): Step {
  switch (msg.type) {
    case "themeRead":
      return [{ ...model, theme: msg.theme }, []];
    case "typed":
      return typed(model, msg.text);
    case "submitted": {
      const entry = entriesOf(model)[model.at];
      return list(model, entry === undefined ? model.text.trim() : entry.path);
    }
    case "fieldFocusChanged":
      return focusMoved(model, msg.focused);
    case "listed":
      return listed(model, msg.request, msg.outcome);
    case "listWaitedTooLong":
      return listed(model, msg.request, undefined);
    case "refocusDue":
      return [{ ...model, refocusing: false }, [{ type: "focusField" }]];
    default:
      return choose(model, msg);
  }
}
