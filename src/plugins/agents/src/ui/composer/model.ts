// The input card's actions as data: the messages the card and its text field send, the commands they ask for (a method of
// the shared composer, or something done to the field), and the model that tells the root program the composer changed.
// Pure: it imports no Herdr and no kit.
import type { Button, SendMode } from "#chat-view/composer.ts";
import type { Shown } from "#chat-view/pending.ts";
import type { Status } from "#chat-view/state.ts";

/**
 * What the program holds of the composer: nothing the card draws of its own, since the composer's own store keeps every
 * draft, file and queue and the card reads it at each draw. A change of the store, or of what the field holds, is a new
 * model, so that each one is drawn once.
 */
export type ComposerModel = {
  /** How many changes of the store and of the field's text the program has seen. */
  readonly changes: number;
  /** True from a press of a send until the store reports its next change: the card's Send is off meanwhile, and another send is dropped. */
  readonly pressed: boolean;
  /** Whether the field has the keyboard, so a field made anew for another placeholder takes it back. */
  readonly focused: boolean;
};

/** The composer before the store reported anything and before the field had the keyboard. */
export const initialComposer: ComposerModel = { changes: 0, pressed: false, focused: false };

/**
 * What the chat reads of the field and of what decides its terminal, its placeholder and its keyboard, at each draw. The
 * text the field holds is not asked for here: it takes the store's draft when the store reports a change.
 */
export type FieldSeen = {
  /** The terminal the chat shows; undefined while it is not laid out or the app lists none. */
  readonly shown: string | undefined;
  /** Whether the session draws a conversation, which the keyboard and the placeholder wait for. */
  readonly conversation: boolean;
  /** Whether the chat asks for the field to take the keyboard. */
  readonly keyboard: boolean;
  /** What the empty field should say now; undefined while the card has no state to say it for. */
  readonly placeholder: string | undefined;
  /** What the field is now. */
  readonly field: {
    /** The terminal whose draft the field holds; undefined until it was filled once. */
    readonly terminal: string | undefined;
    readonly text: string;
    /** What the field says while empty, as it was made. */
    readonly placeholder: string;
  };
};

/** The terminal an action acts on, as the card names it at the press: undefined while the card acts for none. */
type Terminal = { readonly terminal: string | undefined };

/** A terminal and the agent's status there, both read at the press. */
type Target = Terminal & { readonly status: Status | undefined };

/** A press of the card: the target, the text the field held and the button the card showed at the press. */
type Press = Target & { readonly text: string; readonly button: Button };

/** What reaches the composer's part of the program. */
export type ComposerMsg =
  /** The store reported a change, or an action finished that the store reports none for: the card is drawn again. */
  | { readonly type: "changed" }
  /** The field's text changed: the card is drawn again. */
  | { readonly type: "fieldChanged"; readonly text: string }
  /** Enter in the field, with the text it held; Shift and Enter breaks the line and sends nothing. */
  | { readonly type: "fieldSubmitted"; readonly shift: boolean; readonly text: string }
  /** The field gained or lost the keyboard. */
  | { readonly type: "fieldFocused"; readonly focused: boolean }
  /** What the chat read of the field changed. */
  | { readonly type: "fieldSeen"; readonly seen: FieldSeen }
  /** The card's Send or Stop button. */
  | ({ readonly type: "press" } & Press)
  /** The notice's action: send although the terminal's prompt holds text. */
  | ({ readonly type: "sendAnyway" } & Press)
  /** Enter in the field: send, never stop. */
  | ({ readonly type: "submit" } & Press)
  /** Cmd or Ctrl and Enter in the field: the send Enter does not do. */
  | ({ readonly type: "submitOther" } & Press)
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
  /** What the field held at the press, which the store acts on only while it is the terminal's draft. */
  readonly text: string;
  /** The button the card showed at the press, which the store acts on only while its own card shows it. */
  readonly button: Button;
  /** What the agent expects before a message that is a shell command. */
  readonly shellPrefix: string;
  /** What the chat showed at the press, which the store keeps a sent message as pending against. */
  readonly shown: Shown;
};

/**
 * What the composer's part of the program asks of the host's store: each command starts one method of the shared
 * composer. The names are prefixed so that no command of another part of the program shares one.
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

/** What the composer's part of the program asks of the text field and of what draws around it. */
export type FieldCommand =
  /** Makes the field the terminal's, holding the draft the store keeps for it. */
  | { readonly type: "composer.fillField"; readonly terminal: string }
  /** Makes the empty field again, for the placeholder it was not made with. */
  | { readonly type: "composer.remakeField"; readonly placeholder: string; readonly focus: boolean }
  /** Gives the keyboard to what holds it now: the field, or the view while it shows no field. */
  | { readonly type: "composer.takeKeyboard" }
  /** Enter in the field: the completion menu takes it, or it sends the text the field held. */
  | { readonly type: "composer.enterKey"; readonly text: string };
