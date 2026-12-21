// The completion menu's state as an immutable model and the pure functions over it: whether the menu is open, what it lists,
// which row is highlighted, what each key does to it, and when each terminal's lists are read again. Each function takes the
// model and what it needs and answers a new model, with its answer where it has one; the time is an argument, never read.
// The composer's program follows the draft and the caret into it, the card draws what `menuView` says, and the program does
// what `pressMenu` answers; reading a list is a command of the program, run through the session, and its answer comes back
// to `finishMenuRead`. The commands are also read when a terminal is first shown with the menu closed, and the account's
// email that answer carries is kept for the terminal.
// Pure: it imports no Herdr and no kit.
import type { AgentCommand, CommandsAnswer, FilesAnswer } from "@herdr-ade/agent-port";
import { applyPick, rankCommands, rankFiles, triggerAt, type Trigger } from "#ui/composer/completions.ts";

/** The most rows the menu shows at once; a longer list scrolls to keep the highlighted row in view. */
export const MENU_ROWS = 8;

/** How long a terminal's commands stay as read, in milliseconds. */
const COMMANDS_FRESH_MS = 10 * 60 * 1000;

/** How long a terminal's files stay as read, in milliseconds. */
const FILES_FRESH_MS = 30 * 1000;

/** A row of the menu: a command with what it takes and does, or a file with the folder it is in. */
export type MenuRow =
  | { kind: "command"; name: string; description?: string; argumentHint?: string }
  | { kind: "file"; path: string; name: string; folder: string };

/** What the view draws: nothing, one line with no row to pick, or the rows in view with the highlighted one's place among them. */
export type MenuView =
  | { kind: "closed" }
  | { kind: "message"; text: string }
  | {
      kind: "rows";
      /** The rows in view, at most {@link MENU_ROWS}. */
      rows: MenuRow[];
      /** The highlighted row's index among `rows`. */
      highlighted: number;
      /** How many rows the list holds above and below the ones in view. */
      above: number;
      below: number;
    };

/** A key the menu may take before the text box does. */
export type MenuKey = "up" | "down" | "tab" | "escape" | "enter";

/** What a key or a click did: the menu took it, left it to the view, or picked a row and gives the draft to write back. */
export type MenuPress = { kind: "handled" } | { kind: "unhandled" } | { kind: "picked"; text: string; caret: number };

/** A read the open menu asks the view to run; `finishMenuRead` takes its answer. */
export type ReadTicket = { kind: "command" | "file"; terminal: string; token: number };

/** What one terminal's list of a kind is: its last answer and when it came, and the read in flight if any. */
type ListState = {
  readonly answer?: CommandsAnswer | FilesAnswer | undefined;
  readonly answeredAt?: number | undefined;
  readonly token?: number | undefined;
};

/** A terminal's two lists, and the signed-in account's email the last commands answer carried, if any. */
type TerminalLists = {
  readonly commands: ListState;
  readonly files: ListState;
  readonly email?: string | undefined;
};

/** The trigger Escape closed the menu for, until another trigger or none takes its place. */
type Dismissed = { readonly terminal: string; readonly kind: Trigger["kind"]; readonly start: number };

/**
 * What the menu holds. Never changed in place: each function answers the model that follows from the one it was given.
 */
export type MenuModel = {
  /** What each terminal read, by terminal; copied, never changed, when a list changes. */
  readonly lists: ReadonlyMap<string, TerminalLists>;
  readonly terminal: string | undefined;
  readonly draft: string;
  readonly trigger: Trigger | undefined;
  readonly dismissed: Dismissed | undefined;
  /** The ranked rows of the list the menu shows; empty while it is closed or has none. */
  readonly rows: readonly MenuRow[];
  /** The highlighted row's key: a command's name or a file's path. */
  readonly highlightKey: string | undefined;
  /** The index in `rows` of the first row in view. */
  readonly top: number;
  /** Whether the menu opened since its read was last taken. */
  readonly opened: boolean;
  /** The kind of list the open menu shows; undefined while it is closed. */
  readonly shownKind: Trigger["kind"] | undefined;
  /** The token of the next read handed out. */
  readonly nextToken: number;
  /** Whether the commands read for the closed menu was handed out since the terminal was shown or lost its lists. */
  readonly commandsAsked: boolean;
};

