import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { BrowserController } from "../../src/pane/controller.ts";
import type { BrowserState, ControllerPorts, FramesPort, StoragePort } from "../../src/pane/controller.ts";
import type { ExecResult } from "@herdr-ade/kernel";
import type { Socket } from "../../src/kernel/exec.ts";
import { jobKeyFor } from "../../src/pane/claims.ts";
import { serializeJob } from "../../src/kernel/process.ts";

type SentCdp = { id: number; method: string; params?: Record<string, unknown>; sessionId?: string };

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10));

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function fakeStorage(): StoragePort & { value: string | undefined; writtenKeys: string[] } {
  const records = new Map<string, string>();
  const store = {
    writtenKeys: [] as string[],
    get value(): string | undefined {
      return records.get(jobKeyFor("tok"));
    },
    set: (key: string, value: string) => {
      store.writtenKeys.push(key);
      records.set(key, value);
    },
    remove: (key: string) => {
      records.delete(key);
    },
  };
  return store;
}

type SocketOptions = {
  hangStopScreencast?: boolean;
  hangPageOpen?: boolean;
  history?: { currentIndex: number; entries: { id: number }[] };
};

class FakeFramesPort implements FramesPort {
  readonly written: [string, string][] = [];
  readonly removed: string[] = [];
  readonly files = new Map<string, string>();
  cleared = 0;
  onWrite: ((name: string, base64: string) => Promise<void>) | undefined;

  async write(name: string, base64: string): Promise<void> {
    this.written.push([name, base64]);
    if (this.onWrite !== undefined) await this.onWrite(name, base64);
    this.files.set(name, base64);
  }

  async remove(name: string): Promise<void> {
    this.removed.push(name);
    this.files.delete(name);
  }

  async clearAll(): Promise<void> {
    this.cleared += 1;
    this.files.clear();
  }
}

function replyForCommand(message: SentCdp, options: SocketOptions): unknown | undefined {
  if (message.method === "Page.stopScreencast" && options.hangStopScreencast === true) return undefined;
  if (message.method === "Target.createTarget") return options.hangPageOpen === true ? undefined : { targetId: "T1" };
  if (message.method === "Target.attachToTarget") return { sessionId: "S1" };
  if (message.method === "Page.getNavigationHistory") {
    return options.history ?? { currentIndex: 1, entries: [{ id: 10 }, { id: 11 }, { id: 12 }] };
  }
  return {};
}

class FakeSocketChannel implements Socket {
  readonly sent: SentCdp[] = [];
  private readonly inbox: string[] = [];
  private readonly readers: { resolve: (frame: string) => void; reject: (error: Error) => void }[] = [];
  private readonly options: SocketOptions;
  private closed = false;
  closeCalls = 0;

  constructor(options: SocketOptions = {}) {
    this.options = options;
  }

  push(message: unknown): void {
    const raw = JSON.stringify(message);
    const reader = this.readers.shift();
    if (reader === undefined) this.inbox.push(raw);
    else reader.resolve(raw);
  }

  end(): void {
    this.closed = true;
    for (const reader of this.readers.splice(0)) reader.reject(new Error("closed"));
  }

  read(): Promise<string> {
    const next = this.inbox.shift();
    if (next !== undefined) return Promise.resolve(next);
    if (this.closed) return Promise.reject(new Error("closed"));
    return new Promise((resolve, reject) => this.readers.push({ resolve, reject }));
  }

  async write(data: string): Promise<void> {
    const message = JSON.parse(data) as SentCdp;
    this.sent.push(message);
    const result = replyForCommand(message, this.options);
    if (result !== undefined) this.push({ id: message.id, result });
  }

  async close(): Promise<void> {
    this.closeCalls += 1;
    this.end();
  }
}

function fakeSocket(options: SocketOptions = {}) {
  const channel = new FakeSocketChannel(options);
  return {
    socket: channel as Socket,
    sent: channel.sent,
    push: (message: unknown) => channel.push(message),
    end: () => channel.end(),
    getCloseCalls: () => channel.closeCalls,
  };
}

