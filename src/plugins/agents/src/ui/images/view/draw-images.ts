// Draws the images of a message and of a tool's result with gpui-kit: a placeholder while one loads, a thumbnail that a
// press opens larger in place, and a chip with the reason when it is not shown. It also holds the icon, the spacing scale
// and the smallest type size, which the rows of `#chat-view/draw.ts` take from here. It holds no state of its own: the
// view passes in each image's state, what is open and the column's measured width.
import { div, image, svg } from "gpui-kit";
import type { Context, Element } from "gpui-kit";
import { h_flex } from "gpui-base";
import { ENTER, type Palette } from "@herdr-ade/look";
import type { ImageReference } from "@herdr-ade/agent-port";
import { imageKey, type ImageState } from "#chat-view/images.ts";
import { imageLabel } from "#chat-view/rows.ts";
import { openBox, openRoom, thumbnailBox, type ImageSize } from "#ui/images/image-size.ts";

/** The spacing scale every gap and padding takes from. */
export const SPACE = { hair: 2, tight: 4, small: 8, medium: 12, large: 16, section: 24 } as const;

/** The smallest metadata's type size. */
export const SMALL_TEXT = 11;
const ICON = 14;
const PICTURE_RADIUS = 10;
const PLACEHOLDER_ICON = 24;

/** What the drawing asks of the view about the conversation's images. */
export type ImageEnv = {
  /** Where an image is; called for each image drawn. The view asked for it before the frame was built. */
  stateOf(reference: ImageReference): ImageState;
  /** Tries an image that failed once more. */
  retry(reference: ImageReference): void;
  /** Whether the person opened the image larger. */
  isOpen(reference: ImageReference): boolean;
  /** Opens a thumbnail larger, or closes it back. */
  toggle(reference: ImageReference, cx: Context): void;
  /** Whether the image has faded in: false from its first frame until the view has drawn it once at its start. */
  appeared(reference: ImageReference): boolean;
};

/** What drawing the images reads: the colors, the column's measured width and the view's answers about each image. */
export type ImageDrawEnv = { palette: Palette; column: number; images: ImageEnv };

export const icon = (env: Pick<ImageDrawEnv, "palette">, name: string, color = "muted", size = ICON): Element =>
  svg(`mods/chat-view/${name}.svg`).size(size).flex_shrink_0().text_color(env.palette.get(color));

/** A small pill with the image icon, as a picture that is not shown appears: it says why, and a press tries again. */
function chip(env: ImageDrawEnv, label: string, id: string, press: () => void): Element {
  return h_flex()
    .id(id)
    .items_center()
    .gap(SPACE.tight)
    .px(SPACE.small)
    .py(SPACE.hair)
    .rounded_full()
    .bg(env.palette.get("hover"))
    .cursor_pointer()
    .on_click(() => press())
    .child(icon(env, "image", "muted", 12))
    .child(div().text_size(SMALL_TEXT).text_color(env.palette.get("muted")).child(label));
}

/** The place a picture takes while its bytes come: the box of a picture whose size is not known, with the image icon. */
function placeholder(env: ImageDrawEnv, id: string): Element {
  const { width, height } = thumbnailBox(undefined);
  return h_flex()
    .id(id)
    .w(width)
    .h(height)
    .flex_shrink_0()
    .items_center()
    .justify_center()
    .rounded(PICTURE_RADIUS)
    .bg(env.palette.get("hover"))
    .child(icon(env, "image", "dim", PLACEHOLDER_ICON));
}

/** A picture that is ready: a thumbnail that a press opens larger in place and a second press closes. */
function picture(
  env: ImageDrawEnv,
  reference: ImageReference,
  id: string,
  path: string,
  size: ImageSize | undefined,
  inset: number,
): Element {
  const open = env.images.isOpen(reference);
  const { width, height } = open ? openBox(size, openRoom(env.column, inset)) : thumbnailBox(size);
  const drawn = image(path)
    .id(`${id}-picture`)
    .w(width)
    .h(height)
    .opacity(env.images.appeared(reference) ? 1 : 0)
    .transition("opacity", ENTER);
  return div()
    .id(id)
    .w(width)
    .h(height)
    .flex_shrink_0()
    .rounded(PICTURE_RADIUS)
    .overflow_hidden()
    .bg(env.palette.get("hover"))
    .border(1)
    .border_color(env.palette.get("border"))
    .cursor_pointer()
    .on_click((_event, cx) => env.images.toggle(reference, cx))
    .child(drawn);
}

/** One image of a message or a tool result: a placeholder while it loads, the picture once it is ready, a chip when it is not shown. */
function imageOf(env: ImageDrawEnv, reference: ImageReference, inset: number): Element {
  const id = `image-${imageKey(reference)}`;
  const state = env.images.stateOf(reference);
  switch (state.kind) {
    case "loading":
      return placeholder(env, id);
    case "ready":
      return picture(env, reference, id, state.path, state.size, inset);
    case "failed":
      return chip(env, `${imageLabel(reference)}: ${state.reason}`, id, () => env.images.retry(reference));
  }
}

/**
 * The images of a message or a tool result in a row that wraps; nothing for none. `inset` is what sits beside them.
 * `#ui/images/walk.ts` lists these pictures before the frame is built, so a row that starts or stops drawing some
 * changes there too.
 */
export function images(env: ImageDrawEnv, references: readonly ImageReference[], inset: number): Element[] {
  return references.length === 0
    ? []
    : [
        h_flex()
          .flex_wrap()
          .gap(SPACE.small)
          .children(references.map((reference) => imageOf(env, reference, inset))),
      ];
}
