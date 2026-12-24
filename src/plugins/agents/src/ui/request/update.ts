// The request card's `update`: what each message makes of the card's model and which commands it asks for. A new request
// starts the card over; each tick of a waiting agent asks for a read of its screen, and the adapter decides when one is
// due; a key or a click moves the person's place and may give the answer, which the card sends one at a time. What a key
// or a click answers is `request-card.ts`'s. A message that changes nothing drawn gives back the same model, so nothing
// is drawn for it. Pure: it imports no Herdr and no kit.
import type { AgentRequest, RequestAnswer, Turn } from "@herdr-ade/agent-port";
import { choiceFor, clickOption, clickOwnWords, pressCardKey, type CardPress } from "#chat-view/request-card.ts";
import type { AnswerOutcome } from "#chat-view/requests.ts";
import type {
  RequestCommand,
  RequestModel,
  RequestMsg,
  RequestStep,
  ShownRequest,
  WaitingAgent,
} from "#ui/request/model.ts";

/** The model as it is, with nothing to do. */
const unmoved = (model: RequestModel): RequestStep => [model, []];

/**
 * What the card says of an answer that did not go out.
 *
 * @param {AnswerOutcome} outcome - What the answer came to.
 * @returns {string | undefined} The note; undefined for an answer that was sent.
 */
function answerNote(outcome: AnswerOutcome): string | undefined {
  switch (outcome.kind) {
    case "sent":
      return undefined;
    case "changed":
      return "The terminal showed something else when the answer was about to go out, so nothing was sent. The card shows it as it is now.";
    case "refused":
      return "This answer cannot be given from the chat. Answer it in the terminal.";
    case "failed":
      return `Could not answer: ${outcome.reason}`;
  }
}

/** Whether the card already shows exactly this reading of this terminal. */
const showsAlready = (shown: ShownRequest | undefined, terminal: string, request: AgentRequest | undefined): boolean =>
  shown !== undefined &&
  request !== undefined &&
  shown.terminal === terminal &&
  JSON.stringify(shown.request) === JSON.stringify(request);

/**
 * The card with the request read, or with none. Another request, or one of another terminal, starts the card over: no
 * note, an empty own field, and the keyboard needed. Nothing read while nothing shows is nothing new.
 */
function taken(model: RequestModel, terminal: string, request: AgentRequest | undefined): RequestStep {
  const before = model.shown;
  if (showsAlready(before, terminal, request) || (before === undefined && request === undefined)) return unmoved(model);
  const other = request?.same !== before?.request.same || terminal !== before?.terminal;
  const shown =
    request === undefined
      ? undefined
      : { terminal, request, choice: choiceFor(request, other ? undefined : before?.choice) };
  if (!other) return [{ ...model, shown }, []];
  return [{ ...model, shown, note: undefined }, [{ type: "request.clearOwn" }, { type: "request.needsKeyboard" }]];
}

/** A tick of the program's watch: the card goes once no agent waits; else a read is asked for unless an answer is sent. */
function watched(model: RequestModel, waiting: WaitingAgent | undefined): RequestStep {
  if (waiting === undefined)
    return model.shown === undefined ? unmoved(model) : taken(model, model.shown.terminal, undefined);
  return model.sending ? unmoved(model) : [model, [{ type: "request.look", ...waiting }]];
}

/** The answer on its way, when the card shows a request, sends no other and the chat has a conversation. */
function answering(model: RequestModel, answer: RequestAnswer, turns: readonly Turn[] | undefined): RequestStep {
  const { shown } = model;
  if (shown === undefined || model.sending || turns === undefined) return unmoved(model);
  const { terminal, request } = shown;
  return [{ ...model, sending: true, note: undefined }, [{ type: "request.answer", terminal, request, answer, turns }]];
}

/** The card after a key or a click: the person's place, the own field's keyboard when asked and the answer given. */
function pressed(
  model: RequestModel,
  shown: ShownRequest,
  press: CardPress,
  turns: readonly Turn[] | undefined,
): RequestStep {
  const placed = { ...model, shown: { ...shown, choice: press.choice } };
  const own: readonly RequestCommand[] = press.own ? [{ type: "request.focusOwn" }] : [];
  const [next, sent] = press.answer === undefined ? unmoved(placed) : answering(placed, press.answer, turns);
  return [next, [...own, ...sent]];
}

/** A key or a click on the card, which takes none while an answer is on its way; its Esc is that press's whole action. */
function onPress(model: RequestModel, msg: Extract<RequestMsg, { type: "key" | "click" }>): RequestStep {
  const { shown } = model;
  if (shown === undefined || model.sending) return unmoved(model);
  const press =
    msg.type === "key"
      ? pressCardKey(shown.request, shown.choice, msg.key)
      : clickOption(shown.request, shown.choice, msg.option);
  const [next, commands] = pressed(model, shown, press, msg.turns);
  return msg.type === "key" && msg.key === "escape"
    ? [next, [{ type: "request.takeEscape", at: msg.at }, ...commands]]
    : [next, commands];
}

/** The person goes to their own words; nothing while no card shows or an answer is on its way. */
function ownClicked(model: RequestModel): RequestStep {
  const { shown } = model;
  if (shown === undefined || model.sending) return unmoved(model);
  return pressed(model, shown, clickOwnWords(shown.request, shown.choice), undefined);
}

/** The person's own words as the answer; words that are only space answer nothing. */
function worded(model: RequestModel, text: string, turns: readonly Turn[] | undefined): RequestStep {
  const words = text.trim();
  return words === "" ? unmoved(model) : answering(model, { kind: "own", text: words }, turns);
}

/**
 * The request card after a message.
 *
 * @param {RequestModel} model - The card before.
 * @param {RequestMsg} msg - What happened.
 * @returns {RequestStep} The card after, the same one when nothing changed, and the commands to run, in order.
 */
export function updateRequest(model: RequestModel, msg: RequestMsg): RequestStep {
  switch (msg.type) {
    case "watch":
      return watched(model, msg.waiting);
    case "looked":
      return msg.terminal === msg.current ? taken(model, msg.terminal, msg.request) : unmoved(model);
    case "lookFailed":
      return unmoved(model);
    case "key":
    case "click":
      return onPress(model, msg);
    case "clickOwn":
      return ownClicked(model);
    case "words":
      return worded(model, msg.text, msg.turns);
    case "answered":
      return [{ ...model, sending: false, note: answerNote(msg.outcome) }, []];
  }
}
