// The dialog role: the workspace dialog (create, edit, delete) as a program on the shared view loop. This is where the program
// meets Herdr: its theme reads from Herdr's functions, and its commands run through the host interpreter; the write of a change
// to the store file is the store-file adapter's.
import { View, type AsyncContext, type Context, type Element, type Entity } from "gpui-kit";
import { shared, theme } from "herdr";
import { mount, type Adapters, type MountedView } from "@herdr-ade/view-program";
import { roleWarning, startWarningLog, runHost } from "#adapters/host.ts";
import { failTheTask, hostAdapters } from "#adapters/host-adapters.ts";
import { changeStoreForDialog, storeFile } from "#adapters/store-file.ts";
import { dialogCores, loadStore, type Store } from "#kernel/store.ts";
import { dialogProgram } from "#ui/dialog/index.ts";
import type { DialogCommand, DialogMsg, ListCoresCommand, ReleaseActiveCommand } from "#ui/dialog/index.ts";
import type { DialogReads } from "#ui/name-dialog/index.ts";
import { ACTIVE_KEY } from "#ui/switcher/keys.ts";
import type { Theme } from "#ui/switcher/workspace-look.ts";

const reads: DialogReads = { theme: () => theme() as Theme };

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;

const readFile = (path: string): Promise<string | null> => runHost({ verb: "readTextFile", path });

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
      changeStore: changeStoreForDialog,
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
