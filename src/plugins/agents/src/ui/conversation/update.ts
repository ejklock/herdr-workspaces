// The chat view's root program: the session's reports become the model, a change of what the chat sees asks the session
// to look again, the input card's messages go to the composer's part of the program, the request card's to its own, the
// ticks of the watches to the parts they are for, joined with the model, what moves the sub-agent shown to the
// sub-agent's, what moves the pictures to theirs and what moves the scroll to the scroll's, which also takes each change
// the session reports. A tick's look goes to the pane's part, with what it read of the focus and the panes, and to the
// scroll's, with the main area.
// A click, the pane's part and the request card ask for the keyboard: each ask is numbered and waits until it is applied,
// until a press asks for the card's own-words field, or, for one of the pane's part, until the focus is away from the
// chat's pane. A conversation that does not name the sub-agent shown leaves it. When what holds the keyboard changes with
// what is shown, such as the message drawn while another conversation is found, it is asked for as the pane's part does,
// if the holder before had it.
// A field given the keyboard by an ask applied or by a press, which has not said it has it, has it on its way: until it
// says so, another holder takes over, or a bounded time passes on the looks.
// A reading of what the drawing shows of the app changes the model only when a fact of it changed, and it alone writes
// the local machines. The chat is laid out once and enters once, the agent programs read change the model only when their
// set did. A press opens or closes a row.
import { subAgentsOf } from "@herdr-ade/agent-port";
import type { SessionState, ShownTerminal } from "#chat-view/session.ts";
import { statusOfTerminal, type TerminalProgram } from "#chat-view/state.ts";
import { lookedTurn, type TurnsSeen } from "#chat/looked-turn.ts";
import { withoutHighlight } from "#ui/composer/list-update.ts";
import type { ComposerMsg } from "#ui/composer/model.ts";
import { updateComposer } from "#ui/composer/update.ts";
import { keyboardHolder } from "#ui/conversation/keyboard.ts";
import { cardTerminalOf, menuSeenOf, shownTerminal } from "#ui/conversation/target.ts";
import type {
  AgentNow,
  AppMsg,
  AppSeen,
  Command,
  FieldNow,
  KeyboardMsg,
  Model,
  Msg,
  Seen,
  SeenAgent,
  SeenRow,
} from "#ui/conversation/model.ts";
import type { ImagesMsg } from "#ui/images/model.ts";
import { updateImages } from "#ui/images/update.ts";
import type { OwnPaneMsg, PaneLook } from "#ui/own-pane/model.ts";
import { focusIsAway, updateOwnPane } from "#ui/own-pane/update.ts";
import type { PillLook } from "#ui/pill/model.ts";
import { updatePill } from "#ui/pill/update.ts";
import type { RequestMsg } from "#ui/request/model.ts";
import { updateRequest } from "#ui/request/update.ts";
import type { ScrollMsg } from "#ui/scroll/model.ts";
import { arrived, updateScroll } from "#ui/scroll/update.ts";
import type { SubAgentMsg } from "#ui/sub-agent/model.ts";
import { updateSubAgent } from "#ui/sub-agent/update.ts";

type Step = readonly [Model, readonly Command[]];
type Conversation = Extract<SessionState, { kind: "conversation" }>;

/** How long, from the first look that finds it on its way, the field has to say it has the keyboard. */
const LANDING_MS = 500;

/** What a conversation state holds besides its source and turns, which are compared by identity. */
const CONVERSATION_SETTINGS = ["epoch", "earlier", "notice", "permissionLabel", "shellPrefix"] as const;

const sameConversation = (a: Conversation, b: Conversation): boolean =>
  a.source === b.source && a.turns === b.turns && CONVERSATION_SETTINGS.every((key) => a[key] === b[key]);

/**
 * Whether two states draw the same: the same kind and, for a conversation, the same turns and the same settings around
 * them. The turns are compared by identity, since a conversation gives the same array until a line is added to it.
 *
 * @param {SessionState} a - One state.
 * @param {SessionState} b - Another state.
 * @returns {boolean} True when drawing either gives the same frame.
 */
export function sameSession(a: SessionState, b: SessionState): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "conversation") return b.kind === "conversation" && sameConversation(a, b);
  return !("text" in a) || ("text" in b && a.text === b.text && a.hint === b.hint);
}

