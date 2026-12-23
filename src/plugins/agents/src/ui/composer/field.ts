// The composer's text field as a program sees it: what the field tells the program, and what the program asks of the field.
// Pure: the kit's retained text state sits behind it, in `view/handles.ts`, so a program and its tests never load the kit's field.

/** What the field tells the program: its text changed, Enter was pressed, it gained or lost the keyboard, or a paste held no text. */
export type FieldEvents = {
  readonly changed: (text: string) => void;
  /** Enter was pressed with or without Shift, and the text the field held then. */
  readonly submitted: (shift: boolean, text: string) => void;
  readonly focused: (focused: boolean) => void;
  readonly pastedOther: () => void;
};

/**
 * Settles the keyboard one field was given and said nothing of: with the focus still `here`, with the chat, the field is
 * given it again; else it counts as without it. Does nothing once another field took its place or it said something.
 */
export type SettleField = (here: boolean) => void;

/** The retained text field: filled, remade and focused by commands, heard through its events. */
export type ComposerField = {
  /** The terminal whose draft the field holds; undefined until the field was filled once. */
  readonly holds: () => string | undefined;
  /** The field's text now. */
  readonly value: () => string;
  /** What the field says while empty, as it was made. */
  readonly placeholder: () => string;
  /** Makes the field the terminal's and replaces its text with that terminal's draft. */
  readonly fill: (terminal: string, text: string) => void;
  /** The caret's offset in the field's text, in UTF-16 units; 0 while a range is selected, which counts as no caret. */
  readonly caret: () => number;
  /** Replaces the field's text, and puts the caret at `caret` when one is given. */
  readonly set: (text: string, caret?: number) => void;
  /** Puts the caret at `caret` with the text as it is, which drops a selection. */
  readonly placeCaret: (caret: number) => void;
  /** Gives the field the keyboard. */
  readonly focus: () => void;
  /**
   * Makes the field again with another placeholder. The new field gets the keyboard exactly when the field in use has it as
   * this runs: as it last said, or as given to it by an earlier remake that it has not answered yet. A `focus` it has not
   * answered does not count, since the keyboard may have gone elsewhere. Events of the field it replaced, whenever they
   * arrive, are not heard.
   */
  readonly remake: (placeholder: string) => void;
  /**
   * What settles the keyboard a remake gave the field in use, for once a draw attached that field; undefined when none
   * did or the field said something of it since. Herdr takes the keyboard, with no word, from a field it was given to
   * when the window paints a frame before the chat draws that field (seen in 0.1.21 with the next draw 250 ms late).
   */
  readonly unanswered: () => SettleField | undefined;
  /**
   * Starts sending the field's events to `events`, through every field the handle makes.
   *
   * @returns {() => void} What stops them.
   */
  readonly listen: (events: FieldEvents) => () => void;
};
