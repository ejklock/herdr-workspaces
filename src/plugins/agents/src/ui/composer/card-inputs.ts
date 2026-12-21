// What the input card draws that is data, worked out from what the chat holds at a draw: the menu and the account's
// email, which keys the field gives away to the list of sub-agents and to the sent messages, whether Send is drawn on, the
// running label and the hint that Esc interrupts. Callbacks, focus handles and what only the host reads (the clock, the
// folder, the branch) are not here: the view adds them. Pure: it imports no Herdr and no kit.
import { escInterrupts, type EscapeNow } from "#ui/composer/escape-key.ts";
import { historyKeysLive } from "#ui/composer/input-history.ts";
import { highlightedIn } from "#ui/composer/list-update.ts";
import { menuEmail, menuView, type MenuView } from "#ui/composer/menu.ts";
import { browseOf, type ComposerModel } from "#ui/composer/model.ts";
import type { Card } from "#ui/composer/store.ts";
import { ESC_HINT } from "#chat-view/running-pill.ts";
import type { Status } from "#chat-view/state.ts";
import { listKeysLive, runningLabel } from "#chat-view/subagent-keys.ts";

/** What the chat holds at a draw of the card. */
export type CardFacts = {
  /** The composer as the last draw showed it: its menu, the arrows' browsing, the highlight and whether a press waits. */
  composer: ComposerModel;
  /** The terminal the card acts for. */
  terminal: string;
  /** What the field holds. */
  fieldText: string;
  /** The list's entries in order: `MAIN_ENTRY`, then each listed sub-agent's call id. */
  entries: readonly string[];
  /** What the store says the card draws for the terminal. */
  card: Card;
  /** The agent's status; undefined when it reports none. */
  status: Status | undefined;
  /** How many of the conversation's sub-agents run now. */
  running: number;
  /** Whether the chat shows a sub-agent's conversation instead of the main agent's. */
  subAgentShown: boolean;
  /** Whether the pane shows that sub-agent alone. */
  pinned: boolean;
};

/** What the card draws that is data. */
export type CardInputs = {
  /** What the completion menu shows above the card. */
  menu: MenuView;
  /** The card as drawn: its Send is off from a press until the store reports on it, whatever the store says yet. */
  card: Card;
  /** The signed-in account's email; undefined when it is not known. */
  email: string | undefined;
  /** Whether the list of sub-agents under the card takes ↑, ↓, Enter and Esc from the field. */
  listKeys: boolean;
  /** Whether the field takes ↑ and ↓ for the sent messages. */
  historyKeys: boolean;
  /** What the status line says of the running sub-agents; undefined while none runs. */
  running: string | undefined;
  /** "Esc interrupt" while the next Esc would interrupt the agent; undefined otherwise. */
  escHint: string | undefined;
};

/** What the chat holds for an Esc: the menu and the highlight as the last draw showed them, and what only the screen knows. */
export type EscapeFacts = Pick<CardFacts, "composer" | "entries" | "status" | "subAgentShown" | "pinned"> & {
  /** Whether a stop that succeeded waits for the agent's status to leave working. */
  stopping: boolean;
};

/**
 * What an Esc would find now. A highlight counts while the list still holds its entry.
 *
 * @param {EscapeFacts} facts - What the chat holds.
 * @returns {EscapeNow} What `escapeAction` decides from.
 */
export function escapeNow(facts: EscapeFacts): EscapeNow {
  return {
    menuOpen: menuView(facts.composer.menu).kind !== "closed",
    highlighted: highlightedIn(facts.composer, facts.entries) !== undefined,
    subAgentShown: facts.subAgentShown,
    pinned: facts.pinned,
    stopping: facts.stopping,
    status: facts.status,
  };
}

/**
 * What the card draws that is data.
 *
 * @param {CardFacts} facts - What the chat holds at this draw.
 * @returns {CardInputs} The inputs of the draw that are data.
 */
export function cardInputs(facts: CardFacts): CardInputs {
  const { composer, terminal, fieldText, card } = facts;
  const menu = menuView(composer.menu);
  const menuOpen = menu.kind !== "closed";
  const listKeys = listKeysLive({ fieldText, menuOpen, entries: facts.entries.length });
  const hint = escInterrupts(escapeNow({ ...facts, stopping: card.stopWaits }));
  return {
    menu,
    card: composer.pressed ? { ...card, enabled: false } : card,
    email: menuEmail(composer.menu, terminal),
    listKeys,
    historyKeys: historyKeysLive({ menuOpen, listKeys, text: fieldText, browse: browseOf(composer, terminal) }),
    running: runningLabel(facts.running),
    escHint: hint ? ESC_HINT : undefined,
  };
}
