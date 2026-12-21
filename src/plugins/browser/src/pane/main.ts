import { View, div, image } from "gpui-kit";
import type {
  AsyncContext,
  Context,
  Element,
  FocusHandle,
  KeyEvent,
  MouseButtonEvent,
  MouseMoveEvent,
  ScrollWheelEvent,
  Task,
} from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import {
  appHome,
  checking,
  exec,
  focused,
  nextCommand,
  panes,
  props,
  setShared,
  shared,
  spaces,
  theme,
  window,
} from "herdr";
import { WebSocket } from "websocket";
import { mkdir, readdir, unlink, writeFile } from "fs/promises";
import { Buffer } from "buffer";
import {
  claimPane,
  claimsEqual,
  focusProof,
  framesOf,
  parseClaims,
  parseJobRecords,
  parseStamps,
  reapToken,
  releaseClaim,
  stampDue,
  sweepLeftovers,
  tokenOfJobKey,
  withEntry,
  withoutEntry,
} from "./claims.ts";
import type { LeftoverPorts, ReapPorts } from "./claims.ts";
import { BrowserController, type BrowserState, type FramesPort, type StoragePort } from "./controller.ts";
import { parseJob, readThroughExec, stopBrowser } from "../kernel/process.ts";
import type { Platform } from "../kernel/process.ts";

type Colors = Record<string, string>;
type Hex = `#${string}`;
type Size = { width: number; height: number };

const BUTTON_SIZE = 26;
const RESIZE_DEBOUNCE_MS = 120;
const VISIBILITY_POLL_MS = 500;
const HEARTBEAT_MS = 60_000;
const STAMP_CHECK_MS = 1_000;
const STAMPS_KEY = "browser.seen";
const JOBS_KEY = "browser.jobs";
const CLAIMS_KEY = "browser.claims";
const MOUSE_BUTTONS = ["left", "middle", "right"] as const;

const hex = (t: Colors, name: string): Hex => {
  const value = t[name];
  return value?.startsWith("#") ? (value as Hex) : "#808080";
};

const currentPlatform = (): Platform => (window()?.platform === "macos" ? "darwin" : "linux");

/**
 * Herdr pane view that embeds an interactive web page backed by a separate headless Chrome over CDP.
 */
export default class Browser extends View {
  private readonly token = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  private controller: BrowserController | undefined;
  private state: BrowserState = { phase: "starting", url: "" };
  private addressInput: InputState | undefined;
  private addressFocused = false;
  private viewportFocus: FocusHandle | undefined;
  private paneId: string | undefined;
  private pendingProof = false;
  private displaced = false;
  private framesDir = "";
  private drawnSize: Size = { width: 0, height: 0 };
  private pendingSize: Size | undefined;
  private resizeTimer: Task | undefined;
  private visibilityTimer: Task | undefined;
  private beatTimer: Task | undefined;
  private stampTimer: Task | undefined;
  private lastStampAt: number | undefined;
  private lastVisible = true;
  private closing = false;

  /**
   * Initializes input controls, focus target, timers and browser controller unless running under `herdr-app check`.
   *
   * @param {unknown} _props - Initial view properties.
   * @param {AsyncContext} cx - Async host context valid across timers and spawned tasks.
   */
  override init(_props: unknown, cx: AsyncContext): void {
    if (checking()) return;
    const given = props() as { url?: unknown } | undefined;
    const initialUrl = typeof given?.url === "string" && given.url.trim() !== "" ? given.url.trim() : undefined;
    this.framesDir = `${appHome()}/mods/browser/.frames`;
    this.syncClaim();
    this.setupControls(initialUrl, cx);
    this.lastVisible = this.isPaneVisible();
    this.startController(initialUrl, cx);
    this.startLoops(cx);
    void sweepLeftovers(this.token, this.leftoverPorts());
  }

  private suppliedPane(): string | undefined {
    try {
      const given = props() as { pane?: unknown } | undefined;
      return typeof given?.pane === "string" && given.pane !== "" ? given.pane : undefined;
    } catch {
      return undefined;
    }
  }

