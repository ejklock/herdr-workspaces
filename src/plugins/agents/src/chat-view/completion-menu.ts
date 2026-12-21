// The state of the composer's completion menu, all pure: whether it is open, what it lists, which row is highlighted, what
// each key does to it, and when each terminal's lists are read again. The view follows the draft and the caret into it,
// draws what `view()` says and does what `press()` answers; reading a list is the view's job, through the session, and
// the answer comes back to `finish()`. The commands are also read when a terminal is first shown with the menu closed,
// and the account's email that answer carries is kept for the terminal. Time is the clock's.
import type { AgentCommand, CommandsAnswer, FilesAnswer } from "@herdr-ade/agent-port/conversation.ts";
import { applyPick, rankCommands, rankFiles, triggerAt, type Trigger } from "./completions.ts";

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

/** A read the open menu asks the view to run; `finish` takes its answer. */
export type ReadTicket = { kind: "command" | "file"; terminal: string; token: number };

/** The clock the menu needs. */
export type MenuClock = { now(): number };

/** What one terminal's list of a kind is: its last answer and when it came, and the read in flight if any. */
type ListState<Answer> = { answer?: Answer | undefined; answeredAt?: number | undefined; token?: number | undefined };

/** A terminal's two lists, and the signed-in account's email the last commands answer carried, if any. */
type TerminalLists = { commands: ListState<CommandsAnswer>; files: ListState<FilesAnswer>; email?: string | undefined };

/** The trigger Escape closed the menu for, until another trigger or none takes its place. */
type Dismissed = { terminal: string; kind: Trigger["kind"]; start: number };

/** The word that names a kind of list in a message. */
const PLURAL = { command: "commands", file: "files" } as const;

/** A path's file name and the folder it is in, empty for a file in the root. */
function splitPath(path: string): { name: string; folder: string } {
  const slash = path.lastIndexOf("/");
  return { name: path.slice(slash + 1), folder: slash < 0 ? "" : path.slice(0, slash) };
}

/** The menu's state; the view owns one. */
export class CompletionMenu {
  private readonly clock: MenuClock;
  private readonly lists = new Map<string, TerminalLists>();
  private terminal: string | undefined;
  private draft = "";
  private trigger: Trigger | undefined;
  private dismissed: Dismissed | undefined;
  private rows: MenuRow[] = [];
  private highlightKey: string | undefined;
  private top = 0;
  private opened = false;
  private shownKind: Trigger["kind"] | undefined;
  private nextToken = 1;
  /** Whether the commands read for the closed menu was handed out since the terminal was last shown. */
  private commandsAsked = false;

  /** @param {MenuClock} clock - The time the freshness of the lists is told by. */
  constructor(clock: MenuClock) {
    this.clock = clock;
  }

  /**
   * Takes the draft, its caret and the shown terminal as they are now. The menu opens when the caret is in a trigger
   * word of a shown terminal, unless Escape closed the menu for that very trigger; it closes when it is not.
   *
   * @param {string | undefined} terminal - The shown terminal; undefined when none is shown.
   * @param {string} draft - The text in the field.
   * @param {number} caret - The caret's offset in `draft`, in UTF-16 units.
   */
  follow(terminal: string | undefined, draft: string, caret: number): void {
    if (terminal !== this.terminal) this.leave();
    this.terminal = terminal;
    this.draft = draft;
    const found = terminal === undefined ? undefined : triggerAt(draft, caret);
    if (!this.stillDismissed(terminal, found)) this.dismissed = undefined;
    this.trigger = found;
    this.noteOpening(this.isOpen() ? found?.kind : undefined);
    this.settle();
  }

  /** Whether Escape closed the menu for this very trigger: the same terminal, kind and place in the draft. */
  private stillDismissed(terminal: string | undefined, found: Trigger | undefined): boolean {
    const dismissed = this.dismissed;
    return (
      dismissed !== undefined &&
      found !== undefined &&
      dismissed.terminal === terminal &&
      dismissed.kind === found.kind &&
      dismissed.start === found.start
    );
  }

  /** Takes the kind the menu shows now, and notes that it just opened, for `takeRead`, when it shows one it did not before. */
  private noteOpening(kind: Trigger["kind"] | undefined): void {
    if (kind === undefined) this.opened = false;
    else if (kind !== this.shownKind) this.opened = true;
    this.shownKind = kind;
  }

  /**
   * Hands out the read the menu just opened for, once: none when the menu did not open since the last call, when that
   * kind of list is fresh, or when a read of it is already in flight.
   *
   * @returns {ReadTicket | undefined} The read to run; undefined when there is none.
   */
  takeRead(): ReadTicket | undefined {
    const terminal = this.terminal;
    const kind = this.shownKind;
    if (!this.opened || terminal === undefined || kind === undefined) return undefined;
    this.opened = false;
    return this.ticketFor(terminal, kind);
  }

