// What the workspace header and the workspace popup share to draw a workspace: the theme colors they read, a workspace's
// icon and color, the popup's row height and height, and the dialog that edits a workspace. Pure: it imports no Herdr.
import { GREY, WORKSPACE_COLORS, type Color } from "@herdr-ade/look";
import { DEFAULT_ICON, WORKSPACE_ICONS, type Store } from "#kernel/store.ts";
import { switcherPopupHeight } from "#kernel/window.ts";
import type { OverlayRequest } from "./host-commands.ts";

/** The theme colors the chrome, the status bar and the switcher read, by name; any other name may be asked for too. */
export type Theme = Readonly<
  Record<
    "foreground" | "muted" | "dim" | "hover" | "selected" | "chrome" | "border" | "accent" | "popover" | "blocked",
    Color
  >
> & { readonly [name: string]: Color | undefined };

/** The theme before the first reading: every color grey. A view is never drawn with it, since the first reading comes first. */
export const UNREAD_THEME: Theme = {
  foreground: GREY,
  muted: GREY,
  dim: GREY,
  hover: GREY,
  selected: GREY,
  chrome: GREY,
  border: GREY,
  accent: GREY,
  popover: GREY,
  blocked: GREY,
};

/** The height of one row of the workspace popup, in pixels. */
export const ROW_HEIGHT = 32;

/**
 * The color a workspace's icon is drawn in: the strong hue shared with the space avatars.
 *
 * @param {Theme} theme - The theme's colors.
 * @param {string} name - The color the workspace stores: a strong hue's name or a theme color's name.
 * @returns {Color} The hue; else the theme's color of that name; else the muted color.
 */
export const workspaceColor = (theme: Theme, name: string): Color =>
  WORKSPACE_COLORS[name] ?? theme[name] ?? theme.muted;

/**
 * The path of a workspace's icon: its own when it is one of the shipped icons, else the Default icon.
 *
 * @param {string} icon - The icon name the workspace stores.
 * @returns {string} The icon's path under the mod.
 */
export const iconPath = (icon: string): string =>
  `mods/workspaces/${WORKSPACE_ICONS.includes(icon) || icon === DEFAULT_ICON ? icon : DEFAULT_ICON}.svg`;

/**
 * The popup's height for the workspaces the store holds, within what a window can show.
 *
 * @param {Store} store - The store the popup lists.
 * @returns {number} The height in pixels.
 */
export const switcherHeight = (store: Store): number => switcherPopupHeight(store.workspaces.length, ROW_HEIGHT);

/**
 * The dialog that edits a workspace, or makes one when `workspace` holds nothing.
 *
 * @param {Readonly<Record<string, unknown>>} workspace - The workspace's fields; none for a new workspace.
 * @returns {OverlayRequest} The overlay to open.
 */
export const workspaceDialogSpec = (workspace: Readonly<Record<string, unknown>>): OverlayRequest => ({
  mod: "workspaces",
  kind: "dialog",
  width: 420,
  height: 500,
  props: { role: "dialog", ...workspace },
});
