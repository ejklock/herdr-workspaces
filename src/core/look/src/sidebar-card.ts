import type { Color } from "./palette.ts";

/** The sidebar's width until the window shares one, in pixels. */
export const DEFAULT_SIDEBAR_WIDTH = 268;

/**
 * The task card's measures, in pixels: its padding, the gap between its lines, the space above and below it, how wide
 * a character of its title is, the list's padding around it and the box of its time (three monospaced characters,
 * right-aligned, so the logo before it stays put until the time passes an hour and takes more).
 */
export const TASK_CARD = {
  padX: 12,
  padY: 9,
  lineGap: 4,
  marginY: 1,
  titleCharWidth: 7.2,
  listInset: 16,
  timeWidth: 24,
} as const;

/**
 * How many characters of a task card's title fit a line: the sidebar's width less the list's padding and the card's own.
 *
 * @param {number | undefined} sidebarWidth - The sidebar's width in pixels; the default width when none is known.
 * @returns {number} The characters per line.
 */
export function titleCharactersPerLine(sidebarWidth: number | undefined): number {
  const room = (sidebarWidth ?? DEFAULT_SIDEBAR_WIDTH) - TASK_CARD.listInset - 2 * TASK_CARD.padX;
  return Math.floor(room / TASK_CARD.titleCharWidth);
}

/** The theme colors a workspace's badge may name, each with the strong hue it shows as, the same as the spaces' avatars. */
export const WORKSPACE_COLORS: Readonly<Record<string, Color>> = {
  ansi6: "#22a99a",
  ansi3: "#e3814f",
  ansi4: "#5b8def",
  ansi5: "#8b7cf6",
  ansi2: "#3fae6a",
  ansi1: "#d9649a",
};

/** The color a workspace's badge takes when none is stored. */
export const DEFAULT_WORKSPACE_COLOR = "ansi6";

/**
 * The fill of a space's badge, as the Spaces list draws its avatar.
 *
 * @param {string | undefined} stored - The stored color: a hex, one of the strong hues' names, or a theme color name.
 * @param {Record<string, string>} theme - The app's named theme colors.
 * @returns {string} The stored hex; else the strong hue or theme color the name gives; else the default hue.
 */
export function badgeFill(stored: string | undefined, theme: Record<string, string>): string {
  const fallback = WORKSPACE_COLORS[DEFAULT_WORKSPACE_COLOR] as Color;
  if (!stored) return fallback;
  if (stored.startsWith("#")) return stored;
  if (Object.hasOwn(WORKSPACE_COLORS, stored)) return WORKSPACE_COLORS[stored] ?? fallback;
  return Object.hasOwn(theme, stored) ? (theme[stored] ?? fallback) : fallback;
}
