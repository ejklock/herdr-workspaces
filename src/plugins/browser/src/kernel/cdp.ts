import type { Socket } from "./exec.ts";

/** A message the browser sent that answers no command: its method, parameters and, for a page, the session it belongs to. */
export type CdpEvent = { method: string; params: unknown; sessionId: string | undefined };

/** Where a session reports what is not the answer to a command: events, and messages it could not make sense of. */
export type Handlers = { onEvent: (event: CdpEvent) => void; onProblem: (message: string) => void };

/** What a screencast frame says about the page it shows: the page's size in CSS pixels. */
export type FrameMetadata = { deviceWidth: number; deviceHeight: number };

/** One screencast frame: the JPEG as base64, the number to acknowledge it with, and the page's size. */
export type Frame = { data: string; ack: number; metadata: FrameMetadata };

/** How the screencast looks: JPEG quality (0 to 100) and the largest frame to send, in pixels. */
export type ScreencastOptions = { quality: number; maxWidth: number; maxHeight: number };

const CLOSED = "the connection to the browser closed";

type Pending = { resolve: (result: unknown) => void; reject: (error: Error) => void };

/** The object behind a value, or undefined when it is not one. */
const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

/** Lowest valid code point per UTF-8 sequence length, used to reject overlong encodings per RFC 3629. */
const MIN_CODE_POINT = [0, 0, 0x80, 0x800, 0x10000] as const;

/** How many bytes a UTF-8 sequence starting with this byte has; 0 for a byte that cannot start one per RFC 3629. */
function sequenceLength(first: number): number {
  if (first < 0x80) return 1;
  if (first >= 0xc2 && first <= 0xdf) return 2;
  if (first >= 0xe0 && first <= 0xef) return 3;
  if (first >= 0xf0 && first <= 0xf4) return 4;
  return 0;
}

/** The code point of the sequence of `length` bytes at `at`, or undefined when its continuation bytes, minimum length, surrogate range or upper bound fail RFC 3629. */
function codePointAt(bytes: Uint8Array, at: number, length: number): number | undefined {
  const first = bytes[at] ?? 0;
  let point = length === 1 ? first : first & (0xff >> (length + 1));
  for (let offset = 1; offset < length; offset++) {
    const next = bytes[at + offset] ?? 0;
    if ((next & 0xc0) !== 0x80) return undefined;
    point = (point << 6) | (next & 0x3f);
  }
  if (point < (MIN_CODE_POINT[length] ?? 0) || point > 0x10ffff) return undefined;
  if (point >= 0xd800 && point <= 0xdfff) return undefined;
  return point;
}

/** The text of UTF-8 bytes; a byte sequence that is not valid UTF-8 becomes U+FFFD. */
function decodeUtf8(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length;) {
    const length = sequenceLength(bytes[at] ?? 0);
    const point = length === 0 || at + length > bytes.length ? undefined : codePointAt(bytes, at, length);
    text += point === undefined ? "�" : String.fromCodePoint(point);
    at += point === undefined ? 1 : length;
  }
  return text;
}

/**
 * A Chrome DevTools Protocol connection over a socket: commands get increasing numbers and resolve with the reply that
 * carries their number, whatever order replies arrive in; every other message is an event for the handler. A read loop
 * runs until the socket closes, which rejects every command still waiting.
 */
export class Cdp {
  /** Resolves once the read loop ended: the socket closed, by either side. */
  readonly closed: Promise<void>;
  private readonly socket: Socket;
  private readonly handlers: Handlers;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private ended = false;

  /**
   * @param {Socket} socket - An open WebSocket to the browser.
   * @param {Handlers} handlers - Receives the events and the messages that could not be read.
   */
  constructor(socket: Socket, handlers: Handlers) {
    this.socket = socket;
    this.handlers = handlers;
    this.closed = this.loop();
  }

  /** Marks the connection closed and rejects every pending command; idempotent across `close()` and `loop()`. */
  private finish(): void {
    this.ended = true;
    for (const waiting of this.pending.values()) waiting.reject(new Error(CLOSED));
    this.pending.clear();
  }

  /** Reports a protocol or listener error without letting a throwing `onProblem` handler break the read loop. */
  private reportProblem(message: string): void {
    try {
      this.handlers.onProblem(message);
    } catch {
      // Caller's problem listener threw; keep reading so pending commands still settle.
    }
  }

