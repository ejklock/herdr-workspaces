// The folder chooser role: the dialog that lists a remote machine's folders and makes a space in the one chosen, as a program
// on the shared view loop. This is where the program meets Herdr: its theme is read from Herdr, its listings run through the
// host interpreter, and its path field is the kit's own.
import { View, type AsyncContext, type Context, type Element, type Entity } from "gpui-kit";
import { theme } from "herdr";
import { mount, type MountedView } from "@herdr-ade/view-program";
import { roleWarning, startWarningLog, runHost } from "#adapters/host.ts";
import { failTheTask, hostAdapters } from "#adapters/host-adapters.ts";
import { makeFieldHandles } from "#ui/field/view/handles.ts";
import { folderChooser } from "#ui/folder-chooser/index.ts";
import { START_FOLDER } from "#ui/folder-chooser/model.ts";

export default class FolderChooser extends View {
  #mounted: InstanceType<MountedView> | undefined;

  override init(props: Record<string, unknown> | undefined, cx: AsyncContext): void {
    const { program, adapters } = folderChooser({
      theme: () => theme(),
      exec: (command, args, options) => runHost({ verb: "exec", command, args, options }),
      makeHandles: (handlesCx) => makeFieldHandles(handlesCx, START_FOLDER),
    });
    const Mounted = mount(View, program, {
      adapters: { ...hostAdapters, ...adapters },
      commandFailed: failTheTask,
      warn: roleWarning("folder-chooser"),
      started: startWarningLog,
    });
    this.#mounted = new Mounted();
    this.#mounted.init(props, cx);
  }

  render(cx: Context): Element | Entity | string {
    if (this.#mounted === undefined) throw new Error("the folder chooser was drawn before the host started it");
    return this.#mounted.render(cx);
  }

  override close(cx: AsyncContext): void {
    this.#mounted?.close(cx);
  }
}
