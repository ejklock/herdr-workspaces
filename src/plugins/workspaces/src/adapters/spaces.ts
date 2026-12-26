// The spaces list's side of the host: the reads that give it Herdr's values as plain data, and the adapters that run each of its
// commands through the host interpreter. The program itself imports no Herdr; this is where its reads and commands meet it.

import { appHome, layout, machines, shared, terminals, theme, window } from "herdr";
import { CHAT_PANES_SHARED } from "@herdr-ade/kernel";
import type { Adapters } from "@herdr-ade/view-program";
import { runHost } from "#adapters/host.ts";
import { focusSpaceAdapter } from "#adapters/project-focus.ts";
import { settleStore } from "#adapters/settle-store.ts";
import { listedPanes, listedSpaces } from "#adapters/space-list.ts";
import { changeStoreFile } from "#adapters/store-file.ts";
import { followWorkspaceStore } from "#adapters/store-source.ts";
import { FOLDER_PICKER_BUTTON } from "#kernel/folders.ts";
import { moveToGroup, storeFromShared } from "#kernel/store.ts";
import { FOCUS_KEY, SPACES_VIEW } from "#kernel/window.ts";
import { FOLDER_SPACE_REQUEST_KEY } from "#kernel/new-space.ts";
import { find, narrow, type LayoutBlock } from "#adapters/sidebar.ts";
import { railOf } from "#ui/chrome/rail.ts";
import { COLORS_KEY } from "#ui/spaces/colors.ts";
import { STORE_CACHE_KEY } from "#ui/switcher/keys.ts";
import { workspaceDialogSpec } from "#ui/switcher/workspace-look.ts";
import type {
  Command,
  GitAnswer,
  HcMachine,
  MachineLayout,
  Msg,
  PaneFacts,
  SpaceFacts,
  TerminalFacts,
} from "#ui/spaces/model.ts";
import type { Reads } from "#ui/spaces/program.ts";

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const stringOrUndefined = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** The badge colors the shared key holds: the entries whose value is text. */
function colorsOf(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

/** The ids a fold list kept in the copy's storage holds; an unreadable list holds none. */
function savedFolds(key: string): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

const factsOfSpace = (s: ReturnType<typeof listedSpaces>[number]): SpaceFacts => ({
  id: s.id,
  name: s.name,
  machine: s.machine,
  folder: s.folder,
  active: s.active,
  status: s.status,
  tabs: s.tabs.map((tab) => ({ id: tab.id })),
});

const factsOfPane = (p: ReturnType<typeof listedPanes>[number]): PaneFacts => ({
  pane: p.pane,
  terminal: p.terminal,
  ...(typeof p.mod === "string" ? { mod: p.mod } : {}),
  tab: p.tab,
  cwd: p.cwd,
  status: p.status,
  shell: Boolean(p.program?.shell),
  agent: Boolean(p.program?.agent),
});

function factsOfTerminal(t: ReturnType<typeof terminals>[number]): TerminalFacts {
  return {
    address: String(t["address"]),
    state: String(t["state"]),
    labels: t["labels"],
    ...(typeof t["name"] === "string" ? { name: t["name"] } : {}),
    ...(typeof t["cwd"] === "string" ? { cwd: t["cwd"] } : {}),
    ...(isRecord(t["program"]) && typeof t["program"]["name"] === "string"
      ? { program: { name: t["program"]["name"] } }
      : {}),
  };
}

/** Whether the sidebar shows the view that holds the list; a layout without the stack of views counts as showing it. */
function listShown(): boolean {
  return railOf(find(layout() as LayoutBlock | undefined, "sidebar-views") ?? undefined).shown === SPACES_VIEW;
}

/** The host's values the spaces list reads, and what follows the workspace store's file. */
export const spacesReads: Reads = {
  now: () => Date.now(),
  theme: () => theme(),
  narrow: () => narrow(),
  spaces: () => listedSpaces().map(factsOfSpace),
  panes: () => listedPanes().map(factsOfPane),
  terminals: () => terminals().map(factsOfTerminal),
  // A terminal whose pane turned into its chat is parked behind the chat pane, and sits in no space.
  chatPanes: () => shared(CHAT_PANES_SHARED),
  layouts: (): MachineLayout[] => machines().map((m) => ({ name: m.name, layout: m.layout })),
  active: () => stringOrUndefined(shared("workspaces.active")),
  home: () => ({ shared: shared("workspaces.home"), app: appHome() }),
  sharedColors: () => colorsOf(shared(COLORS_KEY)),
  focusFlag: () => shared(FOCUS_KEY),
  folderRequest: () => shared(FOLDER_SPACE_REQUEST_KEY),
  inFront: () => window()?.active === true && listShown(),
  seen: () => window()?.visible !== false && listShown(),
  folds: (key) => savedFolds(key),
  storeCache: () => storeFromShared(shared(STORE_CACHE_KEY)),
  followStore: followWorkspaceStore,
};

/** One machine of `hc machine ls --json`, with the fields the list reads. */
function hcMachineOf(listed: Record<string, unknown>): HcMachine {
  const machine: { name: string | null; target?: string; state?: string; temporary?: boolean } = {
    name: typeof listed["name"] === "string" ? listed["name"] : null,
  };
  if (typeof listed["target"] === "string") machine.target = listed["target"];
  if (typeof listed["state"] === "string") machine.state = listed["state"];
  if (listed["temporary"] === true) machine.temporary = true;
  return machine;
}

/** The machines `hc machine ls --json` lists, or null when it could not be listed. */
async function listMachines(): Promise<HcMachine[] | null> {
  try {
    const result = await runHost({ verb: "hc", args: ["machine", "ls", "--json"] });
    if (result.code !== 0) return null;
    const listed: unknown = JSON.parse(result.stdout);
    const list = isRecord(listed) ? (listed["machines"] ?? []) : null;
    if (!Array.isArray(list)) return null;
    return list.filter(isRecord).map(hcMachineOf);
  } catch {
    return null;
  }
}

/**
 * One look at a place's git: the status with its branch, then the toplevel and the git folder that name the repo, on the
 * place's machine and without the optional locks, so that the look writes nothing under `.git` that a watch would wake on.
 */
async function lookAtGit(cwd: string, on: string | null): Promise<GitAnswer> {
  try {
    const status = await runHost({
      verb: "exec",
      command: "git",
      args: ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"],
      options: { cwd, on },
    });
    if (status.code !== 0) return { kind: "refused", stderr: status.stderr };
    const top = await runHost({
      verb: "exec",
      command: "git",
      args: ["rev-parse", "--show-toplevel"],
      options: { cwd, on },
    });
    const common = await runHost({
      verb: "exec",
      command: "git",
      args: ["rev-parse", "--path-format=absolute", "--git-common-dir"],
      options: { cwd, on },
    });
    return { kind: "read", status: status.stdout, top: top.stdout, common: common.stdout };
  } catch {
    return { kind: "unreachable" };
  }
}

/** Shows a refusal or a failed write as a toast. */
function toast(title: string, body: string): void {
  runHost({ verb: "notify", notice: { title, body, level: "error" } });
}

/** Puts a space in a group of the active workspace (none when `groupId` is undefined); a refusal or failed write shows as a toast. */
async function setGroup(cmd: Extract<Command, { type: "setGroup" }>): Promise<void> {
  let error: string | undefined;
  try {
    const result = await changeStoreFile(cmd.path, (store) =>
      moveToGroup(store, cmd.active, cmd.spaces, cmd.spaceId, cmd.groupId),
    );
    if ("error" in result) error = result.error;
  } catch (thrown) {
    error = messageOf(thrown);
  }
  if (error) toast("Could not move the space", error);
}

/** Labels a terminal with the space's id so Herdr places it there, then shows that space; a failure is shown as a toast and selects nothing. */
async function placeTerminal(cmd: Extract<Command, { type: "placeTerminal" }>): Promise<void> {
  const title = "Could not place the terminal";
  try {
    const result = await runHost({ verb: "hc", args: [...cmd.args] });
    if (result.code === 0) runHost({ verb: "run", name: "space.select", args: { id: cmd.spaceId } });
    else toast(title, result.stderr.trim() || `hc exited ${result.code}`);
  } catch (thrown) {
    toast(title, messageOf(thrown));
  }
}

/** What each command of the spaces list does in the host. */
export const spacesAdapters: Adapters<Command, Msg> = {
  run: (cmd) => {
    runHost({ verb: "run", name: cmd.name, args: cmd.args });
  },
  setShared: (cmd) => {
    runHost({ verb: "setShared", key: cmd.key, value: cmd.value });
  },
  openOverlay: (cmd) => {
    runHost({ verb: "openOverlay", spec: cmd.spec });
  },
  openWorkspaceDialog: (cmd) => {
    runHost({ verb: "openOverlay", spec: workspaceDialogSpec(cmd.workspace) });
  },
  focusSpace: focusSpaceAdapter,
  listMachines: async () => ({ type: "machinesListed", machines: await listMachines() }),
  settleStore: async (cmd) => ({
    type: "storeSettled",
    store: await settleStore(cmd.store, cmd.path),
  }),
  pickFolder: async (cmd) => ({
    type: "folderPicked",
    create: cmd.create,
    folder: await runHost({ verb: "pickFolder", prompt: FOLDER_PICKER_BUTTON }),
  }),
  setGroup,
  placeTerminal,
  checkGit: async (cmd) => {
    const startedAt = Date.now();
    return { type: "gitChecked", key: cmd.key, startedAt, answer: await lookAtGit(cmd.cwd, cmd.on) };
  },
  watchRepo: async (cmd) => {
    try {
      await runHost({ verb: "watchFolder", path: cmd.repo });
      return { type: "repoChanged", repo: cmd.repo };
    } catch {
      return { type: "watchFailed", repo: cmd.repo };
    }
  },
  saveFolds: (cmd) => {
    localStorage.setItem(cmd.key, JSON.stringify(cmd.ids));
  },
};

/**
 * What the list is told when a command's adapter throws or rejects: the command's type, and the shared key when it was a
 * write of one; the failure carries no message the list acts on.
 *
 * @param {Command} cmd - The command that failed.
 * @returns {Msg} The message.
 */
export const spacesCommandFailed = (cmd: Command): Msg =>
  cmd.type === "setShared"
    ? { type: "commandFailed", command: cmd.type, key: cmd.key }
    : { type: "commandFailed", command: cmd.type };
