// What the program's tests share: the browser pane assembled as the role assembles it, on a scripted host, over a Herdr whose
// values a test sets by hand and a browser controller that records what it is asked and reports the states a test gives it.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findNode, mountOnScriptedHost } from "@herdr-ade/view-program/testing";
import type { ElementNode } from "@herdr-ade/view-program/testing";
import type { BrowserState, ControllerPorts } from "../../src/pane/controller.ts";
import type { BrowserMsg } from "../../src/ui/browser/model.ts";

const { div } = await import("gpui-kit");
const { assembleBrowser } = await import("../../src/roles/assemble.ts");
const { SharedState } = await import("../../src/adapters/shared-state.ts");
const { hostSnapshot } = await import("../../src/adapters/host-reading.ts");

export const THEME = {
  background: "#101010",
  foreground: "#eeeeee",
  accent: "#4488ff",
  border: "#222222",
  dim: "#666666",
  blocked: "#ff3333",
};

export const READY: Extract<BrowserState, { phase: "ready" }> = {
  phase: "ready",
  url: "https://a.example/",
  frame: undefined,
  previousFrame: undefined,
  deviceWidth: 800,
  deviceHeight: 600,
};

/** A browser controller that does nothing but record what the pane asked of it; `emit` reports a state as the browser would. */
export class FakeController {
  readonly calls: [string, ...unknown[]][] = [];
  closeCalls = 0;
  state: BrowserState;
  readonly ports: ControllerPorts;

  constructor(ports: ControllerPorts) {
    this.ports = ports;
    this.state = { phase: "starting", url: ports.url ?? "" };
  }

  emit(state: BrowserState): void {
    this.state = state;
    this.ports.onState(state);
  }

  async navigate(url: string): Promise<void> {
    this.calls.push(["navigate", url]);
  }
  async back(): Promise<void> {
    this.calls.push(["back"]);
  }
  async forward(): Promise<void> {
    this.calls.push(["forward"]);
  }
  async reload(): Promise<void> {
    this.calls.push(["reload"]);
  }
  async resize(width: number, height: number): Promise<void> {
    this.calls.push(["resize", width, height]);
  }
  async setVisible(visible: boolean): Promise<void> {
    this.calls.push(["setVisible", visible]);
  }
  async beat(): Promise<void> {
    this.calls.push(["beat"]);
  }
  async mouse(input: unknown, drawn: unknown): Promise<void> {
    this.calls.push(["mouse", input, drawn]);
  }
  async key(input: unknown): Promise<void> {
    this.calls.push(["key", input]);
  }
  close(): Promise<void> {
    this.closeCalls += 1;
    return Promise.resolve();
  }
}

type Events = { submitted: (text: string) => void; focused: (focused: boolean) => void };

/** The address bar and the page area's keyboard focus as the program sees them; a test types into the bar as a person would. */
export class FakeHandles {
  value = "";
  addressFocuses = 0;
  viewportFocuses = 0;
  releases = 0;
  stops = 0;
  private events: Events | undefined;

  readonly viewport = { focus: (): void => void (this.viewportFocuses += 1), frame: {} as never };

  readonly address = {
    set: (text: string): void => {
      this.value = text;
    },
    focus: (): void => void (this.addressFocuses += 1),
    listen: (events: Events): (() => void) => {
      this.events = events;
      return () => {
        this.events = undefined;
        this.stops += 1;
      };
    },
    element: (): unknown => div(),
  };

  readonly release = (): void => void (this.releases += 1);

  /** The person presses Enter in the bar with this text in it. */
  submit(text: string): void {
    this.events?.submitted(text);
  }

  /** The bar gains or loses the keyboard. */
  focusMoved(focused: boolean): void {
    this.events?.focused(focused);
  }
}

export type MountOptions = {
  /** Whether the machine's windows are shown. */
  windowVisible?: boolean;
  /** The open browser panes; the default is one, `p1`. */
  panes?: readonly string[];
};

