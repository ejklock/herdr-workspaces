import type { Exec } from "@herdr-ade/kernel";
import { browserSocketUrl, Cdp, normalizeUrl, Page, parseFrame } from "#kernel/cdp.ts";
import type { CdpEvent, Frame } from "#kernel/cdp.ts";
import type { Connect, ReadFile, Sleep } from "#kernel/exec.ts";
import { findBrowser, heartbeat, serializeJob, startBrowser, stopBrowser, sweepBrowsers } from "#kernel/process.ts";
import type { Job, Launch, Platform } from "#kernel/process.ts";
import { jobKeyFor } from "./claims.ts";
import { mapKey, mapMouse } from "./input-map.ts";
import type { GpuiKeyAction, GpuiMouseEvent } from "./input-map.ts";

/** Persists browser process records, by key, across mod reloads. */
export type StoragePort = {
  set: (key: string, value: string) => void;
  remove: (key: string) => void;
};

/** Writes, deletes and clears decoded JPEG screencast frame files, named as the controller passes them. */
export type FramesPort = {
  write: (name: string, base64: string) => Promise<void>;
  remove: (name: string) => Promise<void>;
  clearAll: () => Promise<void>;
};

/** Renderable lifecycle snapshot of a browser pane controller. */
export type BrowserState =
  | { phase: "starting"; url: string }
  | { phase: "missing"; url: string; message: string }
  | { phase: "error"; url: string; message: string }
  | {
      phase: "ready";
      url: string;
      frame: string | undefined;
      previousFrame: string | undefined;
      deviceWidth: number;
      deviceHeight: number;
    }
  | { phase: "closed"; url: string };

/** Host and environment dependencies injected into `BrowserController`. */
export type ControllerPorts = {
  exec: Exec;
  readFile: ReadFile;
  sleep: Sleep;
  connect: Connect;
  platform: Platform;
  /** Unique per copy; keys the job record and prefixes every frame name. */
  token: string;
  storage: StoragePort;
  frames: FramesPort;
  onState: (state: BrowserState) => void;
  width?: number | undefined;
  height?: number | undefined;
  url?: string | undefined;
  visible?: boolean | undefined;
};

const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 800;
const SCREENCAST_QUALITY = 60;
const STOP_SCREENCAST_TIMEOUT_MS = 250;

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

const validDimension = (value: number | undefined): number | undefined =>
  value !== undefined && Number.isFinite(value) && Math.round(value) > 0 ? Math.round(value) : undefined;

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Coordinates the lifecycle of one headless browser instance, its CDP page session, screencast frame rotation,
 * navigation history, viewport tracking, visibility pausing and guaranteed cleanup on close.
 */
export class BrowserController {
  /** Resolves once initial startup (and any close-during-boot cleanup) has completed. */
  readonly settled: Promise<void>;
  private readonly ports: ControllerPorts;
  private currentState: BrowserState;
  private width: number;
  private height: number;
  private visible: boolean;
  private url: string;
  private pendingUrl: string | undefined;
  private job: Job | undefined;
  private cdp: Cdp | undefined;
  private page: Page | undefined;
  private screencasting = false;
  private closed = false;
  private closePromise: Promise<void> | undefined;
  private frameSeq = 0;
  private frameChain: Promise<void> = Promise.resolve();
  private cleanupChain: Promise<void> = Promise.resolve();
  private mainFrameId: string | undefined;
  private launching: Promise<Launch> | undefined;

  /**
   * Creates the controller and immediately starts removing leftover profile folders and launching the browser.
   *
   * @param {ControllerPorts} ports - Host ports, callbacks and initial viewport/navigation options.
   */
  constructor(ports: ControllerPorts) {
    this.ports = ports;
    this.width = validDimension(ports.width) ?? DEFAULT_WIDTH;
    this.height = validDimension(ports.height) ?? DEFAULT_HEIGHT;
    this.visible = ports.visible ?? true;
    const rawUrl = ports.url?.trim() ?? "";
    this.pendingUrl = rawUrl !== "" ? rawUrl : undefined;
    this.url = this.pendingUrl !== undefined ? normalizeUrl(this.pendingUrl) : "";
    this.currentState = { phase: "starting", url: this.url };
    this.settled = this.boot();
  }

  /** Latest lifecycle state of the controller. */
  get state(): BrowserState {
    return this.currentState;
  }

  private setState(next: BrowserState): void {
    this.currentState = next;
    this.ports.onState(next);
  }