  /**
   * Hands out the commands read for the shown terminal without the menu being open, once for each time the terminal is
   * shown: none when no terminal is shown, when it was handed out since the terminal was last shown, when the commands
   * are fresh, or when a read of them is already in flight. The slash menu then finds the list ready.
   *
   * @returns {ReadTicket | undefined} The read to run; undefined when there is none.
   */
  askCommands(): ReadTicket | undefined {
    const terminal = this.terminal;
    if (terminal === undefined || this.commandsAsked) return undefined;
    this.commandsAsked = true;
    return this.ticketFor(terminal, "command");
  }

  /**
   * The signed-in account's email, as the last commands answer of a terminal carried it.
   *
   * @param {string | undefined} terminal - The terminal asked about.
   * @returns {string | undefined} The email; undefined when the answer carried none, none came, or no terminal is given.
   */
  email(terminal: string | undefined): string | undefined {
    return terminal === undefined ? undefined : this.lists.get(terminal)?.email;
  }

  /** The read of a kind of list for a terminal, when the list is due and none is in flight; the read is then marked in flight. */
  private ticketFor(terminal: string, kind: Trigger["kind"]): ReadTicket | undefined {
    const list = this.listOf(terminal, kind);
    if (list.token !== undefined || !this.isDue(list, kind)) return undefined;
    list.token = this.nextToken++;
    return { kind, terminal, token: list.token };
  }

  /**
   * Takes the answer of a read `takeRead` or `askCommands` handed out. The read ends with it, so the next opening may
   * read again; the answer is kept only when its terminal is the one shown now.
   *
   * @param {ReadTicket} ticket - The read the answer is for.
   * @param {CommandsAnswer | FilesAnswer} answer - What the read came to.
   * @returns {boolean} False when the answer was dropped: its terminal is not the one shown, it is forgotten, or the
   *   answer is of the other kind.
   */
  finish(ticket: ReadTicket, answer: CommandsAnswer | FilesAnswer): boolean {
    const lists = this.lists.get(ticket.terminal);
    const list = lists === undefined ? undefined : this.listOf(ticket.terminal, ticket.kind);
    if (list === undefined || list.token !== ticket.token) return false;
    list.token = undefined;
    if (ticket.terminal !== this.terminal) return false;
    if (answer.kind === "commands" ? ticket.kind !== "command" : answer.kind === "files" && ticket.kind !== "file")
      return false;
    (list as ListState<CommandsAnswer | FilesAnswer>).answer = answer;
    list.answeredAt = this.clock.now();
    if (answer.kind === "commands" && lists !== undefined) lists.email = answer.email;
    this.settle();
    return true;
  }

  /** @returns {MenuView} What to draw now. */
  view(): MenuView {
    const kind = this.shownKind;
    if (kind === undefined || this.terminal === undefined) return { kind: "closed" };
    if (this.rows.length > 0) return this.rowsView();
    return { kind: "message", text: this.messageFor(this.terminal, kind) };
  }

  /**
   * What a key does to the menu. A closed menu leaves every key to the view. An open one takes Escape, the arrows and Tab;
   * Enter too, when there is a row to pick, and otherwise leaves it to the view, which sends as it always does.
   *
   * @param {MenuKey} key - The key pressed.
   * @returns {MenuPress} What the view does.
   */
  press(key: MenuKey): MenuPress {
    if (this.shownKind === undefined) return { kind: "unhandled" };
    if (key === "escape") return this.dismiss();
    if (key === "up" || key === "down") return this.move(key === "down" ? 1 : -1);
    const picked = this.pick(this.highlightedIndex());
    if (picked !== undefined) return picked;
    return key === "tab" ? { kind: "handled" } : { kind: "unhandled" };
  }

  /**
   * Picks a row by where it is drawn, as a click does.
   *
   * @param {number} index - The row's index among the rows in view.
   * @returns {MenuPress} The pick; unhandled when no row is shown there.
   */
  pickShown(index: number): MenuPress {
    return this.pick(this.top + index) ?? { kind: "unhandled" };
  }

  /**
   * Forgets the lists of the terminals that are not in the set; their reads in flight are dropped with them.
   *
   * @param {ReadonlySet<string>} terminals - The terminals Herdr still has.
   */
  retain(terminals: ReadonlySet<string>): void {
    for (const id of this.lists.keys()) if (!terminals.has(id)) this.lists.delete(id);
  }

  private isOpen(): boolean {
    return this.trigger !== undefined && this.dismissed === undefined;
  }

