// What a person's presses on the chat send the program: the input card and its completion menu, the messages queued behind
// a turn, the list of sub-agents, the sent messages, the request card, and Esc. Each reads what it carries at the press
// itself (the field, the terminal the card acts for, the agent's status there), since the chat may have moved on since the
// last draw. A press changes nothing here: the program decides from its message.
import type { TextareaState } from "gpui-base";
import { historyOf, onFirstLine, pressHistoryKey, type HistoryKey } from "#ui/composer/input-history.ts";
import { menuView, type MenuKey } from "#ui/composer/menu.ts";
import type { ComposerMsg, HistoryReading } from "#ui/composer/model.ts";
import type { Button, Composer } from "#ui/composer/store.ts";
import type { BetweenDraws } from "#ui/conversation/between-draws.ts";
import type { DrawnFrame } from "#ui/conversation/drawn-frame.ts";
import type { SubAgentModel } from "#ui/sub-agent/model.ts";
import { pressCardKey, type CardKey } from "#chat-view/request-card.ts";
import type { KeyboardWatch } from "#chat-view/scroll.ts";
import type { ChatSession } from "#chat-view/session.ts";
import { MAIN_ENTRY, type ListKey } from "#chat-view/subagent-keys.ts";
import { listedSubAgents } from "#chat-view/subagent-lines.ts";

/** What the presses read, and where they send. */
export type PressParts = {
  readonly frame: Pick<DrawnFrame, "model" | "subAgent" | "send" | "holds">;
  readonly between: Pick<BetweenDraws, "terminal" | "target" | "button" | "turns" | "pending" | "menuSeen">;
  readonly keyboard: {
    /** The input card's field, whose kit state is another one after the field was made again. */
    readonly field: { readonly state: () => Pick<TextareaState, "value" | "selected_range" | "focus"> };
    /** The field for the person's own words. */
    readonly ownField: Pick<TextareaState, "value" | "selected_range" | "set_selected_range" | "focus">;
  };
  /** Which asks for the keyboard are over: a press that gives it away ends them. */
  readonly asks: Pick<KeyboardWatch, "pressed">;
  readonly session: Pick<ChatSession, "state">;
  readonly composer: Pick<Composer, "card">;
  /** The time an Esc and a key of the request card are told by. */
  readonly clock: { now(): number };
};

/** The presses of the input card, of its menu and of the messages queued behind a turn. */
export type CardPresses = {
  /** One of the menu's keys, or Enter with the menu closed: the menu picks, moves or closes, or leaves Enter to be sent. */
  readonly menuKey: (key: MenuKey) => void;
  /** A click on the menu's row drawn at the index: picks it. */
  readonly menuRow: (index: number) => void;
  /**
   * Sends the draft or stops the turn, as the card's button says: the button is the one the card showed when it was drawn,
   * and a press that reaches the store after the card turned into another button does nothing.
   */
  readonly card: (button: Button) => void;
  /** Sends the draft although the terminal's prompt holds text, after the card said so; with the button drawn, as `card`. */
  readonly sendAnyway: (button: Button) => void;
  /** Cmd or Ctrl and Enter in the field: the send that Enter does not do, which is queueing while the person's choice is Steer. */
  readonly sendOther: () => void;
  /** Puts a queued message back in the draft, when the draft is empty. */
  readonly editQueued: (id: number) => void;
  readonly removeQueued: (id: number) => void;
  /** Sends a queued message at once, into the running turn. */
  readonly sendQueuedNow: (id: number) => void;
  /** Opens the file picker and attaches what the person chooses to the terminal the card acts for. */
  readonly chooseFiles: () => void;
  /** Attaches files dropped on the card to the terminal it acts for. */
  readonly dropFiles: (paths: string[]) => void;
  readonly removeFile: (path: string) => void;
};

