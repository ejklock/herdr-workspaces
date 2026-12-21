// The browser session: the one `BrowserController` of a copy, as a source that reports its states and the adapters of the
// commands that drive it. The controller is not rewritten; it is made when the source starts and closed when it stops.
import type { SourceSub } from "@herdr-ade/view-program";
import type { BrowserController, ControllerPorts } from "#pane/controller.ts";
import type { BrowserCommand, BrowserMsg } from "#ui/browser/model.ts";
import type { BrowserStart } from "#ui/browser/program.ts";

/** What the session uses of a controller. */
export type ControllerLike = Pick<
  BrowserController,
  "state" | "navigate" | "back" | "forward" | "reload" | "resize" | "setVisible" | "beat" | "mouse" | "key" | "close"
>;

/** What the controller is given besides the state callback, the first visibility and the page to open. */
export type SessionPorts = Omit<ControllerPorts, "onState" | "visible" | "url" | "width" | "height">;

/** What a session works through. */
export type SessionDeps = {
  /** The host's ports for a new controller, read when the controller starts. */
  readonly ports: () => SessionPorts;
  /** Makes the controller; it starts at once. */
  readonly create: (ports: ControllerPorts) => ControllerLike;
  /** Removes what dead copies left, after a beat. */
  readonly sweep: () => Promise<void>;
};

type CommandOf<Type extends BrowserCommand["type"]> = Extract<BrowserCommand, { readonly type: Type }>;

/** The browser session of one copy of the pane. */
export class BrowserSession {
  private readonly deps: SessionDeps;
  private controller: ControllerLike | undefined;
  private closing: Promise<void> = Promise.resolve();
  private ended = false;

  /**
   * @param {SessionDeps} deps - The host's ports, the controller maker and the sweep.
   */
  constructor(deps: SessionDeps) {
    this.deps = deps;
  }

  /**
   * The source that runs the session: the controller starts with it, every state the controller reports is sent as a message,
   * and the controller closes when the source stops.
   *
   * @param {BrowserStart} start - Whether the pane is on screen and the page it was opened on, when the controller starts.
   * @returns {SourceSub<BrowserMsg>} The subscription to want for as long as the view lives.
   */
  source(start: BrowserStart): SourceSub<BrowserMsg> {
    return { key: "browser", kind: "source", start: (send) => this.run(start, send) };
  }

  /**
   * Resolves once the controller has finished closing: Chrome stopped and its scratch artifacts removed. The host waits for it
   * when it closes the view.
   *
   * @returns {Promise<void>} Settles when the close is done; at once when the session never started.
   */
  finished(): Promise<void> {
    return this.closing;
  }

  private run(start: BrowserStart, send: (msg: BrowserMsg) => void): () => void {
    this.controller = this.deps.create({
      ...this.deps.ports(),
      visible: start.visible,
      ...(start.url !== undefined ? { url: start.url } : {}),
      onState: (state) => send({ type: "stateChanged", state }),
    });
    return () => {
      const controller = this.controller;
      this.controller = undefined;
      this.ended = true;
      if (controller !== undefined) this.closing = controller.close();
    };
  }

  /** The adapters of the commands that drive the controller. */
  readonly adapters = {
    navigate: async (command: CommandOf<"navigate">): Promise<BrowserMsg> => {
      await this.controller?.navigate(command.url);
      return { type: "navigated" };
    },
    stepHistory: async (command: CommandOf<"stepHistory">): Promise<void> => {
      if (command.step === "back") await this.controller?.back();
      else if (command.step === "forward") await this.controller?.forward();
      else await this.controller?.reload();
    },
    resizeBrowser: async (command: CommandOf<"resizeBrowser">): Promise<void> => {
      await this.controller?.resize(command.width, command.height);
    },
    showBrowser: async (command: CommandOf<"showBrowser">): Promise<void> => {
      await this.controller?.setVisible(command.visible);
    },
    sendMouse: async (command: CommandOf<"sendMouse">): Promise<void> => {
      await this.controller?.mouse(command.input, command.drawn);
    },
    sendKey: async (command: CommandOf<"sendKey">): Promise<void> => {
      await this.controller?.key(command.input);
    },
    /** The browser's beat, then the sweep of what dead copies left, which a copy that is closing no longer makes. */
    beatBrowser: async (_command: CommandOf<"beatBrowser">): Promise<void> => {
      await this.controller?.beat();
      if (!this.ended) await this.deps.sweep();
    },
  };
}
