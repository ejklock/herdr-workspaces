// The dialog role: the workspace dialog (create, edit, delete) as a program on the shared view loop. This is where the program
// meets Herdr: its theme reads from Herdr's functions, and its commands run through the host interpreter. The function that
// writes a change to the store file is shared with the group dialog's role.
import { View, type AsyncContext, type Context, type Element, type Entity } from "gpui-kit";
import { appHome, shared, spaces, theme } from "herdr";
import { mount, type Adapters, type MountedView } from "@herdr-ade/view-program";
import { roleWarning, startWarningLog, runHost } from "#adapters/host.ts";
import { failTheTask, hostAdapters } from "#adapters/host-adapters.ts";
import {
  dialogCores,
  ensureStoreDir,
  loadStore,
  storeHome,
  storePaths,
  updateStore,
  type Store,
} from "#kernel/store.ts";
import { dialogProgram } from "#ui/dialog/index.ts";
import type {
  ChangeStoreCommand,
  DialogCommand,
  DialogMsg,
  DialogReads,
  ListCoresCommand,
  ReleaseActiveCommand,
  StoreRefusedMsg,
  StoreWrittenMsg,
} from "#ui/dialog/index.ts";
import { applyStoreChange } from "#ui/dialog/index.ts";
import { ACTIVE_KEY } from "#ui/switcher/keys.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";

const reads: DialogReads = { theme: () => theme() as Theme };

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const readFile = (path: string): Promise<string | null> => runHost({ verb: "readTextFile", path });

/** The store file this window uses, and the folder it lives in. */
const storeFile = (): { dir: string; file: string } => storePaths(storeHome(shared("workspaces.home"), appHome()));

/**
 * Applies a change to the store file: makes the folder, then reads the file and writes the changed store back only if no other
 * window changed it meanwhile, trying again on the fresh content when one did. What the host holds that the change reads (the
 * active workspace and the spaces Herdr lists) is read once the folder exists, as the write starts.
 *
 * @param {ChangeStoreCommand} command - The change to write.
 * @returns {Promise<StoreWrittenMsg | StoreRefusedMsg>} The change as written, with the id of the workspace it made; or the
 *   reason it was refused or could not be written. Never rejects.
 */
export async function changeStoreFile(command: ChangeStoreCommand): Promise<StoreWrittenMsg | StoreRefusedMsg> {
  try {
    const { dir, file } = storeFile();
    const made = await ensureStoreDir((cmd, args) => runHost({ verb: "exec", command: cmd, args }), dir);
    if (made.error) return { type: "storeRefused", error: `Could not save: ${made.error}` };
    const active = shared(ACTIVE_KEY);
    const world = { active: typeof active === "string" ? active : null, spaces: spaces() };
    let created: string | undefined;
    const result = await updateStore(
      { read: readFile, write: (path, text, expected) => runHost({ verb: "writeTextFile", path, text, expected }) },
      file,
      (store) => {
        const applied = applyStoreChange(store, command.change, world);
        created = applied.created;
        return applied.outcome;
      },
    );
    if ("error" in result) return { type: "storeRefused", error: result.error };
    return { type: "storeWritten", change: command.change, created };
  } catch (error) {
    return { type: "storeRefused", error: `Could not save: ${messageOf(error)}` };
  }
}

/** The machines `hc machine ls --json` lists, or why they cannot be. */
async function listedMachines(): Promise<unknown> {
  const listed = await runHost({ verb: "hc", args: ["machine", "ls", "--json"] });
  if (listed.code !== 0) throw new Error(listed.stderr.trim() || `hc exited with ${listed.code}`);
  const parsed: unknown = JSON.parse(listed.stdout);
  if (!isRecord(parsed)) throw new Error("hc machine ls gave no list of machines");
  return parsed["machines"];
}

/** Lists the cores to pick from, reading the store fresh so another workspace's core is never offered; it never starts a core. */
async function listCores(command: ListCoresCommand): Promise<DialogMsg> {
  try {
    const machines = await listedMachines();
    const { store }: { store: Store } = await loadStore(readFile, storeFile().file);
    return { type: "coresListed", cores: dialogCores(store, machines, command.id) };
  } catch (error) {
    return { type: "coresFailed", message: `Could not list the cores: ${messageOf(error)}` };
  }
}

/** Moves the active workspace to Default when it is the one named; another active workspace stays. */
function releaseActive(command: ReleaseActiveCommand): void {
  if (shared(ACTIVE_KEY) === command.id) runHost({ verb: "setShared", key: ACTIVE_KEY, value: null });
}

export default class Dialog extends View {
  #mounted: InstanceType<MountedView> | undefined;

  override init(props: Record<string, unknown> | undefined, cx: AsyncContext): void {
    const dialog = dialogProgram(props, reads);
    const adapters: Adapters<DialogCommand, DialogMsg> = {
      setShared: hostAdapters.setShared,
      closeOverlay: hostAdapters.closeOverlay,
      changeStore: changeStoreFile,
      listCores,
      releaseActive,
      focusName: dialog.focusName,
    };
    const Mounted = mount(View, dialog.program, {
      adapters,
      commandFailed: failTheTask,
      warn: roleWarning("dialog"),
      started: startWarningLog,
    });
    this.#mounted = new Mounted();
    this.#mounted.init(props, cx);
  }

  render(cx: Context): Element | Entity | string {
    if (this.#mounted === undefined) throw new Error("the workspace dialog was drawn before the host started it");
    return this.#mounted.render(cx);
  }

  override close(cx: AsyncContext): void {
    this.#mounted?.close(cx);
  }
}
