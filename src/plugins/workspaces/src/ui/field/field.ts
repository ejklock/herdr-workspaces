// The text field as a program sees it: what the field tells the program, and what the program asks of the field. Pure: the kit's
// retained text state sits behind it, in `view/handles.ts`, so a program and its tests never load the kit's field.

/** What the field tells the program: its text changed, Enter was pressed, or it gained or lost the keyboard. */
export type FieldEvents = {
  readonly changed: (text: string) => void;
  readonly submitted: () => void;
  readonly focused: (focused: boolean) => void;
};

/** The retained text field: set and focused by commands, heard through its events. */
export type TextField = {
  /** Replaces the field's text. */
  readonly set: (text: string) => void;
  /** Gives the field the keyboard. */
  readonly focus: () => void;
  /**
   * Starts sending the field's events to `events`.
   *
   * @returns {() => void} What stops them.
   */
  readonly listen: (events: FieldEvents) => () => void;
};
