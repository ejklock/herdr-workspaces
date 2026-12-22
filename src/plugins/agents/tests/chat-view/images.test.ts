import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cleanImageCache,
  ImageStore,
  type ImageHost,
  type ImageSource,
  type ImageState,
} from "../../src/chat-view/images.ts";
import type {
  ExecResult,
  HelperRun,
  HelperRunner,
  HelperTarget,
  ImageReference,
  MachineSystem,
} from "@herdr-ade/agent-port";

// The image store, driven the way the view drives it. What lies outside the process is faked as little as possible:
// the helper is a function that serves byte ranges of a transcript held in memory, and `exec` runs the real programs
// (`sh`, `test`, `base64`, `rm`) on a temporary app home, so the decode script itself is what is proved.

const ROOT = "/home/me/.claude/projects";
const TRANSCRIPT = `${ROOT}/-work/0aaaaaaa-0000-4000-8000-000000000001.jsonl`;
const LOCAL: HelperTarget = { terminal: "t1", machine: null, local: true };
const REMOTE: HelperTarget = { terminal: "box/t3", machine: "box", local: false };
const MIB = 1024 * 1024;
const FOUR_MIB = 4 * MIB;
const CACHE = "cache/chat-images";
const PARTS = "cache/chat-image-parts";

const PNG_120_BY_80_HEAD =
  "iVBORw0KGgoAAAANSUhEUgAAAHgAAABQCAMAAADlRUG7AAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAADUExURf8AABniCTcAAAAH";
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Base64 text of the given length (a multiple of four) that starts as a PNG of 120 x 80 does, then runs on in a fixed pseudo-random order. */
function pictureText(length: number): string {
  const letters: string[] = [PNG_120_BY_80_HEAD.slice(0, Math.min(length, PNG_120_BY_80_HEAD.length))];
  let seed = 12345;
  for (let at = letters[0]?.length ?? 0; at < length; at += 1) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    letters.push(ALPHABET.charAt(Math.floor(seed / 65536) % 64));
  }
  return letters.join("");
}

/** The 64-bit FNV-1a hash of the text's character codes, as sixteen hexadecimal digits: the oracle for a file's name. */
function fnv1a(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let at = 0; at < text.length; at += 1)
    hash = BigInt.asUintN(64, (hash ^ BigInt(text.charCodeAt(at))) * 0x100000001b3n);
  return hash.toString(16).padStart(16, "0");
}

const decodedSize = (text: string): number => Buffer.from(text, "base64").length;
const nameOf = (text: string, extension = "png"): string => `${fnv1a(text)}-${decodedSize(text)}.${extension}`;

const BEFORE = '{"type":"user","message":{"content":[{"type":"image","source":{"data":"';
const AFTER = '"}}]}}\n';

type Served = { args: string[]; target: HelperTarget };

type Rig = {
  home: string;
  store: ImageStore;
  /** A reference to the text, which the transcript now holds. */
  refer(text: string, over?: Partial<ImageReference>): ImageReference;
  served: Served[];
  writes: { path: string; length: number }[];
  commands: { command: string; args: string[] }[];
  changes: number;
  /** Resolves once the reference has left `loading`. */
  settled(reference: ImageReference): Promise<ImageState>;
  /** The most helper calls that ran at the same time. */
  mostAtOnce(): number;
  /** The names of what lies in a folder of the app home; empty when there is none. */
  listing(folder: string): Promise<string[]>;
  /** Resolves once no call of the store to the outside is running; a held call must be released first. */
  idle(): Promise<void>;
};

type RigOptions = {
  source?: ImageSource;
  /** What the helper answers for a call, instead of serving the transcript. */
  helper?: (call: Served) => Promise<HelperRun> | undefined;
  system?: MachineSystem | "unknown";
  /** Makes the write of the n-th part (counting from 1) reject. */
  failWriteAt?: number;
  /** Makes the program that decodes reject, as `exec` does for a program that cannot start or that timed out. */
  rejectDecode?: boolean;
  /** Keeps every write of a part waiting until this resolves. */
  holdWrite?: Promise<void>;
  /** Keeps the program that decodes from starting until this resolves. */
  holdDecode?: Promise<void>;
  /** Keeps the answer to which system this computer runs until this resolves. */
  holdSystem?: Promise<void>;
  /** Keeps the answer to whether a picture's file is there until this resolves. */
  holdTest?: Promise<void>;
};

