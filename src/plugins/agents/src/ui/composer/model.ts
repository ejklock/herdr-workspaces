// The input card's actions as data: the messages the card sends, the commands they ask the shared composer for, and the
// model that tells the root program the composer changed. Pure: it imports no Herdr and no kit.
import type { SendMode } from "#chat-view/composer.ts";
import type { Shown } from "#chat-view/pending.ts";
import type { Status } from "#chat-view/state.ts";

/**
 * What the program holds of the composer: nothing the card draws, since the composer's own store keeps every draft, file
 * and queue and the card reads it at each draw. It counts the changes the store reported, so that each one is a new model
 * and is drawn once.
 */
export type ComposerModel = { readonly changes: number };

/** The composer before the store reported anything. */
export const initialComposer: ComposerModel = { changes: 0 };

/** The terminal an action acts on, as the card names it at the press: undefined while the card acts for none. */
type Terminal = { readonly terminal: string | undefined };

/** A terminal and the agent's status there, both read at the press. */
type Target = Terminal & { readonly status: Status | undefined };

/** What reaches the composer's part of the program. */
export type ComposerMsg =
  /** The store reported a change, or an action finished that the store reports none for: the card is drawn again. */
  | { readonly type: "changed" }
  /** The card's Send or Stop button. */
  | ({ readonly type: "press" } & Target)
  /** The notice's action: send although the terminal's prompt holds text. */
  | ({ readonly type: "sendAnyway" } & Target)
  /** Enter in the field: send, never stop. */
  | ({ readonly type: "submit" } & Target)
  /** Cmd or Ctrl and Enter in the field: the send Enter does not do. */
  | ({ readonly type: "submitOther" } & Target)
  /** A queued row's Send now. */
  | ({ readonly type: "sendQueuedNow"; readonly id: number } & Target)
  /** Esc on a working agent. */
  | ({ readonly type: "interrupt" } & Target)
  /** A paste that held no text. */
  | ({ readonly type: "pasteWithoutText" } & Terminal)
  /** A side of the Steer and Queue switch. */
  | ({ readonly type: "setMode"; readonly mode: SendMode } & Terminal)
  /** A queued row's Edit. */
  | ({ readonly type: "editQueued"; readonly id: number } & Terminal)
  /** A queued row's Remove. */
  | ({ readonly type: "removeQueued"; readonly id: number } & Terminal)
  /** The attach button. */
  | ({ readonly type: "choose" } & Terminal)
  /** Files dropped on the card. */
  | ({ readonly type: "drop"; readonly paths: readonly string[] } & Terminal)
  /** A chip's x. */
  | ({ readonly type: "detach"; readonly path: string } & Terminal);

/** What a command that sends carries from the session at the press. */
type Sending = {
  readonly terminal: string;
  readonly status: Status | undefined;
  /** What the agent expects before a message that is a shell command. */
  readonly shellPrefix: string;
  /** What the chat showed at the press, which the store keeps a sent message as pending against. */
  readonly shown: Shown;
};

/**
 * What the composer's part of the program asks of the host: each command starts one method of the shared composer. The
 * names are prefixed so that no command of another part of the program shares one.
 */
export type ComposerCommand =
  | ({ readonly type: "composer.press" } & Sending)
  | ({ readonly type: "composer.sendAnyway" } & Sending)
  | ({ readonly type: "composer.submit" } & Sending)
  | ({ readonly type: "composer.submitOther" } & Sending)
  | {
      readonly type: "composer.sendQueuedNow";
      readonly terminal: string;
      readonly id: number;
      readonly status: Status | undefined;
      readonly shown: Shown;
    }
  | { readonly type: "composer.interrupt"; readonly terminal: string; readonly status: Status | undefined }
  | { readonly type: "composer.pasteWithoutText"; readonly terminal: string }
  | { readonly type: "composer.setMode"; readonly terminal: string; readonly mode: SendMode }
  | { readonly type: "composer.editQueued"; readonly terminal: string; readonly id: number }
  | { readonly type: "composer.removeQueued"; readonly terminal: string; readonly id: number }
  | { readonly type: "composer.choose"; readonly terminal: string }
  | { readonly type: "composer.drop"; readonly terminal: string; readonly paths: readonly string[] }
  | { readonly type: "composer.detach"; readonly terminal: string; readonly path: string };