type HarnessOptions = {
  browserPath?: string | undefined;
  swept?: string[];
  platform?: "linux" | "darwin";
  hangStart?: ReturnType<typeof makeDeferred<ExecResult>>;
  hangConnect?: ReturnType<typeof makeDeferred<Socket>>;
  hangStop?: ReturnType<typeof makeDeferred<ExecResult>>;
  hangStopScreencast?: boolean;
  hangPageOpen?: boolean;
  history?: { currentIndex: number; entries: { id: number }[] };
  width?: number;
  height?: number;
  url?: string;
  visible?: boolean;
};

function socketOptionsFrom(opts: HarnessOptions): SocketOptions {
  return {
    ...(opts.hangStopScreencast !== undefined ? { hangStopScreencast: opts.hangStopScreencast } : {}),
    ...(opts.hangPageOpen !== undefined ? { hangPageOpen: opts.hangPageOpen } : {}),
    ...(opts.history !== undefined ? { history: opts.history } : {}),
  };
}

function handleLifecycleScript(
  script: string,
  opts: HarnessOptions,
  execCalls: string[],
): Promise<ExecResult> | undefined {
  // The start script carries the stop helpers for the watchdog it starts, so it is told apart first.
  if (script.includes("mktemp -d")) return undefined;
  if (script.includes("-name 'herdr-browser-*'")) {
    execCalls.push("sweep");
    const out = opts.swept === undefined ? "" : opts.swept.join("\n");
    return Promise.resolve({ code: 0, stdout: out, stderr: "" });
  }
  if (script.includes("kill_profile")) {
    const [firstLine = ""] = script.split("\n");
    execCalls.push(`stop:${firstLine}`);
    return opts.hangStop === undefined ? Promise.resolve({ code: 0, stdout: "", stderr: "" }) : opts.hangStop.promise;
  }
  return undefined;
}

function handleLaunchScript(
  script: string,
  opts: HarnessOptions,
  execCalls: string[],
  files: Map<string, string>,
  activeProfile: string,
): Promise<ExecResult> | undefined {
  if (script.includes("google-chrome-stable") || script.includes("/Applications")) {
    execCalls.push("find");
    if (opts.browserPath === undefined) return Promise.resolve({ code: 1, stdout: "", stderr: "" });
    return Promise.resolve({ code: 0, stdout: `${opts.browserPath}\n`, stderr: "" });
  }
  if (script.includes("mktemp -d")) {
    execCalls.push("start");
    files.set(`${activeProfile}/DevToolsActivePort`, "41234\n/devtools/browser/abc\n");
    if (opts.hangStart !== undefined) return opts.hangStart.promise;
    return Promise.resolve({ code: 0, stdout: `4242\n${activeProfile}\ngroup\n`, stderr: "" });
  }
  return undefined;
}

async function runFakeExec(
  script: string,
  opts: HarnessOptions,
  execCalls: string[],
  files: Map<string, string>,
  activeProfile: string,
): Promise<ExecResult> {
  const lifecycle = handleLifecycleScript(script, opts, execCalls);
  if (lifecycle !== undefined) return lifecycle;
  const launch = handleLaunchScript(script, opts, execCalls, files, activeProfile);
  if (launch !== undefined) return launch;
  if (script.includes("printf '%s %s\\n'")) execCalls.push("heartbeat");
  return { code: 0, stdout: "", stderr: "" };
}

function setupHarness(opts: HarnessOptions = {}) {
  const execCalls: string[] = [];
  const files = new Map<string, string>();
  const socket = fakeSocket(socketOptionsFrom(opts));
  const storage = fakeStorage();
  const frames = new FakeFramesPort();
  const states: BrowserState[] = [];
  const connectedUrls: string[] = [];
  const activeProfile = "/tmp/herdr-browser-NEW123";

  const ports: ControllerPorts = {
    exec: (_cmd, args = []) => runFakeExec(args[1] ?? "", opts, execCalls, files, activeProfile),
    readFile: async (path) => files.get(path),
    sleep: async (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 20))),
    connect: async (url) => {
      connectedUrls.push(url);
      return opts.hangConnect !== undefined ? opts.hangConnect.promise : socket.socket;
    },
    platform: opts.platform ?? "linux",
    token: "tok",
    storage,
    frames,
    onState: (state) => states.push(state),
    width: opts.width,
    height: opts.height,
    url: opts.url,
    visible: opts.visible,
  };

  const controller = new BrowserController(ports);
  return { controller, execCalls, files, socket, storage, frames, states, connectedUrls, activeProfile };
}