/** A promise the test resolves when it chooses. */
function held(): { promise: Promise<void>; release: () => void } {
  let release: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => (release = resolve));
  return { promise, release };
}

const ran = (stdout: string, code = 0, stderr = ""): HelperRun => ({ kind: "ran", code, stdout, stderr });
const nothing = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Runs a program on this computer as Herdr's `exec` does: a failing exit is an answer, a program that cannot start is a rejection. */
const realExec = (command: string, args: string[]): Promise<ExecResult> =>
  new Promise((resolve, reject) => {
    execFile(command, args, { encoding: "utf8", maxBuffer: 8 * MIB }, (error, stdout, stderr) => {
      if (error !== null && typeof error.code !== "number") reject(error);
      else resolve({ code: typeof error?.code === "number" ? error.code : 0, stdout, stderr });
    });
  });

/** Counts the calls to the outside that are running, so a test can wait until there is none. */
function callCounter(): { track<T>(call: () => Promise<T>): Promise<T>; idle(): Promise<void> } {
  let busy = 0;
  return {
    async track(call) {
      busy += 1;
      try {
        return await call();
      } finally {
        busy -= 1;
      }
    },
    async idle() {
      // One turn of the loop runs every pending continuation, so the store has made its next call or has none left.
      do await nothing();
      while (busy > 0);
    },
  };
}

/** This computer's programs and writes as the store reaches them: recorded, and held or failed as `options` say. */
function fakeComputer(
  options: RigOptions,
  calls: ReturnType<typeof callCounter>,
): Pick<ImageHost, "exec" | "writeTextFile"> & Pick<Rig, "writes" | "commands"> {
  const writes: Rig["writes"] = [];
  const commands: Rig["commands"] = [];
  return {
    writes,
    commands,
    exec: (command, args = []) => {
      commands.push({ command, args });
      if (options.rejectDecode === true && command === "sh") return Promise.reject(new Error("the program timed out"));
      return calls.track(async () => {
        if (command === "sh") await options.holdDecode;
        if (command === "test") await options.holdTest;
        return realExec(command, args);
      });
    },
    writeTextFile: (path, text) => {
      writes.push({ path, length: text.length });
      const failing = options.failWriteAt === writes.length;
      return calls.track(async () => {
        await options.holdWrite;
        if (failing) throw new Error("the disk is full");
        await mkdir(join(path, ".."), { recursive: true });
        await writeFile(path, text);
        return null;
      });
    },
  };
}

