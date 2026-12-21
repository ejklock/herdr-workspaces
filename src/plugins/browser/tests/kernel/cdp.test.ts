import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Cdp, Page, browserSocketUrl, normalizeUrl, parseFrame } from "../../src/kernel/cdp.ts";
import type { CdpEvent } from "../../src/kernel/cdp.ts";
import type { Socket } from "../../src/kernel/exec.ts";

type Sent = { id: number; method: string; params?: unknown; sessionId?: string };

/** An in-memory socket: what the client writes is kept and may be answered by `answer`; what the test pushes is what the client reads. */
function fakeSocket(answer?: (sent: Sent, push: (message: unknown) => void) => void) {
  const inbox: (string | Uint8Array)[] = [];
  const readers: { resolve: (value: string | Uint8Array) => void; reject: (error: Error) => void }[] = [];
  const sent: Sent[] = [];
  let closed = false;
  const push = (message: unknown): void => deliver(typeof message === "string" ? message : JSON.stringify(message));
  const deliver = (frame: string | Uint8Array): void => {
    const reader = readers.shift();
    if (reader === undefined) inbox.push(frame);
    else reader.resolve(frame);
  };
  const socket: Socket = {
    read: () => {
      const frame = inbox.shift();
      if (frame !== undefined) return Promise.resolve(frame);
      if (closed) return Promise.reject(new Error("closed"));
      return new Promise((resolve, reject) => readers.push({ resolve, reject }));
    },
    write: async (data) => {
      const message = JSON.parse(data) as Sent;
      sent.push(message);
      answer?.(message, push);
    },
    close: async () => end(),
  };
  const end = (): void => {
    closed = true;
    for (const reader of readers.splice(0)) reader.reject(new Error("closed"));
  };
  return { socket, sent, push, deliver, end };
}

const handlers = () => {
  const events: CdpEvent[] = [];
  const problems: string[] = [];
  return {
    events,
    problems,
    onEvent: (event: CdpEvent) => events.push(event),
    onProblem: (message: string) => problems.push(message),
  };
};

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