/** The menu before it follows any draft: closed, with no terminal and no list. */
export const initialMenu: MenuModel = {
  lists: new Map(),
  terminal: undefined,
  draft: "",
  trigger: undefined,
  dismissed: undefined,
  rows: [],
  highlightKey: undefined,
  top: 0,
  opened: false,
  shownKind: undefined,
  nextToken: 1,
  commandsAsked: false,
};

/** The model after a function took a read, and the read it handed out, if any. */
export type MenuRead = { readonly model: MenuModel; readonly ticket: ReadTicket | undefined };

/** The model after an answer came, and whether it was kept: false when the answer was dropped. */
export type MenuFinish = { readonly model: MenuModel; readonly kept: boolean };

/** The model after a key or a click, and what the view does. */
export type MenuPressed = { readonly model: MenuModel; readonly press: MenuPress };

/** The word that names a kind of list in a message. */
const PLURAL = { command: "commands", file: "files" } as const;

const NO_LIST: ListState = {};

/** A path's file name and the folder it is in, empty for a file in the root. */
function splitPath(path: string): { name: string; folder: string } {
  const slash = path.lastIndexOf("/");
  return { name: path.slice(slash + 1), folder: slash < 0 ? "" : path.slice(0, slash) };
}

function keyOf(row: MenuRow): string {
  return row.kind === "command" ? row.name : row.path;
}

/** What the terminal read of the kind of list; a list never read is an empty one. */
function listOf(model: MenuModel, terminal: string, kind: Trigger["kind"]): ListState {
  const lists = model.lists.get(terminal);
  if (lists === undefined) return NO_LIST;
  return kind === "command" ? lists.commands : lists.files;
}

/** The model with the list of the terminal's kind replaced; the map and the terminal's lists are copied. */
function withList(model: MenuModel, terminal: string, kind: Trigger["kind"], list: ListState): MenuModel {
  const before = model.lists.get(terminal) ?? { commands: NO_LIST, files: NO_LIST };
  const after: TerminalLists = kind === "command" ? { ...before, commands: list } : { ...before, files: list };
  return { ...model, lists: new Map(model.lists).set(terminal, after) };
}

/** Whether the list was never read, could not be read, or was read as long ago as it stays fresh. */
function isDue(list: ListState, kind: Trigger["kind"], now: number): boolean {
  if (list.answer === undefined || list.answer.kind === "unknown" || list.answeredAt === undefined) return true;
  return now - list.answeredAt >= (kind === "command" ? COMMANDS_FRESH_MS : FILES_FRESH_MS);
}

/** The index of the highlighted row in the rows; -1 when none is. */
function highlightedIndex(model: MenuModel): number {
  return model.highlightKey === undefined ? -1 : model.rows.findIndex((row) => keyOf(row) === model.highlightKey);
}

/** The top of the window moved the least that brings the row at the index into view. */
function scrolledTo(top: number, index: number): number {
  if (index < top) return index;
  return index >= top + MENU_ROWS ? index - MENU_ROWS + 1 : top;
}

function rankedRows(model: MenuModel): MenuRow[] {
  const { trigger, shownKind: kind, terminal } = model;
  const answer = terminal === undefined || kind === undefined ? undefined : listOf(model, terminal, kind).answer;
  if (trigger === undefined || answer === undefined) return [];
  if (answer.kind === "commands")
    return rankCommands(answer.commands, trigger.query).map((command: AgentCommand): MenuRow => ({
      kind: "command",
      ...command,
    }));
  if (answer.kind === "files")
    return rankFiles(answer.paths, trigger.query).map((path): MenuRow => ({ kind: "file", path, ...splitPath(path) }));
  return [];
}

/** Ranks the rows for the trigger and keeps the highlight and the scroll right for them. */
function settle(model: MenuModel): MenuModel {
  const rows = rankedRows(model);
  const keys = rows.map(keyOf);
  const at = model.highlightKey === undefined ? -1 : keys.indexOf(model.highlightKey);
  const top = Math.min(model.top, Math.max(0, rows.length - MENU_ROWS));
  return { ...model, rows, highlightKey: keys[Math.max(0, at)], top: scrolledTo(top, Math.max(0, at)) };
}

