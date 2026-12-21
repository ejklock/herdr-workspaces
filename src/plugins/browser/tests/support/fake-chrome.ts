// A Chrome that exists only as the scripts the machine is asked to run and the DevTools socket it answers on, so the whole
// pane can start, show a page and stop with no browser installed. A test reads what was sent to the page and what the
// machine was asked to do, and pushes screencast frames as the page would.
import type { Socket } from "../../src/kernel/exec.ts";

export type { Socket };

/** One DevTools command the pane sent. */
export type SentCdp = { id: number; method: string; params?: Record<string, unknown>; sessionId?: string };

type ExecResult = { code: number; stdout: string; stderr: string };

const PROFILE = "/tmp/herdr-browser-FAKE01";
const OK: ExecResult = { code: 0, stdout: "", stderr: "" };

/** The DevTools socket of the fake Chrome: it answers each command the way Chrome does and lets a test push events. */
class FakeSocket implements Socket {
  readonly sent: SentCdp[] = [];
  closeCalls = 0;
  private readonly inbox: string[] = [];
  private readonly readers: { resolve: (frame: string) => void; reject: (error: Error) => void }[] = [];
  private closed = false;

  /** Hands the pane a message as Chrome would send it. */
  push(message: unknown): void {
    const raw = JSON.stringify(message);
    const reader = this.readers.shift();
    if (reader === undefined) this.inbox.push(raw);
    else reader.resolve(raw);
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
    this.push({ id: message.id, result: replyTo(message.method) });
  }

  async close(): Promise<void> {
    this.closeCalls += 1;
    this.closed = true;
    for (const reader of this.readers.splice(0)) reader.reject(new Error("closed"));
  }
}

function replyTo(method: string): unknown {
  if (method === "Target.createTarget") return { targetId: "T1" };
  if (method === "Target.attachToTarget") return { sessionId: "S1" };
  return {};
}

/** The fake Chrome: the machine's `exec`, the DevTools `connect`, and what each was asked. */
export class FakeChrome {
  readonly socket = new FakeSocket();
  /** What the machine was asked to do, by name: `sweep`, `find`, `start`, `heartbeat`, `stop`. */
  readonly calls: string[] = [];
  /** Whether the machine finds a browser at all. */
  installed = true;
  private readonly files = new Map<string, string>();

  readonly exec = async (command: string, args: string[] = []): Promise<ExecResult> => {
    if (command === "cat") return this.cat(args[0]);
    if (command === "test") return OK;
    return this.script(args[1] ?? "");
  };

  readonly connect = async (): Promise<Socket> => this.socket;

  /** The DevTools commands sent so far whose method is `method`. */
  sentOf(method: string): SentCdp[] {
    return this.socket.sent.filter((message) => message.method === method);
  }

  /** Pushes a screencast frame, as the page does while it is shown. */
  pushFrame(ack: number, data = "AQID", size = { deviceWidth: 800, deviceHeight: 600 }): void {
    this.socket.push({
      method: "Page.screencastFrame",
      sessionId: "S1",
      params: { data, sessionId: ack, metadata: size },
    });
  }

  private cat(path: string | undefined): ExecResult {
    const text = path === undefined ? undefined : this.files.get(path);
    return text === undefined ? { code: 1, stdout: "", stderr: "" } : { code: 0, stdout: text, stderr: "" };
  }

  private script(script: string): ExecResult {
    if (script.includes("mktemp -d")) return this.start();
    if (script.includes("-name 'herdr-browser-*'")) return this.record("sweep");
    if (script.includes("kill_profile")) return this.record("stop");
    if (script.includes("google-chrome-stable") || script.includes("/Applications")) return this.find();
    if (script.includes("printf '%s %s\\n'")) return this.record("heartbeat");
    return OK;
  }

  private record(call: string): ExecResult {
    this.calls.push(call);
    return OK;
  }

  private find(): ExecResult {
    this.calls.push("find");
    return this.installed
      ? { code: 0, stdout: "/usr/bin/google-chrome\n", stderr: "" }
      : { code: 1, stdout: "", stderr: "" };
  }

  private start(): ExecResult {
    this.calls.push("start");
    this.files.set(`${PROFILE}/DevToolsActivePort`, "41234\n/devtools/browser/abc\n");
    return { code: 0, stdout: `4242\n${PROFILE}\ngroup\n`, stderr: "" };
  }
}
