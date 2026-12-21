// The spaces role: the spaces list as a program on the shared loop. Each copy follows the workspace store with the sidebar's
// own follower, which needs the copy's context, so the program is mounted when the copy starts.

import { View, type AsyncContext, type Context, type Element, type Entity } from "gpui-kit";
import { mount, type MountedView } from "@herdr-ade/view-program";
import { spacesAdapters, spacesCommandFailed, spacesReads, type StoreFollower } from "#adapters/spaces.ts";
import { followWorkspaceStore } from "#sidebar/switcher.js";
import { spacesProgram } from "#ui/spaces/program.ts";

export default class Spaces extends View {
  #mounted: InstanceType<MountedView> | undefined;

  override init(props: Record<string, unknown> | undefined, cx: AsyncContext): void {
    const follower: StoreFollower = { store: { version: 1, workspaces: [], assign: {} } };
    followWorkspaceStore(follower, cx);
    const Mounted = mount(View, spacesProgram(spacesReads(follower)), {
      adapters: spacesAdapters,
      commandFailed: spacesCommandFailed,
      // The sidebar has no log of its own; a command held back during a render runs right after it, which is the remedy.
      warn: () => {},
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