function pushScreencastFrame(socket: ReturnType<typeof fakeSocket>, ack: number, data: string): void {
  socket.push({
    method: "Page.screencastFrame",
    sessionId: "S1",
    params: { data, sessionId: ack, metadata: { deviceWidth: 800, deviceHeight: 600 } },
  });
}

describe("BrowserController startup and missing browser", () => {
  it("enters missing phase with platform install advice and starts nothing when Chrome is absent", async () => {
    const linux = setupHarness({ browserPath: undefined, platform: "linux" });
    await linux.controller.settled;
    assert.deepEqual(linux.controller.state, {
      phase: "missing",
      url: "",
      message: "No browser found. Install Google Chrome or Chromium.",
    });
    assert.deepEqual(linux.execCalls, ["sweep", "find"]);
    assert.equal(linux.connectedUrls.length, 0);

    const mac = setupHarness({ browserPath: undefined, platform: "darwin" });
    await mac.controller.settled;
    assert.deepEqual(mac.controller.state, {
      phase: "missing",
      url: "",
      message: "No browser found. Install Google Chrome.",
    });
  });

  it("sweeps leftover profiles, reads no prior job, persists the new job under its own key, opens CDP page, sets viewport and starts screencast", async () => {
    const h = setupHarness({
      browserPath: "/usr/bin/google-chrome",
      swept: ["/tmp/herdr-browser-STALE1"],
      width: 900,
      height: 600,
      url: "localhost:3000",
    });
    await h.controller.settled;

    assert.deepEqual(h.execCalls.slice(0, 3), ["sweep", "find", "start"]);
    assert.equal(h.storage.value, serializeJob({ pid: 4242, profile: h.activeProfile, grouped: true }));
    assert.deepEqual(h.storage.writtenKeys, [jobKeyFor("tok")]);
    assert.deepEqual(h.connectedUrls, ["ws://127.0.0.1:41234/devtools/browser/abc"]);

    const methods = h.socket.sent.map((m) => m.method);
    assert.deepEqual(methods, [
      "Target.createTarget",
      "Target.attachToTarget",
      "Page.enable",
      "Emulation.setDeviceMetricsOverride",
      "Page.startScreencast",
      "Page.navigate",
    ]);
    assert.deepEqual(h.socket.sent[3]?.params, { width: 900, height: 600, deviceScaleFactor: 1, mobile: false });
    assert.deepEqual(h.socket.sent[4]?.params, { format: "jpeg", quality: 60, maxWidth: 900, maxHeight: 600 });
    assert.deepEqual(h.socket.sent[5]?.params, { url: "http://localhost:3000" });
    assert.equal(h.controller.state.phase, "ready");
    assert.equal(h.controller.state.url, "http://localhost:3000");

    await h.controller.beat();
    assert.equal(h.execCalls.at(-2), "heartbeat");
    assert.equal(h.execCalls.at(-1), "sweep");
  });
});

describe("BrowserController orphan sweep", () => {
  it("sweeps at boot and again on every beat", async () => {
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome" });
    await h.controller.settled;
    const sweeps = (): number => h.execCalls.filter((call) => call === "sweep").length;
    assert.equal(sweeps(), 1);
    await h.controller.beat();
    assert.equal(sweeps(), 2);
    await h.controller.beat();
    assert.equal(sweeps(), 3);
  });
});