/** A terminal that stops being shown keeps what it read and its read in flight; the menu opens afresh on the next. */
function leave(model: MenuModel): MenuModel {
  return { ...model, dismissed: undefined, shownKind: undefined, commandsAsked: false };
}

/** Whether Escape closed the menu for this very trigger: the same terminal, kind and place in the draft. */
function stillDismissed(
  dismissal: Dismissed | undefined,
  terminal: string | undefined,
  found: Trigger | undefined,
): boolean {
  return (
    dismissal !== undefined &&
    found !== undefined &&
    dismissal.terminal === terminal &&
    dismissal.kind === found.kind &&
    dismissal.start === found.start
  );
}

/**
 * Takes the draft, its caret and the shown terminal as they are now. The menu opens when the caret is in a trigger word of
 * a shown terminal, unless Escape closed the menu for that very trigger; it closes when it is not.
 *
 * @param {MenuModel} model - The menu before.
 * @param {string | undefined} terminal - The shown terminal; undefined when none is shown.
 * @param {string} draft - The text in the field.
 * @param {number} caret - The caret's offset in `draft`, in UTF-16 units.
 * @returns {MenuModel} The menu after; the same one when the draft, the caret and the terminal change nothing it holds.
 */
export function followMenu(model: MenuModel, terminal: string | undefined, draft: string, caret: number): MenuModel {
  const left = terminal === model.terminal ? model : leave(model);
  const found = terminal === undefined ? undefined : triggerAt(draft, caret);
  const dismissed = stillDismissed(left.dismissed, terminal, found) ? left.dismissed : undefined;
  const shownKind = found !== undefined && dismissed === undefined ? found.kind : undefined;
  let opened = left.opened;
  if (shownKind === undefined) opened = false;
  else if (shownKind !== left.shownKind) opened = true;
  const next = settle({ ...left, terminal, draft, trigger: found, dismissed, opened, shownKind });
  return sameFollow(model, next) ? model : next;
}

/** Whether two triggers are the same word of the draft. */
function sameTrigger(a: Trigger | undefined, b: Trigger | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return a.kind === b.kind && a.query === b.query && a.start === b.start && a.end === b.end;
}

/** What a follow may change besides the trigger and the rows, compared by identity: a follow never touches the lists or the next token. */
const FOLLOWED_FIELDS = [
  "terminal",
  "draft",
  "dismissed",
  "opened",
  "shownKind",
  "highlightKey",
  "top",
  "commandsAsked",
  "lists",
] as const satisfies readonly (keyof MenuModel)[];

/**
 * Whether following the draft left the menu as it was. The rows are ranked from the lists and the trigger, so the same
 * rows by key are the same rows.
 */
function sameFollow(before: MenuModel, after: MenuModel): boolean {
  return (
    FOLLOWED_FIELDS.every((field) => before[field] === after[field]) &&
    sameTrigger(before.trigger, after.trigger) &&
    before.rows.length === after.rows.length &&
    before.rows.every((row, at) => keyOf(row) === keyOf(after.rows[at] as MenuRow))
  );
}

/** The read of a kind of list for a terminal, when the list is due and none is in flight; the read is then marked in flight. */
function issueRead(model: MenuModel, terminal: string, kind: Trigger["kind"], now: number): MenuRead {
  const list = listOf(model, terminal, kind);
  if (list.token !== undefined || !isDue(list, kind, now)) return { model, ticket: undefined };
  const token = model.nextToken;
  return {
    model: withList({ ...model, nextToken: token + 1 }, terminal, kind, { ...list, token }),
    ticket: { kind, terminal, token },
  };
}

/**
 * Hands out the read the menu just opened for, once: none when the menu did not open since the last call, when that kind
 * of list is fresh, or when a read of it is already in flight.
 *
 * @param {MenuModel} model - The menu before.
 * @param {number} now - The time now, in milliseconds.
 * @returns {MenuRead} The menu after, and the read to run; no read when there is none.
 */
export function takeMenuRead(model: MenuModel, now: number): MenuRead {
  const { terminal, shownKind: kind } = model;
  if (!model.opened || terminal === undefined || kind === undefined) return { model, ticket: undefined };
  return issueRead({ ...model, opened: false }, terminal, kind, now);
}

