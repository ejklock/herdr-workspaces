// The subscription that carries a text field's events into a program. Pure: it knows the field only through its port, and the
// loop only by the shape of a source subscription, so it imports neither.
import type { TextField } from "./field.ts";

/** The messages a program wants for what its field does. */
export type FieldMessages<Msg> = {
  readonly changed: (text: string) => Msg;
  readonly submitted: () => Msg;
  readonly focused: (focused: boolean) => Msg;
};

/** A source subscription of the loop: started when its key is wanted, it sends messages until the function it returns is called. */
export type FieldSource<Msg> = {
  readonly key: string;
  readonly kind: "source";
  readonly start: (send: (msg: Msg) => void) => () => void;
};

/**
 * A source that sends one message for each event of the program's field, in the order the events happen: a change and an Enter
 * pressed in the same frame reach `update` as two messages, the change first. It stops with the view.
 *
 * @param {string} key - The key of the subscription.
 * @param {() => TextField | undefined} field - The view's field, once the view made it.
 * @param {FieldMessages<Msg>} messages - The message each event becomes.
 * @returns {FieldSource<Msg>} The subscription to want while the field is in use.
 */
export function fieldSource<Msg>(
  key: string,
  field: () => TextField | undefined,
  messages: FieldMessages<Msg>,
): FieldSource<Msg> {
  return {
    key,
    kind: "source",
    start: (send) =>
      field()?.listen({
        changed: (text) => send(messages.changed(text)),
        submitted: () => send(messages.submitted()),
        focused: (focused) => send(messages.focused(focused)),
      }) ?? (() => {}),
  };
}