  private removeJobRecord(): void {
    this.ports.storage.remove(jobKeyFor(this.ports.token));
  }

  private async boot(): Promise<void> {
    try {
      await sweepBrowsers(this.ports.exec).catch(() => []);
      if (this.closed) return;
      const found = await findBrowser(this.ports.exec, this.ports.platform);
      if (this.closed) return;
      if (found.kind === "none") {
        this.setState({ phase: "missing", url: this.url, message: found.advice });
        return;
      }
      this.launching = startBrowser(
        { exec: this.ports.exec, read: this.ports.readFile, sleep: this.ports.sleep },
        { browser: found.path, width: this.width, height: this.height },
      );
      await this.afterLaunch(await this.launching);
    } catch (error) {
      await this.handleBootFailure(error);
    }
  }

  private async afterLaunch(launch: Launch): Promise<void> {
    if (this.closed) return;
    if (launch.kind === "failed") {
      this.setState({ phase: "error", url: this.url, message: launch.message });
      return;
    }
    this.job = launch.job;
    this.ports.storage.set(jobKeyFor(this.ports.token), serializeJob(launch.job));
    await this.attachPage(launch.port, launch.path);
  }

  private async attachPage(port: number, path: string): Promise<void> {
    const socket = await this.ports.connect(browserSocketUrl(port, path));
    if (this.closed) {
      await socket.close().catch(() => undefined);
      return;
    }
    const cdp = new Cdp(socket, { onEvent: (event) => this.onEvent(event), onProblem: () => undefined });
    this.cdp = cdp;
    void cdp.closed.then(() => this.onSocketClosed());
    const page = await Page.open(cdp);
    if (this.closed) return;
    this.page = page;
    await cdp.send("Page.enable", undefined, page.sessionId);
    if (this.closed) return;
    await this.configureReadyPage(page);
  }

  private async configureReadyPage(page: Page): Promise<void> {
    let w = this.width;
    let h = this.height;
    await page.setViewport(w, h);
    if (this.closed) return;
    while (this.width !== w || this.height !== h) {
      w = this.width;
      h = this.height;
      await page.setViewport(w, h);
      if (this.closed) return;
    }
    this.setState({
      phase: "ready",
      url: this.url,
      frame: undefined,
      previousFrame: undefined,
      deviceWidth: w,
      deviceHeight: h,
    });
    await this.applyVisibility(page);
    if (this.closed) return;
    const initial = this.pendingUrl;
    this.pendingUrl = undefined;
    if (initial !== undefined) await page.navigate(initial);
  }

  private async handleBootFailure(error: unknown): Promise<void> {
    if (this.closed) return;
    if (this.cdp !== undefined) {
      await this.cdp.close().catch(() => undefined);
      this.cdp = undefined;
    }
    const job = this.job;
    this.job = undefined;
    this.page = undefined;
    if (job !== undefined) await this.cleanupJob(job);
    this.setState({ phase: "error", url: this.url, message: errorMessage(error) });
  }

  private readyState(): Extract<BrowserState, { phase: "ready" }> | undefined {
    if (this.closed || this.page === undefined || this.currentState.phase !== "ready") return undefined;
    return this.currentState;
  }

  private trackCleanup(task: () => Promise<void>): Promise<void> {
    const next = this.cleanupChain.then(task, task).catch(() => undefined);
    this.cleanupChain = next;
    return next;
  }

  private cleanupJob(job: Job): Promise<void> {
    return this.trackCleanup(async () => {
      await stopBrowser(this.ports.exec, job).catch(() => undefined);
      this.removeJobRecord();
      await this.frameChain;
      await this.ports.frames.clearAll().catch(() => undefined);
    });
  }

  private onSocketClosed(): void {
    if (this.closed || this.currentState.phase !== "ready") return;
    const job = this.job;
    this.job = undefined;
    this.page = undefined;
    this.cdp = undefined;
    this.screencasting = false;
    if (job !== undefined) void this.cleanupJob(job);
    this.setState({ phase: "error", url: this.url, message: "Browser connection closed" });
  }

  private onEvent(event: CdpEvent): void {
    if (this.closed || this.page === undefined) return;
    if (event.sessionId !== undefined && event.sessionId !== this.page.sessionId) return;
    if (event.method === "Page.screencastFrame") {
      const frame = parseFrame(event);
      if (frame !== undefined) this.enqueueFrame(frame);
      return;
    }
    if (event.method === "Page.frameNavigated") this.onFrameNavigated(event.params);
    else if (event.method === "Page.navigatedWithinDocument") this.onNavigatedWithinDocument(event.params);
  }

