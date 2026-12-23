// The shared composer and the composer's text field as the root program reaches them: the input card's commands, each run by
// one method of the store, the field's commands, each run on the field's handle, the completion menu's list reads and picks,
// the sent messages' recalls and carets, the list's openings of a sub-agent's conversation, and the sources of the store's
// changes and of the field's events. It imports nothing from Herdr or the kit, so a node test runs it against a store whose
// host calls are fakes and a field that records what it was told.
import type { CommandsAnswer, FilesAnswer } from "@herdr-ade/agent-port";
import type { Adapters, SourceSub } from "@herdr-ade/view-program";
import type { Composer, ComposerView, SharedComposer } from "#ui/composer/store.ts";
import type { ComposerField } from "#ui/composer/field.ts";
import type { ReadTicket } from "#ui/composer/menu.ts";
import type {
  ComposerCommand,
  FieldCommand,
  HistoryCommand,
  ListCommand,
  MenuCommand,
  MenuSeen,
} from "#ui/composer/model.ts";
import type { FieldNow, Msg } from "#ui/conversation/model.ts";

/** The key of the source that carries the store's changes. */
export const COMPOSER_SOURCE = "composer";

/** The key of the source that carries the field's events. */
export const FIELD_SOURCE = "field";

/** The methods of the store that the card's commands run. */
export type ComposerStore = Pick<
  Composer,
  | "press"
  | "sendAnyway"
  | "submit"
  | "submitOther"
  | "sendQueuedNow"
  | "interrupt"
  | "pasteWithoutText"
  | "setMode"
  | "editQueued"
  | "removeQueued"
  | "choose"
  | "attach"
  | "detach"
>;

/** Where a pane sits on the store: the terminal its card acts for and what its chat shows, both asked when needed. */
export type ComposerSeat = Pick<ComposerView, "terminal" | "shown">;

/** What every adapter answers: the card is drawn again, whether or not the store reports a change of its own. */
const CHANGED: Msg = { type: "composer", msg: { type: "changed" } };

/**
 * Answers for a method of the store that was started and is not waited for: a rejection of it is written to the log, and
 * the card is drawn again.
 *
 * The loop cancels the task of a command when the view closes, and Herdr leaves the promise of a cancelled task pending
 * for ever, so a send awaited in the task would be lost with the view. A send is also never given a time to end by.
 *
 * @param {(message: string) => void} report - Where the line about a rejection goes.
 * @param {string} command - The command's type, named in that line.
 * @param {Promise<void>} started - What the store's method returned.
 * @returns {Msg} The message that has the card drawn again.
 */
function detached(report: (message: string) => void, command: string, started: Promise<void>): Msg {
  started.catch((error: unknown) => report(`The command "${command}" failed: ${String(error)}`));
  return CHANGED;
}

/**
 * The adapters of the input card's commands. Each calls one method of the store once and answers at once, so the loop's
 * task for a command ends before a send does.
 *
 * @param {ComposerStore} store - The shared composer's store.
 * @param {(message: string) => void} report - Where a method that rejects is written.
 * @returns {Adapters<ComposerCommand, Msg>} One adapter for each command of the card; each answers a message that has the card drawn again.
 */
export function composerAdapters(
  store: ComposerStore,
  report: (message: string) => void,
): Adapters<ComposerCommand, Msg> {
  return {
    "composer.press": (c) =>
      detached(report, c.type, store.press(c.terminal, c.text, c.button, c.status, c.shellPrefix, c.shown)),
    "composer.sendAnyway": (c) =>
      detached(report, c.type, store.sendAnyway(c.terminal, c.text, c.button, c.status, c.shellPrefix, c.shown)),
    "composer.submit": (c) =>
      detached(report, c.type, store.submit(c.terminal, c.text, c.button, c.status, c.shellPrefix, c.shown)),
    "composer.submitOther": (c) =>
      detached(report, c.type, store.submitOther(c.terminal, c.text, c.button, c.status, c.shellPrefix, c.shown)),
    "composer.sendQueuedNow": (c) => detached(report, c.type, store.sendQueuedNow(c.terminal, c.id, c.status, c.shown)),
    "composer.interrupt": (c) => detached(report, c.type, store.interrupt(c.terminal, c.status)),
    "composer.pasteWithoutText": (c) => detached(report, c.type, store.pasteWithoutText(c.terminal)),
    "composer.choose": (c) => detached(report, c.type, store.choose(c.terminal)),
    "composer.drop": (c) => detached(report, c.type, store.attach(c.terminal, c.paths)),
    "composer.setMode": (c) => {
      store.setMode(c.terminal, c.mode);
      return CHANGED;
    },
    "composer.editQueued": (c) => {
      store.editQueued(c.terminal, c.id);
      return CHANGED;
    },
    "composer.removeQueued": (c) => {
      store.removeQueued(c.terminal, c.id);
      return CHANGED;
    },
    "composer.detach": (c) => {
      store.detach(c.terminal, c.path);
      return CHANGED;
    },
  };
}