  private proofOfPane(open: readonly string[]): string | undefined {
    const supplied = this.suppliedPane();
    const pending = this.pendingProof;
    this.pendingProof = false;
    if (supplied !== undefined) return supplied;
    return pending ? focusProof(pending, focused(), open) : undefined;
  }

  private reapPorts(): ReapPorts {
    return {
      readJob: (token) => this.readJobs()[token],
      removeJob: (token) => this.storeJob(token, undefined),
      removeStamp: (token) => this.removeStamp(token),
      stop: (job) => stopBrowser(exec, job),
      removeFrames: async (token) => {
        const entries = await readdir(this.framesDir).catch(() => []);
        await this.unlinkFrames(framesOf(entries, token));
      },
    };
  }

  private unlinkFrames(names: readonly string[]): Promise<unknown> {
    return Promise.all(names.map((name) => unlink(`${this.framesDir}/${name}`).catch(() => undefined)));
  }

  /** The job records of every copy, kept in shared host state because a copy's `localStorage` is not visible to the others. */
  private readJobs(): Record<string, string> {
    return parseJobRecords(shared(JOBS_KEY));
  }

  private storeJob(token: string, stored: string | undefined): void {
    const jobs = this.readJobs();
    setShared(JOBS_KEY, stored === undefined ? withoutEntry(jobs, token) : withEntry(jobs, token, stored));
  }

  /** Refreshes this copy's liveness stamp only while it holds a pane, so a copy with none never makes every mod re-render; `stampDue` sets the pace. */
  private stampSelf(): void {
    const now = Date.now();
    if (!stampDue({ holdsPane: this.paneId !== undefined, now, lastStampAt: this.lastStampAt })) return;
    this.lastStampAt = now;
    setShared(STAMPS_KEY, withEntry(parseStamps(shared(STAMPS_KEY)), this.token, now));
  }

  private removeStamp(token: string): void {
    const stamps = parseStamps(shared(STAMPS_KEY));
    if (Object.hasOwn(stamps, token)) setShared(STAMPS_KEY, withoutEntry(stamps, token));
  }

  private jobTokens(): string[] {
    return Object.keys(this.readJobs());
  }

  private hasLiveProfile = async (token: string): Promise<boolean> => {
    const stored = this.readJobs()[token];
    const job = stored === undefined ? undefined : parseJob(stored);
    if (job === undefined) return false;
    const result = await exec("test", ["-d", job.profile], { timeout: 10_000 });
    if (result.code === 0) return true;
    if (result.code === 1) return false;
    throw new Error(`cannot tell whether ${job.profile} exists (exit ${result.code})`);
  };

  private leftoverPorts(): LeftoverPorts {
    return {
      listFrames: () => readdir(this.framesDir),
      jobTokens: () => this.jobTokens(),
      stampTokens: () => Object.keys(parseStamps(shared(STAMPS_KEY))),
      claimedTokens: () => Object.values(parseClaims(shared(CLAIMS_KEY))),
      alive: this.hasLiveProfile,
      removeJob: (token) => this.storeJob(token, undefined),
      removeStamp: (token) => this.removeStamp(token),
      removeFrames: async (token) => {
        const entries = await readdir(this.framesDir).catch(() => []);
        await this.unlinkFrames(framesOf(entries, token));
      },
    };
  }

  /**
   * Resolves this copy's pane from proof only and reaps the copies the claim displaced.
   *
   */
  private syncClaim(): void {
    const open = panes()
      .filter((pane) => pane.mod === "browser")
      .map((pane) => pane.pane);
    const currentClaims = parseClaims(shared(CLAIMS_KEY));
    const proof = this.proofOfPane(open);
    const stamps = parseStamps(shared(STAMPS_KEY));
    const next = claimPane({
      open,
      claims: currentClaims,
      token: this.token,
      current: this.paneId,
      proof,
      displaced: this.displaced,
      stamps,
      now: Date.now(),
    });
    if (!claimsEqual(currentClaims, next.claims)) setShared(CLAIMS_KEY, next.claims);
    this.paneId = next.paneId;
    this.displaced = next.displaced;
    if (this.paneId === undefined) this.lastStampAt = undefined;
    this.stampSelf();
    for (const dead of next.evicted) void reapToken(dead, this.reapPorts());
  }