describe("the image store", () => {
  let scratch: string;
  const stores: ImageStore[] = [];

  beforeEach(async () => {
    scratch = await mkdtemp(join(tmpdir(), "chat-images-"));
  });
  afterEach(async () => {
    // A fetch still running would write into the folder while it is removed.
    await Promise.all(stores.splice(0).map((store) => store.close()));
    await rm(scratch, { recursive: true, force: true });
  });

  /** A store over the fakes, on its own app home unless `home` says which one. */
  function rig(options: RigOptions = {}, home = scratch): Rig {
    const transcript: { bytes: Buffer } = { bytes: Buffer.from("") };
    const served: Served[] = [];
    const waiting: (() => void)[] = [];
    let running = 0;
    let most = 0;
    let tokens = 0;
    const state = { changes: 0 };
    const calls = callCounter();
    const { writes, commands, exec, writeTextFile } = fakeComputer(options, calls);
    const serve = async (call: Served): Promise<HelperRun> => {
      const custom = options.helper?.(call);
      if (custom !== undefined) return custom;
      const [, , , start, end] = call.args;
      const from = Number(start);
      const to = Math.min(Number(end), from + FOUR_MIB);
      running += 1;
      most = Math.max(most, running);
      await nothing();
      running -= 1;
      return ran(transcript.bytes.subarray(from, to).toString("latin1"));
    };
    const host: ImageHost = {
      runners: {
        runnerFor: (target): HelperRunner => ({
          run: async (args) => {
            const call = { args, target };
            served.push(call);
            return calls.track(() => serve(call));
          },
          system: async () => {
            await options.holdSystem;
            return options.system === "unknown" ? undefined : (options.system ?? "unix");
          },
        }),
      },
      exec,
      writeTextFile,
      appHome: () => home,
      token: () => `token${(tokens += 1)}`,
    };
    const store = new ImageStore(host, options.source ?? { target: LOCAL, transcript: TRANSCRIPT }, () => {
      state.changes += 1;
      for (const wake of waiting.splice(0)) wake();
    });
    stores.push(store);
    const result: Rig = {
      home,
      store,
      refer(text, over = {}) {
        const start = transcript.bytes.length + BEFORE.length;
        transcript.bytes = Buffer.concat([transcript.bytes, Buffer.from(BEFORE + text + AFTER, "latin1")]);
        return {
          kind: "image",
          line: start - BEFORE.length,
          start,
          end: start + text.length,
          mediaType: "image/png",
          bytes: decodedSize(text),
          ...over,
        };
      },
      served,
      writes,
      commands,
      get changes() {
        return state.changes;
      },
      settled: async (reference) => {
        while (store.stateOf(reference).kind === "loading") await new Promise<void>((wake) => waiting.push(wake));
        return store.stateOf(reference);
      },
      mostAtOnce: () => most,
      listing: async (folder) => readdir(join(home, folder)).catch(() => []),
      idle: calls.idle,
    };
    return result;
  }

  describe("fetching a picture", () => {
    it("reads the range through the helper, writes the text once, decodes it once and answers a path named by the content", async () => {
      const text = pictureText(4000);
      const bench = rig();
      const reference = bench.refer(text);
      bench.store.request(reference);
      assert.deepEqual(bench.store.stateOf(reference), { kind: "loading" });
      const state = await bench.settled(reference);
      assert.deepEqual(state, { kind: "ready", path: `${CACHE}/${nameOf(text)}`, size: { width: 120, height: 80 } });
      assert.deepEqual(
        bench.served.map((call) => call.args),
        [["image", ROOT, TRANSCRIPT, String(reference.start), String(reference.end)]],
      );
      assert.equal(bench.writes.length, 1);
      assert.equal(bench.commands.filter((call) => call.command === "sh").length, 1);
      assert.deepEqual(await readFile(join(bench.home, CACHE, nameOf(text))), Buffer.from(text, "base64"));
      assert.deepEqual(await bench.listing(PARTS), []);
    });

    it("names the file by the extension of the media type", async () => {
      const text = pictureText(400);
      const bench = rig();
      const references: [string, string][] = [
        ["image/png", "png"],
        ["image/jpeg", "jpeg"],
        ["image/gif", "gif"],
        ["image/webp", "webp"],
      ];
      for (const [mediaType, extension] of references) {
        const reference = bench.refer(text, { mediaType });
        bench.store.request(reference);
        const state = await bench.settled(reference);
        assert.equal(state.kind === "ready" ? state.path : state.kind, `${CACHE}/${nameOf(text, extension)}`);
      }
    });

    it("answers with no size for a picture whose header says none", async () => {
      const text = "A".repeat(400);
      const bench = rig();
      const reference = bench.refer(text);
      bench.store.request(reference);
      assert.deepEqual(await bench.settled(reference), {
        kind: "ready",
        path: `${CACHE}/${nameOf(text)}`,
        size: undefined,
      });
    });

    it("asks the helper once for a range of exactly 4 MiB", async () => {
      const bench = rig();
      const reference = bench.refer(pictureText(FOUR_MIB));
      bench.store.request(reference);
      assert.equal((await bench.settled(reference)).kind, "ready");
      assert.deepEqual(
        bench.served.map((call) => call.args.slice(3)),
        [[String(reference.start), String(reference.end)]],
      );
    });

    it("asks twice, over contiguous ranges, for a range of 4 MiB and 4 characters, and decodes both as one", async () => {
      const text = pictureText(FOUR_MIB + 4);
      const bench = rig();
      const reference = bench.refer(text);
      bench.store.request(reference);
      assert.equal((await bench.settled(reference)).kind, "ready");
      const middle = reference.start + FOUR_MIB;
      assert.deepEqual(
        bench.served.map((call) => call.args.slice(3)),
        [
          [String(reference.start), String(middle)],
          [String(middle), String(reference.end)],
        ],
      );
      assert.deepEqual(await readFile(join(bench.home, CACHE, nameOf(text))), Buffer.from(text, "base64"));
    });

    it("writes text of more than 1,000,000 characters as two parts that one decode joins in order", async () => {
      const text = pictureText(1_000_004);
      const bench = rig();
      const reference = bench.refer(text);
      bench.store.request(reference);
      assert.equal((await bench.settled(reference)).kind, "ready");
      assert.deepEqual(
        bench.writes.map((write) => write.length),
        [1_000_000, 4],
      );
      assert.equal(bench.commands.filter((call) => call.command === "sh").length, 1);
      assert.deepEqual(await readFile(join(bench.home, CACHE, nameOf(text))), Buffer.from(text, "base64"));
      assert.deepEqual(await bench.listing(PARTS), []);
    });

    it("gives each fetch part names that no other fetch uses", async () => {
      const bench = rig();
      const first = bench.refer(pictureText(1_000_004));
      const second = bench.refer(pictureText(1_000_008));
      bench.store.request(first);
      bench.store.request(second);
      await bench.settled(second);
      assert.equal(new Set(bench.writes.map((write) => write.path)).size, 4);
    });
  });

  describe("one fetch at a time", () => {
    it("fetches a reference requested twice once", async () => {
      const bench = rig();
      const reference = bench.refer(pictureText(400));
      bench.store.request(reference);
      bench.store.request(reference);
      await bench.settled(reference);
      bench.store.request(reference);
      assert.equal(bench.served.length, 1);
      assert.equal(bench.writes.length, 1);
    });

    it("fetches two references one after the other, in the order they were requested", async () => {
      const bench = rig();
      const first = bench.refer(pictureText(400));
      const second = bench.refer(pictureText(800));
      const third = bench.refer(pictureText(1200));
      bench.store.request(first);
      bench.store.request(second);
      bench.store.request(third);
      await bench.settled(third);
      assert.equal(bench.mostAtOnce(), 1);
      assert.deepEqual(
        bench.served.map((call) => Number(call.args[3])),
        [first.start, second.start, third.start],
      );
      assert.deepEqual(
        [first, second, third].map((reference) => bench.store.stateOf(reference).kind),
        ["ready", "ready", "ready"],
      );
    });
  });

  describe("a picture that is cached already", () => {
    it("is ready with no write and no decode, the text being read to name it", async () => {
      const text = pictureText(2000);
      const first = rig();
      const firstReference = first.refer(text);
      first.store.request(firstReference);
      await first.settled(firstReference);

      const again = rig();
      const reference = again.refer(text);
      again.store.request(reference);
      assert.deepEqual(await again.settled(reference), {
        kind: "ready",
        path: `${CACHE}/${nameOf(text)}`,
        size: { width: 120, height: 80 },
      });
      assert.equal(again.served.length, 1);
      assert.equal(again.writes.length, 0);
      assert.equal(again.commands.filter((call) => call.command === "sh").length, 0);
    });

    it("is fetched anew when the file is empty", async () => {
      const text = pictureText(2000);
      await mkdir(join(scratch, CACHE), { recursive: true });
      await writeFile(join(scratch, CACHE, nameOf(text)), "");
      const bench = rig();
      const reference = bench.refer(text);
      bench.store.request(reference);
      assert.equal((await bench.settled(reference)).kind, "ready");
      assert.equal(bench.writes.length, 1);
      assert.deepEqual(await readFile(join(bench.home, CACHE, nameOf(text))), Buffer.from(text, "base64"));
    });
  });

  describe("where the helper and the decode run", () => {
    it("runs the helper on the terminal's machine and the write and the decode on this computer", async () => {
      const text = pictureText(2000);
      const bench = rig({ source: { target: REMOTE, transcript: TRANSCRIPT } });
      const reference = bench.refer(text);
      bench.store.request(reference);
      assert.equal((await bench.settled(reference)).kind, "ready");
      assert.deepEqual(
        bench.served.map((call) => call.target),
        [REMOTE],
      );
      assert.equal(
        bench.writes.every((write) => write.path.startsWith(bench.home)),
        true,
      );
      assert.deepEqual(await readFile(join(bench.home, CACHE, nameOf(text))), Buffer.from(text, "base64"));
    });

    it("shows no pictures when this computer is Windows, which has no `sh` to decode with", async () => {
      const bench = rig({ system: "windows" });
      const reference = bench.refer(pictureText(400));
      bench.store.request(reference);
      assert.deepEqual(await bench.settled(reference), {
        kind: "failed",
        reason: "images are not shown on Windows yet",
      });
      assert.equal(bench.served.length, 0);
      assert.equal(bench.writes.length, 0);
    });

    it("tries a computer whose system cannot be told", async () => {
      const bench = rig({ system: "unknown" });
      const reference = bench.refer(pictureText(400));
      bench.store.request(reference);
      assert.equal((await bench.settled(reference)).kind, "ready");
    });
  });

  describe("a picture that is not shown", () => {
    it("fetches a picture of 20 MiB", async () => {
      const bench = rig();
      const reference = bench.refer(pictureText(400), { bytes: 20 * MIB });
      bench.store.request(reference);
      assert.equal((await bench.settled(reference)).kind, "ready");
      assert.equal(bench.served.length, 1);
    });

    it("fails a picture of 20 MiB and a byte, with no call of the helper", async () => {
      const bench = rig();
      const reference = bench.refer(pictureText(400), { bytes: 20 * MIB + 1 });
      bench.store.request(reference);
      assert.deepEqual(await bench.settled(reference), { kind: "failed", reason: "too large to show" });
      assert.equal(bench.served.length, 0);
      assert.equal(bench.writes.length, 0);
    });

    it("fails a format the chat does not draw, with no call of the helper", async () => {
      const bench = rig();
      const reference = bench.refer(pictureText(400), { mediaType: "image/svg+xml" });
      bench.store.request(reference);
      assert.deepEqual(await bench.settled(reference), { kind: "failed", reason: "format not shown" });
      assert.equal(bench.served.length, 0);
    });

    it("fails a transcript the helper would not read, with no call of the helper", async () => {
      const bench = rig({ source: { target: LOCAL, transcript: "/home/me/notes.jsonl" } });
      const reference = bench.refer(pictureText(400));
      bench.store.request(reference);
      const state = await bench.settled(reference);
      assert.equal(state.kind, "failed");
      assert.equal(bench.served.length, 0);
    });
  });

  describe("a fetch that fails", () => {
    const failing: [string, RigOptions, (reason: string) => void][] = [
      [
        "a helper that could not run",
        { helper: () => Promise.resolve({ kind: "failed", message: "the machine is not reachable" }) },
        (reason) => assert.match(reason, /the machine is not reachable/),
      ],
      [
        "a machine with no helper binary",
        { helper: () => Promise.resolve({ kind: "unsupported", message: "can't read conversations on this machine" }) },
        (reason) => assert.match(reason, /can't read conversations on this machine/),
      ],
      [
        "a helper that exits with a failure",
        { helper: () => Promise.resolve(ran("", 3, "refused: the range is past the end of the file\n")) },
        (reason) => assert.match(reason, /the range is past the end of the file/),
      ],
      [
        "text with a character outside base64",
        { helper: () => Promise.resolve(ran(`${pictureText(396)}.!?*`)) },
        (reason) => assert.match(reason, /not base64/),
      ],
      [
        "text of another length than the range",
        { helper: () => Promise.resolve(ran(pictureText(100))) },
        (reason) => assert.match(reason, /not the range asked for/),
      ],
    ];
    for (const [name, options, expectation] of failing) {
      it(`is reported with the reason for ${name}`, async () => {
        const bench = rig(options);
        const reference = bench.refer(pictureText(400));
        bench.store.request(reference);
        const state = await bench.settled(reference);
        assert.equal(state.kind, "failed");
        if (state.kind === "failed") expectation(state.reason);
        assert.deepEqual(await bench.listing(PARTS), []);
        assert.equal(bench.writes.length, 0);
      });
    }

    it("is reported, with the parts already written removed, when the second part cannot be written", async () => {
      const bench = rig({ failWriteAt: 2 });
      const reference = bench.refer(pictureText(1_000_004));
      bench.store.request(reference);
      const state = await bench.settled(reference);
      assert.deepEqual(state, { kind: "failed", reason: "could not write the image: the disk is full" });
      assert.equal(bench.writes.length, 2);
      assert.deepEqual(await bench.listing(PARTS), []);
      assert.deepEqual(await bench.listing(CACHE), []);
    });

    it("is reported, with the parts removed, when the decode fails", async () => {
      await mkdir(join(scratch, "cache"), { recursive: true });
      await writeFile(join(scratch, CACHE), "in the way: a file where the folder should be");
      const bench = rig();
      const reference = bench.refer(pictureText(1_000_004));
      bench.store.request(reference);
      const state = await bench.settled(reference);
      assert.equal(state.kind, "failed");
      if (state.kind === "failed") assert.match(state.reason, /^could not decode the image/);
      assert.equal(bench.writes.length, 2);
      assert.deepEqual(await bench.listing(PARTS), []);
    });

    it("is reported, with the parts removed, when the program that decodes cannot run", async () => {
      const bench = rig({ rejectDecode: true });
      const reference = bench.refer(pictureText(1_000_004));
      bench.store.request(reference);
      const state = await bench.settled(reference);
      assert.deepEqual(state, { kind: "failed", reason: "could not decode the image: the program timed out" });
      assert.equal(bench.writes.length, 2);
      assert.deepEqual(await bench.listing(PARTS), []);
      assert.deepEqual(await bench.listing(CACHE), []);
    });

    it("is reported, with nothing written, for text that is not whole groups of four characters", async () => {
      const bench = rig();
      const reference = bench.refer(pictureText(397));
      bench.store.request(reference);
      const state = await bench.settled(reference);
      assert.equal(state.kind, "failed");
      if (state.kind === "failed") assert.match(state.reason, /not base64/);
      assert.equal(bench.writes.length, 0);
    });
  });

  describe("a retry", () => {
    it("fetches a failed picture again, once", async () => {
      let attempts = 0;
      const bench = rig({
        helper: () =>
          attempts++ === 0
            ? Promise.resolve({ kind: "failed", message: "the machine is not reachable" } as const)
            : undefined,
      });
      const reference = bench.refer(pictureText(400));
      bench.store.request(reference);
      assert.equal((await bench.settled(reference)).kind, "failed");
      bench.store.retry(reference);
      assert.deepEqual(bench.store.stateOf(reference), { kind: "loading" });
      assert.equal((await bench.settled(reference)).kind, "ready");
      assert.equal(bench.served.length, 2);
      bench.store.retry(reference);
      assert.equal(bench.served.length, 2);
    });

    it("does nothing for a picture that is loading or was never asked for", async () => {
      const bench = rig();
      const reference = bench.refer(pictureText(400));
      bench.store.retry(reference);
      assert.equal(bench.served.length, 0);
      bench.store.request(reference);
      bench.store.retry(reference);
      await bench.settled(reference);
      assert.equal(bench.served.length, 1);
    });
  });

  describe("telling the view", () => {
    it("says so once for each picture that is ready or failed, and again for each retry", async () => {
      let attempts = 0;
      const bench = rig({
        helper: () => (attempts++ === 0 ? Promise.resolve({ kind: "failed", message: "no" } as const) : undefined),
      });
      const reference = bench.refer(pictureText(400));
      bench.store.request(reference);
      await bench.settled(reference);
      assert.equal(bench.changes, 1);
      bench.store.retry(reference);
      assert.equal(bench.changes, 2);
      await bench.settled(reference);
      assert.equal(bench.changes, 3);
    });

    it("says nothing when a picture is only asked for, since only a change of its state is told", () => {
      const bench = rig();
      bench.store.request(bench.refer(pictureText(400)));
      assert.equal(bench.changes, 0);
    });
  });

  describe("a store that is closed", () => {
    it("starts no fetch that was waiting for its turn", async () => {
      const bench = rig();
      const first = bench.refer(pictureText(400));
      const second = bench.refer(pictureText(800));
      bench.store.request(first);
      bench.store.request(second);
      bench.store.close();
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(
        bench.served.some((call) => Number(call.args[3]) === second.start),
        false,
      );
    });

    it("asks the helper for no piece when it closes while the system is asked about", async () => {
      const system = held();
      const bench = rig({ holdSystem: system.promise });
      bench.store.request(bench.refer(pictureText(400)));
      await nothing();
      const closed = bench.store.close();
      system.release();
      await closed;
      assert.equal(bench.served.length, 0);
    });

    it("runs no removal when it closes while the picture's file is looked for, no part being written yet", async () => {
      const looked = held();
      const bench = rig({ holdTest: looked.promise });
      bench.store.request(bench.refer(pictureText(400)));
      while (!bench.commands.some((call) => call.command === "test")) await nothing();
      const closed = bench.store.close();
      looked.release();
      await closed;
      assert.deepEqual(
        bench.commands.map((call) => call.command),
        ["test"],
      );
    });

    it("tries no failed picture again: its state stays and nothing is told", async () => {
      const bench = rig({ helper: () => Promise.resolve({ kind: "failed", message: "no" } as const) });
      const reference = bench.refer(pictureText(400));
      bench.store.request(reference);
      await bench.settled(reference);
      await bench.store.close();
      bench.store.retry(reference);
      await bench.idle();
      assert.deepEqual(bench.store.stateOf(reference), { kind: "failed", reason: "no" });
      assert.equal(bench.changes, 1);
      assert.equal(bench.served.length, 1);
    });

    describe("when it closes while a fetch runs", () => {
      const answers: [string, (text: string) => Promise<HelperRun>][] = [
        ["the text of the picture", async (text) => ran(text)],
        ["a failure", async () => ({ kind: "failed", message: "the machine is not reachable" })],
        ["a rejection", () => Promise.reject(new Error("the connection was lost"))],
      ];
      for (const [name, answer] of answers) {
        it(`runs and writes nothing, changes no state and reports nothing after the helper answers with ${name}`, async () => {
          const text = pictureText(400);
          const reply = held();
          const bench = rig({ helper: () => reply.promise.then(() => answer(text)) });
          const reference = bench.refer(text);
          bench.store.request(reference);
          while (bench.served.length === 0) await nothing();
          void bench.store.close();
          reply.release();
          await bench.idle();
          assert.equal(bench.writes.length, 0);
          assert.deepEqual(bench.commands, []);
          assert.deepEqual(await bench.listing(PARTS), []);
          assert.deepEqual(await bench.listing(CACHE), []);
          assert.deepEqual(bench.store.stateOf(reference), { kind: "loading" });
          assert.equal(bench.changes, 0);
        });
      }

      it("asks the helper for no further piece of a range that takes two calls", async () => {
        const text = pictureText(FOUR_MIB + 4);
        const reply = held();
        const bench = rig({ helper: () => reply.promise.then(() => ran(text.slice(0, FOUR_MIB))) });
        const reference = bench.refer(text);
        bench.store.request(reference);
        while (bench.served.length === 0) await nothing();
        void bench.store.close();
        reply.release();
        await bench.idle();
        assert.equal(bench.served.length, 1);
        assert.deepEqual(bench.commands, []);
      });

      it("waits for the part being written, then writes no other, decodes nothing and leaves no part", async () => {
        const write = held();
        const bench = rig({ holdWrite: write.promise });
        const reference = bench.refer(pictureText(1_000_004));
        bench.store.request(reference);
        while (bench.writes.length === 0) await nothing();
        let ended = false;
        const wait = Promise.resolve(bench.store.close()).then(() => (ended = true));
        await nothing();
        assert.equal(ended, false);
        write.release();
        await wait;
        assert.equal(bench.writes.length, 1);
        assert.equal(bench.commands.filter((call) => call.command === "sh").length, 0);
        assert.deepEqual(await bench.listing(PARTS), []);
        assert.deepEqual(await bench.listing(CACHE), []);
        assert.equal(bench.changes, 0);
      });

      it("ends the decode it had started before either of two closes is over, and reports nothing", async () => {
        const text = pictureText(400);
        const decode = held();
        const bench = rig({ holdDecode: decode.promise });
        const reference = bench.refer(text);
        bench.store.request(reference);
        while (!bench.commands.some((call) => call.command === "sh")) await nothing();
        let ended = 0;
        const waits = [bench.store.close(), bench.store.close()].map((wait) =>
          Promise.resolve(wait).then(() => (ended += 1)),
        );
        await nothing();
        assert.equal(ended, 0);
        decode.release();
        await Promise.all(waits);
        assert.deepEqual(await bench.listing(CACHE), [nameOf(text)]);
        assert.deepEqual(await bench.listing(PARTS), []);
        assert.deepEqual(bench.store.stateOf(reference), { kind: "loading" });
        assert.equal(bench.changes, 0);
      });
    });
  });

  describe("cleaning the cache", () => {
    it("removes pictures older than a week and parts older than an hour, and keeps the rest", async () => {
      const bench = rig();
      const old = new Date(Date.now() - 8 * 24 * 3600 * 1000);
      const stale = new Date(Date.now() - 2 * 3600 * 1000);
      await mkdir(join(scratch, CACHE), { recursive: true });
      await mkdir(join(scratch, PARTS), { recursive: true });
      const files: [string, Date | undefined][] = [
        [`${CACHE}/old.png`, old],
        [`${CACHE}/recent.png`, undefined],
        [`${PARTS}/stale.b64`, stale],
        [`${PARTS}/fresh.b64`, undefined],
      ];
      for (const [name, when] of files) {
        await writeFile(join(scratch, name), "x");
        if (when !== undefined) await utimes(join(scratch, name), when, when);
      }
      await cleanImageCache({ exec: (command, args = []) => realExec(command, args), appHome: () => scratch });
      assert.deepEqual(await bench.listing(CACHE), ["recent.png"]);
      assert.deepEqual(await bench.listing(PARTS), ["fresh.b64"]);
    });

    it("keeps a picture just short of a week old and removes one just past it, and does the same for parts at an hour", async () => {
      const bench = rig();
      const minutesAgo = (minutes: number): Date => new Date(Date.now() - minutes * 60 * 1000);
      await mkdir(join(scratch, CACHE), { recursive: true });
      await mkdir(join(scratch, PARTS), { recursive: true });
      const files: [string, Date][] = [
        [`${CACHE}/under-a-week.png`, minutesAgo(7 * 24 * 60 - 2)],
        [`${CACHE}/over-a-week.png`, minutesAgo(7 * 24 * 60 + 2)],
        [`${PARTS}/under-an-hour.b64`, minutesAgo(58)],
        [`${PARTS}/over-an-hour.b64`, minutesAgo(62)],
      ];
      for (const [name, when] of files) {
        await writeFile(join(scratch, name), "x");
        await utimes(join(scratch, name), when, when);
      }
      await cleanImageCache({ exec: (command, args = []) => realExec(command, args), appHome: () => scratch });
      assert.deepEqual(await bench.listing(CACHE), ["under-a-week.png"]);
      assert.deepEqual(await bench.listing(PARTS), ["under-an-hour.b64"]);
    });

    it("does not fail when there is no cache yet, or no `sh`", async () => {
      await cleanImageCache({
        exec: async () => ({ code: 0, stdout: "", stderr: "" }),
        appHome: () => join(scratch, "none"),
      });
      await cleanImageCache({ exec: async () => Promise.reject(new Error("no such program")), appHome: () => scratch });
      assert.equal((await stat(scratch)).isDirectory(), true);
    });
  });
});