/** The shared composer as the source of the store's changes reaches it: where a pane opens, and the drafts it keeps. */
export type ComposerHost = Pick<SharedComposer, "open"> & { readonly composer: Pick<Composer, "draft"> };

/**
 * The source that sends a message for each change of the store: the pane takes its seat on the store when the loop starts
 * the source, and leaves it when the loop stops the source.
 *
 * A press carries the text the field holds, so the field takes the draft the store now keeps for its terminal before the
 * change is sent: a press that follows carries the emptied text of a send that worked, or the text an Edit of the queue
 * put back, however soon it comes. That is for the drawing; the store alone decides whether a press is acted on, by the
 * text being its draft and its own card showing the button the press carries. A field that holds another terminal's
 * draft, or none yet, is left as it is.
 *
 * @param {ComposerHost} shared - The shared composer, which asks every open pane to redraw on a change and keeps each terminal's draft.
 * @param {ComposerSeat} seat - The terminal the pane's card acts for and what its chat shows.
 * @param {ComposerField} field - The pane's text field, which takes the draft on each change.
 * @returns {SourceSub<Msg>} The source, which leaves the store when the loop stops it.
 */
export function composerSource(shared: ComposerHost, seat: ComposerSeat, field: ComposerField): SourceSub<Msg> {
  const takeDraft = (): void => {
    const terminal = field.holds();
    if (terminal === undefined) return;
    const draft = shared.composer.draft(terminal);
    if (field.value() !== draft) field.set(draft);
  };
  return {
    key: COMPOSER_SOURCE,
    kind: "source",
    start: (send) =>
      shared.open({
        terminal: () => seat.terminal(),
        shown: () => seat.shown(),
        changed: () => {
          takeDraft();
          send(CHANGED);
        },
      }),
  };
}

/** What the screen does for the field's commands, which are calls into the part of the chat that is not yet a program. */
export type FieldScreen = {
  /** Enter that the completion menu left: the text the field held is sent. */
  readonly enter: (text: string) => void;
};

/**
 * What the field is now, for a tick of the completion menu's follow and for a press the menu may take.
 *
 * @param {Pick<ComposerField, "holds" | "value" | "caret">} field - The composer's text field.
 * @param {Pick<Composer, "card">} store - The store, which says whether a shell command is typed for a terminal.
 * @param {() => number} now - The local time, in milliseconds since the epoch.
 * @returns {() => FieldNow} Reads the field once.
 */
export const fieldReading =
  (
    field: Pick<ComposerField, "holds" | "value" | "caret">,
    store: Pick<Composer, "card">,
    now: () => number,
  ): (() => FieldNow) =>
  () => {
    const held = field.holds();
    const shell = held !== undefined && store.card(held, undefined).shell;
    return { held, text: field.value(), caret: field.caret(), shell, now: now() };
  };

/**
 * The adapters of the field's commands. Each acts on the field's handle once and answers that the card is to be drawn again
 * when it changed something the card draws; one that found nothing to do answers nothing.
 *
 * @param {ComposerField} field - The composer's text field.
 * @param {Pick<Composer, "draft">} store - The store, which keeps the draft each terminal's field is filled with.
 * @param {FieldScreen} screen - What the field's commands that are not about the field itself call.
 * @returns {Adapters<FieldCommand, Msg>} One adapter for each command of the field.
 */
