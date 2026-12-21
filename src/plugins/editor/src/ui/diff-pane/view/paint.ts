// The colors one draw of the pane uses, worked out once from the theme, and the icon of this mod's folder.
import { svg } from "gpui-kit";
import type { Element } from "gpui-kit";
import { diffTints, syntaxHexColors, themeHex, type Color, type DiffTints, type SyntaxName } from "@herdr-ade/look";
import type { Theme } from "../model.ts";

/** The theme, the diff's tints and the syntax colors for one draw. */
export type Paint = {
  readonly theme: Theme;
  readonly tints: DiffTints;
  readonly palette: Partial<Record<SyntaxName, Color>>;
};

/**
 * @param {Theme} theme - The app's named theme colors.
 * @returns {Paint} What the draw colors its elements with.
 */
export function makePaint(theme: Theme): Paint {
  return { theme, tints: diffTints(theme), palette: syntaxHexColors(theme) };
}

/**
 * @param {Paint} paint - The colors of the draw.
 * @param {string} name - A theme color name such as "dim" or "accent".
 * @returns {Color} The color as hex; grey when the theme has none of that name.
 */
export function color(paint: Paint, name: string): Color {
  return themeHex(paint.theme, name);
}

/** A Lucide icon of this mod's folder, `size` pixels square and drawn in `tint`. */
export function icon(name: string, size: number, tint: Color): Element {
  return svg(`mods/editor-diff/${name}.svg`).size(size).flex_none().text_color(tint);
}
