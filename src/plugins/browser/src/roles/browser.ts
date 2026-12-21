// The browser pane role: a pane view that embeds an interactive web page backed by a separate headless Chrome over CDP, as a
// program on the shared view loop. This is where the program meets Herdr: its reads and calls are Herdr's own, its connection to
// Chrome is the runtime's websocket, and its screen is the kit's.
import { View, type AsyncContext, type Context, type Element, type Entity } from "gpui-kit";
import {
  appHome,
  checking,
  exec,
  focused,
  nextCommand,
  panes,
  props as hostProps,
  readTextFile,
  setShared,
  shared,
  spaces,
  theme,
  window,
  writeTextFile,
} from "herdr";
import { WebSocket } from "websocket";
import { mount, type MountedView } from "@herdr-ade/view-program";
import { failTheTask } from "#adapters/loop-options.ts";
import { warnIntoBrowserLog } from "#adapters/log.ts";
import { hostSnapshot } from "#adapters/host-reading.ts";
import { SharedState } from "#adapters/shared-state.ts";
import type { BrowserSession } from "#adapters/session.ts";
import { BrowserController } from "#pane/controller.ts";
import { makeBrowserHandles } from "#ui/browser/index.ts";
import { assembleBrowser } from "./assemble.ts";

/** A token no other copy of the pane has: it keys the copy's job record and names its frames. */
const newToken = (): string => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/**
 * Herdr pane view that embeds an interactive web page backed by a separate headless Chrome over CDP.
 */
export default class Browser extends View {
  #mounted: InstanceType<MountedView> | undefined;
  #session: BrowserSession | undefined;

  /**
   * Assembles the pane from Herdr's functions and starts it on the loop.
   *
   * @param {Record<string, unknown> | undefined} props - What the host gave the view.
   * @param {AsyncContext} cx - Async host context valid across timers and spawned tasks.
   */
  override init(props: Record<string, unknown> | undefined, cx: AsyncContext): void {
    const state = new SharedState({ get: shared, set: setShared });
    const { program, adapters, session } = assembleBrowser({
      token: newToken(),
      now: () => Date.now(),
      theme: () => theme(),
      checking: () => checking(),
      props: () => hostProps(),
      snapshot: () => hostSnapshot({ panes, spaces, window, focused, props: hostProps, shared: state }),
      shared: state,
      exec,
      appHome: () => appHome(),
      nextCommand: () => nextCommand(),
      connect: (url) => WebSocket.connect(url),
      platform: () => (window()?.platform === "macos" ? "darwin" : "linux"),
      sleep: (ms) => cx.sleep(ms),
      createController: (ports) => new BrowserController(ports),
      makeHandles: makeBrowserHandles,
    });
    this.#session = session;
    const warn = warnIntoBrowserLog(
      {
        appHome: () => appHome(),
        readTextFile: (path) => readTextFile(path),
        writeTextFile: (path, text, expected) => writeTextFile(path, text, expected),
      },
      (ms) => cx.sleep(ms),
    );
    const Mounted = mount(View, program, { adapters, commandFailed: failTheTask, warn });
    this.#mounted = new Mounted();
    this.#mounted.init(props, cx);
  }

  /**
   * Draws the pane the program describes.
   *
   * @param {Context} cx - Current frame render context.
   * @returns {Element | Entity | string} What the program drew.
   */
  render(cx: Context): Element | Entity | string {
    if (this.#mounted === undefined) throw new Error("the browser pane was drawn before the host started it");
    return this.#mounted.render(cx);
  }

  /**
   * Stops the pane's subscriptions and waits for the browser process cleanup.
   *
   * @param {AsyncContext} cx - Async close context.
   * @returns {Promise<void>} Resolves once Chrome and its scratch artifacts are removed.
   */
  override async close(cx: AsyncContext): Promise<void> {
    this.#mounted?.close(cx);
    await this.#session?.finished();
  }
}
