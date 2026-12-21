// What a message does to the workspace popup's model, and the commands it asks for. Pure: no Herdr, no kit.
import { nextWindowRequestSeq } from "#kernel/window.ts";
import { ACTIVE_KEY, OPEN_REQUEST_KEY } from "./keys.ts";
import { type SwitcherCommand, type SwitcherModel, type SwitcherMsg } from "./model.ts";
import { followStore, isStoreFollowMsg } from "./store-follow.ts";
import { workspaceDialogSpec } from "./workspace-look.ts";

/**
 * The model after one message and the commands it asks for. Choosing closes the popup after the change it makes; the header,
 * which outlives the popup, opens a window, so a request for one is left in shared state.
 *
 * @param {SwitcherModel} model - The popup's model.
 * @param {SwitcherMsg} msg - The message.
 * @returns {readonly [SwitcherModel, readonly SwitcherCommand[]]} The model, the same object when nothing changed, and the commands.
 */
export function update(model: SwitcherModel, msg: SwitcherMsg): readonly [SwitcherModel, readonly SwitcherCommand[]] {
  if (isStoreFollowMsg(msg)) return followStore(model, msg);
  const close: SwitcherCommand = { type: "closeOverlay", id: model.overlay };
  switch (msg.type) {
    case "themeRead":
      return [{ ...model, theme: msg.theme }, []];
    case "activeRead":
      return [{ ...model, activeId: typeof msg.id === "string" ? msg.id : null }, []];
    case "openRequestRead":
      return [{ ...model, openRequest: msg.request }, []];
    case "workspaceChosen":
      return [model, [{ type: "setShared", key: ACTIVE_KEY, value: msg.id }, close]];
    case "editRequested":
      // The dialog opens before the popup closes, so the dialog's overlay is up when the popup's goes.
      return [model, [{ type: "openOverlay", spec: workspaceDialogSpec(msg.workspace) }, close]];
    case "windowRequested":
      // The seq counts up from the stored one, not a timestamp: a clock set back would write a seq the header ignores.
      return [
        model,
        [
          {
            type: "setShared",
            key: OPEN_REQUEST_KEY,
            value: { id: msg.id, seq: nextWindowRequestSeq(model.openRequest) },
          },
          close,
        ],
      ];
  }
}