  private releaseOwnClaim(): void {
    const currentClaims = parseClaims(shared(CLAIMS_KEY));
    const nextClaims = releaseClaim(currentClaims, this.token);
    if (!claimsEqual(currentClaims, nextClaims)) {
      setShared(CLAIMS_KEY, nextClaims);
    }
    this.paneId = undefined;
  }

  private setupControls(initialUrl: string | undefined, cx: AsyncContext): void {
    this.viewportFocus = cx.focus_handle();
    const input = InputState.new({
      placeholder: "Enter URL…",
      ...(initialUrl !== undefined ? { value: initialUrl } : {}),
    });
    input.on("focus", () => {
      this.addressFocused = true;
      this.pendingProof = true;
    });
    input.on("blur", () => {
      this.addressFocused = false;
      this.syncAddressBar();
    });
    input.on("submit", (_event, submitCx) => {
      const target = input.value();
      this.addressFocused = false;
      this.viewportFocus?.focus();
      void this.controller?.navigate(target);
      this.syncAddressBar();
      submitCx.notify();
    });
    this.addressInput = input;
  }

  private startController(initialUrl: string | undefined, cx: AsyncContext): void {
    const storage: StoragePort = {
      set: (key, value) => {
        const token = tokenOfJobKey(key);
        if (token !== undefined) this.storeJob(token, value);
      },
      remove: (key) => {
        const token = tokenOfJobKey(key);
        if (token !== undefined) this.storeJob(token, undefined);
      },
    };
    const frames = this.createFramesPort();
    this.controller = new BrowserController({
      exec,
      readFile: readThroughExec(exec),
      sleep: (ms) => cx.sleep(ms),
      connect: (url) => WebSocket.connect(url),
      platform: currentPlatform(),
      token: this.token,
      storage,
      frames,
      visible: this.lastVisible,
      ...(initialUrl !== undefined ? { url: initialUrl } : {}),
      onState: (next) => this.handleState(next, cx),
    });
    this.state = this.controller.state;
  }

  private createFramesPort(): FramesPort {
    const framePath = (name: string): string => `${this.framesDir}/${name}`;
    return {
      write: async (name, base64) => {
        await mkdir(this.framesDir, { recursive: true });
        await writeFile(framePath(name), Buffer.from(base64, "base64"));
      },
      remove: async (name) => {
        await unlink(framePath(name)).catch(() => undefined);
      },
      clearAll: async () => {
        const entries = await readdir(this.framesDir).catch(() => []);
        await this.unlinkFrames(framesOf(entries, this.token));
      },
    };
  }

  private startLoops(cx: AsyncContext): void {
    this.visibilityTimer = cx.timer.every(VISIBILITY_POLL_MS, () => this.syncVisibility());
    this.stampTimer = cx.timer.every(STAMP_CHECK_MS, () => {
      if (!this.closing) this.stampSelf();
    });
    this.beatTimer = cx.timer.every(HEARTBEAT_MS, () => {
      if (!this.closing) this.syncClaim();
      void this.beat();
    });
    cx.spawn(async () => {
      try {
        while (!this.closing) {
          const command = await nextCommand();
          if (this.closing || command !== "focus") continue;
          this.viewportFocus?.focus();
          this.pendingProof = true;
        }
      } catch {
        // Host closes the command stream when the view is unloaded or closed.
      }
    });
  }

  private async beat(): Promise<void> {
    await this.controller?.beat();
    if (!this.closing) await sweepLeftovers(this.token, this.leftoverPorts());
  }

  private handleState(next: BrowserState, cx: AsyncContext): void {
    this.state = next;
    this.syncAddressBar();
    cx.notify();
  }

  private syncAddressBar(): void {
    if (this.addressFocused || this.addressInput === undefined) return;
    if (this.state.url !== "" && this.state.url !== this.addressInput.value()) {
      this.addressInput.set_value(this.state.url);
    }
  }