  /** Reads messages until the read fails or `close()` ends the connection, then rejects what still waits. */
  private async loop(): Promise<void> {
    try {
      for (;;) {
        let frame: string | Uint8Array;
        try {
          frame = await this.socket.read();
        } catch {
          break;
        }
        if (this.ended) break;
        this.receive(typeof frame === "string" ? frame : decodeUtf8(frame));
      }
    } finally {
      this.finish();
    }
  }

  /** Hands a message to the command it answers or to the event handler; listener exceptions are isolated and never break the loop. */
  private receive(text: string): void {
    let message: Record<string, unknown> | undefined;
    try {
      message = asRecord(JSON.parse(text));
    } catch {
      this.reportProblem(`the browser sent a message that is not JSON: ${text.slice(0, 200)}`);
      return;
    }
    if (message === undefined)
      return this.reportProblem(`the browser sent a message that is not an object: ${text.slice(0, 200)}`);
    const { id, method } = message;
    if (typeof id === "number") return this.answer(id, message);
    if (typeof method !== "string")
      return this.reportProblem(
        `the browser sent a message that is neither a reply nor an event: ${text.slice(0, 200)}`,
      );
    const sessionId = typeof message["sessionId"] === "string" ? message["sessionId"] : undefined;
    try {
      this.handlers.onEvent({ method, params: message["params"], sessionId });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.reportProblem(`the browser event handler threw: ${reason}`);
    }
  }

  private answer(id: number, message: Record<string, unknown>): void {
    const waiting = this.pending.get(id);
    if (waiting === undefined) return this.reportProblem(`the browser answered command ${id}, which nothing waits for`);
    this.pending.delete(id);
    const error = asRecord(message["error"]);
    if (error === undefined) return waiting.resolve(message["result"]);
    const reason = error["message"];
    waiting.reject(new Error(typeof reason === "string" ? reason : "the browser reported an error"));
  }

  /**
   * Sends a command and waits for its reply.
   *
   * @param {string} method - The protocol method, such as `Page.navigate`.
   * @param {object} params - The method's parameters; left out when it takes none.
   * @param {string} sessionId - The page session the command is for; left out for the browser itself.
   * @returns {Promise<unknown>} The reply's `result`.
   * @throws {Error} With the reply's message when the browser answers with an error, and when the connection is closed or closes before the reply.
   */
  send(method: string, params?: object, sessionId?: string): Promise<unknown> {
    if (this.ended) return Promise.reject(new Error(CLOSED));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.socket.write(JSON.stringify({ id, method, params, sessionId })).catch((error: unknown) => {
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      });
    });
  }

  /** Closes the socket and rejects any pending commands without blocking if `socket.read()` never settles. */
  async close(): Promise<void> {
    this.finish();
    await this.socket.close();
  }
}

/** The text of a field of a reply when it is a string. */
const stringField = (value: unknown, name: string): string | undefined => {
  const field = asRecord(value)?.[name];
  return typeof field === "string" ? field : undefined;
};

