// What a message does to the workspace dialog's model, and the commands it asks for. Pure: no Herdr, no kit.
import { ACTIVE_KEY } from "#ui/switcher/keys.ts";
import type { DialogCommand, DialogModel, DialogMsg } from "./model.ts";
import { followNameEntry, isNameEntryMsg } from "./name-entry.ts";
import type { StoreChange, StoreWrittenMsg } from "./store-change.ts";

type Step = readonly [DialogModel, readonly DialogCommand[]];

/** Asks for one change of the store file and keeps the dialog open until the write settles; a second ask meanwhile does nothing. */
function write(model: DialogModel, change: StoreChange): Step {
  if (model.saving) return [model, []];
  return [{ ...model, saving: true }, [{ type: "changeStore", change }]];
}

/** Saves the fields as they stand: a new workspace, or the edit of the one the dialog opened for. */
function save(model: DialogModel): Step {
  const { name, icon, color, machine } = model;
  return write(model, { kind: "saveWorkspace", id: model.id, fields: { name, icon, color, machine } });
}

/**
 * The step after a change was written: the workspace a save made becomes the active one, and one that was deleted stops being
 * the active one, before the dialog closes.
 */
function written(model: DialogModel, msg: StoreWrittenMsg): Step {
  const after: DialogCommand[] = [];
  if (msg.change.kind === "saveWorkspace" && msg.created !== undefined) {
    after.push({ type: "setShared", key: ACTIVE_KEY, value: msg.created });
  }
  if (msg.change.kind === "deleteWorkspace") after.push({ type: "releaseActive", id: msg.change.id });
  return [{ ...model, saving: false }, [...after, { type: "closeOverlay", id: model.overlay }]];
}

/** The messages that only change what the dialog shows or has picked, and ask for nothing. */
type FieldMsg = Extract<
  DialogMsg,
  {
    readonly type:
      | "nameFocusRead"
      | "iconChosen"
      | "colorChosen"
      | "coreChosen"
      | "coresListed"
      | "coresFailed"
      | "deleteRequested";
  }
>;

const FIELD_MSGS: ReadonlySet<string> = new Set([
  "nameFocusRead",
  "iconChosen",
  "colorChosen",
  "coreChosen",
  "coresListed",
  "coresFailed",
  "deleteRequested",
]);

const isFieldMsg = (msg: DialogMsg): msg is FieldMsg => FIELD_MSGS.has(msg.type);

/** The model with what the person picked or what was read; the same object when the keyboard did not move. */
function withField(model: DialogModel, msg: FieldMsg): DialogModel {
  switch (msg.type) {
    case "nameFocusRead":
      return msg.focused === model.nameFocused ? model : { ...model, nameFocused: msg.focused };
    case "iconChosen":
      return { ...model, icon: msg.icon };
    case "colorChosen":
      return { ...model, color: msg.color };
    case "coreChosen":
      return { ...model, machine: msg.machine, error: undefined };
    case "coresListed":
      return { ...model, cores: { kind: "listed", cores: msg.cores } };
    case "coresFailed":
      return { ...model, cores: { kind: "failed", message: msg.message } };
    case "deleteRequested":
      return { ...model, confirming: true };
  }
}

/** The step after an Enter count was read: it acts only when the count rose. */
function submitted(model: DialogModel, count: number): Step {
  return count === model.submits ? [model, []] : save({ ...model, submits: count });
}

/** The step after Confirm delete: it deletes the workspace the dialog was opened for; a dialog that makes one has none. */
function confirmedDelete(model: DialogModel): Step {
  return model.id === undefined ? [model, []] : write(model, { kind: "deleteWorkspace", id: model.id });
}

/**
 * The model after one message and the commands it asks for. Enter in the field and the Save button both save; Delete asks to be
 * confirmed before it writes; picking an icon, a color or a core leaves a reason that is shown.
 *
 * @param {DialogModel} model - The dialog's model.
 * @param {DialogMsg} msg - The message.
 * @returns {readonly [DialogModel, readonly DialogCommand[]]} The model, the same object when nothing changed, and the commands.
 */
export function update(model: DialogModel, msg: DialogMsg): Step {
  if (isNameEntryMsg(msg)) return followNameEntry(model, msg);
  if (isFieldMsg(msg)) return [withField(model, msg), []];
  switch (msg.type) {
    case "submitsRead":
      return submitted(model, msg.count);
    case "saveRequested":
      return save(model);
    case "deleteConfirmed":
      return confirmedDelete(model);
    case "storeWritten":
      return written(model, msg);
  }
}