describe("BrowserController screencast frames", () => {
  it("acknowledges frames, writes f<seq>.jpg, shifts previousFrame to frame, and removes only frames older than previousFrame", async () => {
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome", width: 800, height: 600 });
    await h.controller.settled;
    h.socket.sent.length = 0;

    const sendFrame = (ack: number, data: string) => {
      h.socket.push({
        method: "Page.screencastFrame",
        sessionId: "S1",
        params: { data, sessionId: ack, metadata: { deviceWidth: 800, deviceHeight: 600 } },
      });
    };

    sendFrame(101, "AQID");
    await tick();
    assert.deepEqual(h.frames.written, [["tok-f1.jpg", "AQID"]]);
    assert.deepEqual(h.frames.removed, []);
    assert.equal(h.controller.state.phase, "ready");
    if (h.controller.state.phase === "ready") {
      assert.equal(h.controller.state.frame, "tok-f1.jpg");
      assert.equal(h.controller.state.previousFrame, undefined);
    }
    assert.deepEqual(h.socket.sent.at(-1), {
      id: h.socket.sent.at(-1)?.id,
      method: "Page.screencastFrameAck",
      params: { sessionId: 101 },
      sessionId: "S1",
    });

    sendFrame(102, "BAUG");
    await tick();
    assert.deepEqual(h.frames.removed, []);
    if (h.controller.state.phase === "ready") {
      assert.equal(h.controller.state.frame, "tok-f2.jpg");
      assert.equal(h.controller.state.previousFrame, "tok-f1.jpg");
    }

    sendFrame(103, "BwgJ");
    await tick();
    assert.deepEqual(h.frames.removed, ["tok-f1.jpg"]);
    if (h.controller.state.phase === "ready") {
      assert.equal(h.controller.state.frame, "tok-f3.jpg");
      assert.equal(h.controller.state.previousFrame, "tok-f2.jpg");
    }
    assert.deepEqual([...h.frames.files.keys()].sort(), ["tok-f2.jpg", "tok-f3.jpg"]);
  });

  it("preserves frame and previousFrame when a single write fails and evicts only older frames on the next success", async () => {
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome", width: 800, height: 600 });
    await h.controller.settled;

    pushScreencastFrame(h.socket, 1, "AQID");
    await tick();

    h.frames.onWrite = async () => {
      h.frames.onWrite = undefined;
      throw new Error("disk full");
    };
    pushScreencastFrame(h.socket, 2, "RkFJTA==");
    await tick();
    assert.equal(h.controller.state.phase, "ready");
    if (h.controller.state.phase === "ready") {
      assert.equal(h.controller.state.frame, "tok-f1.jpg");
      assert.equal(h.controller.state.previousFrame, undefined);
    }
    assert.deepEqual([...h.frames.files.keys()], ["tok-f1.jpg"]);

    pushScreencastFrame(h.socket, 3, "BAUG");
    await tick();
    if (h.controller.state.phase === "ready") {
      assert.equal(h.controller.state.frame, "tok-f3.jpg");
      assert.equal(h.controller.state.previousFrame, "tok-f1.jpg");
    }
    assert.deepEqual(h.frames.removed, []);
    assert.deepEqual([...h.frames.files.keys()].sort(), ["tok-f1.jpg", "tok-f3.jpg"]);

    pushScreencastFrame(h.socket, 4, "BwgJ");
    await tick();
    if (h.controller.state.phase === "ready") {
      assert.equal(h.controller.state.frame, "tok-f4.jpg");
      assert.equal(h.controller.state.previousFrame, "tok-f3.jpg");
    }
    assert.deepEqual(h.frames.removed, ["tok-f1.jpg"]);
    assert.deepEqual([...h.frames.files.keys()].sort(), ["tok-f3.jpg", "tok-f4.jpg"]);
  });
});

