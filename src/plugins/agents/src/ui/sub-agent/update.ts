// The sub-agent state's `update`: what each message makes of the model and which commands it asks for. A pane opened for
// a sub-agent keeps it whatever is chosen, and asks for earlier turns while the loaded ones do not name it, as
// `#ui/sub-agent/pinned.ts` says. A message that changes nothing gives back the same model, so nothing is drawn for it;
// so does a press of the pane button and what a command answers, which change nothing shown. While the view
// follows its newest row, a change of the turns drawn and a look that finds it short of its end, as after a turn's calls
// grew, each ask the next draw to take it there, and ask no command for it. Pure: it imports no Herdr and no kit.
import type { AreaLook } from "#ui/scroll/model.ts";
import { followArea, followAsked, newestAsked } from "#ui/scroll/update.ts";
import { pinnedStep } from "#ui/sub-agent/pinned.ts";
import type { PinnedLook, SubAgentModel, SubAgentMsg, SubAgentStep } from "#ui/sub-agent/model.ts";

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
  return [{ ...model, shown: callId, turnsDrawn: undefined, following: true }, [{ type: "subAgent.open", callId }]];
}

/** The list under the card as the person left it, unfolded or folded. */
const listed = (model: SubAgentModel, open: boolean): SubAgentStep =>
  open === model.listOpen ? unmoved(model) : [{ ...model, listOpen: open }, []];

/** A pane opened for a sub-agent asks for earlier turns while the loaded ones do not name it. */
const watched = (model: SubAgentModel, { found, earlier }: PinnedLook): SubAgentStep =>
  model.pinned !== undefined && pinnedStep(found, earlier).loadEarlier
    ? [model, [{ type: "subAgent.loadEarlier" }]]
    : unmoved(model);

/** Another count of turns drawn, which a view that follows its newest row goes on to show. */
function drawnWith(model: SubAgentModel, turns: number): SubAgentStep {
  if (turns === model.turnsDrawn) return unmoved(model);
  const drawn = { ...model, turnsDrawn: turns };
  return [model.following ? newestAsked(drawn) : drawn, []];
}

/** A look at the view's area, which counts once a draw showed the sub-agent: until then the area is another's. */
function looked(model: SubAgentModel, area: AreaLook): SubAgentStep {
  if (!area.tracked || model.turnsDrawn === undefined) return unmoved(model);
  const { pinned: following, scrollToBottom } = followArea(model.following, area, false);
  const held = following === model.following ? model : { ...model, following };
  return [scrollToBottom ? followAsked(held, area) : held, []];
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
    case "list":
      return listed(model, msg.open);
    case "drawn":
      return drawnWith(model, msg.turns);
    case "look":
      return looked(model, msg.area);
    case "watch":
      return watched(model, msg);
    case "paneButton":
      return [model, [{ type: "subAgent.openInPane", callId: msg.callId }]];
    case "answered":
      return unmoved(model);
  }
}
