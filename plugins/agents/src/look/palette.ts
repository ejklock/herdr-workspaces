export type Color = `#${string}`;

const isColor = (value: string): value is Color => value.startsWith("#");

/**
 * The theme's colors by name, so a view follows any light or dark theme and holds no color of its own.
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
