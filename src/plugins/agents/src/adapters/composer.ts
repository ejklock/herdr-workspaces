// The shared composer as the root program reaches it: the input card's commands, each run by one method of the store, and
// a source of the store's changes. It imports nothing from Herdr or the kit, so a node test runs it against a store whose
// host calls are fakes.
import type { Adapters, SourceSub } from "@herdr-ade/view-program";
import type { Composer, ComposerView, SharedComposer } from "#chat-view/composer.ts";
import type { ComposerCommand } from "#ui/composer/model.ts";
import type { Msg } from "#ui/conversation/model.ts";

/** The key of the source that carries the store's changes. */
export const COMPOSER_SOURCE = "composer";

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
    "composer.press": (c) => detached(report, c.type, store.press(c.terminal, c.status, c.shellPrefix, c.shown)),
    "composer.sendAnyway": (c) =>
      detached(report, c.type, store.sendAnyway(c.terminal, c.status, c.shellPrefix, c.shown)),
    "composer.submit": (c) => detached(report, c.type, store.submit(c.terminal, c.status, c.shellPrefix, c.shown)),
    "composer.submitOther": (c) =>
      detached(report, c.type, store.submitOther(c.terminal, c.status, c.shellPrefix, c.shown)),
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

/**
 * The source that sends a message for each change of the store: the pane takes its seat on the store when the loop starts
 * the source, and leaves it when the loop stops the source.
 *
 * @param {Pick<SharedComposer, "open">} shared - The shared composer, which asks every open pane to redraw on a change.
 * @param {ComposerSeat} seat - The terminal the pane's card acts for and what its chat shows.
 * @param {() => void} beforeSend - Runs for each change, before its message is sent: where the field takes the draft the store now holds.
 * @returns {SourceSub<Msg>} The source, which leaves the store when the loop stops it.
 */
export function composerSource(
  shared: Pick<SharedComposer, "open">,
  seat: ComposerSeat,
  beforeSend: () => void,
): SourceSub<Msg> {
  return {
    key: COMPOSER_SOURCE,
    kind: "source",
    start: (send) =>
      shared.open({
        terminal: () => seat.terminal(),
        shown: () => seat.shown(),
        changed: () => {
          beforeSend();
          send(CHANGED);
        },
      }),
  };
}
