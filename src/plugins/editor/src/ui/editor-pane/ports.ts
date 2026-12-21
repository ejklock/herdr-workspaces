// What the pane's commands reach on the kit's objects, as the program sees them. Pure: the kit's retained text state, focus
// handles and context sit behind these, in `view/handles.ts`, so the program and its tests never load the kit.

/** How the text field is made: the file's language, its text and the look the person set. */
export type FieldOptions = {
  readonly language: string;
  readonly value: string;
  readonly readonly: boolean;
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly syntax: Readonly<Record<string, string>>;
};

/** What a text field reports. */
export type FieldEvent = { readonly type: "changed"; readonly text: string } | { readonly type: "focused" };

/** The pane's text field, made and replaced by commands. */
export type FieldPort = {
  /** Makes the field for a file, in place of the one it had. */
  readonly open: (options: FieldOptions) => void;
  /** Frees the field. */
  readonly release: () => void;
  /** The text in the field now, or nothing when there is no field. */
  readonly value: () => string;
  /** Replaces the field's text. */
  readonly setValue: (text: string) => void;
  /** Starts telling `handler` what the field reports; the function it returns stops that. */
  readonly listen: (handler: (event: FieldEvent) => void) => () => void;
};

/** The focus targets of the diagrams' viewers, made by commands and kept by name. */
export type FocusPort = {
  /** Makes the focus target of a viewer when it has none. */
  readonly ensure: (key: string) => void;
  /** Moves the keyboard to a viewer, making its focus target when it has none. */
  readonly focus: (key: string) => void;
};

/** What the pane asks of the window it is drawn in. */
export type SurfacePort = {
  /** Binds the save key to the pane's save action. */
  readonly bindSave: () => void;
  /** Puts text on the clipboard. */
  readonly copy: (text: string) => void;
  /** The theme's faces for text and for code. */
  readonly typography: () => { readonly sans: string; readonly mono: string };
};

/** What the pane keeps for its life, as the program's commands see it. */
export type PaneHandles = {
  readonly field: FieldPort;
  readonly focus: FocusPort;
  readonly surface: SurfacePort;
};
