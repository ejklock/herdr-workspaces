// The badge colors of the spaces: each space keeps the color it was given, and a space with none takes the palette color
// the fewest spaces use. Pure: it imports no Herdr and no kit.

import { sameData } from "#ui/spaces/data.ts";
import type { Command, Model, SpaceFacts, Step } from "#ui/spaces/model.ts";

/** The shared key the colors are kept under, so every copy of the list gives a space the same color. */
export const COLORS_KEY = "space.colors";

const PALETTE = ["ansi6", "ansi3", "ansi4", "ansi5", "ansi2", "ansi1"] as const;

/**
 * The colors of the spaces that are listed: the ones kept, without those of spaces that are gone, plus the least used palette
 * color for each space that had none. The space named `~` (the home folder) is left without one.
 *
 * @param {Readonly<Record<string, string>>} stored - The colors the shared key holds, by space id.
 * @param {readonly SpaceFacts[]} spaces - The spaces the host lists.
 * @returns {Record<string, string>} The colors.
 */
export function assignColors(
  stored: Readonly<Record<string, string>>,
  spaces: readonly SpaceFacts[],
): Record<string, string> {
  const ids = new Set(spaces.map((s) => s.id));
  const colors = Object.fromEntries(Object.entries(stored).filter(([id]) => ids.has(id)));
  for (const space of spaces) {
    if (colors[space.id] || space.name === "~") continue;
    const uses = (color: string): number => Object.values(colors).filter((v) => v === color).length;
    colors[space.id] = PALETTE.reduce((best, color) => (uses(color) < uses(best) ? color : best));
  }
  return colors;
}

/**
 * The model after a write of the colors settled: it landed (the shared colors were read back) or it failed. Either way none
 * is pending, so the next change of the readings asks again for whatever differs.
 *
 * @param {Model} model - The model.
 * @returns {Model} The model with no write pending; the same one when none was.
 */
export function writeSettled(model: Model): Model {
  return model.colorsPending ? { ...model, colorsPending: false } : model;
}

/**
 * The model with the badge colors its spaces call for, and the command that writes them whenever they differ from the
 * shared ones. One write is asked for at a time: while it is pending, a change of the spaces only updates the colors the
 * badges draw, and the latest are written once the shared colors have been read back.
 *
 * @param {Model} model - The model.
 * @returns {Step} The model, the same one when its colors are right, and the write.
 */
export function withColors(model: Model): Step {
  const colors = assignColors(model.sharedColors, model.spaces);
  const drawn = sameData(colors, model.colors) ? model : { ...model, colors };
  if (sameData(colors, model.sharedColors) || drawn.colorsPending) return [drawn, []];
  const write: Command = { type: "setShared", key: COLORS_KEY, value: colors };
  return [{ ...drawn, colorsPending: true }, [write]];
}