/**
 * Mounts the browser program with its real adapters on a scripted host and a clock the test moves.
 *
 * @param {MountOptions} [options] - What Herdr reports at the start.
 * @returns {Promise<object>} The host, the controller the pane started, the bar's handles and what the pane did to Herdr.
 */
export async function mountProgram(options: MountOptions = {}) {
  const appHome = await mkdtemp(join(tmpdir(), "browser-program-"));
  const clock = { now: 1_700_000_000_000 };
  const shared = new Map<string, unknown>();
  const writes: { key: string; value: unknown }[] = [];
  const state = new SharedState({
    get: (key) => shared.get(key),
    set: (key, value) => {
      shared.set(key, value);
      writes.push({ key, value });
    },
  });
  const herdr = {
    panes: (options.panes ?? ["p1"]).map((pane) => ({ pane, tab: "t1", mod: "browser" })),
    spaces: [{ active: true, tabs: [{ id: "t1", active: true }] }],
    window: { visible: options.windowVisible ?? true } as { visible: boolean } | null,
    focused: null as { pane: string | null } | null,
    commands: [] as string[],
    waiting: [] as ((command: string) => void)[],
  };
  const controllers: FakeController[] = [];
  const handles = new FakeHandles();
  const parts = assembleBrowser({
    token: "me",
    now: () => clock.now,
    theme: () => THEME,
    checking: () => false,
    props: () => ({}),
    snapshot: () =>
      hostSnapshot({
        panes: () => herdr.panes,
        spaces: () => herdr.spaces,
        window: () => herdr.window,
        focused: () => herdr.focused,
        props: () => ({}),
        shared: state,
      }),
    shared: state,
    exec: async () => ({ code: 0, stdout: "", stderr: "" }),
    appHome: () => appHome,
    nextCommand: () =>
      new Promise<string>((resolve) => {
        const next = herdr.commands.shift();
        if (next !== undefined) resolve(next);
        else herdr.waiting.push(resolve);
      }),
    connect: async () => {
      throw new Error("the fake controller opens no socket");
    },
    platform: () => "linux",
    sleep: async () => {},
    createController: (ports) => {
      const controller = new FakeController(ports);
      controllers.push(controller);
      return controller as never;
    },
    makeHandles: () => handles as never,
  });
  const seen: BrowserMsg[] = [];
  const program = {
    ...parts.program,
    update: (model: never, msg: BrowserMsg) => {
      seen.push(msg);
      return parts.program.update(model, msg);
    },
  };
  const host = mountOnScriptedHost(program as never, {
    adapters: parts.adapters as never,
    commandFailed: (command: { type: string }, error: unknown): never => {
      throw new Error(`the command ${command.type} failed: ${String(error)}`);
    },
  });
  return {
    host,
    handles,
    herdr,
    controllers,
    /** The messages `update` received, in order. */
    seen,
    shared,
    writes,
    /** Moves the clock and the host's timers. */
    advance(ms: number): void {
      clock.now += ms;
      host.advance(ms);
    },
    /** The host sends the mod a command. */
    sendHostCommand(command: string): void {
      const waiting = herdr.waiting.shift();
      if (waiting === undefined) herdr.commands.push(command);
      else waiting(command);
    },
    /** The controller the pane started, once it has. */
    controller(): FakeController {
      const [first] = controllers;
      if (first === undefined) throw new Error("the pane started no controller");
      return first;
    },
    async dispose(): Promise<void> {
      await rm(appHome, { recursive: true, force: true });
    },
  };
}

/** The element a view gave the id. */
export function byId(tree: ElementNode | string, id: string): ElementNode | undefined {
  return findNode(tree, (node) => node.calls.some((call) => call.name === "id" && call.args[0] === id));
}

/** The handler a drawn element holds for an event: the last function among the arguments of its first such call. */
export function handlerOf(node: ElementNode | undefined, event: string): ((...args: unknown[]) => void) | undefined {
  const handler = node?.calls.find((call) => call.name === event)?.args.at(-1);
  return typeof handler === "function" ? (handler as (...args: unknown[]) => void) : undefined;
}