  private onFrameNavigated(params: unknown): void {
    const frame = asRecord(asRecord(params)?.["frame"]);
    if (frame === undefined || Boolean(frame["parentId"])) return;
    if (typeof frame["id"] === "string") this.mainFrameId = frame["id"];
    if (typeof frame["url"] === "string") this.updateUrl(frame["url"]);
  }

  private onNavigatedWithinDocument(params: unknown): void {
    const record = asRecord(params);
    const url = record?.["url"];
    const frameId = record?.["frameId"];
    if (typeof url !== "string") return;
    if (this.mainFrameId !== undefined && frameId !== this.mainFrameId) return;
    this.updateUrl(url);
  }

  private updateUrl(url: string): void {
    if (this.url === url) return;
    this.url = url;
    if (this.currentState.phase === "ready" || this.currentState.phase === "starting") {
      this.setState({ ...this.currentState, url });
    }
  }

  private enqueueFrame(parsed: Frame): void {
    this.frameChain = this.frameChain.then(() => this.applyFrame(parsed)).catch(() => undefined);
  }

  private async applyFrame(parsed: Frame): Promise<void> {
    if (this.readyState() === undefined) return;
    const seq = ++this.frameSeq;
    const name = `${this.ports.token}-f${seq}.jpg`;
    await this.ports.frames.write(name, parsed.data);
    const ready = this.readyState();
    if (ready === undefined) {
      await this.ports.frames.remove(name).catch(() => undefined);
      return;
    }
    const evicted = ready.previousFrame;
    this.setState({
      phase: "ready",
      url: ready.url,
      frame: name,
      previousFrame: ready.frame,
      deviceWidth: parsed.metadata.deviceWidth,
      deviceHeight: parsed.metadata.deviceHeight,
    });
    if (evicted !== undefined) await this.ports.frames.remove(evicted).catch(() => undefined);
    await this.page?.ackFrame(parsed.ack).catch(() => undefined);
  }

  private async applyVisibility(page: Page): Promise<void> {
    if (this.visible && !this.screencasting) {
      this.screencasting = true;
      await page
        .startScreencast({ quality: SCREENCAST_QUALITY, maxWidth: this.width, maxHeight: this.height })
        .catch(() => {
          this.screencasting = false;
        });
    } else if (!this.visible && this.screencasting) {
      this.screencasting = false;
      await page.stopScreencast().catch(() => undefined);
    }
  }

  /**
   * Navigates to user-entered text (normalized into a URL) or queues it if still starting.
   *
   * @param {string} text - Raw address bar input.
   * @returns {Promise<void>} Resolves once the command is dispatched.
   */
  async navigate(text: string): Promise<void> {
    if (this.closed) return;
    if (this.currentState.phase !== "starting" && this.currentState.phase !== "ready") return;
    const normalized = normalizeUrl(text);
    this.pendingUrl = text;
    this.updateUrl(normalized);
    const ready = this.readyState();
    if (ready === undefined || this.page === undefined) return;
    this.pendingUrl = undefined;
    await this.page.navigate(text).catch(() => undefined);
  }

  /** Navigates one step back in the page history when available. */
  async back(): Promise<void> {
    if (!this.closed && this.page !== undefined) await this.page.back().catch(() => undefined);
  }

  /** Navigates one step forward in the page history when available. */
  async forward(): Promise<void> {
    if (!this.closed && this.page !== undefined) await this.page.forward().catch(() => undefined);
  }

  /** Reloads the current page. */
  async reload(): Promise<void> {
    if (!this.closed && this.page !== undefined) await this.page.reload().catch(() => undefined);
  }

  private acceptSize(width: number, height: number): { width: number; height: number } | undefined {
    const w = validDimension(width);
    const h = validDimension(height);
    if (w === undefined || h === undefined) return undefined;
    if (w === this.width && h === this.height) return undefined;
    this.width = w;
    this.height = h;
    return { width: w, height: h };
  }

  private async restartScreencast(page: Page): Promise<void> {
    if (this.closed || !this.visible) return;
    if (this.screencasting) {
      this.screencasting = false;
      await page.stopScreencast().catch(() => undefined);
    }
    if (!this.closed && this.visible) await this.applyVisibility(page);
  }

