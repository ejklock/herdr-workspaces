// A program's icon as Herdr's program table gives it, for every place that names an agent.
import { image, svg } from "gpui-kit";
import type { Color, Element } from "gpui-kit";

/** Where a program's icon is, and whether it is a glyph of one color that takes the color of what is around it. */
export type ProgramIcon = { readonly path: string; readonly tint: boolean };

/**
 * Draws a program's icon.
 *
 * @param {ProgramIcon} icon - The icon.
 * @param {number} size - Its width and height.
 * @param {Color} color - The color a glyph of one color takes.
 * @returns {Element} The icon.
 */
export const drawProgramIcon = ({ path, tint }: ProgramIcon, size: number, color: Color): Element =>
  tint ? svg(path).size(size).flex_none().text_color(color) : image(path).w(size).h(size).flex_none();