describe("BrowserController navigation", () => {
  it("drives Page navigate, back, forward and reload and updates url only for top-level frame events", async () => {
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome" });
    await h.controller.settled;
    h.socket.sent.length = 0;

    await h.controller.navigate("example.com");
    await h.controller.back();
    await h.controller.forward();
    await h.controller.reload();

    assert.deepEqual(
      h.socket.sent.map((m) => [m.method, m.params]),
      [
        ["Page.navigate", { url: "https://example.com" }],
        ["Page.getNavigationHistory", undefined],
        ["Page.navigateToHistoryEntry", { entryId: 10 }],
        ["Page.getNavigationHistory", undefined],
        ["Page.navigateToHistoryEntry", { entryId: 12 }],
        ["Page.reload", undefined],
      ],
    );

    h.socket.push({
      method: "Page.frameNavigated",
      sessionId: "S1",
      params: { frame: { id: "MAIN", url: "https://example.com/landing" } },
    });
    await tick();
    assert.equal(h.controller.state.url, "https://example.com/landing");

    // Subframe navigation with parentId must not overwrite the main page URL.
    h.socket.push({
      method: "Page.frameNavigated",
      sessionId: "S1",
      params: { frame: { id: "SUB", parentId: "MAIN", url: "https://ads.example.com/frame" } },
    });
    await tick();
    assert.equal(h.controller.state.url, "https://example.com/landing");

    h.socket.push({
      method: "Page.navigatedWithinDocument",
      sessionId: "S1",
      params: { frameId: "MAIN", url: "https://example.com/landing#section" },
    });
    await tick();
    assert.equal(h.controller.state.url, "https://example.com/landing#section");
  });

  it("ignores Page.navigatedWithinDocument events for subframes when mainFrameId is known", async () => {
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome" });
    await h.controller.settled;

    h.socket.push({
      method: "Page.frameNavigated",
      sessionId: "S1",
      params: { frame: { id: "MAIN", url: "https://example.com/page" } },
    });
    await tick();
    assert.equal(h.controller.state.url, "https://example.com/page");

    h.socket.push({
      method: "Page.navigatedWithinDocument",
      sessionId: "S1",
      params: { frameId: "SUB", url: "https://sub.example.com/widget#frag" },
    });
    await tick();
    assert.equal(h.controller.state.url, "https://example.com/page");

    h.socket.push({
      method: "Page.navigatedWithinDocument",
      sessionId: "S1",
      params: { frameId: "MAIN", url: "https://example.com/page#anchor" },
    });
    await tick();
    assert.equal(h.controller.state.url, "https://example.com/page#anchor");
  });

  it("navigates to queued URL once the page opens when navigate() is called while starting", async () => {
    const hangStart = makeDeferred<ExecResult>();
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome", hangStart });
    await tick();
    const startingState = h.controller.state;
    assert.equal(startingState.phase, "starting");

    await h.controller.navigate("example.org");
    assert.equal(h.controller.state.url, "https://example.org");

    hangStart.resolve({ code: 0, stdout: `4242\n${h.activeProfile}\ngroup\n`, stderr: "" });
    await h.controller.settled;

    const readyState = h.controller.state;
    assert.equal(readyState.phase, "ready");
    assert.equal(readyState.url, "https://example.org");
    assert.equal(
      h.socket.sent.some((m) => m.method === "Page.navigate" && m.params?.["url"] === "https://example.org"),
      true,
    );
  });
});

