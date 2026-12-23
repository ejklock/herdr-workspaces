// The sub-agent state's `update`: what each message makes of the model and which commands it asks for. A pane opened for
// a sub-agent keeps it whatever is chosen, and asks for earlier turns while the loaded ones do not name it, as
// `#ui/sub-agent/pinned.ts` says. A message that changes nothing gives back the same model, so nothing is drawn for it;
// so does a press of the pane button and what a command answers, which change nothing shown. A change of the turns drawn
// asks the next draw to take the view to its newest row, and asks no command for it. Pure: it imports no Herdr and no kit.
import { scrollAfter } from "#ui/scroll/update.ts";
import { pinnedStep } from "#ui/sub-agent/pinned.ts";
import type { SubAgentModel, SubAgentMsg, SubAgentStep } from "#ui/sub-agent/model.ts";

/** The model as it is, with nothing to do. */
const unmoved = (model: SubAgentModel): SubAgentStep => [model, []];

/** The sub-agent the pane's props name is shown and is the one the pane keeps. */
const pinnedTo = (model: SubAgentModel, callId: string | undefined): SubAgentStep =>
  callId === model.pinned && callId === model.shown
    ? unmoved(model)
    : [{ ...model, shown: callId, pinned: callId }, []];

/**
 * Another conversation to show: none of its turns is drawn yet. It is chosen by a press, at which the screen moves the
 * keyboard itself, or by the root program for a conversation that no longer names the one shown, which asks for the
 * keyboard in a step of its own.
 */
function chosen(model: SubAgentModel, callId: string | undefined): SubAgentStep {
  if (model.pinned !== undefined || callId === model.shown) return unmoved(model);
  return [{ ...model, shown: callId, turnsDrawn: undefined }, [{ type: "subAgent.open", callId }]];
}

/**
 * The state after a message, and what the host is to do.
 *
 * @param {SubAgentModel} model - The state now.
 * @param {SubAgentMsg} msg - What happened.
 * @returns {SubAgentStep} The state that follows, the same object when nothing changed, and the commands in order.
 */
export function updateSubAgent(model: SubAgentModel, msg: SubAgentMsg): SubAgentStep {
  switch (msg.type) {
    case "pin":
      return pinnedTo(model, msg.callId);
    case "choose":
      return chosen(model, msg.callId);
    case "drawn":
      return msg.turns === model.turnsDrawn
        ? unmoved(model)
        : [{ ...model, turnsDrawn: msg.turns, scrollTo: scrollAfter(model.scrollTo, "newest") }, []];
    case "watch":
      return model.pinned !== undefined && pinnedStep(msg.found, msg.earlier).loadEarlier
        ? [model, [{ type: "subAgent.loadEarlier" }]]
        : unmoved(model);
    case "paneButton":
      return [model, [{ type: "subAgent.openInPane", callId: msg.callId }]];
    case "answered":
      return unmoved(model);
  }
}
