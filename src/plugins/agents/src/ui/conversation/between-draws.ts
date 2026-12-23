// What the chat answers between two draws, from the frame drawn last and from what the field, the session and the app say
// at that moment: the terminal a press acts on and the agent's status there, what the shared composer is told is shown,
// what takes the keyboard, and the choice of a sub-agent, whose keyboard moves at the press. Pure: it imports no Herdr and
// no kit.
import type { Turn } from "@herdr-ade/agent-port";
import { shownOf, type PendingMessage, type Shown } from "#chat-view/pending.ts";
import type { KeyboardWatch } from "#chat-view/scroll.ts";
import type { ChatSession, SessionState } from "#chat-view/session.ts";
import { statusOfTerminal, type Status, type StatusLists } from "#chat-view/state.ts";
import type { ComposerField, SettleField } from "#ui/composer/field.ts";
import type { MenuSeen } from "#ui/composer/model.ts";
import type { Button, Composer } from "#ui/composer/store.ts";
import type { DrawnFrame } from "#ui/conversation/drawn-frame.ts";
import { keyboardHolder, type KeyboardHolder } from "#ui/conversation/keyboard.ts";
import type { FieldNow } from "#ui/conversation/model.ts";
import { cardTerminalOf, menuSeenOf, shownTerminal } from "#ui/conversation/target.ts";
import type { SubAgentMsg } from "#ui/sub-agent/model.ts";
import { updateSubAgent } from "#ui/sub-agent/update.ts";

/** What the answers are read from. */
export type BetweenDrawsParts = {
  readonly frame: DrawnFrame;
  readonly session: Pick<ChatSession, "state">;
  readonly field: Pick<ComposerField, "holds" | "unanswered">;
  /** Reads what the field is now, with the time. */
  readonly fieldNow: () => FieldNow;
  /** What takes the keyboard, by its name. */
  readonly keyboard: Readonly<Record<KeyboardHolder, { focus(): void }>>;
  /** Which asks for the keyboard a draw has sent on their way and which are over. */
  readonly asks: Pick<KeyboardWatch, "due">;
  readonly composer: Pick<Composer, "card" | "pendingRows">;
  /** The lists a terminal's status is read from, as they are when it is called. */
  readonly statusLists: () => StatusLists;
};

/** The terminal the card's actions act on and the agent's status there; no status is read when no terminal is. */
export type PressTarget = { readonly terminal: string | undefined; readonly status: Status | undefined };

/** What the chat answers between two draws. */
export type BetweenDraws = {
  /** The terminal the card acts for: the one whose draft the field holds, else the one the frame shows. */
  readonly terminal: () => string | undefined;
  /** That terminal, with its agent's status read now. */
  readonly target: () => PressTarget;
  /**
   * The button the card shows now, for a press from the keyboard, which has no drawn button to carry; Send while the card
   * acts for no terminal, where no press is made.
   */
  readonly button: () => Button;
  /** The turns of the conversation the session holds; undefined while it holds none. */
  readonly turns: () => readonly Turn[] | undefined;
  /** What the chat shows, for the shared composer to keep a message it sends as pending; undefined while nothing is drawn. */
  readonly shown: () => Shown | undefined;
  /** The messages sent from the card that the conversation does not hold yet, as the clock judges them now, in the order sent. */
  readonly pending: () => readonly PendingMessage[];
  /** What the completion menu follows. */
  readonly menuSeen: () => MenuSeen;
  /** Gives the keyboard to what holds it, as the frame says; nothing before the first draw. */
  readonly focusHolder: () => void;
  /**
   * Shows a sub-agent's conversation, or the main agent's for undefined; a pane opened for a sub-agent keeps it. The
   * choice goes to the root program, and the keyboard moves at the press itself, so an Esc that comes before the next draw
   * reaches the view shown. The field keeps it, so Esc comes back here and what is typed still goes to the main agent; in
   * place of the pane, where no field is drawn, the view itself takes it.
   */
  readonly choose: (callId: string | undefined) => void;
  /**
   * The number of the ask for the keyboard the last draw is to send on its way: it attached what holds the keyboard while
   * the ask waited. Undefined when none waits, and while the chat is not laid out or that is not drawn, when the ask
   * waits on; so does one not tied to the chat's pane while there is no conversation. A click picked this pane, so its ask
   * waits only for a drawn conversation: it leaves the other pane even when what holds the keyboard is not drawn.
   */
  readonly askDrawn: () => number | undefined;
  /**
   * What settles the keyboard the field was given before any draw attached it, when the last draw attached it and it said
   * nothing since. It does nothing once a press or another draw has the keyboard held by something else.
   */
  readonly fieldUnsettled: () => SettleField | undefined;
};

