// Which spaces the list draws. A space made while the list runs waits (at most a moment) for its git, so that a worktree
// appears under its repo instead of jumping there. Pure: it imports no Herdr and no kit.

import { placeKey } from "#ui/spaces/listing.ts";
import type { Model } from "#ui/spaces/model.ts";

/** How long a new space waits for its git before it is drawn anyway, in milliseconds. */
export const GIT_WAIT_MS = 1500;

/**
 * The model with the spaces that are ready to be drawn added to the shown ones: a space is ready once git has answered for its
 * place, or, when `now` is given, once it has been waiting longer than `GIT_WAIT_MS` since it was first seen. A space first
 * seen at `now` starts waiting then.
 *
 * @param {Model} model - The model.
 * @param {number | undefined} now - The time now in milliseconds, when the caller has a clock; the wait counts only with it.
 * @returns {Model} The model, the same one when nothing became ready and no space started waiting.
 */
export function promoteShown(model: Model, now?: number): Model {
  const waiting = model.spaces.filter((s) => !model.shown.has(s.id));
  if (waiting.length === 0) return model;
  const born: Record<string, number> = { ...model.born };
  const shown = new Set(model.shown);
  for (const space of waiting) {
    if (now !== undefined) born[space.id] ??= now;
    const first = born[space.id];
    const waited = now !== undefined && first !== undefined && now - first > GIT_WAIT_MS;
    if (placeKey(space, model.panes) in model.git || waited) {
      shown.add(space.id);
      delete born[space.id];
    }
  }
  const same = shown.size === model.shown.size && JSON.stringify(born) === JSON.stringify(model.born);
  return same ? model : { ...model, shown, born };
}
