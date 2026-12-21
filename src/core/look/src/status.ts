import type { Color } from "./palette.ts";

/** How one status shows: its Lucide icon name, its theme color key and its label. */
export type StatusLook = { icon: string; color: string; label: string };

/** How an agent's status shows, for each status Herdr reports. */
export const STATUS_LOOKS: Readonly<Record<"blocked" | "working" | "done" | "idle", StatusLook>> = {
  blocked: { icon: "circle-alert", color: "blocked", label: "Needs you" },
  working: { icon: "loader-circle", color: "accent", label: "Working" },
  done: { icon: "circle-check", color: "done", label: "Done" },
  idle: { icon: "circle", color: "muted", label: "Idle" },
};

/**
 * How an agent's status shows.
 *
 * @param {string} status - The agent's status.
 * @returns {StatusLook} Its look; an unknown status looks idle.
 */
export function statusLook(status: string): StatusLook {
  return Object.hasOwn(STATUS_LOOKS, status) ? STATUS_LOOKS[status as keyof typeof STATUS_LOOKS] : STATUS_LOOKS.idle;
}

/** The dot that leads a status pill and the status bar's agent count: a 6 px circle. */
export const STATUS_DOT = { size: 6, radius: 3 } as const;

/** A working agent's dots in the sidebar's task card: three of 4 px, 2 px apart. */
export const WORKING_DOTS = { count: 3, size: 4, gap: 2 } as const;

/**
 * The mark of an agent that waits for the person on the live mark of the sidebar's agent card: a "?" on a rounded
 * square tinted with the status color. The compact rows, where a header already says "Needs you", draw
 * `COMPACT_BLOCKED_MARK` instead.
 */
export const BLOCKED_MARK = { size: 14, radius: 4, tint: "29", glyph: "?", glyphSize: 10 } as const;

/**
 * The mark of an agent that waits for the person in the sidebar's compact rows (a sub-agent row, the rail and a
 * group's row), where a header already says "Needs you": a bold "!" on a rounded square tinted with the status color.
 * The agent card's live mark draws `BLOCKED_MARK` instead.
 */
export const COMPACT_BLOCKED_MARK = { size: 14, radius: 4, tint: "26", glyph: "!", glyphSize: 10.5 } as const;

/** The alpha, as two hex digits, that tints a status pill with its status color. */
export const STATUS_PILL_TINT = "26";

/**
 * A six-digit color with an alpha.
 *
 * @param {Color} color - A #rrggbb color.
 * @param {string} alpha - The alpha as two hex digits.
 * @returns {Color} The color with its alpha.
 */
export function withAlpha(color: Color, alpha: string): Color {
  return `${color}${alpha}`;
}