/** Loopback hosts without a scheme default to plain HTTP so local dev servers load. */
const LOCAL_HOST = /^(?:localhost|127\.0\.0\.1|\[::1\])(?=$|[:/?#])/i;

/**
 * The address to load for what a user typed. An address of the scheme `about:`, `data:`, `file:`, `http:` or `https:`
 * passes through; loopback hosts (`localhost`, `127.0.0.1`, `[::1]`) without a scheme get `http://` in front; anything
 * else gets `https://` in front. A text that is not an address is not searched for.
 *
 * @param {string} text - What the user typed in the address bar.
 * @returns {string} The URL to navigate to.
 */
export function normalizeUrl(text: string): string {
  const typed = text.trim();
  if (typed === "") return "about:blank";
  if (/^(?:about|data|file|https?):/i.test(typed)) return typed;
  return LOCAL_HOST.test(typed) ? `http://${typed}` : `https://${typed}`;
}

/**
 * The address of the browser-level socket a browser published.
 *
 * @param {number} port - The debugging port, from `DevToolsActivePort`.
 * @param {string} path - The socket's path, the second line of `DevToolsActivePort`.
 * @returns {string} The `ws://` address to connect to.
 */
export const browserSocketUrl = (port: number, path: string): string => `ws://127.0.0.1:${port}${path}`;

/**
 * The screencast frame an event carries.
 *
 * @param {CdpEvent} event - Any event of a page session.
 * @returns {Frame | undefined} The frame, or undefined for another event or a frame missing its image, number or page size.
 */
export function parseFrame(event: CdpEvent): Frame | undefined {
  if (event.method !== "Page.screencastFrame") return undefined;
  const params = asRecord(event.params);
  const metadata = asRecord(params?.["metadata"]);
  const data = params?.["data"],
    ack = params?.["sessionId"],
    width = metadata?.["deviceWidth"],
    height = metadata?.["deviceHeight"];
  if (typeof data !== "string" || typeof ack !== "number" || typeof width !== "number" || typeof height !== "number")
    return undefined;
  return { data, ack, metadata: { deviceWidth: width, deviceHeight: height } };
}

/** A page of the browser: one attached target, which every page command is sent to. */
export class Page {
  /** The session of the attached target; events carry it. */
  readonly sessionId: string;
  private readonly cdp: Cdp;

  private constructor(cdp: Cdp, sessionId: string) {
    this.cdp = cdp;
    this.sessionId = sessionId;
  }

  /**
   * Creates a page on `about:blank` and attaches to it, as a flat session on the same connection.
   *
   * @param {Cdp} cdp - A connection to the browser itself.
   * @returns {Promise<Page>} The attached page.
   * @throws {Error} When the browser's reply names no target or no session, or answers with an error.
   */
  static async open(cdp: Cdp): Promise<Page> {
    const targetId = stringField(await cdp.send("Target.createTarget", { url: "about:blank" }), "targetId");
    if (targetId === undefined) throw new Error("the browser created no target for the page");
    const sessionId = stringField(await cdp.send("Target.attachToTarget", { targetId, flatten: true }), "sessionId");
    if (sessionId === undefined) throw new Error("the browser attached no session to the page");
    return new Page(cdp, sessionId);
  }

  private send(method: string, params?: object): Promise<unknown> {
    return this.cdp.send(method, params, this.sessionId);
  }

  /** Loads what the user typed; see `normalizeUrl` for how text becomes an address. */
  async navigate(text: string): Promise<void> {
    await this.send("Page.navigate", { url: normalizeUrl(text) });
  }

  /** The id of the history entry `step` places from the current one, or undefined at either end of the history. */
  private async entry(step: -1 | 1): Promise<number | undefined> {
    const history = asRecord(await this.send("Page.getNavigationHistory"));
    const entries = history?.["entries"];
    const current = history?.["currentIndex"];
    if (!Array.isArray(entries) || typeof current !== "number")
      throw new Error("the browser sent no navigation history");
    const id = asRecord(entries[current + step])?.["id"];
    return typeof id === "number" ? id : undefined;
  }

  private async go(step: -1 | 1): Promise<void> {
    const entryId = await this.entry(step);
    if (entryId !== undefined) await this.send("Page.navigateToHistoryEntry", { entryId });
  }

  /** Goes to the history entry before the current one; does nothing on the first. */
  back(): Promise<void> {
    return this.go(-1);
  }

  /** Goes to the history entry after the current one; does nothing on the last. */
  forward(): Promise<void> {
    return this.go(1);
  }

  /** Reloads the page. */
  async reload(): Promise<void> {
    await this.send("Page.reload");
  }

  /** Sets the page's size in CSS pixels and its pixel ratio, the size of the pane that shows it. */
  async setViewport(width: number, height: number, deviceScaleFactor = 1): Promise<void> {
    await this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile: false });
  }

  /** Starts sending frames as JPEG; each must be acknowledged with `ackFrame` before the next comes. */
  async startScreencast(options: ScreencastOptions): Promise<void> {
    await this.send("Page.startScreencast", { format: "jpeg", ...options });
  }

  /** Acknowledges a frame by the number `parseFrame` gave it. */
  async ackFrame(ack: number): Promise<void> {
    await this.send("Page.screencastFrameAck", { sessionId: ack });
  }

  /** Stops the frames. */
  async stopScreencast(): Promise<void> {
    await this.send("Page.stopScreencast");
  }

  /** Sends a mouse event, the parameters of `Input.dispatchMouseEvent`. */
  async mouse(params: object): Promise<void> {
    await this.send("Input.dispatchMouseEvent", params);
  }

  /** Sends a key event, the parameters of `Input.dispatchKeyEvent`. */
  async key(params: object): Promise<void> {
    await this.send("Input.dispatchKeyEvent", params);
  }
}
