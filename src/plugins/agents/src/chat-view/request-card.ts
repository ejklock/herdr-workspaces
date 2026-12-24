// The request card's own state, which option the person highlights and which they ticked, what a key or a click on the
// card answers, and the key bindings that bring those keys to it. It reads only the port's request, so it serves every
// agent. The card shows the request the agent shows; the person's highlight and ticks live here until the answer is
// sent, and start over when another request shows.
import type { AgentRequest, RequestAnswer } from "@herdr-ade/agent-port";

/**
 * The person's place on the card: the request it belongs to, the highlighted option and the ticked ones, ascending. The
 * place after the last option is the person's own words, on a question that takes them.
 */
export type CardChoice = { same: string; highlighted: number; ticked: readonly number[] };

/** The keys the card takes while it holds the keyboard. */
export type CardKey =
  | "up"
  | "down"
  | "enter"
  | "space"
  | "left"
  | "right"
  | "escape"
  | "1"
  | "2"
  | "3"
  | "4"
  | "5"
  | "6"
  | "7"
  | "8"
  | "9";

/** The key context the card takes while it holds the keyboard; its keys are bound to it. */
export const REQUEST_CONTEXT = "ChatRequestCard";

/** The key context of the field for the person's own words, which holds the keyboard while they type. */
export const OWN_FIELD_CONTEXT = "ChatRequestOwnField";

/** Every key the card takes, in the order its bindings are listed. */
export const CARD_KEYS: readonly CardKey[] = [
  "up",
  "down",
  "enter",
  "space",
  "left",
  "right",
  "escape",
  "1",
  "2",
  "3",
  "4",
  "5",
  "6",
  "7",
  "8",
  "9",
];

/** The action each key of the card dispatches. */
export const REQUEST_ACTIONS: Readonly<Record<CardKey, string>> = Object.fromEntries(
  CARD_KEYS.map((key) => [key, `chat-request-card.${key}`]),
) as Record<CardKey, string>;

/** A key binding: the keystroke, the action it dispatches and the key context it is live in. */
export type KeyBinding = { keystroke: string; action: string; context: string };

/**
 * The key bindings of the card. Each key is live only while the card holds the keyboard; while the own-words field
 * does, only Esc and ↑ are the card's (every other key types into the field). Esc dismisses the request there as it does
 * on the card, whether the field is empty or holds words; ↑ on the words' first line goes back to the options.
 */
export const REQUEST_BINDINGS: readonly KeyBinding[] = [
  ...CARD_KEYS.map((key) => ({ keystroke: key, action: REQUEST_ACTIONS[key], context: REQUEST_CONTEXT })),
  { keystroke: "up", action: REQUEST_ACTIONS.up, context: `${OWN_FIELD_CONTEXT} > Input` },
  { keystroke: "escape", action: REQUEST_ACTIONS.escape, context: `${OWN_FIELD_CONTEXT} > Input` },
];

/** What a key or a click did: the person's place after it, the answer to send (if any) and whether their own words' field is to take the keyboard. */
export type CardPress = { choice: CardChoice; answer: RequestAnswer | undefined; own: boolean };

/** Whether the request is a question that takes several options. */
const ticks = (request: AgentRequest): boolean => request.kind === "question" && request.multiple;

/** The ticks with the option ticked or unticked, ascending. */
const toggled = (ticked: readonly number[], index: number): number[] =>
  ticked.includes(index) ? ticked.filter((each) => each !== index) : [...ticked, index].sort((a, b) => a - b);

/** Whether the question takes the person's own words. */
const takesOwnWords = (request: AgentRequest): boolean => request.kind === "question" && request.ownAnswer;

/** The last place on the card: the person's own words where the question takes them, else the last option. */
const lastPlace = (request: AgentRequest): number =>
  takesOwnWords(request) ? request.options.length : Math.max(0, request.options.length - 1);

/**
 * Whether the person is on their own words, and so on no option.
 *
 * @param {AgentRequest} request - The request the card shows.
 * @param {CardChoice} choice - The person's place on the card.
 * @returns {boolean} True when the question takes own words and the place is theirs.
 */
export function onOwnWords(request: AgentRequest, choice: CardChoice): boolean {
  return takesOwnWords(request) && choice.highlighted === request.options.length;
}

/**
 * The person's place on the card for the request read now.
 *
 * @param {AgentRequest} request - The request read now.
 * @param {CardChoice | undefined} previous - The place on the card before; undefined when there was none.
 * @returns {CardChoice} The previous place when it is the same request (kept on a place the card has), else a new
 *   one on the option the agent highlights (the first when it highlights none) with the ticks the agent shows.
 */
export function choiceFor(request: AgentRequest, previous: CardChoice | undefined): CardChoice {
  if (previous !== undefined && previous.same === request.same)
    return { ...previous, highlighted: Math.min(previous.highlighted, lastPlace(request)) };
  const last = Math.max(0, request.options.length - 1);
  const ticked = request.options.flatMap((option, index) => (option.ticked === true ? [index] : []));
  return { same: request.same, highlighted: Math.min(request.cursor ?? 0, last), ticked };
}

