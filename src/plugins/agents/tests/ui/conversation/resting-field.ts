// The composer's field for a test that has none: its source starts and says nothing, its reading asks for nothing, and the
// adapters of its commands are there over a field and a store nothing calls.
import type { Adapters, SourceSub } from "@herdr-ade/view-program";
import type { Composer } from "#chat-view/composer.ts";
import { fieldAdapters, FIELD_SOURCE, type FieldScreen } from "#adapters/composer.ts";
import type { ComposerField } from "#ui/composer/field.ts";
import type { FieldCommand, FieldSeen } from "#ui/composer/model.ts";
import type { Msg } from "#ui/conversation/model.ts";

/** The source of a field's events for a test that has no field. */
export const idleField: SourceSub<Msg> = { key: FIELD_SOURCE, kind: "source", start: () => () => undefined };

/**
 * What a chat that shows no terminal reads of its field: nothing is asked of it.
 *
 * @returns {FieldSeen} The reading.
 */
export const restingField = (): FieldSeen => ({
  shown: undefined,
  conversation: false,
  keyboard: false,
  placeholder: undefined,
  field: { terminal: undefined, text: "", draft: "", placeholder: "" },
});

/** The adapters of the field's commands, over a field, a store and a screen that nothing calls. */
export const restingFieldAdapters = (): Adapters<FieldCommand, Msg> =>
  fieldAdapters({} as ComposerField, {} as Pick<Composer, "draft">, {} as FieldScreen);
