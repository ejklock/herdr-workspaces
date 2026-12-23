// What Esc does in the chat: the first thing that applies of closing the completion menu, clearing the sub-agent
// highlight, leaving a sub-agent's view and, last, interrupting the working agent as the card's Stop button does.

import type { Status } from "#chat-view/state.ts";

/** What Esc does now; "close-menu" is left to the menu's own key, unless the menu opened after the last draw. */
export type EscapeAction = "close-menu" | "clear-highlight" | "leave-sub-agent" | "interrupt" | "none";

/** What the chat holds at an Esc. */
export type EscapeNow = {
  /** Whether the completion menu is open above the card. */
  menuOpen: boolean;
  /** Whether an entry of the sub-agent list is highlighted. */
  highlighted: boolean;
  /** Whether the chat shows a sub-agent's conversation instead of the main agent's. */
  subAgentShown: boolean;
  /** Whether the pane shows that sub-agent alone (opened in a pane of its own), with no main agent to go back to. */
  pinned: boolean;
  /** Whether a stop already succeeded and the agent still works, so another interrupt would be refused. */
  stopping: boolean;
  /** The agent's status; undefined when it reports none. */
  status: Status | undefined;
};

/** How soon after an Esc a second one is the same press: Esc reaches the chat both as the list's key and as a key down. */
export const ESC_SAME_PRESS_MS = 150;

/**
 * The first thing Esc does of: close the completion menu, clear the highlight, leave a sub-agent's view, interrupt the
 * agent. Only an agent that works is interrupted, only from the main agent's view and not again after a stop that succeeded.
 *
 * @param {EscapeNow} now - What the chat holds at the Esc.
 * @returns {EscapeAction} What the Esc does.
 */
export function escapeAction(now: EscapeNow): EscapeAction {
  if (now.menuOpen) return "close-menu";
  if (now.highlighted) return "clear-highlight";
  if (now.subAgentShown) return now.pinned ? "none" : "leave-sub-agent";
  return now.status === "working" && !now.stopping ? "interrupt" : "none";
}

/**
 * Whether the next Esc would interrupt the agent, which is when the chat says "Esc interrupt".
 *
 * @param {EscapeNow} now - What the chat holds now.
 * @returns {boolean} True when the next Esc interrupts.
 */
export function escInterrupts(now: EscapeNow): boolean {
  return escapeAction(now) === "interrupt";
}

/**
 * Whether an Esc at `now` is the press that came at `last`, reaching the chat a second time.
 *
 * @param {number | undefined} last - When the chat last took an Esc, in ms; undefined before the first.
 * @param {number} now - When this Esc came, in ms.
 * @returns {boolean} True when this Esc is to be ignored.
 */
export function sameEscPress(last: number | undefined, now: number): boolean {
  return last !== undefined && now - last < ESC_SAME_PRESS_MS;
}