describe("BrowserController viewport, visibility and input", () => {
  it("updates viewport and restarts screencast on resize when visible, ignoring <= 0 or unchanged sizes", async () => {
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome", width: 800, height: 600 });
    await h.controller.settled;
    h.socket.sent.splice(0);

    await h.controller.resize(0, 600);
    await h.controller.resize(800, -10);
    await h.controller.resize(800, 600);
    assert.equal(h.socket.sent.length, 0);

    await h.controller.resize(1024, 768);
    assert.deepEqual(
      h.socket.sent.map((m) => [m.method, m.params]),
      [
        ["Emulation.setDeviceMetricsOverride", { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false }],
        ["Page.stopScreencast", undefined],
        ["Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: 1024, maxHeight: 768 }],
      ],
    );
  });

  it("stops screencast when hidden and restarts when visible again, using latest size without double-toggling", async () => {
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome", width: 800, height: 600 });
    await h.controller.settled;
    h.socket.sent.splice(0);

    await h.controller.setVisible(true);
    assert.equal(h.socket.sent.length, 0);

    await h.controller.setVisible(false);
    await h.controller.setVisible(false);
    assert.deepEqual(
      h.socket.sent.map((m) => m.method),
      ["Page.stopScreencast"],
    );

    h.socket.sent.splice(0);
    await h.controller.resize(640, 480);
    assert.deepEqual(
      h.socket.sent.map((m) => m.method),
      ["Emulation.setDeviceMetricsOverride"],
    );

    h.socket.sent.splice(0);
    await h.controller.setVisible(true);
    assert.deepEqual(
      h.socket.sent.map((m) => [m.method, m.params]),
      [["Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: 640, maxHeight: 480 }]],
    );
  });

  it("forwards mouse and key events through input-map when ready", async () => {
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome", width: 1000, height: 500 });
    await h.controller.settled;
    h.socket.sent.length = 0;

    await h.controller.mouse(
      { kind: "press", event: { button: "left", click_count: 1, local_position: { x: 250, y: 125 } } },
      { width: 500, height: 250 },
    );
    await h.controller.key({ kind: "down", event: { key: "enter" } });
    assert.deepEqual(
      h.socket.sent.map((m) => [m.method, m.params]),
      [
        [
          "Input.dispatchMouseEvent",
          { type: "mousePressed", x: 500, y: 250, button: "left", clickCount: 1, modifiers: 0 },
        ],
        [
          "Input.dispatchKeyEvent",
          { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r", modifiers: 0 },
        ],
      ],
    );
  });
});

describe("BrowserController close lifecycle", () => {
  it("stops screencast without hanging, closes CDP, stops browser, clears storage and frame files, and is idempotent", async () => {
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome", hangStopScreencast: true });
    await h.controller.settled;
    h.socket.push({
      method: "Page.screencastFrame",
      sessionId: "S1",
      params: { data: "AQID", sessionId: 1, metadata: { deviceWidth: 1280, deviceHeight: 800 } },
    });
    await tick();
    assert.equal(h.frames.files.size, 1);

    h.execCalls.length = 0;
    h.socket.sent.length = 0;

    await h.controller.close();
    await h.controller.close();

    assert.equal(h.controller.state.phase, "closed");
    assert.deepEqual(
      h.socket.sent.map((m) => m.method),
      ["Page.stopScreencast"],
    );
    assert.equal(h.socket.getCloseCalls(), 1);
    assert.equal(h.execCalls.filter((call) => call.startsWith("stop:")).length, 1);
    assert.equal(h.storage.value, undefined);
    assert.equal(h.frames.cleared, 1);
    assert.equal(h.frames.files.size, 0);
  });

  it("clears the frame files before it stops the screencast, closes CDP or stops the browser", async () => {
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome" });
    await h.controller.settled;
    pushScreencastFrame(h.socket, 1, "AQID");
    await tick();
    assert.equal(h.frames.files.size, 1);
    h.execCalls.length = 0;
    h.socket.sent.length = 0;

    const seenAtFirstClear: { sent: string[]; stops: number; closed: number }[] = [];
    const clearAll = h.frames.clearAll.bind(h.frames);
    h.frames.clearAll = async () => {
      seenAtFirstClear.push({
        sent: h.socket.sent.map((m) => m.method),
        stops: h.execCalls.filter((call) => call.startsWith("stop:")).length,
        closed: h.socket.getCloseCalls(),
      });
      await clearAll();
    };

    await h.controller.close();

    assert.deepEqual(seenAtFirstClear[0], { sent: [], stops: 0, closed: 0 });
    assert.equal(h.frames.files.size, 0);
  });

  it("leaves no frame files even while the browser stop never returns", async () => {
    const hangStop = makeDeferred<ExecResult>();
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome", hangStop });
    await h.controller.settled;
    pushScreencastFrame(h.socket, 1, "AQID");
    await tick();
    assert.equal(h.frames.files.size, 1);

    const closing = h.controller.close();
    await tick();
    await tick();
    assert.equal(
      h.execCalls.some((call) => call.startsWith("stop:")),
      true,
    );
    assert.equal(h.frames.files.size, 0);

    hangStop.resolve({ code: 0, stdout: "", stderr: "" });
    await closing;
  });

  it("returns from close() only after the pending start resolved and its new job was stopped", async () => {
    const hangStart = makeDeferred<ExecResult>();
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome", hangStart });
    await tick();

    let closeSettled = false;
    const closing = h.controller.close().then(() => {
      closeSettled = true;
    });
    await tick();
    assert.equal(closeSettled, false);
    assert.equal(h.controller.state.phase, "closed");

    hangStart.resolve({ code: 0, stdout: `7777\n${h.activeProfile}\ngroup\n`, stderr: "" });
    await closing;

    assert.equal(h.execCalls.filter((call) => call.startsWith("stop:") && call.includes("NEW123")).length, 1);
    assert.equal(h.connectedUrls.length, 0);
    assert.equal(h.storage.value, undefined);
  });

  it("writes the job record only under its own token key", async () => {
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome" });
    await h.controller.settled;
    await h.controller.close();
    assert.deepEqual([...new Set(h.storage.writtenKeys)], [jobKeyFor("tok")]);
  });

  it("returns from close() with nothing left and stops no unknown job when the pending start rejects", async () => {
    const hangStart = makeDeferred<ExecResult>();
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome", hangStart });
    await tick();
    const closing = h.controller.close();
    hangStart.reject(new Error("exec failed"));
    await closing;
    assert.equal(h.execCalls.filter((call) => call.startsWith("stop:")).length, 0);
    assert.equal(h.storage.value, undefined);
    assert.equal(h.frames.files.size, 0);
    assert.equal(h.connectedUrls.length, 0);
  });

  it("enters error phase when browser fails to start", async () => {
    const failStart = makeDeferred<ExecResult>();
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome", hangStart: failStart });
    failStart.resolve({ code: 1, stdout: "", stderr: "sandbox failed" });
    await h.controller.settled;
    assert.deepEqual(h.controller.state, { phase: "error", url: "", message: "sandbox failed" });
  });

  it("transitions to error and cleans up when the browser socket closes unexpectedly", async () => {
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome" });
    await h.controller.settled;
    h.execCalls.length = 0;

    h.socket.end();
    await tick();

    assert.deepEqual(h.controller.state, { phase: "error", url: "", message: "Browser connection closed" });
    assert.equal(
      h.execCalls.some((call) => call.startsWith("stop:")),
      true,
    );
    assert.equal(h.storage.value, undefined);
  });

  it("leaves zero frame files after close() settles while a frame write is pending", async () => {
    const hangWrite = makeDeferred<void>();
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome" });
    await h.controller.settled;

    h.frames.onWrite = () => hangWrite.promise;
    pushScreencastFrame(h.socket, 1, "AQID");
    await tick();
    assert.deepEqual(h.frames.written, [["tok-f1.jpg", "AQID"]]);

    let closeSettled = false;
    const closing = h.controller.close().then(() => {
      closeSettled = true;
    });
    await tick();
    assert.equal(closeSettled, false);

    hangWrite.resolve(undefined);
    await closing;

    assert.equal(closeSettled, true);
    assert.equal(h.controller.state.phase, "closed");
    assert.equal(h.frames.files.size, 0);
  });

  it("stops the started browser and removes storage when close() is called while connect() is pending", async () => {
    const hangConnect = makeDeferred<Socket>();
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome", hangConnect });
    await tick();
    assert.equal(h.connectedUrls.length, 1);
    assert.notEqual(h.storage.value, undefined);

    await h.controller.close();
    assert.equal(h.controller.state.phase, "closed");
    assert.equal(
      h.execCalls.some((call) => call.startsWith("stop:")),
      true,
    );
    assert.equal(h.storage.value, undefined);

    hangConnect.resolve(h.socket.socket);
    await h.controller.settled;
    assert.equal(h.socket.getCloseCalls(), 1);
    assert.equal(h.controller.state.phase, "closed");
  });

  it("stops the started browser and removes storage when close() is called while Page.open() is pending", async () => {
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome", hangPageOpen: true });
    await tick();
    assert.equal(
      h.socket.sent.some((m) => m.method === "Target.createTarget"),
      true,
    );
    assert.notEqual(h.storage.value, undefined);

    await h.controller.close();
    await h.controller.settled;

    assert.equal(h.controller.state.phase, "closed");
    assert.equal(h.socket.getCloseCalls(), 1);
    assert.equal(
      h.execCalls.some((call) => call.startsWith("stop:")),
      true,
    );
    assert.equal(h.storage.value, undefined);
  });

  it("awaits in-flight stopBrowser cleanup when close() follows an unexpected socket close", async () => {
    const hangStop = makeDeferred<ExecResult>();
    const h = setupHarness({ browserPath: "/usr/bin/google-chrome", hangStop });
    await h.controller.settled;
    h.execCalls.length = 0;

    h.socket.end();
    await tick();
    assert.equal(h.controller.state.phase, "error");
    assert.equal(
      h.execCalls.some((call) => call.startsWith("stop:")),
      true,
    );

    let closeSettled = false;
    const closing = h.controller.close().then(() => {
      closeSettled = true;
    });
    await tick();
    assert.equal(closeSettled, false);

    hangStop.resolve({ code: 0, stdout: "", stderr: "" });
    await closing;

    assert.equal(closeSettled, true);
    assert.equal(h.storage.value, undefined);
    assert.equal(h.frames.files.size, 0);
  });
});