  private isPaneVisible(): boolean {
    const win = window();
    if (win === null || !win.visible) return false;
    if (this.paneId === undefined) return true;
    const pane = panes().find((item) => item.pane === this.paneId);
    if (pane === undefined) return true;
    const space = spaces().find((item) => item.tabs.some((tab) => tab.id === pane.tab));
    const tab = space?.tabs.find((item) => item.id === pane.tab);
    return space !== undefined && tab !== undefined ? space.active && tab.active : true;
  }

  private syncVisibility(): void {
    if (this.closing || this.controller === undefined) return;
    if (this.paneId === undefined || this.pendingProof) this.syncClaim();
    const visible = this.isPaneVisible();
    if (visible === this.lastVisible) return;
    this.lastVisible = visible;
    void this.controller.setVisible(visible);
  }

  private handleResize(size: Size, cx: Context): void {
    const width = Math.round(size.width);
    const height = Math.round(size.height);
    if (width <= 0 || height <= 0) return;
    if (width !== this.drawnSize.width || height !== this.drawnSize.height) {
      this.drawnSize = { width, height };
      cx.notify();
    }
    this.pendingSize = { width, height };
    this.resizeTimer?.cancel();
    this.resizeTimer = cx.timer.after(RESIZE_DEBOUNCE_MS, () => {
      const target = this.pendingSize;
      if (target !== undefined) void this.controller?.resize(target.width, target.height);
    });
  }

  /**
   * Cancels periodic timers, releases UI handles and waits for the browser process cleanup.
   *
   * @param {AsyncContext} _cx - Async close context.
   * @returns {Promise<void>} Resolves once Chrome and its scratch artifacts are removed.
   */
  override async close(_cx: AsyncContext): Promise<void> {
    this.closing = true;
    if (!checking()) {
      this.releaseOwnClaim();
      this.removeStamp(this.token);
    }
    this.visibilityTimer?.cancel();
    this.visibilityTimer = undefined;
    this.beatTimer?.cancel();
    this.beatTimer = undefined;
    this.stampTimer?.cancel();
    this.stampTimer = undefined;
    this.resizeTimer?.cancel();
    this.resizeTimer = undefined;
    this.addressInput?.release();
    this.addressInput = undefined;
    this.viewportFocus?.release();
    this.viewportFocus = undefined;
    const controller = this.controller;
    this.controller = undefined;
    if (controller !== undefined) await controller.close();
  }

  private navButton(
    id: string,
    glyph: string,
    label: string,
    enabled: boolean,
    t: Colors,
    onClick: () => void,
  ): Element {
    return div()
      .id(id)
      .w(BUTTON_SIZE)
      .h(BUTTON_SIZE)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(6)
      .bg(hex(t, "raised"))
      .text_color(hex(t, enabled ? "foreground" : "dim"))
      .accessibility_label(label)
      .tooltip(label)
      .when(enabled, (el) =>
        el
          .cursor_pointer()
          .hover((s) => s.bg(hex(t, "hover")))
          .on_click(() => onClick()),
      )
      .child(glyph);
  }

  private toolbar(t: Colors): Element {
    const ready = this.state.phase === "ready";
    return h_flex()
      .h(40)
      .flex_none()
      .px(8)
      .gap(6)
      .items_center()
      .border_b(1)
      .border_color(hex(t, "border"))
      .bg(hex(t, "surface"))
      .child(this.navButton("browser-back", "←", "Back", ready, t, () => void this.controller?.back()))
      .child(this.navButton("browser-forward", "→", "Forward", ready, t, () => void this.controller?.forward()))
      .child(this.navButton("browser-reload", "↻", "Reload", ready, t, () => void this.controller?.reload()))
      .child(this.addressBox(t));
  }

  private addressBox(t: Colors): Element {
    const box = div()
      .id("browser-address")
      .flex_1()
      .min_w(0)
      .h(26)
      .px(8)
      .flex()
      .items_center()
      .rounded(6)
      .border_1()
      .border_color(hex(t, this.addressFocused ? "accent" : "border"))
      .bg(hex(t, "input"))
      .cursor_text()
      .on_mouse_down("left", (_event, cx) => {
        this.addressInput?.focus();
        cx.stop_propagation();
      });
    return this.addressInput !== undefined
      ? box.child(Input.new(this.addressInput).w_full().h_full().text_size(12).text_color(hex(t, "foreground")))
      : box;
  }

