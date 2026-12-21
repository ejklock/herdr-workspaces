// The chrome role: the brand row, the workspace header and the footer, as one program on the shared view loop. This is where
// the program meets Herdr: its readings read from Herdr's functions and its commands run through the host interpreter.
import { View } from "gpui-kit";
import { appHome, home, layout, shared, theme, updates, window } from "herdr";
import { mount } from "@herdr-ade/view-program";
import { find } from "#sidebar/sidebar.js";
import {
  PANELS_KEY,
  SIDEBAR_WIDTH_KEY,
  chromeProgram,
  railOf,
  type ChromeReads,
  type ViewsStack,
} from "#ui/chrome/index.ts";
import { dropWarning, failTheTask, hostAdapters } from "#ui/switcher/host-adapters.ts";
import { ACTIVE_KEY, OPEN_REQUEST_KEY, STORE_CACHE_KEY } from "#ui/switcher/keys.ts";
import { followStoreFile } from "#ui/switcher/store-source.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";
import { openWorkspaceWindow } from "#ui/window/open.ts";

/** A block of the shown layout, as far as the chrome reads it. */
type Block = ViewsStack & { readonly size?: { readonly px?: number } };

/** The block of the shown layout with the id, or undefined when the layout has none. */
const block = (id: string): Block | undefined =>
  (find(layout() as object | undefined, id) as Block | null) ?? undefined;

const reads: ChromeReads = {
  theme: () => theme() as Theme,
  platform: () => window()?.platform ?? null,
  layout: () => ({
    sidebarPx: block("sidebar")?.size?.px,
    // The shown layout says whether the search block is installed.
    rail: railOf(block("sidebar-views")),
  }),
  sidebarWidth: () => shared(SIDEBAR_WIDTH_KEY),
  updateReady: () => Boolean(updates().app.ready),
  activeId: () => shared(ACTIVE_KEY),
  openRequest: () => shared(OPEN_REQUEST_KEY),
  panels: () => shared(PANELS_KEY),
  storeCache: () => shared(STORE_CACHE_KEY),
  homes: () => ({ userHome: home(), appHome: appHome(), sharedHome: shared("workspaces.home") }),
};

export default mount(View, chromeProgram(reads, followStoreFile), {
  adapters: { ...hostAdapters, openWindow: (command) => openWorkspaceWindow(command) },
  commandFailed: failTheTask,
  warn: dropWarning,
});
