// The running pill's `update`: what a look of its watch makes of the pill's model. Which mark a status draws, when an
// ended turn is stamped and how long Done shows are `running-pill.ts`'s. A look that changes neither the status, the Done
// time nor what is drawn gives back the same model, so nothing is drawn for it. Pure: it imports no Herdr and no kit.
import type { PillMark, PillModel, PillSeen } from "#ui/pill/model.ts";
import { doneSeenAt, pillShape, pillView, type PillInput } from "#ui/pill/running-pill.ts";

const HIDDEN: PillMark = { kind: "hidden" };

/** What of the pill's input decides its mark. */
type MarkFacts = Pick<PillInput, "status" | "doneSince" | "now">;

/**
 * The mark of a status at a look's time. The turn's times, the running sub-agents and the Esc hint change only the pill's
 * words, which no mark draws, so none is given. A Done that has faded stays faded, whatever the clock says afterwards.
 *
 * @param {PillModel} model - The pill before the look.
 * @param {MarkFacts} facts - The status and the time of the look, and the Done time held after it.
 * @returns {PillMark} The mark; hidden where `pillView` draws no pill.
 */
function markOf(model: PillModel, facts: MarkFacts): PillMark {
  const view = pillView({ ...facts, startedAt: null, endedAt: null, running: 0, escInterrupts: false });
  if (view.kind === "hidden") return HIDDEN;
  const faded = facts.doneSince === model.doneSince && model.mark.kind === "done" && !model.mark.visible;
  return { kind: view.kind, visible: view.visible && !faded };
}

/**
 * The pill after a look of its watch.
 *
 * @param {PillModel} model - The pill before.
 * @param {PillSeen} seen - The status and the time read, and whether the chat shows a conversation.
 * @returns {PillModel} The pill after, the same one when the look changed nothing.
 */
export function updatePill(model: PillModel, seen: PillSeen): PillModel {
  const { status, at, conversation } = seen;
  const doneSince = doneSeenAt({ before: model.status, now: status, at, since: model.doneSince });
  const mark = conversation ? markOf(model, { status, doneSince, now: at }) : HIDDEN;
  const same = status === model.status && doneSince === model.doneSince && pillShape(mark) === pillShape(model.mark);
  return same ? model : { status, doneSince, mark };
}