/** The keys of the chat that are not the card's own: the list's, the sent messages' and Esc. */
export type KeyPresses = {
  /**
   * One of the list's keys, pressed in the empty field: the program takes it with what the press saw, and the list it
   * moves, the sent message ↑ brings back while none is highlighted, or Enter it leaves to the field are its decision from
   * the highlight it holds. Esc is the chat's own Esc.
   */
  readonly fieldListKey: (key: ListKey) => void;
  /**
   * One of the list's keys, pressed in a sub-agent's view in place of the pane, which draws no field to bring a sent
   * message back into: the program moves the highlight or opens the entry. Esc is the chat's own Esc.
   */
  readonly paneListKey: (key: ListKey) => void;
  /**
   * ↑ or ↓ in the field while it takes them for the sent messages: the program moves the caret a line, or puts a sent
   * message (or the draft kept before the arrows) in the field as the draft, as `#ui/composer/input-history.ts` says.
   */
  readonly historyKey: (key: HistoryKey) => void;
  /**
   * An Esc, as the list's key and as a key down alike: the program does the first thing that applies (see
   * `#ui/composer/escape-key.ts`) from what it holds and from what the press saw here, and takes one press that reaches
   * the chat twice once.
   */
  readonly escape: () => void;
};

/** The presses of the card of a request the agent waits on. */
export type RequestPresses = {
  /**
   * One of the request card's keys, sent with the conversation's turns and the time. The field for the person's own words
   * takes the keyboard at the press itself when the key asks for it, so that what is typed right after the key goes into it.
   */
  readonly requestKey: (key: CardKey) => void;
  /** A click on the option at the index. */
  readonly requestOption: (option: number) => void;
  /** The mouse went down in the field for the person's own words: the person is on them, and on no option. */
  readonly requestOwn: () => void;
  /** ↑ in that field: back to the options from the words' first line, and the line above from any other. */
  readonly requestOwnUp: () => void;
};

/** Every press the chat's input area and its keys make. */
export type Presses = CardPresses & KeyPresses & RequestPresses;

/** What an Esc and the card's hint tell of a sub-agent's view. */
export type SubAgentShown = {
  /** Whether the chat shows a sub-agent's conversation instead of the main agent's. */
  readonly subAgentShown: boolean;
  /** Whether the pane shows that sub-agent alone. */
  readonly pinned: boolean;
};

/**
 * Whether the chat shows a sub-agent's conversation instead of the main agent's, and whether a pane shows it alone.
 *
 * @param {SubAgentModel} subAgent - The sub-agent's part of the model.
 * @returns {SubAgentShown} Both answers.
 */
export function subAgentShownIn({ shown, pinned }: SubAgentModel): SubAgentShown {
  return { subAgentShown: shown !== undefined || pinned !== undefined, pinned: pinned !== undefined };
}

/** What sends the input card's part of the program a message. */
const cardSender =
  ({ frame }: PressParts) =>
  (msg: ComposerMsg): void =>
    frame.send({ type: "composer", msg });

/** The presses of the input card and its menu. */
function cardPresses(parts: PressParts): CardPresses {
  const { between, keyboard } = parts;
  const send = cardSender(parts);
  const text = (): string => keyboard.field.state().value();
  return {
    menuKey: (key) => {
      const seen = between.menuSeen();
      // The menu's Esc is that press's whole action: the chat's own Esc, should the same press reach it, does nothing.
      if (key === "escape") send({ type: "escapeTaken", at: seen.now });
      send({ type: "menuKey", key, terminal: between.terminal(), text: text(), seen });
    },
    menuRow: (index) => send({ type: "menuRow", index }),
    card: (button) => send({ type: "press", text: text(), button, ...between.target() }),
    sendAnyway: (button) => send({ type: "sendAnyway", text: text(), button, ...between.target() }),
    sendOther: () => send({ type: "submitOther", text: text(), button: between.button(), ...between.target() }),
    editQueued: (id) => {
      const terminal = between.terminal();
      send({ type: "editQueued", terminal, id });
      if (terminal !== undefined) keyboard.field.state().focus();
    },
    removeQueued: (id) => send({ type: "removeQueued", terminal: between.terminal(), id }),
    sendQueuedNow: (id) => send({ type: "sendQueuedNow", id, ...between.target() }),
    chooseFiles: () => send({ type: "choose", terminal: between.terminal() }),
    dropFiles: (paths) => send({ type: "drop", terminal: between.terminal(), paths }),
    removeFile: (path) => send({ type: "detach", terminal: between.terminal(), path }),
  };
}