export function fieldAdapters(
  field: ComposerField,
  store: Pick<Composer, "draft">,
  screen: FieldScreen,
): Adapters<FieldCommand, Msg> {
  return {
    "composer.fillField": (c) => {
      field.fill(c.terminal, store.draft(c.terminal));
      return CHANGED;
    },
    "composer.remakeField": (c) => {
      // Text typed since the placeholder was read stays in the field it was typed in.
      if (field.value() !== "" || field.placeholder() === c.placeholder) return undefined;
      field.remake(c.placeholder);
      return CHANGED;
    },
    "composer.enterKey": (c) => {
      screen.enter(c.text);
      return undefined;
    },
  };
}

/** What the completion menu's commands need of the host. */
export type MenuDeps = {
  /** The session's reads of the lists the menu shows; neither rejects in practice, but a read that does is answered all the same. */
  readonly lists: { commands(): Promise<CommandsAnswer>; files(): Promise<FilesAnswer> };
  /** The composer's text field, which a pick is written into. */
  readonly field: ComposerField;
  /** The store, which keeps the draft a pick writes. */
  readonly store: Pick<Composer, "edit">;
  /** What the menu follows now, which a pick's answer carries so that the menu follows the field it wrote. */
  readonly seen: () => MenuSeen;
  /** The time, which an answer of a read is stamped with. */
  readonly now: () => number;
  /** Where the line about a read that rejected is written. */
  readonly report: (message: string) => void;
};

/**
 * The adapters of the completion menu's commands. A list read waits for the session and answers with what it came to; one
 * that rejects answers that the list could not be read, with why, and is written to the log, so the menu never waits on
 * a read for ever. A pick writes into the field at once and answers whether it landed.
 *
 * @param {MenuDeps} deps - What the menu's commands read and write.
 * @returns {Adapters<MenuCommand, Msg>} One adapter for each command of the menu; each answers a message.
 */
export function menuAdapters(deps: MenuDeps): Adapters<MenuCommand, Msg> {
  const { lists, field, store, report } = deps;
  const answer = (ticket: ReadTicket, result: CommandsAnswer | FilesAnswer): Msg => ({
    type: "composer",
    msg: { type: "menuAnswered", ticket, answer: result, now: deps.now() },
  });
  return {
    "composer.readList": async (c) => {
      try {
        return answer(c.ticket, c.ticket.kind === "command" ? await lists.commands() : await lists.files());
      } catch (error) {
        report(`The command "${c.type}" failed: ${String(error)}`);
        const reason = error instanceof Error ? error.message : String(error);
        return answer(c.ticket, { kind: "unknown", reason });
      }
    },
    "composer.pickRow": (c) => {
      // The pick was made from the text the menu followed: a field that holds another terminal, or text that moved on, is left.
      // A write that throws is a pick that did not land: the menu answers it as dropped and reopens.
      let landed = field.holds() === c.terminal && field.value() === c.from;
      if (landed) {
        try {
          field.set(c.text, c.caret);
          store.edit(c.terminal, c.text);
          field.focus();
        } catch (error) {
          report(`The command "${c.type}" failed: ${String(error)}`);
          landed = false;
        }
      }
      return { type: "composer", msg: { type: "menuPicked", landed, seen: deps.seen() } };
    },
  };
}

/** What the history's commands need of the host. */
export type HistoryDeps = {
  /** The composer's text field, which a recall and a caret are written into. */
  readonly field: ComposerField;
  /** The store, which keeps the draft a recall writes. */
  readonly store: Pick<Composer, "edit">;
  /** What the menu follows now, which an answer carries so that the menu follows the field it wrote. */
  readonly seen: () => MenuSeen;
  /** Where the line about a command that threw is written. */
  readonly report: (message: string) => void;
};

/**
 * The adapters of the commands of the sent messages' arrows. Each acts at once and answers a message whatever it comes
 * to: one that throws is written to the log and answered all the same.
 *
 * A recall was made from the text the field held at the press: a field that holds another terminal's draft, or text that
 * moved on since, is left, and the answer says it did not land. The field takes the message first, and the answer says it
 * landed from then on, since the field shows it.
 *
 * @param {HistoryDeps} deps - What the commands read and write.
 * @returns {Adapters<HistoryCommand, Msg>} One adapter for each command; each answers a message.
 */
