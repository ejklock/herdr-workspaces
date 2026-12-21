// The spaces role: the spaces list as a program on the shared loop. Each copy follows the workspace store through a source of
// the program, so the program is mounted when the copy starts and the source ends with it.

import { View, type AsyncContext, type Context, type Element, type Entity } from "gpui-kit";
import { mount, type MountedView } from "@herdr-ade/view-program";
import { roleWarning, startWarningLog } from "#adapters/host.ts";
import { spacesAdapters, spacesCommandFailed, spacesReads } from "#adapters/spaces.ts";
import { spacesProgram } from "#ui/spaces/program.ts";

export default class Spaces extends View {
  #mounted: InstanceType<MountedView> | undefined;

  override init(props: Record<string, unknown> | undefined, cx: AsyncContext): void {
    const Mounted = mount(View, spacesProgram(spacesReads), {
      adapters: spacesAdapters,
      commandFailed: spacesCommandFailed,
      warn: roleWarning("spaces"),
      started: startWarningLog,
    });
    this.#mounted = new Mounted();
    this.#mounted.init(props, cx);
  }

  render(cx: Context): Element | Entity | string {
    if (this.#mounted === undefined) throw new Error("the spaces list was drawn before the host started it");
    return this.#mounted.render(cx);
  }

  override close(cx: AsyncContext): void {
    this.#mounted?.close(cx);
  }
}