  private notice(text: string, color: Hex): Element {
    return div()
      .flex_1()
      .min_h(0)
      .flex()
      .items_center()
      .justify_center()
      .p(16)
      .text_size(13)
      .text_color(color)
      .child(text);
  }

  private frameAsset(name: string): string {
    return `mods/browser/.frames/${name}`;
  }

  private attachPointerHandlers(viewport: Element): Element {
    let el = viewport;
    for (const button of MOUSE_BUTTONS) {
      el = el
        .on_mouse_down(button, (event: MouseButtonEvent) => {
          this.viewportFocus?.focus();
          this.pendingProof = true;
          void this.controller?.mouse({ kind: "press", event }, this.drawnSize);
        })
        .on_mouse_up(button, (event: MouseButtonEvent) => {
          void this.controller?.mouse({ kind: "release", event }, this.drawnSize);
        });
    }
    return el
      .on_mouse_move((event: MouseMoveEvent) => {
        void this.controller?.mouse({ kind: "move", event }, this.drawnSize);
      })
      .on_scroll_wheel((event: ScrollWheelEvent, cx: Context) => {
        cx.stop_propagation();
        void this.controller?.mouse({ kind: "wheel", event }, this.drawnSize);
      });
  }

  private viewportBody(readyState: Extract<BrowserState, { phase: "ready" }>, t: Colors, cx: Context): Element {
    const width = this.drawnSize.width > 0 ? this.drawnSize.width : readyState.deviceWidth;
    const height = this.drawnSize.height > 0 ? this.drawnSize.height : readyState.deviceHeight;
    let viewport: Element = div()
      .id("browser-viewport")
      .relative()
      .flex_1()
      .min_h(0)
      .w_full()
      .overflow_hidden()
      .bg(hex(t, "background"))
      .when(this.viewportFocus !== undefined, (el) => el.tab_index(0).track_focus(this.viewportFocus!))
      .on_size_change((size, sizeCx) => this.handleResize(size, sizeCx))
      .on_key_down((event: KeyEvent) => {
        void this.controller?.key({ kind: "down", event });
      })
      .on_key_up((event: KeyEvent) => {
        void this.controller?.key({ kind: "up", event });
      });
    viewport = this.attachPointerHandlers(viewport);
    if (readyState.previousFrame !== undefined) {
      viewport = viewport.child(image(this.frameAsset(readyState.previousFrame)).w(width).h(height));
    }
    if (readyState.frame !== undefined) {
      viewport = viewport.child(image(this.frameAsset(readyState.frame)).absolute().inset_0().w(width).h(height));
    }
    if (this.isPaneVisible() !== this.lastVisible) cx.timer.after(0, () => this.syncVisibility());
    return viewport;
  }

  private body(t: Colors, cx: Context): Element {
    if (this.state.phase === "missing") return this.notice(this.state.message, hex(t, "foreground"));
    if (this.state.phase === "error") return this.notice(this.state.message, hex(t, "blocked"));
    if (this.state.phase === "starting") return this.notice("Starting browser…", hex(t, "dim"));
    if (this.state.phase === "closed") return div().flex_1().min_h(0);
    return this.viewportBody(this.state, t, cx);
  }

  /**
   * Renders the browser toolbar and active viewport or lifecycle notice.
   *
   * @param {Context} cx - Current frame render context.
   * @returns {Element} Root flex element filling the pane.
   */
  override render(cx: Context): Element {
    if (!checking() && !this.closing && this.paneId === undefined) this.syncClaim();
    const t = theme();
    return v_flex()
      .id("browser")
      .size_full()
      .min_h(0)
      .overflow_hidden()
      .bg(hex(t, "background"))
      .text_color(hex(t, "foreground"))
      .text_size(13)
      .child(this.toolbar(t))
      .child(this.body(t, cx));
  }
}
