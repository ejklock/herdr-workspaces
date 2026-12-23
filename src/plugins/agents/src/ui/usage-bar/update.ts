// The usage bar's `update`: what each message makes of the model and which commands it asks for. A message that changes
// nothing gives back the same model. The usage is asked for while the bar is shown, and a hidden bar holds no snapshot.
// Pure: it imports no Herdr and no kit.
import type { UsageSnapshot } from "@herdr-ade/agent-port";
import type { UsageBarModel, UsageBarMsg, UsageBarStep } from "#ui/usage-bar/model.ts";

/** The model as it is, with nothing to do. */
const unmoved = (model: UsageBarModel): UsageBarStep => [model, []];

function shown(model: UsageBarModel): UsageBarStep {
  if (model.shown) return unmoved(model);
  return [{ ...model, shown: true }, [{ type: "usageBar.want" }]];
}

function unshown(model: UsageBarModel): UsageBarStep {
  if (!model.shown) return unmoved(model);
  return [{ ...model, shown: false, snapshot: null }, [{ type: "usageBar.unwant" }]];
}

/** A snapshot that arrives while the bar is hidden is late, so it is left out. */
function told(model: UsageBarModel, snapshot: UsageSnapshot | null): UsageBarStep {
  if (!model.shown || snapshot === model.snapshot) return unmoved(model);
  return [{ ...model, snapshot }, []];
}

function ticked(model: UsageBarModel, now: number): UsageBarStep {
  return now === model.now ? unmoved(model) : [{ ...model, now }, []];
}

function resized(model: UsageBarModel, width: number): UsageBarStep {
  const kept = Math.max(0, width);
  return kept === model.width ? unmoved(model) : [{ ...model, width: kept }, []];
}

/**
 * The state after a message, and what the host is to do.
 *
 * @param {UsageBarModel} model - The state now.
 * @param {UsageBarMsg} msg - What happened.
 * @returns {UsageBarStep} The state that follows, the same object when nothing changed, and the commands in order.
 */
export function updateUsageBar(model: UsageBarModel, msg: UsageBarMsg): UsageBarStep {
  switch (msg.type) {
    case "usageBar.shown":
      return shown(model);
    case "usageBar.unshown":
      return unshown(model);
    case "usageBar.snapshot":
      return told(model, msg.snapshot);
    case "usageBar.tick":
      return ticked(model, msg.now);
    case "usageBar.resized":
      return resized(model, msg.width);
  }
}
