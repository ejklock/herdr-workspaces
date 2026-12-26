// When a chat marks its agent's turn as looked at. Herdr writes the label `herdr.seen` for an agent whose terminal is on screen
// in the active window; a chat stands in for that terminal, so it writes the label by the same rule (Herdr's `docs/labels.md`):
// only to raise it, and once for each turn while the chat stays in front of the person, so that a "mark unread" of another
// client is not undone by a screen nobody watches. Pure.
import type { AgentTurns } from "@herdr-ade/kernel";

/** What a drawn chat reads of its agent's turns, and whether its window is the one in front. */
export type TurnsSeen = AgentTurns & { readonly active: boolean };

/** What a look at the turns gives: the turn looked at since the window came to the front, and the one to mark, if any. */
export type LookedTurn = { readonly looked: number | undefined; readonly mark: number | undefined };

/**
 * Decides what a drawn chat marks.
 *
 * @param {number | undefined} looked - The turn it looked at last since it came to the front.
 * @param {TurnsSeen} seen - What the draw read.
 * @returns {LookedTurn} The turn looked at now, and the turn to write; undefined when there is nothing to write.
 */
export function lookedTurn(looked: number | undefined, { active, turn, seen }: TurnsSeen): LookedTurn {
  if (!active) return { looked: undefined, mark: undefined };
  if (turn === undefined || turn === looked) return { looked, mark: undefined };
  return { looked: turn, mark: seen === undefined || seen < turn ? turn : undefined };
}