const sameShown = (a: ShownTerminal | undefined, b: ShownTerminal | undefined): boolean =>
  a === undefined || b === undefined
    ? a === b
    : a.terminal === b.terminal &&
      a.machine === b.machine &&
      a.local === b.local &&
      a.programKey === b.programKey &&
      a.turn === b.turn;

const sameOpen = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((address, index) => address === b[index]);

/**
 * Whether two readings are the same: the same terminal shown, the same terminals open and the same due period.
 *
 * @param {Seen} a - One reading.
 * @param {Seen} b - Another reading.
 * @returns {boolean} True when they are the same.
 */
export function sameSeen(a: Seen, b: Seen): boolean {
  return sameShown(a.shown, b.shown) && sameOpen(a.open, b.open) && a.recheck === b.recheck;
}

/**
 * Whether the session must be told about a reading that follows another: the terminal shown or the terminals open
 * changed, or the reading names a due period the one before did not. A reading that stops being due asks for nothing.
 */
function asksTheSession(before: Seen, after: Seen): boolean {
  return (
    !sameShown(before.shown, after.shown) ||
    !sameOpen(before.open, after.open) ||
    (after.recheck !== undefined && after.recheck !== before.recheck)
  );
}

function seenStep(model: Model, seen: Seen): Step {
  const before = model.seen;
  if (before !== undefined && sameSeen(before, seen)) return [model, []];
  const asks = before === undefined || asksTheSession(before, seen);
  return [{ ...model, seen }, asks ? [{ type: "observe", shown: seen.shown, open: seen.open }] : []];
}

/** A new reading of the app, which also tells the completion menu the terminals the app still has. */
function seenAndMenu(model: Model, seen: Seen): Step {
  const [next, commands] = seenStep(model, seen);
  if (next === model) return [next, commands];
  return [composerStep(next, { type: "menuRetain", terminals: seen.open })[0], commands];
}

/** What of the program asks for the keyboard. */
type Asker = "click" | "pane" | "card";

/**
 * A new ask for the keyboard, numbered after the last, which replaces one not applied yet. One that replaces a click's
 * is still the pane the person picked. One made as the pane's part makes it ends at the focus leaving the chat's pane only
 * when it replaces none, or one that would have.
 */
function askedForKeyboard(model: Model, by: Asker): Model {
  const { asks: made, due, picked, endsAtAnotherPane } = model.keyboard;
  const asks = made + 1;
  const waits = due !== undefined;
  const keyboard = {
    asks,
    due: asks,
    picked: by === "click" || (waits && picked),
    endsAtAnotherPane: by === "pane" && (!waits || endsAtAnotherPane),
  };
  return { ...model, keyboard };
}

/**
 * No ask waits for the keyboard any more: it was applied, a press moved the keyboard to the own-words field, or the focus
 * is away from the chat's pane.
 */
function wantEnded(model: Model): Model {
  if (model.keyboard.due === undefined) return model;
  return { ...model, keyboard: { ...model.keyboard, due: undefined, picked: false, endsAtAnotherPane: false } };
}

/** No keyboard is on its way to the field any more. */
function landingEnded(model: Model): Model {
  return model.keyboardLanding === undefined ? model : { ...model, keyboardLanding: undefined };
}

/**
 * The keyboard was just given to what holds it: it is on its way while that is the field and the field has not said it
 * has it, and none is otherwise.
 */
function keyboardGiven(model: Model): Model {
  if (keyboardHolder(model) !== "field" || model.composer.focused) return landingEnded(model);
  return { ...model, keyboardLanding: { expiresAt: undefined } };
}

/**
 * The step of a change of what the chat shows, with the keyboard going along when another holder takes it: the field's is
 * asked for when it has it or has it on its way, and what stood in place of the pane is asked whether it had it, since only
 * the host says. The request card asks for its own as it comes and goes, whether it had it or not.
 */
function withKeyboardFrom(before: Model, [next, commands]: Step): Step {
  const from = keyboardHolder(before);
  if (from === keyboardHolder(next)) return [next, commands];
  if (from === "pane") return [next, [...commands, { type: "keyboard.viewLeft" }]];
  const held = from === "field" && (before.composer.focused || before.keyboardLanding !== undefined);
  return [held ? askedForKeyboard(next, "pane") : next, commands];
}

