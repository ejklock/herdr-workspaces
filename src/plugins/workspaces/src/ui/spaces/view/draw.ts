// What the spaces list's view functions share: the message sink, a color from the theme, and a style step that applies only
// when its condition holds.

import type { Element } from "gpui-kit";
import { GREY, themeHex, type Color } from "@herdr-ade/look";
import type { Msg } from "#ui/spaces/model.ts";

/** How a view function tells the list what the person did. */
export type Send = (msg: Msg) => void;

/** A theme color by name, as hex: the look's own read of the theme, grey for a name the theme lacks or a value that is not hex. */
export const paint = themeHex;

/**
 * A color the kit takes: the value itself when it is hex, else grey.
 *
 * @param {string} value - A color from the look or the theme.
 * @returns {Color} The hex color.
 */
export const asColor = (value: string): Color => (value.startsWith("#") ? (value as Color) : GREY);

/**
 * The element with a style step applied when `condition` holds, as the kit's own `when` does. The step is applied here, not
 * by the kit, so that the test kit, which only records calls, shows what the step added.
 *
 * @param {Shape} element - The element.
 * @param {unknown} condition - When truthy the step is applied.
 * @param {(element: Shape) => Shape} apply - The style step.
 * @returns {Shape} The element, with the step applied or not.
 */
export function when<Shape extends Element>(
  element: Shape,
  condition: unknown,
  apply: (element: Shape) => Shape,
): Shape {
  return condition ? apply(element) : element;
}