  /** A terminal that stops being shown keeps what it read and its read in flight; the menu opens afresh on the next. */
  private leave(): void {
    this.dismissed = undefined;
    this.shownKind = undefined;
    this.commandsAsked = false;
  }

  private listOf(terminal: string, kind: Trigger["kind"]): ListState<CommandsAnswer | FilesAnswer> {
    let lists = this.lists.get(terminal);
    if (lists === undefined) {
      lists = { commands: {}, files: {} };
      this.lists.set(terminal, lists);
    }
    return kind === "command" ? lists.commands : lists.files;
  }

  /** Whether the list was never read, could not be read, or was read as long ago as it stays fresh. */
  private isDue(list: ListState<CommandsAnswer | FilesAnswer>, kind: Trigger["kind"]): boolean {
    if (list.answer === undefined || list.answer.kind === "unknown" || list.answeredAt === undefined) return true;
    return this.clock.now() - list.answeredAt >= (kind === "command" ? COMMANDS_FRESH_MS : FILES_FRESH_MS);
  }

  /** Ranks the rows for the trigger and keeps the highlight and the scroll right for them. */
  private settle(): void {
    this.rows = this.rankedRows();
    const keys = this.rows.map((row) => this.keyOf(row));
    const at = this.highlightKey === undefined ? -1 : keys.indexOf(this.highlightKey);
    this.highlightKey = keys[Math.max(0, at)];
    this.top = Math.min(this.top, Math.max(0, this.rows.length - MENU_ROWS));
    this.scrollTo(Math.max(0, at));
  }

  private rankedRows(): MenuRow[] {
    const trigger = this.trigger;
    const kind = this.shownKind;
    const answer =
      this.terminal === undefined || kind === undefined ? undefined : this.listOf(this.terminal, kind).answer;
    if (trigger === undefined || answer === undefined) return [];
    if (answer.kind === "commands")
      return rankCommands(answer.commands, trigger.query).map((command: AgentCommand): MenuRow => ({
        kind: "command",
        ...command,
      }));
    if (answer.kind === "files")
      return rankFiles(answer.paths, trigger.query).map((path): MenuRow => ({
        kind: "file",
        path,
        ...splitPath(path),
      }));
    return [];
  }

  private keyOf(row: MenuRow): string {
    return row.kind === "command" ? row.name : row.path;
  }

  private highlightedIndex(): number {
    const at =
      this.highlightKey === undefined ? -1 : this.rows.findIndex((row) => this.keyOf(row) === this.highlightKey);
    return at;
  }

  private scrollTo(index: number): void {
    if (index < this.top) this.top = index;
    else if (index >= this.top + MENU_ROWS) this.top = index - MENU_ROWS + 1;
  }

  private rowsView(): MenuView {
    const shown = this.rows.slice(this.top, this.top + MENU_ROWS);
    return {
      kind: "rows",
      rows: shown,
      highlighted: this.highlightedIndex() - this.top,
      above: this.top,
      below: this.rows.length - this.top - shown.length,
    };
  }

  private messageFor(terminal: string, kind: Trigger["kind"]): string {
    const list = this.listOf(terminal, kind);
    if (list.token !== undefined || list.answer === undefined) return `Reading the ${PLURAL[kind]}…`;
    if (list.answer.kind === "unknown")
      return `Could not read the ${PLURAL[kind]}: ${list.answer.reason.replace(/\s+/g, " ").trim()}`;
    return `No matching ${PLURAL[kind]}`;
  }

  private dismiss(): MenuPress {
    if (this.trigger !== undefined && this.terminal !== undefined)
      this.dismissed = { terminal: this.terminal, kind: this.trigger.kind, start: this.trigger.start };
    this.close();
    return { kind: "handled" };
  }

  private close(): void {
    this.shownKind = undefined;
    this.opened = false;
    this.rows = [];
    this.highlightKey = undefined;
    this.top = 0;
  }

  private move(step: 1 | -1): MenuPress {
    const count = this.rows.length;
    if (count === 0) return { kind: "handled" };
    const next = (this.highlightedIndex() + step + count) % count;
    this.highlightKey = this.keyOf(this.rows[next] as MenuRow);
    this.scrollTo(next);
    return { kind: "handled" };
  }

  /** Writes the row at the index of the list into the draft and closes the menu; undefined when there is no such row. */
  private pick(index: number): MenuPress | undefined {
    const row = this.rows[index];
    const trigger = this.trigger;
    if (row === undefined || trigger === undefined || index < 0) return undefined;
    const written = applyPick(this.draft, trigger, this.keyOf(row));
    this.dismiss();
    return { kind: "picked", ...written };
  }
}