  /**
   * Updates Chrome's viewport size and restarts screencast at the new dimensions while visible.
   *
   * @param {number} width - Target viewport width in CSS pixels.
   * @param {number} height - Target viewport height in CSS pixels.
   * @returns {Promise<void>} Resolves once viewport and screencast updates finish.
   */
  async resize(width: number, height: number): Promise<void> {
    if (this.closed) return;
    const size = this.acceptSize(width, height);
    if (size === undefined) return;
    const ready = this.readyState();
    const page = this.page;
    if (ready === undefined || page === undefined) return;
    this.setState({ ...ready, deviceWidth: size.width, deviceHeight: size.height });
    await page.setViewport(size.width, size.height).catch(() => undefined);
    await this.restartScreencast(page);
  }

  /**
   * Stops screencast when hidden and restarts it when becoming visible again.
   *
   * @param {boolean} visible - Whether the pane is currently presented on screen.
   * @returns {Promise<void>} Resolves once the screencast state is updated.
   */
  async setVisible(visible: boolean): Promise<void> {
    if (this.closed || visible === this.visible) return;
    this.visible = visible;
    if (this.page !== undefined && this.currentState.phase === "ready") await this.applyVisibility(this.page);
  }

  /** Writes the running browser's beat, which its watchdog takes, then removes the leftover profile folders no process holds. */
  async beat(): Promise<void> {
    if (this.closed) return;
    if (this.job !== undefined) await heartbeat(this.ports.exec, this.job).catch(() => undefined);
    await sweepBrowsers(this.ports.exec).catch(() => []);
  }

  /**
   * Maps and forwards a gpui pointer or scroll wheel event to the active page.
   *
   * @param {GpuiMouseEvent} input - Tagged pointer or wheel event from the viewport.
   * @param {{ width: number; height: number }} drawn - Current drawn viewport size in logical pixels.
   * @returns {Promise<void>} Resolves once dispatched or ignored.
   */
  async mouse(input: GpuiMouseEvent, drawn: { width: number; height: number }): Promise<void> {
    if (this.closed || this.page === undefined || this.currentState.phase !== "ready") return;
    const params = mapMouse(input, {
      drawnWidth: drawn.width,
      drawnHeight: drawn.height,
      deviceWidth: this.currentState.deviceWidth,
      deviceHeight: this.currentState.deviceHeight,
    });
    if (params !== undefined) await this.page.mouse(params).catch(() => undefined);
  }

  /**
   * Maps and forwards a gpui keyboard event to the active page.
   *
   * @param {GpuiKeyAction} input - Tagged key down or up event from the viewport.
   * @returns {Promise<void>} Resolves once dispatched or ignored.
   */
  async key(input: GpuiKeyAction): Promise<void> {
    if (this.closed || this.page === undefined || this.currentState.phase !== "ready") return;
    const params = mapKey(input);
    if (params !== undefined) await this.page.key(params).catch(() => undefined);
  }

  /**
   * Idempotently removes the frames first, so none survive a close the host cuts short, then stops screencast, closes CDP, waits for an in-flight launch, kills the browser process group and clears storage.
   *
   * @returns {Promise<void>} Resolves when cleanup completes.
   */
  close(): Promise<void> {
    if (this.closePromise !== undefined) return this.closePromise;
    this.closed = true;
    this.setState({ phase: "closed", url: this.url });
    this.closePromise = this.shutdown();
    return this.closePromise;
  }

  private async shutdown(): Promise<void> {
    const page = this.page;
    const cdp = this.cdp;
    const job = this.job;
    this.page = undefined;
    this.cdp = undefined;
    this.job = undefined;
    await this.frameChain;
    await this.ports.frames.clearAll().catch(() => undefined);
    if (page !== undefined && this.screencasting) {
      this.screencasting = false;
      await Promise.race([
        page.stopScreencast().catch(() => undefined),
        this.ports.sleep(STOP_SCREENCAST_TIMEOUT_MS).catch(() => undefined),
      ]);
    }
    if (cdp !== undefined) await cdp.close().catch(() => undefined);
    const launch = await this.launching?.catch(() => undefined);
    const started = launch?.kind === "started" ? launch.job : undefined;
    await this.cleanupChain;
    const target = job ?? started;
    if (target !== undefined) await stopBrowser(this.ports.exec, target).catch(() => undefined);
    this.removeJobRecord();
  }
}
