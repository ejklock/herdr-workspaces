// The switcher role: the popup that picks, creates and edits workspaces, as a program on the shared view loop. This is where
// the program meets Herdr: its readings read from Herdr's functions and its commands run through the host interpreter.
import { View } from "gpui-kit";
import { appHome, home, shared, theme } from "herdr";
import { mount } from "@herdr-ade/view-program";
import { roleWarning, startWarningLog } from "#adapters/host.ts";
import { failTheTask, hostAdapters } from "#adapters/host-adapters.ts";
import { switcherProgram } from "#ui/switcher/index.ts";
import type { SwitcherReads } from "#ui/switcher/index.ts";
import { ACTIVE_KEY, OPEN_REQUEST_KEY, STORE_CACHE_KEY } from "#ui/switcher/keys.ts";
import { followStoreFile } from "#adapters/store-source.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";

const reads: SwitcherReads = {
  theme: () => theme() as Theme,
  activeId: () => shared(ACTIVE_KEY),
  openRequest: () => shared(OPEN_REQUEST_KEY),
  storeCache: () => shared(STORE_CACHE_KEY),
  homes: () => ({ userHome: home(), appHome: appHome(), sharedHome: shared("workspaces.home") }),
};

export default mount(View, switcherProgram(reads, followStoreFile), {
  adapters: hostAdapters,
  commandFailed: failTheTask,
  warn: roleWarning("switcher"),
  started: startWarningLog,
});
