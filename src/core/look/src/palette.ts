/** A theme color written as hex: #rgb, #rrggbb or one with an alpha. */
export type Color = `#${string}`;

/** The middle grey a color falls back to when the theme gives none that is hex. */
export const GREY: Color = "#808080";

/** The names of the theme colors a diagram is drawn with; only these, so an unrelated color change never redraws. */
export const DIAGRAM_COLOR_NAMES = ["background", "raised", "surface", "border", "foreground", "dim"] as const;

const isColor = (value: string): value is Color => value.startsWith("#");

/**
 * The theme's colors by name, so a view follows any light or dark theme and holds no color of its own. A name the
 * theme lacks takes the foreground color.
 */
export class Palette {
  private readonly colors: ReadonlyMap<string, Color>;
  private readonly fallback: Color;

  /**
   * @param {Record<string, string>} theme - The app's named theme colors.
   * @throws {Error} When the theme holds no hex color at all.
   */
  constructor(theme: Record<string, string>) {
    const hex = Object.entries(theme).filter((entry): entry is [string, Color] => isColor(entry[1]));
    this.colors = new Map(hex);
    const fallback = this.colors.get("foreground") ?? hex[0]?.[1];
    if (fallback === undefined) throw new Error("the theme has no hex color");
    this.fallback = fallback;
  }

  /**
   * @param {string} name - A theme color name such as "muted" or "accent".
   * @returns {Color} The color, or the foreground color when the theme has no hex color of that name.
   */
  get(name: string): Color {
    return this.colors.get(name) ?? this.fallback;
  }
}

/**
 * One theme color as hex, for a view that draws with a plain table of the theme.
 *
 * @param {Record<string, string>} theme - The app's named theme colors.
 * @param {string} name - A theme color name such as "muted" or "accent".
 * @returns {Color} The color; grey when the theme has no color of that name or its value is not hex.
 */
export function themeHex(theme: Record<string, string>, name: string): Color {
  const value = theme[name];
  return value !== undefined && isColor(value) ? value : GREY;
}

/**
 * Every named color of a theme as hex.
 *
 * @param {Record<string, string>} theme - The app's named theme colors.
 * @returns {Record<string, Color>} The same names; grey for each value that is not hex.
 */
export function themeHexColors(theme: Record<string, string>): Record<string, Color> {
  return Object.fromEntries(Object.entries(theme).map(([name, value]) => [name, isColor(value) ? value : GREY]));
}

/**
 * The theme colors a diagram is drawn with.
 *
 * @param {Record<string, string>} theme - The app's named theme colors.
 * @returns {Record<string, Color>} The colors named in `DIAGRAM_COLOR_NAMES` that the theme has as hex; the others are left out.
 */
export function diagramColors(theme: Record<string, string>): Record<string, Color> {
  return Object.fromEntries(
    DIAGRAM_COLOR_NAMES.flatMap((name) => {
      const value = theme[name];
      return value !== undefined && isColor(value) ? [[name, value]] : [];
    }),
  );
}