/**
 * What a look's time does to the keyboard on its way: the first look sets when it expires, and the one that reaches that
 * time gives it up, as does one before the first, whose clock went back.
 */
function landingAt(model: Model, now: number): Model {
  const landing = model.keyboardLanding;
  if (landing === undefined) return model;
  if (landing.expiresAt === undefined) return { ...model, keyboardLanding: { expiresAt: now + LANDING_MS } };
  const left = landing.expiresAt - now;
  return left > 0 && left <= LANDING_MS ? model : landingEnded(model);
}

/**
 * A click asks for the keyboard, and so does what stood in place of the pane and was left while it had it, as the pane's part does:
 * the person did not pick the chat. A frame that is to give it has the ask that waits given, tied to the chat's own pane
 * when that ask ends at the focus leaving that pane, and it is over once it was applied; an ask that a later one
 * replaced, or that is over already, keeps the model and asks nothing.
 */
function keyboardStep(model: Model, msg: KeyboardMsg): Step {
  if (msg.type === "asked") return [askedForKeyboard(model, "click"), []];
  if (msg.type === "viewHeld") return [askedForKeyboard(model, "pane"), []];
  if (model.keyboard.due !== msg.seq) return [model, []];
  if (msg.type === "applied") return [keyboardGiven(wantEnded(model)), []];
  const tiedPane = model.keyboard.endsAtAnotherPane ? model.ownPane.own : undefined;
  return [model, [{ type: "keyboard.give", seq: msg.seq, tiedPane }]];
}

/**
 * The input card's part of the program takes the message, with the session's state as the one it hangs from. A field
 * that says it has the keyboard has none on its way to it.
 */
function composerStep(model: Model, msg: ComposerMsg): Step {
  const [composer, commands] = updateComposer(model.composer, msg, model.session);
  const next = composer === model.composer ? model : { ...model, composer };
  return [msg.type === "fieldFocused" && msg.focused ? landingEnded(next) : next, commands];
}

/**
 * The request card's part of the program takes the message. In the same step, an Esc the card took is told to the
 * composer's part, so the chat's own Esc, should the same press reach it, does nothing, a card that came or went asks
 * for the keyboard, as does the person leaving their own words for an option, and a press that asks for the card's
 * own-words field ends the ask that waits.
 */
function requestStep(model: Model, msg: RequestMsg): Step {
  const [request, asked] = updateRequest(model.request, msg);
  let next = request === model.request ? model : { ...model, request };
  const commands: Command[] = [];
  for (const command of asked) {
    if (command.type === "request.takeEscape") next = composerStep(next, { type: "escapeTaken", at: command.at })[0];
    else if (command.type === "request.needsKeyboard") next = askedForKeyboard(next, "card");
    else commands.push(command);
  }
  if (keyboardHolder(model) === "ownField" && keyboardHolder(next) === "request") next = askedForKeyboard(next, "card");
  const ownWords = commands.some((command) => command.type === "request.focusOwn");
  return [ownWords ? wantEnded(next) : next, commands];
}

/** The pill's part of the program takes a look, with whether the session's state is a conversation. */
function pillAfter(model: Model, look: PillLook): Model {
  const pill = updatePill(model.pill, { ...look, conversation: model.session.kind === "conversation" });
  return pill === model.pill ? model : { ...model, pill };
}

/**
 * A look at the agents. The status is the one of the terminal the card acts for: the request card looks at an
 * agent that waits for the person, with its conversation, and at none else; the pill follows whatever the status is.
 */
function agentStep(model: Model, { held, lists, at }: AgentNow): Step {
  const { session } = model;
  const terminal = cardTerminalOf(model, held);
  const status = terminal === undefined ? undefined : statusOfTerminal(terminal, lists);
  const waits = terminal !== undefined && status === "blocked" && session.kind === "conversation";
  const [next, commands] = requestStep(model, {
    type: "watch",
    waiting: waits ? { terminal, turns: session.turns } : undefined,
  });
  return [pillAfter(next, { status, at }), commands];
}

/** The sub-agent's part of the program takes the message; none takes nothing. */
function subAgentStep(model: Model, msg: SubAgentMsg | undefined): Step {
  if (msg === undefined) return [model, []];
  const [subAgent, commands] = updateSubAgent(model.subAgent, msg);
  return [subAgent === model.subAgent ? model : { ...model, subAgent }, commands];
}

