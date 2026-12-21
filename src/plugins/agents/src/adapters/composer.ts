// The shared composer and the composer's text field as the root program reaches them: the input card's commands, each run by
// one method of the store, the field's commands, each run on the field's handle, and the sources of the store's changes and
// of the field's events. It imports nothing from Herdr or the kit, so a node test runs it against a store whose host calls
// are fakes and a field that records what it was told.
import type { Adapters, SourceSub } from "@herdr-ade/view-program";
import type { Composer, ComposerView, SharedComposer } from "#chat-view/composer.ts";
import type { ComposerField } from "#ui/composer/field.ts";
import type { ComposerCommand, FieldCommand } from "#ui/composer/model.ts";
import type { Msg } from "#ui/conversation/model.ts";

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
  /** Enter in the field: the completion menu takes it, or the text the field held is sent. */
  readonly enter: (text: string) => void;
  /** Gives the keyboard to what holds it now. */
  readonly takeKeyboard: () => void;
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
      field.remake(c.placeholder, c.focus);
      return CHANGED;
    },
    "composer.takeKeyboard": () => {
      screen.takeKeyboard();
      return CHANGED;
    },
    "composer.enterKey": (c) => {
      screen.enter(c.text);
      return undefined;
    },
  };
}

/** What the field's source asks of the pane: the terminal whose draft the field holds, and where an edit of its text goes. */
export type FieldSeat = {
  readonly terminal: () => string | undefined;
  /** Runs for each change of the field's text, before its message is sent: where the draft the field holds is kept. */
  readonly edited: (text: string) => void;
};

/**
 * The source that sends one message for each event of the field, in the order the events happen: a change and an Enter in
 * the same frame reach `update` as two messages, the change first. It stops with the view.
 *
 * @param {ComposerField} field - The composer's text field.
 * @param {FieldSeat} seat - Where an edit of the text goes, and the terminal a paste with no text is for.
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
          send({ type: "composer", msg: { type: "fieldChanged", text } });
        },
        submitted: (shift, text) => send({ type: "composer", msg: { type: "fieldSubmitted", shift, text } }),
        focused: (focused) => send({ type: "composer", msg: { type: "fieldFocused", focused } }),
        pastedOther: () => send({ type: "composer", msg: { type: "pasteWithoutText", terminal: seat.terminal() } }),
      }),
  };
}
