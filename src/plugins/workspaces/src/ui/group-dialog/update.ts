// What a message does to the group dialog's model, and the commands it asks for. Pure: no Herdr, no kit.
import { followNameEntry, isNameEntryMsg } from "#ui/dialog/name-entry.ts";
import type { GroupDialogCommand, GroupDialogModel, GroupDialogMsg } from "./model.ts";

type Step = readonly [GroupDialogModel, readonly GroupDialogCommand[]];

/** Asks for the rename or the new group, and keeps the dialog open until the write settles; a second ask meanwhile does nothing. */
function save(model: GroupDialogModel): Step {
  if (model.saving) return [model, []];
  const change: GroupDialogCommand =
    model.group === undefined
      ? { type: "changeStore", change: { kind: "newGroup", name: model.name, space: model.space } }
      : { type: "changeStore", change: { kind: "renameGroup", group: model.group, name: model.name } };
  return [{ ...model, saving: true }, [change]];
}

/**
 * The model after one message and the commands it asks for. Enter in the field and the Save button both save; the dialog
 * closes once the write settles.
 *
 * @param {GroupDialogModel} model - The dialog's model.
 * @param {GroupDialogMsg} msg - The message.
 * @returns {readonly [GroupDialogModel, readonly GroupDialogCommand[]]} The model, the same object when nothing changed, and the commands.
 */
export function update(model: GroupDialogModel, msg: GroupDialogMsg): Step {
  if (isNameEntryMsg(msg)) return followNameEntry(model, msg);
  switch (msg.type) {
    case "submitsRead":
      return msg.count === model.submits ? [model, []] : save({ ...model, submits: msg.count });
    case "saveRequested":
      return save(model);
    case "storeWritten":
      return [{ ...model, saving: false }, [{ type: "closeOverlay", id: model.overlay }]];
  }
}