/** A look in a pane opened for a sub-agent: whether the conversation names it, and what lies before. */
function pinnedStep(model: Model): Step {
  const { session, subAgent } = model;
  if (session.kind !== "conversation" || subAgent.pinned === undefined) return [model, []];
  const found = subAgentsOf(session.turns).some((agent) => agent.callId === subAgent.pinned);
  return subAgentStep(model, { type: "watch", found, earlier: session.earlier });
}

/** A look at the field, which the completion menu follows: an edit tells the program, a caret that moved does not. */
function menuStep(model: Model, field: FieldNow): Step {
  const chat = { shown: shownTerminal(model)?.terminal, conversation: model.session.kind === "conversation" };
  return composerStep(model, { type: "menuFollow", seen: menuSeenOf(chat, field) });
}

/** The pictures' part of the program takes the message; none takes nothing. */
function imagesStep(model: Model, msg: ImagesMsg | undefined): Step {
  if (msg === undefined) return [model, []];
  const [images, commands] = updateImages(model.images, msg);
  return [images === model.images ? model : { ...model, images }, commands];
}

/** Whether two sets of named values, such as the theme's colors, hold the same names with the same values. */
function sameValues(a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>): boolean {
  const names = Object.keys(a);
  return names.length === Object.keys(b).length && names.every((name) => name in b && a[name] === b[name]);
}

const sameProgram = (a: TerminalProgram | undefined, b: TerminalProgram | undefined): boolean =>
  a === undefined || b === undefined
    ? a === b
    : a.name === b.name && a.key === b.key && a.agent === b.agent && a.icon?.path === b.icon?.path;

const sameRow = (a: SeenRow | undefined, b: SeenRow | undefined): boolean =>
  a === undefined || b === undefined
    ? a === b
    : a.address === b.address && a.status === b.status && sameProgram(a.program, b.program);

const sameAgent = (a: SeenAgent | undefined, b: SeenAgent | undefined): boolean =>
  a === undefined || b === undefined
    ? a === b
    : a.address === b.address && a.status === b.status && a.program.name === b.program.name;

const sameTurns = (a: TurnsSeen, b: TurnsSeen): boolean =>
  a.active === b.active && a.turn === b.turn && a.seen === b.seen;

/** Whether two readings of the app, the branch apart, say the same. */
function sameApp(a: Model["app"], b: Model["app"]): boolean {
  return (
    a.zoom === b.zoom &&
    a.mono === b.mono &&
    a.status === b.status &&
    sameTurns(a.turns, b.turns) &&
    sameValues(a.options, b.options) &&
    sameValues(a.theme, b.theme) &&
    sameRow(a.row, b.row) &&
    sameAgent(a.agent, b.agent)
  );
}

/** Whether two lists hold the same names, in whatever order. */
function sameNames(a: readonly string[], b: readonly string[]): boolean {
  const sorted = [...b].sort();
  return a.length === b.length && [...a].sort().every((name, index) => name === sorted[index]);
}

/** The machines to hold after a listing: the ones held when it names the same, else the ones listed. */
function machinesAfter(held: readonly string[] | undefined, listed: readonly string[]): readonly string[] {
  return held !== undefined && sameNames(held, listed) ? held : listed;
}

/**
 * A reading of what the drawing shows of the app. A terminal no pane shows keeps the branch read last, and a reading made
 * before any listing answered keeps the machines held.
 */
function appStep(model: Model, { branch: read, local: listed, ...app }: AppSeen): Step {
  const branch = read === undefined ? model.branch : read;
  const local = listed === undefined ? model.local : machinesAfter(model.local, listed);
  const { looked, mark } = lookedTurn(model.lookedTurn, app.turns);
  const kept = branch === model.branch && local === model.local && sameApp(model.app, app);
  if (kept && looked === model.lookedTurn) return [model, []];
  const next = { ...model, app: kept ? model.app : app, branch, local, lookedTurn: looked };
  return withKeyboardFrom(model, [next, markOf(model, mark)]);
}

/** Marks the turn as looked at. A pane opened for one sub-agent stands in for no terminal, so it marks none. */
function markOf({ terminal, subAgent }: Model, turn: number | undefined): readonly Command[] {
  if (turn === undefined || terminal === undefined || subAgent.pinned !== undefined) return [];
  return [{ type: "app.markSeen", terminal, turn }];
}