/**
 * Hands out the commands read for the shown terminal without the menu being open, once for each time the terminal is
 * shown: none when no terminal is shown, when it was handed out since the terminal was last shown, when the commands are
 * fresh, or when a read of them is already in flight. The slash menu then finds the list ready.
 *
 * @param {MenuModel} model - The menu before.
 * @param {number} now - The time now, in milliseconds.
 * @returns {MenuRead} The menu after, and the read to run; no read when there is none.
 */
export function askMenuCommands(model: MenuModel, now: number): MenuRead {
  const { terminal } = model;
  if (terminal === undefined || model.commandsAsked) return { model, ticket: undefined };
  return issueRead({ ...model, commandsAsked: true }, terminal, "command", now);
}

/**
 * The signed-in account's email, as the last commands answer of a terminal carried it.
 *
 * @param {MenuModel} model - The menu.
 * @param {string | undefined} terminal - The terminal asked about.
 * @returns {string | undefined} The email; undefined when the answer carried none, none came, or no terminal is given.
 */
export function menuEmail(model: MenuModel, terminal: string | undefined): string | undefined {
  return terminal === undefined ? undefined : model.lists.get(terminal)?.email;
}

/** Whether the answer is of the other kind than the read it is for; an answer that says the read failed is of either. */
function isOfOtherKind(ticket: ReadTicket, answer: CommandsAnswer | FilesAnswer): boolean {
  if (answer.kind === "commands") return ticket.kind !== "command";
  return answer.kind === "files" && ticket.kind !== "file";
}

/**
 * Takes the answer of a read `takeMenuRead` or `askMenuCommands` handed out. The read ends with it, so the next opening
 * may read again; the answer is kept only when its terminal is the one shown now.
 *
 * @param {MenuModel} model - The menu before.
 * @param {ReadTicket} ticket - The read the answer is for.
 * @param {CommandsAnswer | FilesAnswer} answer - What the read came to.
 * @param {number} now - The time now, in milliseconds, which the answer is kept as of.
 * @returns {MenuFinish} The menu after, and false for `kept` when the answer was dropped: its terminal is not the one
 *   shown, it is forgotten, or the answer is of the other kind.
 */
export function finishMenuRead(
  model: MenuModel,
  ticket: ReadTicket,
  answer: CommandsAnswer | FilesAnswer,
  now: number,
): MenuFinish {
  const lists = model.lists.get(ticket.terminal);
  const list = listOf(model, ticket.terminal, ticket.kind);
  if (lists === undefined || list.token !== ticket.token) return { model, kept: false };
  if (ticket.terminal !== model.terminal || isOfOtherKind(ticket, answer))
    return { model: withList(model, ticket.terminal, ticket.kind, { ...list, token: undefined }), kept: false };
  const kept = withList(model, ticket.terminal, ticket.kind, { answer, answeredAt: now, token: undefined });
  if (answer.kind !== "commands") return { model: settle(kept), kept: true };
  const withEmail: TerminalLists = { ...(kept.lists.get(ticket.terminal) as TerminalLists), email: answer.email };
  return { model: settle({ ...kept, lists: new Map(kept.lists).set(ticket.terminal, withEmail) }), kept: true };
}

function messageFor(model: MenuModel, terminal: string, kind: Trigger["kind"]): string {
  const list = listOf(model, terminal, kind);
  if (list.token !== undefined || list.answer === undefined) return `Reading the ${PLURAL[kind]}…`;
  if (list.answer.kind === "unknown")
    return `Could not read the ${PLURAL[kind]}: ${list.answer.reason.replace(/\s+/g, " ").trim()}`;
  return `No matching ${PLURAL[kind]}`;
}

/**
 * What to draw now.
 *
 * @param {MenuModel} model - The menu.
 * @returns {MenuView} The view.
 */
export function menuView(model: MenuModel): MenuView {
  const kind = model.shownKind;
  if (kind === undefined || model.terminal === undefined) return { kind: "closed" };
  if (model.rows.length === 0) return { kind: "message", text: messageFor(model, model.terminal, kind) };
  const shown = model.rows.slice(model.top, model.top + MENU_ROWS);
  return {
    kind: "rows",
    rows: shown,
    highlighted: highlightedIndex(model) - model.top,
    above: model.top,
    below: model.rows.length - model.top - shown.length,
  };
}