/** The conversation the session holds now; undefined in any other state. */
function conversationOf(
  session: BetweenDrawsParts["session"],
): Extract<SessionState, { kind: "conversation" }> | undefined {
  const state = session.state();
  return state.kind === "conversation" ? state : undefined;
}

/** What holds the keyboard, as the frame says. */
const holderIn = ({ model: { session, request, app }, subAgent }: DrawnFrame): KeyboardHolder =>
  keyboardHolder({ session, request, subAgent, app });

/** Whether the field is what holds the keyboard and the last draw attached it. */
const fieldHolds = (frame: DrawnFrame): boolean => holderIn(frame) === "field" && frame.holds("field");

/** What settles the field's keyboard after the last draw, while no press and no other draw moves it from the field. */
function unsettledIn(frame: DrawnFrame, field: Pick<ComposerField, "unanswered">): SettleField | undefined {
  const settle = fieldHolds(frame) ? field.unanswered() : undefined;
  if (settle === undefined) return undefined;
  return (here) => {
    if (fieldHolds(frame)) settle(here);
  };
}

/**
 * What the last draw says of its ask: whether it attached what the ask waits for. The message of a chat with no
 * conversation takes no keys, so it is given the keyboard only by an ask that ends at the focus leaving the chat's pane,
 * which one made while the chat had the keyboard or the focus does; the opening's waits for a conversation.
 */
function attachedIn(frame: DrawnFrame, shown: Shown | undefined): boolean {
  const { keyboard, session } = frame.model;
  if (keyboard.picked) return shown !== undefined;
  const drawn = frame.laidOut && frame.holds(holderIn(frame));
  return drawn && (session.kind === "conversation" || keyboard.endsAtAnotherPane);
}

/** Tells the program of a choice and has the frame go by it at once; whether it changed the sub-agent shown. */
function chosen(frame: DrawnFrame, callId: string | undefined): boolean {
  const msg: SubAgentMsg = { type: "choose", callId };
  const before = frame.subAgent;
  const [next] = updateSubAgent(before, msg);
  frame.send({ type: "subAgent", msg });
  frame.subAgent = next;
  return next !== before;
}

/**
 * The answers over one copy of the chat.
 *
 * @param {BetweenDrawsParts} parts - The frame, and what is read at the moment of a question.
 * @returns {BetweenDraws} The answers; none keeps anything between two calls.
 */
export function betweenDraws(parts: BetweenDrawsParts): BetweenDraws {
  const { frame, field, composer } = parts;
  const conversation = () => conversationOf(parts.session);
  const terminal = (): string | undefined => cardTerminalOf(frame.model, field.holds());
  const target = (): PressTarget => {
    const acted = terminal();
    return { terminal: acted, status: acted === undefined ? undefined : statusOfTerminal(acted, parts.statusLists()) };
  };
  const shown = (): Shown | undefined => {
    const state = conversation();
    return frame.laidOut && state !== undefined ? shownOf(state) : undefined;
  };
  const focusHolder = (): void => {
    if (frame.drawn) parts.keyboard[holderIn(frame)].focus();
  };
  return {
    terminal,
    target,
    button: () => {
      const { terminal: acted, status } = target();
      return acted === undefined ? "send" : composer.card(acted, status).button;
    },
    turns: () => conversation()?.turns,
    shown,
    pending: () => {
      const acted = terminal();
      const state = conversation();
      return acted === undefined || state === undefined ? [] : composer.pendingRows(acted, shownOf(state));
    },
    menuSeen: () =>
      menuSeenOf(
        { shown: shownTerminal(frame.model)?.terminal, conversation: conversation() !== undefined },
        parts.fieldNow(),
      ),
    focusHolder,
    choose: (callId) => {
      if (chosen(frame, callId)) focusHolder();
    },
    askDrawn: () => parts.asks.due(frame.model.keyboard.due, attachedIn(frame, shown())),
    fieldUnsettled: () => unsettledIn(frame, field),
  };
}