describe("cdp commands", () => {
  it("numbers commands upward and resolves each with its own reply, whatever order the replies arrive in", async () => {
    const fake = fakeSocket();
    const cdp = new Cdp(fake.socket, handlers());
    const a = cdp.send("A.one"),
      b = cdp.send("B.two", { x: 1 }),
      c = cdp.send("C.three", {}, "S1");
    await tick();
    assert.deepEqual(fake.sent, [
      { id: 1, method: "A.one" },
      { id: 2, method: "B.two", params: { x: 1 } },
      { id: 3, method: "C.three", params: {}, sessionId: "S1" },
    ]);
    fake.push({ id: 3, result: "third" });
    fake.push({ id: 1, result: "first" });
    fake.push({ id: 2, result: "second" });
    assert.deepEqual(await Promise.all([a, b, c]), ["first", "second", "third"]);
  });

  it("rejects a command whose reply is an error, with the reply's message", async () => {
    const fake = fakeSocket();
    const cdp = new Cdp(fake.socket, handlers());
    const failing = cdp.send("Page.navigate");
    await tick();
    fake.push({ id: 1, error: { code: -32000, message: "Cannot navigate to invalid URL" } });
    await assert.rejects(failing, /Cannot navigate to invalid URL/);
  });

  it("delivers events to the listener and replies only to their command", async () => {
    const seen = handlers();
    const fake = fakeSocket();
    const cdp = new Cdp(fake.socket, seen);
    const pending = cdp.send("Page.enable");
    await tick();
    fake.push({ method: "Page.frameNavigated", params: { frame: { id: "F" } }, sessionId: "S1" });
    fake.push({ method: "Network.idle" });
    fake.push({ id: 1, result: {} });
    await pending;
    assert.deepEqual(seen.events, [
      { method: "Page.frameNavigated", params: { frame: { id: "F" } }, sessionId: "S1" },
      { method: "Network.idle", params: undefined, sessionId: undefined },
    ]);
    assert.deepEqual(seen.problems, []);
  });

  it("rejects pending commands and ends the read loop when the socket closes, and refuses later commands", async () => {
    const fake = fakeSocket();
    const cdp = new Cdp(fake.socket, handlers());
    const pending = cdp.send("Page.reload");
    await tick();
    fake.end();
    await assert.rejects(pending, /closed/);
    await cdp.closed;
    await assert.rejects(cdp.send("Page.reload"), /closed/);
  });

  it("closes the socket on close and rejects what was pending", async () => {
    const fake = fakeSocket();
    const cdp = new Cdp(fake.socket, handlers());
    const pending = cdp.send("Page.reload");
    await tick();
    await cdp.close();
    await assert.rejects(pending, /closed/);
    await cdp.closed;
  });

  it("resolves close promptly, rejects pending commands and refuses later commands even when socket.read never settles", async () => {
    let closeCalls = 0;
    const hangingSocket: Socket = {
      read: () => new Promise(() => undefined),
      write: async () => undefined,
      close: async () => {
        closeCalls += 1;
      },
    };
    const cdp = new Cdp(hangingSocket, handlers());
    const pending = cdp.send("Page.reload");
    await tick();
    const status = await Promise.race([
      cdp.close().then(() => "closed"),
      new Promise<string>((resolve) => setTimeout(() => resolve("hung"), 100)),
    ]);
    assert.equal(status, "closed");
    assert.equal(closeCalls, 1);
    await assert.rejects(pending, /closed/);
    await assert.rejects(cdp.send("Page.reload"), /closed/);
  });

  it("parses a text frame and a binary frame, accents and emoji included", async () => {
    const seen = handlers();
    const fake = fakeSocket();
    new Cdp(fake.socket, seen);
    fake.deliver(JSON.stringify({ method: "A.text", params: { s: "ã 😀" } }));
    fake.deliver(new TextEncoder().encode(JSON.stringify({ method: "A.binary", params: { s: "ã 😀" } })));
    await tick();
    assert.deepEqual(
      seen.events.map((event) => [event.method, event.params]),
      [
        ["A.text", { s: "ã 😀" }],
        ["A.binary", { s: "ã 😀" }],
      ],
    );
  });

  it("replaces overlong UTF-8, surrogates and lead bytes from 0xF5 upward with U+FFFD in binary frames", async () => {
    const seen = handlers();
    const fake = fakeSocket();
    new Cdp(fake.socket, seen);
    const frameWithBytes = (method: string, bytes: number[]): Uint8Array => {
      const head = new TextEncoder().encode(`{"method":${JSON.stringify(method)},"params":{"s":"`);
      const tail = new TextEncoder().encode('"}}');
      return new Uint8Array([...head, ...bytes, ...tail]);
    };
    const cases: [string, number[], string][] = [
      ["A.overlong2", [0xc0, 0xaf], "\uFFFD\uFFFD"],
      ["A.overlong3", [0xe0, 0x80, 0xaf], "\uFFFD\uFFFD\uFFFD"],
      ["A.overlong4", [0xf0, 0x80, 0x80, 0xaf], "\uFFFD\uFFFD\uFFFD\uFFFD"],
      ["A.surrogateLow", [0xed, 0xa0, 0x80], "\uFFFD\uFFFD\uFFFD"],
      ["A.surrogateHigh", [0xed, 0xbf, 0xbf], "\uFFFD\uFFFD\uFFFD"],
      ["A.leadF5", [0xf5, 0x80, 0x80, 0x80], "\uFFFD\uFFFD\uFFFD\uFFFD"],
      ["A.leadF8", [0xf8, 0x80, 0x80, 0x80], "\uFFFD\uFFFD\uFFFD\uFFFD"],
      ["A.aboveMax", [0xf4, 0x90, 0x80, 0x80], "\uFFFD\uFFFD\uFFFD\uFFFD"],
      ["A.invalidThenAscii", [0xc0, 0x41, 0xe0, 0x80, 0x41, 0xf8, 0x41], "\uFFFDA\uFFFD\uFFFDA\uFFFDA"],
      [
        "A.validBoundaries",
        [
          0xc2, 0x80, 0xe0, 0xa0, 0x80, 0xed, 0x9f, 0xbf, 0xee, 0x80, 0x80, 0xf0, 0x90, 0x80, 0x80, 0xf4, 0x8f, 0xbf,
          0xbf,
        ],
        "\u0080\u0800\uD7FF\uE000\u{10000}\u{10FFFF}",
      ],
    ];
    for (const [method, bytes] of cases) fake.deliver(frameWithBytes(method, bytes));
    await tick();
    assert.deepEqual(seen.problems, []);
    assert.deepEqual(
      seen.events.map((event) => [event.method, (event.params as { s: string }).s]),
      cases.map(([method, , expected]) => [method, expected]),
    );
  });

  it("reports a malformed frame and keeps reading", async () => {
    const seen = handlers();
    const fake = fakeSocket();
    const cdp = new Cdp(fake.socket, seen);
    const pending = cdp.send("Page.reload");
    await tick();
    fake.deliver("{not json");
    fake.deliver("42");
    fake.push({ id: 99, result: {} });
    fake.push({ id: 1, result: "ok" });
    assert.equal(await pending, "ok");
    assert.equal(seen.problems.length, 3);
    assert.match(seen.problems[0] ?? "", /not json/i);
  });

  it("keeps reading and reports to onProblem when onEvent throws, without skipping cleanup on close", async () => {
    const events: CdpEvent[] = [];
    const problems: string[] = [];
    const fake = fakeSocket();
    const cdp = new Cdp(fake.socket, {
      onEvent: (event) => {
        if (event.method === "A.boom") throw new Error("event listener failed");
        events.push(event);
      },
      onProblem: (message) => problems.push(message),
    });
    const pending = cdp.send("Page.reload");
    await tick();
    fake.push({ method: "A.boom" });
    fake.push({ method: "A.after" });
    fake.push({ id: 1, result: "ok" });
    const result = await Promise.race([
      pending,
      cdp.closed.then(
        () => assert.fail("connection closed before command settled"),
        (error: unknown) => assert.fail(`read loop aborted: ${error instanceof Error ? error.message : String(error)}`),
      ),
    ]);
    assert.equal(result, "ok");
    assert.deepEqual(
      events.map((event) => event.method),
      ["A.after"],
    );
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? "", /event listener failed/);
    await cdp.close();
    await cdp.closed;
  });

  it("keeps reading when onProblem throws, including after a throwing onEvent", async () => {
    const events: CdpEvent[] = [];
    const fake = fakeSocket();
    const cdp = new Cdp(fake.socket, {
      onEvent: (event) => {
        if (event.method === "A.boom") throw new Error("bad event");
        events.push(event);
      },
      onProblem: () => {
        throw new Error("problem listener failed");
      },
    });
    const pending = cdp.send("Page.reload");
    await tick();
    fake.deliver("{not json");
    fake.push({ method: "A.boom" });
    fake.push({ method: "A.after" });
    fake.push({ id: 1, result: "ok" });
    const result = await Promise.race([
      pending,
      cdp.closed.then(
        () => assert.fail("connection closed before command settled"),
        (error: unknown) => assert.fail(`read loop aborted: ${error instanceof Error ? error.message : String(error)}`),
      ),
    ]);
    assert.equal(result, "ok");
    assert.deepEqual(
      events.map((event) => event.method),
      ["A.after"],
    );
    await cdp.close();
    await cdp.closed;
  });
});

