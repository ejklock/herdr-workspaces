// The path field as the program sees it. Pure: the kit's retained text state sits behind it, in `view/path-field.ts`.

/** What the field tells the program: its text changed, Enter was pressed, or it gained or lost the keyboard. */
export type FieldEvents = {
  readonly changed: (text: string) => void;
  readonly submitted: () => void;
  readonly focused: (focused: boolean) => void;
};

/** The retained text field: set and focused by commands, heard through its events. */
export type PathField = {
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