/** Whether ← goes back: from a question after the first, and from the review. */
const goesBack = (request: AgentRequest): boolean =>
  (request.kind === "question" && request.tab > 0) || request.kind === "review";

/** The person's place moved, with no answer; their own words' field takes the keyboard when the place is theirs. */
function placedAt(request: AgentRequest, choice: CardChoice, highlighted: number): CardPress {
  const placed = { ...choice, highlighted };
  return { choice: placed, answer: undefined, own: onOwnWords(request, placed) };
}

/** The press of the place at the index: a tick on a question of several options, else its choice, or the own words. */
function pick(request: AgentRequest, choice: CardChoice, index: number): CardPress {
  if (index === request.options.length) return clickOwnWords(request, choice);
  if (index < 0 || index > request.options.length) return still(choice);
  if (ticks(request))
    return {
      choice: { ...choice, highlighted: index, ticked: toggled(choice.ticked, index) },
      answer: undefined,
      own: false,
    };
  return { choice: { ...choice, highlighted: index }, answer: { kind: "choose", option: index }, own: false };
}

/** The keys of the card other than the digits. */
type NamedKey = Exclude<CardKey, `${number}`>;

/** A key that leaves the person's place as it is and gives no answer. */
const still = (choice: CardChoice): CardPress => ({ choice, answer: undefined, own: false });

/** A key that gives the answer, the person's place as it is. */
const giving = (choice: CardChoice, answer: RequestAnswer): CardPress => ({ choice, answer, own: false });

/** The place moved by the step, kept on the card's places. */
const moved = (request: AgentRequest, choice: CardChoice, step: number): CardPress =>
  placedAt(request, choice, Math.max(0, Math.min(lastPlace(request), choice.highlighted + step)));

/** The ticks as they stand, sent. */
const sendTicks = (choice: CardChoice): CardPress => giving(choice, { kind: "tick", options: choice.ticked });

/** What each named key does. */
const NAMED_KEYS: Record<NamedKey, (request: AgentRequest, choice: CardChoice) => CardPress> = {
  up: (request, choice) => moved(request, choice, -1),
  down: (request, choice) => moved(request, choice, 1),
  space: (request, choice) => (ticks(request) ? pick(request, choice, choice.highlighted) : still(choice)),
  enter: (request, choice) => (ticks(request) ? sendTicks(choice) : pick(request, choice, choice.highlighted)),
  right: (request, choice) => {
    if (ticks(request)) return sendTicks(choice);
    return request.kind === "question" ? giving(choice, { kind: "skip" }) : still(choice);
  },
  left: (request, choice) => (goesBack(request) ? giving(choice, { kind: "back" }) : still(choice)),
  escape: (_request, choice) => giving(choice, { kind: "dismiss" }),
};

/** Whether the key is one of the named keys rather than a digit. */
const isNamed = (key: CardKey): key is NamedKey => key in NAMED_KEYS;

/**
 * What a key pressed on the card does. ↑ and ↓ move the highlight, over the options and the person's own words after them
 * where the question takes them; a digit picks its option (ticks it on a question of several options; the digit after the
 * last option goes to the own words);
 * Space ticks the highlighted option; Enter chooses the highlighted option, or sends the ticks; → sends the ticks or
 * moves on to the next question; ← goes back to the previous question; Esc dismisses the request.
 *
 * @param {AgentRequest} request - The request the card shows.
 * @param {CardChoice} choice - The person's place on the card.
 * @param {CardKey} key - The key pressed.
 * @returns {CardPress} The place after the key, and the answer to send when the key gives one.
 */
export function pressCardKey(request: AgentRequest, choice: CardChoice, key: CardKey): CardPress {
  return isNamed(key) ? NAMED_KEYS[key](request, choice) : pick(request, choice, Number(key) - 1);
}

/**
 * What a click on an option of the card does: the same as its digit.
 *
 * @param {AgentRequest} request - The request the card shows.
 * @param {CardChoice} choice - The person's place on the card.
 * @param {number} index - The option clicked.
 * @returns {CardPress} The place after the click, and the answer to send when the click gives one.
 */
export function clickOption(request: AgentRequest, choice: CardChoice, index: number): CardPress {
  return pick(request, choice, index);
}

/**
 * What a click on the field for the person's own words does: the same as its digit, so no option stays highlighted.
 *
 * @param {AgentRequest} request - The request the card shows.
 * @param {CardChoice} choice - The person's place on the card.
 * @returns {CardPress} The place on the own words, whose field takes the keyboard; the place as it is on a request that
 *   takes none.
 */
export function clickOwnWords(request: AgentRequest, choice: CardChoice): CardPress {
  return takesOwnWords(request) ? placedAt(request, choice, request.options.length) : still(choice);
}
