// What the request card holds, what moves it and what it asks of the host: the request shown with the person's place on
// it, the reads of the agent's screen and the answer on its way. The host reads (the screen, the answer's keys, the time,
// the keyboard and the own-words field) are the adapters' (`#adapters/request.ts`); what they gave comes in the messages,
// and what they are to do next goes out as commands. Pure: it imports no Herdr and no kit.
import type { AgentRequest, RequestAnswer, Turn } from "@herdr-ade/agent-port";
import type { CardChoice, CardKey } from "#chat-view/request-card.ts";
import type { AnswerOutcome } from "#chat-view/requests.ts";

/** The request the card shows, the terminal it is from and the person's highlight and ticks on it. */
export type ShownRequest = {
  readonly terminal: string;
  readonly request: AgentRequest;
  readonly choice: CardChoice;
};

/** The request card's state. Never changed in place: the update answers the model that follows. */
export type RequestModel = {
  /** What the card shows in the input card's place; undefined while none shows. */
  readonly shown: ShownRequest | undefined;
  /** When the screen was last read for a request. */
  readonly lookAt: number;
  /** Whether a read of the screen is on its way. */
  readonly looking: boolean;
  /** Whether an answer is on its way. */
  readonly sending: boolean;
  /** Why the last answer did not go out; undefined when it did. */
  readonly note: string | undefined;
};

export const initialRequest: RequestModel = {
  shown: undefined,
  lookAt: 0,
  looking: false,
  sending: false,
  note: undefined,
};

/** The terminal of an agent that waits for the person, and its conversation's turns. */
export type WaitingAgent = { readonly terminal: string; readonly turns: readonly Turn[] };

/**
 * What moves the card: a tick of the program's watch, a screen read or one that failed, a key, a click, the own words and
 * what an answer came to. `turns` are the conversation's, undefined while the chat shows none, and then nothing is
 * answered.
 */
export type RequestMsg =
  | { readonly type: "watch"; readonly waiting: WaitingAgent | undefined; readonly now: number }
  | {
      readonly type: "looked";
      /** The terminal read. */
      readonly terminal: string;
      readonly request: AgentRequest | undefined;
      /** The terminal the chat shows now. */
      readonly current: string | undefined;
    }
  /** A read of the screen that could not be made, which says nothing of what the screen shows. */
  | { readonly type: "lookFailed" }
  | {
      readonly type: "key";
      readonly key: CardKey;
      readonly turns: readonly Turn[] | undefined;
      /** When the key was pressed, which an Esc is told apart from the next one by. */
      readonly at: number;
    }
  | { readonly type: "click"; readonly option: number; readonly turns: readonly Turn[] | undefined }
  | { readonly type: "words"; readonly text: string; readonly turns: readonly Turn[] | undefined }
  | { readonly type: "answered"; readonly outcome: AnswerOutcome; readonly now: number };

/** What the host is to do after a message. */
export type RequestHostCommand =
  | { readonly type: "request.look"; readonly terminal: string; readonly turns: readonly Turn[] }
  | {
      readonly type: "request.answer";
      readonly terminal: string;
      readonly request: AgentRequest;
      readonly answer: RequestAnswer;
      readonly turns: readonly Turn[];
    }
  | { readonly type: "request.focusOwn" }
  | { readonly type: "request.clearOwn" }
  /** The keyboard for the card of this request, or back from a card that goes, where `request` is undefined. */
  | { readonly type: "request.takeKeyboard"; readonly request: AgentRequest | undefined }
  | { readonly type: "request.redraw" };

/**
 * What the card asks for after a message: what the host is to do, and the Esc pressed on the card at the time given, which
 * is that press's whole action and which the root program takes itself, in the same step.
 */
export type RequestCommand = RequestHostCommand | { readonly type: "request.takeEscape"; readonly at: number };

/** The model after a message, and the commands it asks for, in order. */
export type RequestStep = readonly [RequestModel, readonly RequestCommand[]];
