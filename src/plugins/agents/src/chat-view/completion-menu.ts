// The composer's completion menu as the chat view holds it: a thin facade over the pure model in `ui/composer/menu.ts`. It
// keeps the model as it is now and the clock, hands the clock's time to the functions that need it, and keeps what they answer.
import type { CommandsAnswer, FilesAnswer } from "@herdr-ade/agent-port";
import {
  askMenuCommands,
  finishMenuRead,
  followMenu,
  initialMenu,
  menuEmail,
  menuView,
  pickMenuRow,
  pressMenu,
  retainMenu,
  takeMenuRead,
  type MenuKey,
  type MenuModel,
  type MenuPress,
  type MenuRead,
  type MenuPressed,
  type MenuView,
  type ReadTicket,
} from "#ui/composer/menu.ts";

export { MENU_ROWS } from "#ui/composer/menu.ts";
export type { MenuKey, MenuPress, MenuRow, MenuView, ReadTicket } from "#ui/composer/menu.ts";

/** The clock the menu needs. */
export type MenuClock = { now(): number };

/** The menu's state; the view owns one. */
export class CompletionMenu {
  private readonly clock: MenuClock;
  private model: MenuModel = initialMenu;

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
    this.model = followMenu(this.model, terminal, draft, caret);
  }

  /**
   * Hands out the read the menu just opened for, once: none when the menu did not open since the last call, when that
   * kind of list is fresh, or when a read of it is already in flight.
   *
   * @returns {ReadTicket | undefined} The read to run; undefined when there is none.
   */
  takeRead(): ReadTicket | undefined {
    return this.took(takeMenuRead(this.model, this.clock.now()));
  }

  /**
   * Hands out the commands read for the shown terminal without the menu being open, once for each time the terminal is
   * shown: none when no terminal is shown, when it was handed out since the terminal was last shown, when the commands
   * are fresh, or when a read of them is already in flight. The slash menu then finds the list ready.
   *
   * @returns {ReadTicket | undefined} The read to run; undefined when there is none.
   */
  askCommands(): ReadTicket | undefined {
    return this.took(askMenuCommands(this.model, this.clock.now()));
  }

  /**
   * The signed-in account's email, as the last commands answer of a terminal carried it.
   *
   * @param {string | undefined} terminal - The terminal asked about.
   * @returns {string | undefined} The email; undefined when the answer carried none, none came, or no terminal is given.
   */
  email(terminal: string | undefined): string | undefined {
    return menuEmail(this.model, terminal);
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
    const done = finishMenuRead(this.model, ticket, answer, this.clock.now());
    this.model = done.model;
    return done.kept;
  }

  /** @returns {MenuView} What to draw now. */
  view(): MenuView {
    return menuView(this.model);
  }

  /**
   * What a key does to the menu. A closed menu leaves every key to the view. An open one takes Escape, the arrows and Tab;
   * Enter too, when there is a row to pick, and otherwise leaves it to the view, which sends as it always does.
   *
   * @param {MenuKey} key - The key pressed.
   * @returns {MenuPress} What the view does.
   */
  press(key: MenuKey): MenuPress {
    return this.pressed(pressMenu(this.model, key));
  }

  /**
   * Picks a row by where it is drawn, as a click does.
   *
   * @param {number} index - The row's index among the rows in view.
   * @returns {MenuPress} The pick; unhandled when no row is shown there.
   */
  pickShown(index: number): MenuPress {
    return this.pressed(pickMenuRow(this.model, index));
  }

  /**
   * Forgets the lists of the terminals that are not in the set; their reads in flight are dropped with them.
   *
   * @param {ReadonlySet<string>} terminals - The terminals Herdr still has.
   */
  retain(terminals: ReadonlySet<string>): void {
    this.model = retainMenu(this.model, terminals);
  }

  /** Keeps the model a read left and answers the read. */
  private took(read: MenuRead): ReadTicket | undefined {
    this.model = read.model;
    return read.ticket;
  }

  /** Keeps the model a press left and answers the press. */
  private pressed(done: MenuPressed): MenuPress {
    this.model = done.model;
    return done.press;
  }
}