/** Closes the menu for the trigger it shows, until another trigger or none takes its place. */
function closedFor(model: MenuModel): MenuModel {
  const { trigger, terminal } = model;
  const dismissal =
    trigger !== undefined && terminal !== undefined
      ? { terminal, kind: trigger.kind, start: trigger.start }
      : model.dismissed;
  return {
    ...model,
    dismissed: dismissal,
    shownKind: undefined,
    opened: false,
    rows: [],
    highlightKey: undefined,
    top: 0,
  };
}

function moved(model: MenuModel, step: 1 | -1): MenuModel {
  const count = model.rows.length;
  if (count === 0) return model;
  const next = (highlightedIndex(model) + step + count) % count;
  return { ...model, highlightKey: keyOf(model.rows[next] as MenuRow), top: scrolledTo(model.top, next) };
}

/** Writes the row at the index of the list into the draft and closes the menu; undefined when there is no such row. */
function picked(model: MenuModel, index: number): MenuPressed | undefined {
  const row = model.rows[index];
  const { trigger } = model;
  if (row === undefined || trigger === undefined || index < 0) return undefined;
  const written = applyPick(model.draft, trigger, keyOf(row));
  return { model: closedFor(model), press: { kind: "picked", ...written } };
}

/**
 * What a key does to the menu. A closed menu leaves every key to the view. An open one takes Escape, the arrows and Tab;
 * Enter too, when there is a row to pick, and otherwise leaves it to the view, which sends as it always does.
 *
 * @param {MenuModel} model - The menu before.
 * @param {MenuKey} key - The key pressed.
 * @returns {MenuPressed} The menu after, and what the view does.
 */
export function pressMenu(model: MenuModel, key: MenuKey): MenuPressed {
  if (model.shownKind === undefined) return { model, press: { kind: "unhandled" } };
  if (key === "escape") return { model: closedFor(model), press: { kind: "handled" } };
  if (key === "up" || key === "down")
    return { model: moved(model, key === "down" ? 1 : -1), press: { kind: "handled" } };
  return picked(model, highlightedIndex(model)) ?? { model, press: { kind: key === "tab" ? "handled" : "unhandled" } };
}

/**
 * Picks a row by where it is drawn, as a click does.
 *
 * @param {MenuModel} model - The menu before.
 * @param {number} index - The row's index among the rows in view.
 * @returns {MenuPressed} The menu after, and the pick; unhandled when no row is shown there.
 */
export function pickMenuRow(model: MenuModel, index: number): MenuPressed {
  return picked(model, model.top + index) ?? { model, press: { kind: "unhandled" } };
}

/**
 * Ends the dismissal of the trigger Escape or a pick closed the menu for, so that the next follow opens the menu again.
 *
 * @param {MenuModel} model - The menu before.
 * @returns {MenuModel} The menu after; the same one when nothing was dismissed.
 */
export function reopenMenu(model: MenuModel): MenuModel {
  return model.dismissed === undefined ? model : { ...model, dismissed: undefined };
}

/**
 * Forgets the lists of the terminals that are not in the set; their reads in flight are dropped with them. When the
 * terminal the menu follows is one of them, the menu closes completely (no rows, no highlight, no scroll, so a click
 * before the next draw picks nothing) and opens afresh on its next follow: what it showed, the read it opened for and
 * the commands it asked for belonged to the list that is gone, so the follow reads again.
 *
 * @param {MenuModel} model - The menu before.
 * @param {ReadonlySet<string>} terminals - The terminals Herdr still has.
 * @returns {MenuModel} The menu after; the same one when no list is dropped.
 */
export function retainMenu(model: MenuModel, terminals: ReadonlySet<string>): MenuModel {
  const kept = new Map([...model.lists].filter(([terminal]) => terminals.has(terminal)));
  if (kept.size === model.lists.size) return model;
  const lostFollowed = model.terminal !== undefined && model.lists.has(model.terminal) && !kept.has(model.terminal);
  return lostFollowed
    ? {
        ...model,
        lists: kept,
        opened: false,
        shownKind: undefined,
        rows: [],
        highlightKey: undefined,
        top: 0,
        commandsAsked: false,
      }
    : { ...model, lists: kept };
}
