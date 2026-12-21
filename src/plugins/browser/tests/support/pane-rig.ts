// The whole browser pane on a scripted host, with a Herdr, a websocket and a Chrome that are stand-ins a test drives by hand.
// Importing this file registers the stand-ins for the host's modules, so the pane is loaded only through `mountPane`.
import { registerHooks } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolve } from "./host-hooks.ts";

registerHooks({ resolve });

const { ScriptedHost, findNode } = await import("@herdr-ade/view-program/testing");
const base = await import("gpui-base");
const herdr = await import("./herdr-stub.ts");
const { FakeChrome } = await import("./fake-chrome.ts");

/** The pane's mod class, which the mod entry re-exports. */
const PANE_MODULE = "../../src/roles/browser.ts";

type ElementNode = NonNullable<ReturnType<typeof findNode>>;
type Handler = (...args: unknown[]) => void;

/** The text states the pane made, so a test can tell they were released. */
const released = new WeakSet<object>();
const patched = base.InputState as unknown as { prototype: { release?: () => void } };
patched.prototype.release = function release(this: object): void {
  released.add(this);
};

/** The calls a handler was recorded with on an element: the arguments of the first call named `name`. */
export function callArgs(node: ElementNode | undefined, name: string): readonly unknown[] | undefined {
  return node?.calls.find((call) => call.name === name)?.args;
}

/** The element a view gave the id. */
export function byId(tree: ElementNode | string, id: string): ElementNode | undefined {
  return findNode(tree, (node) => node.calls.some((call) => call.name === "id" && call.args[0] === id));
}

export type MountOptions = {
  /** What `props()` answers. */
  props?: Record<string, unknown>;
  /** Whether the host is running `herdr-app check`. */
  checking?: boolean;
  /** Whether the machine has a browser; the default is that it does. */
  installed?: boolean;
  /** The panes Herdr reports as open browser panes; the default is one pane `p1`. */
  panes?: readonly string[];
  /** The shared values other copies already wrote, by key. */
  shared?: Record<string, unknown>;
};

/** The pane mounted on a scripted host, and the hands a test has on what is around it. */
export type MountedPane = Awaited<ReturnType<typeof mountPane>>;

/**
 * Mounts the pane the way Herdr starts a copy of the mod, on a clock the test moves.
 *
 * @param {MountOptions} [options] - What Herdr reports and what the machine has.
 * @returns {Promise<object>} The host, the fake Chrome, Herdr's shared values and a few helpers to move the clock and read the screen.
 */
export async function mountPane(options: MountOptions = {}) {
  const appHome = await mkdtemp(join(tmpdir(), "browser-pane-"));
  herdr.resetWorld(appHome);
  const world = herdr.world;
  world.checking = options.checking ?? false;
  world.props = options.props;
  if (options.panes !== undefined) world.panes = options.panes.map((pane) => ({ pane, tab: "t1", mod: "browser" }));
  for (const [key, value] of Object.entries(options.shared ?? {})) world.shared.set(key, value);
  const chrome = new FakeChrome();
  chrome.installed = options.installed ?? true;
  world.exec = chrome.exec;
  world.connect = chrome.connect;

  const clock = { now: 1_700_000_000_000 };
  const realNow = Date.now;
  Date.now = () => clock.now;

  const loaded: {
    default: new () => { init(props: unknown, cx: unknown): void; close(cx: unknown): Promise<void> };
  } = await import(PANE_MODULE);
  const Pane = loaded.default;
  let rootCx: unknown;
  let closing: Promise<void> | undefined;
  // The scripted host's context has no `sleep`; the real one waits, here a wait takes no time. The host does not wait for the
  // pane to finish closing, so the wrapper keeps that wait for a test to take.
  class Started extends Pane {
    override init(props: unknown, cx: Record<string, unknown>): void {
      rootCx = { ...cx, sleep: async () => {} };
      super.init(props, rootCx);
    }

    override close(cx: unknown): Promise<void> {
      closing = super.close(cx);
      return closing;
    }
  }
  const host = new ScriptedHost(Started as never, options.props, {}, []);

  const settle = async (): Promise<void> => {
    for (let turn = 0; turn < 12; turn += 1) {
      await new Promise((done) => setImmediate(done));
      host.settle();
    }
  };

  return {
    host,
    chrome,
    world,
    /** Moves the clock and the host's timers by `ms`, letting every answer arrive. */
    async advance(ms: number): Promise<void> {
      clock.now += ms;
      host.advance(ms);
      await settle();
    },
    settle,
    /** Resolves once the pane has finished closing: Chrome stopped and its scratch artifacts removed. */
    async closed(): Promise<void> {
      await closing;
    },
    /** The time the pane reads. */
    now: (): number => clock.now,
    /** The context an element's handler is given when it fires. */
    cx: (): unknown => rootCx,
    /** Fires the handler an element was given for an event. */
    fire(id: string, event: string, ...args: unknown[]): void {
      const tree = host.drawn;
      if (tree === null) throw new Error("nothing was drawn");
      const handler = callArgs(byId(tree, id), event)?.at(-1);
      if (typeof handler !== "function") throw new Error(`the element ${id} has no ${event} handler`);
      (handler as Handler)(...args);
    },
    /** The page area reports a new size, as the host does when its layout changes. */
    resizeTo(width: number, height: number): void {
      const tree = host.drawn;
      if (tree === null) throw new Error("nothing was drawn");
      const handler = callArgs(byId(tree, "browser-viewport"), "on_size_change")?.at(-1);
      if (typeof handler !== "function") throw new Error("the page area has no size handler");
      (handler as Handler)({ width, height }, rootCx);
    },
    /** The text state of the address bar the pane drew. */
    address() {
      const tree = host.drawn;
      const frame = tree === null ? undefined : findNode(tree, (node) => node.tag === "Input");
      return frame?.args?.[0] as
        | (ReturnType<typeof base.InputState.new> & { emit(event: string, cx: unknown): void })
        | undefined;
    },
    wasReleased: (state: object): boolean => released.has(state),
    /** The claims and the stamps copies wrote to each other. */
    claims: (): Record<string, string> => (world.shared.get("browser.claims") ?? {}) as Record<string, string>,
    stamps: (): Record<string, number> => (world.shared.get("browser.seen") ?? {}) as Record<string, number>,
    /** How many times a shared key was written. */
    writesOf: (key: string): number => world.sharedWrites.filter((write) => write.key === key).length,
    async dispose(): Promise<void> {
      Date.now = realNow;
      await rm(appHome, { recursive: true, force: true });
    },
  };
}