/** What happened to the chat's place in the app, or what a command of the app answered; what is held keeps the model. */
function appEventStep(model: Model, msg: AppMsg): Step {
  switch (msg.type) {
    case "laidOut":
      return model.laidOut ? [model, []] : [{ ...model, laidOut: true }, [{ type: "app.enter" }]];
    case "entered":
      return [model.entered ? model : { ...model, entered: true }, []];
    case "programs":
      return [sameNames(model.agentPrograms, msg.keys) ? model : { ...model, agentPrograms: msg.keys }, []];
    case "machines":
      // The reading of the app alone writes the machines; the listing's command asked for the draw that takes it.
      return [model, []];
    case "back":
      return [model, model.terminal === undefined ? [] : [{ type: "app.backToTerminal", terminal: model.terminal }]];
  }
}

/**
 * A conversation that does not name the sub-agent shown leaves it for the main one, as the choice of that does. A state
 * with no conversation keeps it, since the same one may come back.
 */
function unnamedSubAgentStep(model: Model): Step {
  const { session, subAgent } = model;
  if (session.kind !== "conversation" || subAgent.shown === undefined) return [model, []];
  if (subAgentsOf(session.turns).some((agent) => agent.callId === subAgent.shown)) return [model, []];
  return subAgentStep(model, { type: "choose", callId: undefined });
}

/** No entry of the list is highlighted, so a list the person folds is not shown for one. */
function unhighlighted(model: Model): Model {
  const composer = withoutHighlight(model.composer);
  return composer === model.composer ? model : { ...model, composer };
}

/**
 * What is sent to the sub-agent's part. A choice that changes it is a press, which gives the keyboard to what holds it
 * then. One chosen that the conversation does not name, such as one another sub-agent started, has no view to draw, so
 * it is left at once and the keyboard its press moved to that view comes back.
 */
function namedSubAgentStep(model: Model, msg: SubAgentMsg | undefined): Step {
  const [moved, commands] = subAgentStep(model, msg);
  if (msg?.type === "list" && !msg.open) return [unhighlighted(moved), commands];
  if (msg?.type !== "choose") return [moved, commands];
  const given = moved === model ? moved : keyboardGiven(moved);
  const [next, left] = withKeyboardFrom(given, unnamedSubAgentStep(given));
  return [next, [...commands, ...left]];
}

/** A state the session was read to be in; one that draws the same as the held one changes nothing. */
function sessionReadStep(model: Model, state: SessionState): Step {
  if (sameSession(model.session, state)) return [model, []];
  return withKeyboardFrom(model, unnamedSubAgentStep({ ...model, session: state }));
}

/** The scroll's part of the program takes the message, with what of the program says whether a look counts. */
function scrollStep(model: Model, msg: ScrollMsg): Step {
  const { laidOut, session, subAgent } = model;
  const [scroll, commands] = updateScroll(model.scroll, msg, { laidOut, session, subAgent });
  return [scroll === model.scroll ? model : { ...model, scroll }, commands];
}

/** The pane's part of the program takes the message; its need of the keyboard is an ask made in the same step. */
function paneStep(model: Model, msg: OwnPaneMsg): Step {
  const [ownPane, asked] = updateOwnPane(model.ownPane, msg);
  let next = ownPane === model.ownPane ? model : { ...model, ownPane };
  const commands: Command[] = [];
  for (const command of asked) {
    if (command.type === "pane.needsKeyboard") next = askedForKeyboard(next, "pane");
    else commands.push(command);
  }
  return [next, commands];
}

/**
 * Whether the ask that waits ends at the focus leaving the copy's pane and this look finds it away: the copy knows its
 * own, and another pane is focused, or a terminal in no pane.
 */
function leftItsPane({ keyboard, ownPane: { own } }: Model, { focused, terminalInNoPane }: PaneLook): boolean {
  if (!keyboard.endsAtAnotherPane || own === undefined) return false;
  return focusIsAway(own, { pane: focused, terminal: terminalInNoPane });
}

