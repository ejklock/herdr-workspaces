// The colors of a diff's changed lines, by the editor's rule in src/plugins/editor/src/changes/tints.ts, mirrored here
// because each mod builds on its own and cannot import another's source; a change to that rule is made in both. A dark
// theme gets the solid palette of Claude Code's terminal diff; a light theme derives from its own red and green (ANSI
// 1 and 2), a changed line at 30% (0x4D) and a changed word at 35% (0x59). Beyond the editor's rule, a diff in the chat
// also colors its text: on a dark theme a removed line's text is a pale red and an added line's a pale green, on a
// light theme the foreground; the gutter's number and the - or + mark take the line's accent, its theme red or green.
import type { Color } from "./palette.ts";

/** The colors of one side of a change: its line, its changed words, its text and its number and mark. */
export type ChangeTint = { line: Color; word: Color; text: Color; accent: Color };
export type DiffTints = { removed: ChangeTint; added: ChangeTint };

const LINE_ALPHA = "4D";
const WORD_ALPHA = "59";
const DARK = {
  removed: { line: "#380701", word: "#5f0e04", text: "#f9d2d9" },
  added: { line: "#0b2700", word: "#194302", text: "#d7f5c9" },
} as const;
const DARK_MAX_LUMINANCE = 0.5;
const FALLBACK = "808080";

/** The six hex digits of a #rgb, #rrggbb or #rrggbbaa color; a middle grey for any other value. */
const rgb = (value: string | undefined): string => {
  const digits = value?.startsWith("#") === true ? value.slice(1) : "";
  if (!/^[0-9a-fA-F]+$/.test(digits)) return FALLBACK;
  if (digits.length === 3) return [...digits].map((digit) => digit + digit).join("");
  return digits.length === 6 || digits.length === 8 ? digits.slice(0, 6) : FALLBACK;
};

/** The relative luminance of six hex digits, from 0 (black) to 1 (white). */
const luminance = (base: string): number => {
  const [r = 0, g = 0, b = 0] = [0, 2, 4].map((at) => {
    const channel = Number.parseInt(base.slice(at, at + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/**
 * The colors of a diff's removed and added lines for a theme.
 *
 * @param {Record<string, string>} colors - The theme's named colors; "background" decides dark or light, "foreground"
 *   is a light theme's text, "ansi1" and "ansi2" its red and green.
 * @returns {DiffTints} Opaque colors on a dark theme (a changed word replaces the line color under it); translucent
 *   lines and words on a light theme, stacked on the background.
 */
export function diffTints(colors: Record<string, string>): DiffTints {
  const red: Color = `#${rgb(colors["ansi1"])}`;
  const green: Color = `#${rgb(colors["ansi2"])}`;
  if (luminance(rgb(colors["background"])) <= DARK_MAX_LUMINANCE) {
    return { removed: { ...DARK.removed, accent: red }, added: { ...DARK.added, accent: green } };
  }
  const text: Color = `#${rgb(colors["foreground"])}`;
  return {
    removed: { line: `${red}${LINE_ALPHA}`, word: `${red}${WORD_ALPHA}`, text, accent: red },
    added: { line: `${green}${LINE_ALPHA}`, word: `${green}${WORD_ALPHA}`, text, accent: green },
  };
}
