// The menu role: a space's right-click menu, the lists of workspaces and groups to move it to, and the pane, tab, group and
// "+" menus, as one program on the shared view loop. This is where the program meets Herdr: its readings read from Herdr's
// functions and its commands run through the host interpreter.
import { appHome, home, keys, panes, shared, spaces, terminals, theme, window } from "herdr";
import { programDelegate, startProgram, type Adapters } from "@herdr-ade/view-program";
import { roleWarning, runHost } from "#adapters/host.ts";
import { failTheTask, hostAdapters } from "#adapters/host-adapters.ts";
import { focusSpaceAdapter } from "#adapters/project-focus.ts";
import { settleStore } from "#adapters/settle-store.ts";
import { changeStoreFile, storeFile } from "#adapters/store-file.ts";
import { followStoreFile } from "#adapters/store-source.ts";
import { FOLDER_SPACE_REQUEST_KEY } from "#kernel/new-space.ts";
import { unplaceLabelArgs } from "#kernel/rows.ts";
import {
  applyMenuChange,
  menuProgram,
  shortcutLabel,
  type CheckoutAnswer,
  type MenuCommand,
  type MenuMsg,
  type MenuReads,
  type MenuTerminal,
  type Place,
  type WriteStoreCommand,
} from "#ui/menu/index.ts";
import { ACTIVE_KEY, OPEN_REQUEST_KEY, STORE_CACHE_KEY } from "#ui/switcher/keys.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** A terminal as the pane menu reads it: its address, its parent and name when it has them, and its labels. */
function terminalFacts(t: ReturnType<typeof terminals>[number]): MenuTerminal {
  return {
    address: String(t["address"]),
    ...(typeof t["parent"] === "string" ? { parent: t["parent"] } : {}),
    ...(typeof t["name"] === "string" ? { name: t["name"] } : {}),
    labels: t["labels"],
  };
}

/** Where a space is now: its first terminal's live folder, else where it was made; none when it has neither. */
function placeOf(spaceId: string): Place | undefined {
  const found = spaces().find((s) => s.id === spaceId);
  if (found === undefined) return undefined;
  const tabs = new Set(found.tabs.map((tab) => tab.id));
  const folder = panes().find((p) => tabs.has(p.tab) && p.cwd)?.cwd || found.folder;
  return folder ? { folder, machine: found.machine } : undefined;
}

const reads: MenuReads = {
  theme: () => theme() as Theme,
  activeId: () => shared(ACTIVE_KEY),
  spaces: () => spaces().map((s) => ({ id: s.id, name: s.name, machine: s.machine })),
  terminals: () => terminals().map(terminalFacts),
  inTab: (pane) => panes().some((p) => p.pane === pane),
  shortcuts: () =>
    keys()
      .filter((b) => b.section === "global")
      .map((b) => ({ action: b.action, keys: shortcutLabel(b.keys, window()?.platform === "macos") })),
  openRequest: () => shared(OPEN_REQUEST_KEY),
  folderRequest: () => shared(FOLDER_SPACE_REQUEST_KEY),
  placeOf,
  storeCache: () => shared(STORE_CACHE_KEY),
  homes: () => ({ userHome: home(), appHome: appHome(), sharedHome: shared("workspaces.home") }),
};

/** One look at a folder's checkout: the toplevel and the git folder that name its repo, on the machine of its space. */
async function lookAtCheckout(folder: string, on: string | null): Promise<CheckoutAnswer> {
  try {
    const top = await runHost({
      verb: "exec",
      command: "git",
      args: ["rev-parse", "--show-toplevel"],
      options: { cwd: folder, on },
    });
    const common = await runHost({
      verb: "exec",
      command: "git",
      args: ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      options: { cwd: folder, on },
    });
    if (top.code !== 0 || common.code !== 0) return { kind: "refused" };
    return { kind: "read", top: top.stdout, common: common.stdout };
  } catch {
    return { kind: "unreachable" };
  }
}

/** Applies a change to the store file; the reason it was refused or could not be written, or undefined once it is written. */
async function writeStoreChange(change: WriteStoreCommand["change"]): Promise<string | undefined> {
  try {
    const result = await changeStoreFile(storeFile().file, (store) => applyMenuChange(store, change));
    return "error" in result ? result.error : undefined;
  } catch (thrown) {
    return messageOf(thrown);
  }
}

/** Clears a terminal's space label through hc; the reason it could not, or undefined once it is cleared. */
async function clearSpaceLabel(terminal: string): Promise<string | undefined> {
  if (!terminals().some((t) => t["address"] === terminal)) return "The terminal is gone.";
  try {
    const result = await runHost({ verb: "hc", args: unplaceLabelArgs({ address: terminal }) });
    if (result.code === 0) return undefined;
    return result.stderr.trim() || `hc exited ${result.code}`;
  } catch (thrown) {
    return messageOf(thrown);
  }
}

const adapters: Adapters<MenuCommand, MenuMsg> = {
  ...hostAdapters,
  // Herdr may end the view inside the close, so the action follows it in the same call, not as a command of its own.
  closeThen: (command) => {
    hostAdapters.closeOverlay({ type: "closeOverlay", id: command.id });
    const { action } = command;
    if (action.type === "run") hostAdapters.run(action);
    else if (action.type === "openOverlay") hostAdapters.openOverlay(action);
    else focusSpaceAdapter(action);
  },
  notifyError: (command) => {
    runHost({ verb: "notify", notice: { title: command.title, body: command.body, level: "error" } });
  },
  settleStore: async (command) => ({
    type: "storeSettled",
    store: await settleStore(command.store, storeFile().file),
  }),
  writeStore: async (command) => ({
    type: "storeWritten",
    title: command.title,
    error: await writeStoreChange(command.change),
  }),
  unplaceTerminal: async (command) => ({
    type: "terminalUnplaced",
    terminal: command.terminal,
    error: await clearSpaceLabel(command.terminal),
  }),
  lookAtCheckout: async (command) => ({
    type: "checkoutLooked",
    answer: await lookAtCheckout(command.folder, command.on),
  }),
};

const program = menuProgram(reads, followStoreFile);

export default programDelegate("the menu", (props, cx) =>
  startProgram(program, { adapters, commandFailed: failTheTask, warn: roleWarning("menu") }, props, cx),
);
