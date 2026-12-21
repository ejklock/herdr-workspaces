// What the request card holds, what moves it and what it asks of the view: the request shown with the person's place on
// it, the reads of the agent's screen and the answer on its way. The host reads (the screen, the answer's keys, the time,
// the keyboard and the own-words field) are the view's; what they gave comes in the messages, and what they are to do
// next goes out as commands. Pure: it imports no Herdr and no kit.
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
 * What moves the card: a tick of the view's poll, a screen read, a key, a click, the own words and what an answer came
 * to. `turns` are the conversation's, undefined while the chat shows none, and then nothing is answered.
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
  | { readonly type: "key"; readonly key: CardKey; readonly turns: readonly Turn[] | undefined }
  | { readonly type: "click"; readonly option: number; readonly turns: readonly Turn[] | undefined }
  | { readonly type: "words"; readonly text: string; readonly turns: readonly Turn[] | undefined }
  | { readonly type: "answered"; readonly outcome: AnswerOutcome; readonly now: number };

/** What the view is to do after a message. */
export type RequestCommand =
  | { readonly type: "request.look"; readonly terminal: string; readonly turns: readonly Turn[] }
  | {
      readonly type: "request.answer";
      readonly terminal: string;
      readonly request: AgentRequest;
      readonly answer: RequestAnswer;
      readonly turns: readonly Turn[];
    }
  /** The Esc pressed on the card is that press's whole action. */
  | { readonly type: "request.takeEscape" }
  | { readonly type: "request.focusOwn" }
  | { readonly type: "request.clearOwn" }
  | { readonly type: "request.takeKeyboard" }
  | { readonly type: "request.redraw" };

/** The model after a message, and the commands it asks for, in order. */
export type RequestStep = readonly [RequestModel, readonly RequestCommand[]];