/** The keys of the list's entries now, in order: the main agent's, then each sub-agent's call id. */
function listEntryKeys(session: PressParts["session"]): string[] {
  const state = session.state();
  const agents = state.kind === "conversation" ? listedSubAgents(state.turns) : [];
  return [MAIN_ENTRY, ...agents.map((agent) => agent.callId)];
}

/** The messages ↑ brings back for the terminal the card acts on, newest first; none while no conversation is drawn. */
function sentMessages({ session, between }: PressParts): string[] {
  const state = session.state();
  if (state.kind !== "conversation") return [];
  return historyOf(
    state.turns,
    between.pending().map((message) => message.text),
  );
}

/** What an arrow or a key of the list reads of the field and of the conversation at the press. */
function historyReading(parts: PressParts): HistoryReading {
  const field = parts.keyboard.field.state();
  const { start, end } = field.selected_range();
  return {
    terminal: parts.between.terminal(),
    text: field.value(),
    selection: { start, end },
    sent: sentMessages(parts),
  };
}

/**
 * The message of an Esc now: the agent's status read at the press, the menu and the field as the last draw had them, and what
 * only the chat knows of a sub-agent's view and of a stop that waits, whatever the card's button shows.
 */
function escapeMessage({ frame, between, session, composer, clock }: PressParts): ComposerMsg {
  const { terminal, status } = between.target();
  return {
    type: "escape",
    at: clock.now(),
    terminal,
    status,
    menuOpen: menuView(frame.model.composer.menu).kind !== "closed",
    fieldDrawn: frame.holds("field"),
    // Read for the press itself: a highlight the program holds may be newer than the one the last draw showed.
    entries: listEntryKeys(session),
    ...subAgentShownIn(frame.subAgent),
    stopping: terminal !== undefined && composer.card(terminal, status).stopWaits,
  };
}

/** The keys of the list, of the sent messages, and Esc. */
function keyPresses(parts: PressParts): KeyPresses {
  const { between, session } = parts;
  const send = cardSender(parts);
  const escape = (): void => send(escapeMessage(parts));
  return {
    escape,
    fieldListKey: (key) => {
      if (key === "escape") escape();
      else
        send({
          type: "listKey",
          key,
          entries: listEntryKeys(session),
          menu: between.menuSeen(),
          ...historyReading(parts),
        });
    },
    paneListKey: (key) => {
      if (key === "escape") escape();
      else send({ type: "paneListKey", key, entries: listEntryKeys(session) });
    },
    historyKey: (key) => send({ type: "historyKey", key, ...historyReading(parts) }),
  };
}

/** The presses of the request card. */
function requestPresses({ frame, between, keyboard, asks, clock }: PressParts): RequestPresses {
  const { ownField } = keyboard;
  const requestKey = (key: CardKey): void => {
    const { shown, sending } = frame.model.request;
    if (shown !== undefined && !sending && pressCardKey(shown.request, shown.choice, key).own) {
      ownField.focus();
      asks.pressed();
    }
    frame.send({ type: "request", msg: { type: "key", key, turns: between.turns(), at: clock.now() } });
  };
  return {
    requestKey,
    requestOwn: () => frame.send({ type: "request", msg: { type: "clickOwn" } }),
    requestOwnUp: () => {
      const text = ownField.value();
      const caret = ownField.selected_range().start;
      if (onFirstLine(text, caret)) return requestKey("up");
      const { caret: above } = pressHistoryKey({ text, caret, browse: undefined, entries: [] }, "up");
      ownField.set_selected_range({ start: above, end: above });
    },
    requestOption: (option) => frame.send({ type: "request", msg: { type: "click", option, turns: between.turns() } }),
  };
}

/**
 * The presses of one copy of the chat.
 *
 * @param {PressParts} parts - What each press reads as it is made, and the frame that sends its message.
 * @returns {Presses} The presses, which keep nothing between two calls.
 */
export function chatPresses(parts: PressParts): Presses {
  return { ...cardPresses(parts), ...keyPresses(parts), ...requestPresses(parts) };
}
