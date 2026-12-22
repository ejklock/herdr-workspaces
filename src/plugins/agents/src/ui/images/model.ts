// The pictures of a chat pane, what moves them and what they ask of the host: the source they lie in, each picture's
// state, the pictures opened larger, the ones fading in, and whether the cache was cleaned. Pure: it imports no Herdr and
// no kit.
import type { ImageReference } from "@herdr-ade/agent-port";
import type { ImageSource, ImageState } from "#chat-view/images.ts";

/** The pictures' state. Never changed in place: the update answers the model that follows. */
export type ImagesModel = {
  /** Where the pictures shown lie, told apart from another by being another object; undefined before the first one. */
  readonly source: ImageSource | undefined;
  /** How many sources were shown, so what is told about an earlier one is known to be late. */
  readonly generation: number;
  /** The state of each picture asked for, by its key. */
  readonly states: ReadonlyMap<string, ImageState>;
  /** The keys of the pictures the person opened larger. */
  readonly open: ReadonlySet<string>;
  /** The keys of the pictures drawn at their start, which wait for their fade. */
  readonly appearing: ReadonlySet<string>;
  /** The keys of the pictures that faded in. */
  readonly appeared: ReadonlySet<string>;
  /** Whether a fade was asked for the source shown and has not fired. */
  readonly fading: boolean;
  /** Whether the cleaning of the cache was asked for, which happens once. */
  readonly cleaned: boolean;
};

export const initialImages: ImagesModel = {
  source: undefined,
  generation: 0,
  states: new Map(),
  open: new Set(),
  appearing: new Set(),
  appeared: new Set(),
  fading: false,
  cleaned: false,
};

/** The pictures a frame shows, and where they lie. */
export type FramedPictures = {
  readonly source: ImageSource;
  /** Each picture in drawing order, one that the frame shows twice listed twice. */
  readonly references: readonly ImageReference[];
};

/** What moves the state: the source a frame shows and its pictures, a press, a fetch that ended and the fade. */
export type ImagesMsg =
  /** The source whose conversation is shown. */
  | { readonly type: "shown"; readonly source: ImageSource }
  /** A frame shows these pictures of that source. */
  | ({ readonly type: "framed" } & FramedPictures)
  /** A frame shows a picture, so its text is wanted. */
  | { readonly type: "requested"; readonly reference: ImageReference }
  /** A fetch of the source of that generation says where its picture is now. */
  | { readonly type: "settled"; readonly generation: number; readonly key: string; readonly state: ImageState }
  /** A press of a picture. */
  | { readonly type: "toggled"; readonly reference: ImageReference }
  /** A press of a picture that is not shown. */
  | { readonly type: "retry"; readonly reference: ImageReference }
  /** A picture that is ready was drawn. */
  | { readonly type: "drawn"; readonly reference: ImageReference }
  /** The wait of the fade of the source of that generation ended. */
  | { readonly type: "faded"; readonly generation: number };

/** What the host is to do after a message. */
export type ImagesCommand =
  | { readonly type: "images.fetch"; readonly generation: number; readonly reference: ImageReference }
  | { readonly type: "images.retry"; readonly generation: number; readonly reference: ImageReference }
  /** Waits a moment, then says the fade is due. */
  | { readonly type: "images.fade"; readonly generation: number }
  /** Removes the old pictures of the cache and the pasted pictures a closed app left. */
  | { readonly type: "images.cleanCache" };

/** The model after a message, and the commands it asks for, in order. */
export type ImagesStep = readonly [ImagesModel, readonly ImagesCommand[]];