export function historyAdapters(deps: HistoryDeps): Adapters<HistoryCommand, Msg> {
  const { field, store, report } = deps;
  const failed = (command: string, error: unknown): void => report(`The command "${command}" failed: ${String(error)}`);
  return {
    "composer.recall": (c) => {
      let landed = false;
      if ((field.holds() ?? c.terminal) === c.terminal && field.value() === c.from) {
        try {
          field.set(c.text, c.caret);
          landed = true;
          store.edit(c.terminal, c.text);
        } catch (error) {
          failed(c.type, error);
        }
      }
      return {
        type: "composer",
        msg: {
          type: "historyRecalled",
          terminal: c.terminal,
          landed,
          before: c.before,
          text: c.text,
          seen: deps.seen(),
        },
      };
    },
    "composer.placeCaret": (c) => {
      try {
        field.placeCaret(c.caret);
      } catch (error) {
        failed(c.type, error);
      }
      return { type: "composer", msg: { type: "historyPlaced", seen: deps.seen() } };
    },
  };
}

/** What the list's commands need of the host: the screen, which still shows a sub-agent's conversation in place of the main agent's. */
export type ListDeps = {
  /** What the list's commands ask of the screen. */
  readonly screen: {
    /** Shows the conversation of the list's entry: `MAIN_ENTRY` or a sub-agent's call id. */
    readonly open: (key: string) => void;
    /** Shows the main agent's conversation in place of a sub-agent's. */
    readonly leave: () => void;
  };
  /** Where the line about a command that threw is written. */
  readonly report: (message: string) => void;
};

/**
 * The adapters of the list's commands. Each acts on the screen at once and answers that the card is drawn again whatever
 * it comes to: one that throws is written to the log and answered all the same.
 *
 * @param {ListDeps} deps - What the commands call and where a failure is written.
 * @returns {Adapters<ListCommand, Msg>} One adapter for each command; each answers a message.
 */
export function listAdapters(deps: ListDeps): Adapters<ListCommand, Msg> {
  const { screen, report } = deps;
  const run = (command: string, act: () => void): Msg => {
    try {
      act();
    } catch (error) {
      report(`The command "${command}" failed: ${String(error)}`);
    }
    return CHANGED;
  };
  return {
    "composer.openEntry": (c) => run(c.type, () => screen.open(c.key)),
    "composer.leaveSubAgent": (c) => run(c.type, () => screen.leave()),
  };
}

/** What the field's source asks of the pane: the terminal whose draft the field holds, and where an edit of its text goes. */
export type FieldSeat = {
  readonly terminal: () => string | undefined;
  /** Runs for each change of the field's text, before its message is sent: where the draft the field holds is kept. */
  readonly edited: (text: string) => void;
  /** What the completion menu follows now, with the time: the field's own source stamps each change and each Enter with it. */
  readonly menu: () => MenuSeen;
};

/**
 * The source that sends one message for each event of the field, in the order the events happen: a change and an Enter in
 * the same frame reach `update` as two messages, the change first. A change and an Enter carry what the completion menu
 * follows, read when the event is heard, so that `update` follows the field in the same step and reads no clock. It stops
 * with the view.
 *
 * @param {ComposerField} field - The composer's text field.
 * @param {FieldSeat} seat - Where an edit of the text goes, what the menu follows, and the terminal a paste with no text is for.
 * @returns {SourceSub<Msg>} The source.
 */
export function composerFieldSource(field: ComposerField, seat: FieldSeat): SourceSub<Msg> {
  return {
    key: FIELD_SOURCE,
    kind: "source",
    start: (send) =>
      field.listen({
        changed: (text) => {
          seat.edited(text);
          send({ type: "composer", msg: { type: "fieldChanged", terminal: field.holds(), text, menu: seat.menu() } });
        },
        submitted: (shift, text) =>
          send({ type: "composer", msg: { type: "fieldSubmitted", shift, text, menu: seat.menu() } }),
        focused: (focused) => send({ type: "composer", msg: { type: "fieldFocused", focused } }),
        pastedOther: () => send({ type: "composer", msg: { type: "pasteWithoutText", terminal: seat.terminal() } }),
      }),
  };
}
