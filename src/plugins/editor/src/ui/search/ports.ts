// The panel's retained objects as the program sees them: its four text fields and the frame that holds the keyboard. Pure: the kit's
// text state and focus handle sit behind these ports, in `view/handles.ts`, so the program and its tests never load them.
import type { FieldName, SearchMsg } from "./model.ts";

/** What a text field tells the program: its text changed, Enter was pressed in it, or the keyboard came to it or left it. */
export type FieldEvents = {
  readonly changed: (text: string) => void;
  readonly submitted: () => void;
  readonly focused: (on: boolean) => void;
};

/** A retained text field, heard through its events. */
export type TextField = {
  /**
   * Starts sending the field's events to `events`.
   *
   * @param {FieldEvents} events - Where the events go.
   * @returns {() => void} What stops them.
   */
  readonly listen: (events: FieldEvents) => () => void;
};

/** The panel's four text fields, by name. */
export type SearchFields = Readonly<Record<FieldName, TextField>>;

/** The frame of the panel, which can be given the keyboard. */
export type FocusPort = { readonly focus: () => void };

/** The names of the fields, in the order the panel draws them. */
export const FIELD_NAMES: readonly FieldName[] = ["query", "replace", "include", "exclude"];

/** A source subscription of the loop: started when its key is wanted, it sends messages until the function it returns is called. */
export type FieldsSource = {
  readonly key: string;
  readonly kind: "source";
  readonly start: (send: (msg: SearchMsg) => void) => () => void;
};

/**
 * A source that sends a message for each change, each Enter and each move of the keyboard of the panel's fields, in the order they happen. It stops with the
 * view.
 *
 * @param {() => SearchFields | undefined} fields - The view's fields, once the view made them.
 * @returns {FieldsSource} The subscription to want for the life of the view.
 */
export function fieldsSource(fields: () => SearchFields | undefined): FieldsSource {
  return {
    key: "fields",
    kind: "source",
    start: (send) => {
      const held = fields();
      if (held === undefined) return () => {};
      const stops = FIELD_NAMES.map((field) =>
        held[field].listen({
          changed: (text) => send({ type: "fieldChanged", field, text }),
          submitted: () => send({ type: "fieldSubmitted", field }),
          focused: (on) => send({ type: "fieldFocused", field, on }),
        }),
      );
      return () => {
        for (const stop of stops) stop();
      };
    },
  };
}