/**
 * A tick's look: the pane's part takes what it read of the focus and the panes first, which may end the ask that waits
 * for the keyboard, then the look's time may give up the keyboard on its way, then the scroll's part takes the main area
 * and the sub-agent's the area of its view. Whether the pane is on screen says how often the next looks come. The menu,
 * the card with the pill and the pane opened for a sub-agent take theirs last.
 */
function lookStep(model: Model, { pane, scroll, clocksDue, field, agent }: Extract<Msg, { type: "look" }>): Step {
  const [held, asked] = paneStep(model, { type: "look", look: pane });
  const kept = leftItsPane(held, pane) ? wantEnded(held) : held;
  const [followed, commands] = scrollStep(landingAt(kept, pane.now), { type: "look", look: scroll });
  const [next] = subAgentStep(followed, { type: "look", area: scroll.subAgentArea });
  const placed = placedOnScreen(next, pane.onScreen);
  const [completed, lists] = field === undefined ? [placed, []] : menuStep(placed, field);
  const [watched, asks] = agent === undefined ? [completed, []] : agentStep(completed, agent);
  const [found, pages] = pinnedStep(watched);
  const settle: readonly Command[] = clocksDue ? [{ type: "clocks.settle" }] : [];
  return [found, [...asked, ...commands, ...lists, ...asks, ...pages, ...settle]];
}

/** The chat on screen or off it. One that leaves looks again at the turn once it is back, as Herdr does for a terminal. */
const placedOnScreen = (model: Model, onScreen: boolean): Model =>
  onScreen === model.onScreen ? model : { ...model, onScreen, lookedTurn: onScreen ? model.lookedTurn : undefined };

/** A draw of a chat last seen off screen: back on it, the draw shows the agent's status as it is now, not as last watched. */
function screenStep(model: Model, agent: AgentNow | undefined): Step {
  if (agent === undefined) return [model, []];
  const back = { ...model, onScreen: true };
  return model.laidOut ? agentStep(back, agent) : [back, []];
}

/** A change the session reports, which the scroll's part takes too, before the draw that shows it. */
function sessionChangedStep(model: Model, state: SessionState): Step {
  const [scroll, commands] = arrived(model.scroll, state, model.laidOut);
  const [next, left] = withKeyboardFrom(model, unnamedSubAgentStep({ ...model, session: state, scroll }));
  return [next, [...commands, ...left]];
}

/**
 * What is sent to parts of the program: the input card's, the request card's, the sub-agent's, the pictures', the
 * scroll's, the pane's or the keyboard asks', and a tick's look, which most of them take a part of.
 */
type PartMsg = Extract<
  Msg,
  { type: "composer" | "request" | "subAgent" | "images" | "scroll" | "pane" | "keyboard" | "look" }
>;

function partStep(model: Model, msg: PartMsg): Step {
  switch (msg.type) {
    case "composer":
      return composerStep(model, msg.msg);
    case "request":
      return requestStep(model, msg.msg);
    case "subAgent":
      return namedSubAgentStep(model, msg.msg);
    case "images":
      return imagesStep(model, msg.msg);
    case "scroll":
      return scrollStep(model, msg.msg);
    case "pane":
      return paneStep(model, msg.msg);
    case "keyboard":
      return keyboardStep(model, msg.msg);
    case "look":
      return lookStep(model, msg);
  }
}

/**
 * The model after one message and the commands it asks for.
 *
 * @param {Model} model - The model before the message.
 * @param {Msg} msg - What reached the program.
 * @returns {readonly [Model, readonly Command[]]} The model, the same object when nothing to draw changed, and the commands to run after the draw.
 */
export function update(model: Model, msg: Msg): Step {
  switch (msg.type) {
    case "sessionChanged":
      return sessionChangedStep(model, msg.state);
    case "sessionRead":
      return sessionReadStep(model, msg.state);
    case "seen":
      return seenAndMenu(model, msg.seen);
    case "app":
      return appStep(model, msg.seen);
    case "appEvent":
      return appEventStep(model, msg.msg);
    case "screen":
      return screenStep(model, msg.agent);
    case "clocksMade":
      return [{ ...model, clocksMade: model.clocksMade + 1 }, []];
    case "rows":
      return [{ ...model, disclosure: model.disclosure.toggled(msg.msg.row) }, []];
    case "commandFailed":
      return [model, []];
    default:
      return partStep(model, msg);
  }
}
