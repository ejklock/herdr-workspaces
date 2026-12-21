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
 * @returns {{ colors: Record<string, string>, changed: boolean }} The colors, and whether they differ from what is stored.
 */
export function assignColors(
  stored: Readonly<Record<string, string>>,
  spaces: readonly SpaceFacts[],
): { colors: Record<string, string>; changed: boolean } {
  const ids = new Set(spaces.map((s) => s.id));
  const colors = Object.fromEntries(Object.entries(stored).filter(([id]) => ids.has(id)));
  let changed = Object.keys(colors).length !== Object.keys(stored).length;
  for (const space of spaces) {
    if (colors[space.id] || space.name === "~") continue;
    const uses = (color: string): number => Object.values(colors).filter((v) => v === color).length;
    colors[space.id] = PALETTE.reduce((best, color) => (uses(color) < uses(best) ? color : best));
    changed = true;
  }
  return { colors, changed };
}

/**
 * The model with the badge colors its spaces call for, and the command that writes them when they differ from the shared
 * ones. The colors are written when the list first works them out, not again for each reading that still shows the old ones
 * while the write has not landed.
 *
 * @param {Model} model - The model.
 * @returns {Step} The model, the same one when its colors are right, and the write.
 */
export function withColors(model: Model): Step {
  const { colors, changed } = assignColors(model.sharedColors, model.spaces);
  if (sameData(colors, model.colors)) return [model, []];
  const write: Command[] = changed ? [{ type: "setShared", key: COLORS_KEY, value: colors }] : [];
  return [{ ...model, colors }, write];
}