/** A socket that answers the target commands the way a browser does, with the history a test gives it. */
function pageSocket(
  history: { currentIndex: number; entries: { id: number }[] } = {
    currentIndex: 1,
    entries: [{ id: 10 }, { id: 11 }, { id: 12 }],
  },
) {
  return fakeSocket((sent, push) => {
    const reply = (result: unknown): void => push({ id: sent.id, result });
    if (sent.method === "Target.createTarget") reply({ targetId: "T1" });
    else if (sent.method === "Target.attachToTarget") reply({ sessionId: "S1" });
    else if (sent.method === "Page.getNavigationHistory") reply(history);
    else reply({});
  });
}

describe("cdp page", () => {
  it("creates an about:blank target and attaches to it flat, then sends page commands with the session", async () => {
    const fake = pageSocket();
    const page = await Page.open(new Cdp(fake.socket, handlers()));
    assert.equal(page.sessionId, "S1");
    await page.reload();
    assert.deepEqual(fake.sent, [
      { id: 1, method: "Target.createTarget", params: { url: "about:blank" } },
      { id: 2, method: "Target.attachToTarget", params: { targetId: "T1", flatten: true } },
      { id: 3, method: "Page.reload", sessionId: "S1" },
    ]);
  });

  it("fails to open when the browser's reply holds no target or session", async () => {
    const noTarget = fakeSocket((sent, push) => push({ id: sent.id, result: {} }));
    await assert.rejects(Page.open(new Cdp(noTarget.socket, handlers())), /target/i);
  });

  it("navigates to the address the user typed, keeping known schemes, using http:// for loopback and https:// for everything else", async () => {
    const typed: [string, string][] = [
      ["example.com", "https://example.com"],
      ["https://x.y/z", "https://x.y/z"],
      ["http://x.y", "http://x.y"],
      ["about:blank", "about:blank"],
      ["data:text/html,x", "data:text/html,x"],
      ["file:///tmp/a.html", "file:///tmp/a.html"],
      ["localhost", "http://localhost"],
      ["localhost:3000", "http://localhost:3000"],
      ["localhost:3000/api?x=1", "http://localhost:3000/api?x=1"],
      ["127.0.0.1:8080", "http://127.0.0.1:8080"],
      ["[::1]:3000", "http://[::1]:3000"],
      ["https://localhost:3000", "https://localhost:3000"],
      ["localhost.example.com", "https://localhost.example.com"],
      ["  example.com/a b ", "https://example.com/a b"],
      ["javascript:alert(1)", "https://javascript:alert(1)"],
    ];
    for (const [text, url] of typed) assert.equal(normalizeUrl(text), url, text);
    const fake = pageSocket();
    const page = await Page.open(new Cdp(fake.socket, handlers()));
    await page.navigate("localhost:3000");
    assert.deepEqual(fake.sent.at(-1), {
      id: 3,
      method: "Page.navigate",
      params: { url: "http://localhost:3000" },
      sessionId: "S1",
    });
  });

  it("goes back to the history entry before the current one and forward to the one after, and does nothing at either end", async () => {
    const fake = pageSocket();
    const page = await Page.open(new Cdp(fake.socket, handlers()));
    fake.sent.length = 0;
    await page.back();
    await page.forward();
    assert.deepEqual(
      fake.sent.map((sent) => [sent.method, sent.params, sent.sessionId]),
      [
        ["Page.getNavigationHistory", undefined, "S1"],
        ["Page.navigateToHistoryEntry", { entryId: 10 }, "S1"],
        ["Page.getNavigationHistory", undefined, "S1"],
        ["Page.navigateToHistoryEntry", { entryId: 12 }, "S1"],
      ],
    );
    const first = pageSocket({ currentIndex: 0, entries: [{ id: 10 }, { id: 11 }] });
    const atStart = await Page.open(new Cdp(first.socket, handlers()));
    first.sent.length = 0;
    await atStart.back();
    assert.deepEqual(
      first.sent.map((sent) => sent.method),
      ["Page.getNavigationHistory"],
    );
    const last = pageSocket({ currentIndex: 1, entries: [{ id: 10 }, { id: 11 }] });
    const atEnd = await Page.open(new Cdp(last.socket, handlers()));
    last.sent.length = 0;
    await atEnd.forward();
    assert.deepEqual(
      last.sent.map((sent) => sent.method),
      ["Page.getNavigationHistory"],
    );
  });

  it("sets the viewport, starts the screencast as jpeg, acknowledges a frame and stops it, each with the session", async () => {
    const fake = pageSocket();
    const page = await Page.open(new Cdp(fake.socket, handlers()));
    fake.sent.length = 0;
    await page.setViewport(900, 600, 2);
    await page.startScreencast({ quality: 60, maxWidth: 1800, maxHeight: 1200 });
    await page.ackFrame(7);
    await page.stopScreencast();
    assert.deepEqual(
      fake.sent.map(({ method, params, sessionId }) => ({ method, params, sessionId })),
      [
        {
          method: "Emulation.setDeviceMetricsOverride",
          params: { width: 900, height: 600, deviceScaleFactor: 2, mobile: false },
          sessionId: "S1",
        },
        {
          method: "Page.startScreencast",
          params: { format: "jpeg", quality: 60, maxWidth: 1800, maxHeight: 1200 },
          sessionId: "S1",
        },
        { method: "Page.screencastFrameAck", params: { sessionId: 7 }, sessionId: "S1" },
        { method: "Page.stopScreencast", params: undefined, sessionId: "S1" },
      ],
    );
  });

  it("sends mouse and key input to the page with the session", async () => {
    const fake = pageSocket();
    const page = await Page.open(new Cdp(fake.socket, handlers()));
    fake.sent.length = 0;
    await page.mouse({ type: "mouseMoved", x: 1, y: 2 });
    await page.key({ type: "keyDown", key: "a" });
    assert.deepEqual(
      fake.sent.map(({ method, params, sessionId }) => ({ method, params, sessionId })),
      [
        { method: "Input.dispatchMouseEvent", params: { type: "mouseMoved", x: 1, y: 2 }, sessionId: "S1" },
        { method: "Input.dispatchKeyEvent", params: { type: "keyDown", key: "a" }, sessionId: "S1" },
      ],
    );
  });

  it("reads a screencast frame event and ignores any other", () => {
    const metadata = { deviceWidth: 1800, deviceHeight: 1200, offsetTop: 0, pageScaleFactor: 1 };
    const event: CdpEvent = {
      method: "Page.screencastFrame",
      params: { data: "QUJD", metadata, sessionId: 4 },
      sessionId: "S1",
    };
    assert.deepEqual(parseFrame(event), { data: "QUJD", ack: 4, metadata: { deviceWidth: 1800, deviceHeight: 1200 } });
    assert.equal(parseFrame({ method: "Page.loadEventFired", params: {}, sessionId: "S1" }), undefined);
    assert.equal(parseFrame({ method: "Page.screencastFrame", params: { data: 1 }, sessionId: "S1" }), undefined);
  });

  it("builds the browser socket address from the port and path the browser published", () => {
    assert.equal(browserSocketUrl(9222, "/devtools/browser/abc"), "ws://127.0.0.1:9222/devtools/browser/abc");
  });
});
