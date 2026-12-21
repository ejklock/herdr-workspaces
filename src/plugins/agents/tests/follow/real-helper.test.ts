import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  appendFile,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  stat,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { helperTargetDir } from "./helper-target-dir.ts";
import {
  createTranscriptFollower,
  type FollowerOptions,
  type FollowLine,
  type TranscriptFollower,
} from "../../src/follow/follow.ts";
import { createHelperRunners, type HelperHost, type HelperTarget } from "../../src/helper/runner.ts";
import { HELPER_VERSION } from "../../src/helper/version.ts";
import type { Exec } from "../../src/reader/read.ts";

// The follower against the real helper binary, built from the crate in src/plugins/agents/helper, on scratch files under a
// scratch app home: nothing here touches a real Claude Code session or the user's own app home.

const CRATE = resolve(dirname(fileURLToPath(import.meta.url)), "../../helper");
const BUILD_TIMEOUT_MS = 570_000;
const LOCAL: HelperTarget = { terminal: "t1", machine: null, local: true };
const WINDOW = 4096;
const OPTIONS: FollowerOptions = { window: WINDOW, earlierWindow: 2048 };

/** The release target the runner picks on this computer, or undefined for a system the helper is not released for. */
function targetOfThisComputer(): string | undefined {
  const cpu = process.arch === "arm64" ? "aarch64" : process.arch === "x64" ? "x86_64" : undefined;
  if (cpu === undefined) return undefined;
  if (process.platform === "linux") return `${cpu}-unknown-linux-musl`;
  if (process.platform === "darwin") return `${cpu}-apple-darwin`;
  return undefined;
}

const hasCargo = (): boolean => spawnSync("cargo", ["--version"], { stdio: "ignore" }).status === 0;

const skipReason = (): string | false => {
  if (!hasCargo()) return "cargo is not installed: the follower is not run against the real helper";
  if (targetOfThisComputer() === undefined) return `no helper is released for ${process.platform} ${process.arch}`;
  return false;
};

const reason = skipReason();

/** A local `exec` that runs the program with an argument array and answers its status, whatever it is. */
const exec: Exec = (command, args = [], options = {}) =>
  new Promise((done) => {
    execFile(
      command,
      args,
      { timeout: options.timeout, maxBuffer: 64 << 20, encoding: "utf8" },
      (error, stdout, stderr) => {
        done({ code: error === null ? 0 : typeof error.code === "number" ? error.code : 1, stdout, stderr });
      },
    );
  });

const pause = (milliseconds: number): Promise<void> => new Promise((done) => setTimeout(done, milliseconds));

/** Whether a promise has settled, without waiting for it. */
function tracked<T>(promise: Promise<T>): { settled: () => boolean; result: Promise<T> } {
  let done = false;
  const result = promise.then((value) => {
    done = true;
    return value;
  });
  return { settled: () => done, result };
}

/** A conversation line; every third holds a raw tab between its JSON tokens, and every other one multibyte text. */
const conversationLine = (n: number): string => {
  const spoken = n % 2 === 1 ? "ação ✓ 日本 🙂" : "plain";
  const json = JSON.stringify({
    type: "assistant",
    uuid: `u${n}`,
    n,
    message: { role: "assistant", content: [{ type: "text", text: `answer ${n} ${spoken} ${"x".repeat(60)}` }] },
  });
  return n % 3 === 0 ? json.replace('"type":"assistant",', '"type":"assistant",\t') : json;
};

const linesOf = (count: number): string[] => Array.from({ length: count }, (_, n) => conversationLine(n));
const asFile = (lines: string[]): string => lines.map((line) => `${line}\n`).join("");
const numberOf = (line: FollowLine): number => (JSON.parse(line.text) as { n: number }).n;

describe("the follower against the real helper", { skip: reason }, () => {
  let scratch = "";
  let appHome = "";
  let runners: ReturnType<typeof createHelperRunners>;
  let folders = 0;

  before(
    async () => {
      scratch = await mkdtemp(join(tmpdir(), "follow-real-"));
      appHome = join(scratch, "app-home");
      const targetDir = helperTargetDir(CRATE);
      const build = spawnSync(
        "cargo",
        ["build", "--release", "--locked", "--manifest-path", join(CRATE, "Cargo.toml"), "--target-dir", targetDir],
        {
          encoding: "utf8",
          timeout: BUILD_TIMEOUT_MS - 10_000,
        },
      );
      assert.equal(build.status, 0, `cargo build failed:\n${build.stderr}`);
      const target = targetOfThisComputer() ?? "";
      const installed = join(appHome, "helpers", "reader-helper", HELPER_VERSION);
      await mkdir(join(installed, target), { recursive: true });
      await copyFile(join(targetDir, "release", "reader-helper"), join(installed, target, "reader-helper"));
      const sha256 = createHash("sha256")
        .update(await readFile(join(installed, target, "reader-helper")))
        .digest("hex");
      await writeFile(
        join(installed, "manifest.json"),
        JSON.stringify({ version: HELPER_VERSION, binaries: { [target]: { sha256 } } }),
      );
      const host: HelperHost = {
        exec,
        hc: async () => ({ code: 1, stdout: "", stderr: "no hc here" }),
        appHome: () => appHome,
        readTextFile: async (path) => readFile(path, "utf8").catch(() => null),
      };
      runners = createHelperRunners(host);
    },
    { timeout: BUILD_TIMEOUT_MS },
  );

  after(async () => {
    await rm(scratch, { recursive: true, force: true });
  });

  /** A transcript with the given content under its own `<root>/projects/-work/<uuid>.jsonl`. */
  async function transcript(content: string): Promise<string> {
    folders += 1;
    const folder = join(scratch, `case-${folders}`, "projects", "-work");
    await mkdir(folder, { recursive: true });
    const path = join(folder, `${randomUUID()}.jsonl`);
    await writeFile(path, content);
    return path;
  }

  const followerOf = (path: string, options: FollowerOptions = OPTIONS): TranscriptFollower =>
    createTranscriptFollower(runners, LOCAL, path, options);

  /** The first call of a follower: opened, and the lines it showed. */
  async function opened(follower: TranscriptFollower): Promise<FollowLine[]> {
    const answer = await follower.open();
    assert.equal(answer.kind, "lines", JSON.stringify(answer));
    return answer.kind === "lines" ? answer.lines : [];
  }

  /** Every line shown is a whole line of the file: the bytes at its range are its text and a newline. */
  async function assertWholeLinesOf(path: string, lines: FollowLine[]): Promise<void> {
    const bytes = await readFile(path);
    for (const line of lines) assert.equal(bytes.subarray(line.start, line.end).toString("utf8"), `${line.text}\n`);
    lines.slice(1).forEach((line, at) => assert.equal(line.start, lines[at]?.end));
  }

  it("opens a file of 300 lines with only whole lines of its latest window", async () => {
    const path = await transcript(asFile(linesOf(300)));
    const follower = followerOf(path);
    const lines = await opened(follower);
    const size = (await stat(path)).size;
    assert.ok(lines.length > 5 && lines.length < 100, `${lines.length} lines`);
    assert.equal(numberOf(lines.at(-1) as FollowLine), 299);
    assert.equal(lines.at(-1)?.end, size);
    assert.ok((lines[0]?.start ?? 0) >= size - WINDOW, "the first line starts inside the window");
    assert.ok((lines[0]?.start ?? 0) > 0);
    await assertWholeLinesOf(path, lines);
    follower.close();
  });

  it("delivers an appended line in under a second, and nothing of a half line until its newline arrives", async () => {
    const path = await transcript(asFile(linesOf(10)));
    const follower = followerOf(path);
    await opened(follower);
    const sizeBefore = (await stat(path)).size;

    const waiting = tracked(follower.next());
    await pause(200);
    assert.equal(waiting.settled(), false, "next answered with nothing to say");
    const appended = Date.now();
    await appendFile(path, `${conversationLine(10)}\n`);
    const first = await waiting.result;
    assert.ok(Date.now() - appended < 1000, `took ${Date.now() - appended} ms`);
    assert.equal(first.kind, "lines");
    const delivered = first.kind === "lines" ? first.lines : [];
    assert.deepEqual(delivered.map(numberOf), [10]);
    assert.equal(delivered[0]?.start, sizeBefore);
    assert.equal(delivered[0]?.end, (await stat(path)).size);

    const half = conversationLine(11);
    const next = tracked(follower.next());
    await pause(100);
    await appendFile(path, half.slice(0, 40));
    await pause(300);
    assert.equal(next.settled(), false, "a half line was delivered");
    const finished = Date.now();
    await appendFile(path, `${half.slice(40)}\n`);
    const second = await next.result;
    assert.ok(Date.now() - finished < 1000, `took ${Date.now() - finished} ms`);
    assert.deepEqual(second.kind === "lines" ? second.lines.map(numberOf) : second, [11]);
    await assertWholeLinesOf(path, [...delivered, ...(second.kind === "lines" ? second.lines : [])]);
    follower.close();
  });

  it("brings a line with a base64 image back with the image replaced by a reference to its bytes", async () => {
    const path = await transcript(asFile(linesOf(3)));
    const follower = followerOf(path);
    await opened(follower);
    const picture = Buffer.alloc(6000, 7).toString("base64");
    const imageLine = JSON.stringify({
      type: "user",
      uuid: "image-line",
      message: {
        role: "user",
        content: [{ type: "image", source: { type: "base64", media_type: "image/png", data: picture } }],
      },
    });
    const waiting = tracked(follower.next());
    await pause(100);
    const lineStart = (await stat(path)).size;
    await appendFile(path, `${imageLine}\n`);
    const answer = await waiting.result;
    assert.equal(answer.kind, "lines");
    const [line] = answer.kind === "lines" ? answer.lines : [];
    assert.ok(line !== undefined && !line.text.includes(picture.slice(0, 100)), "the image bytes arrived");
    const reference = (JSON.parse(line?.text ?? "{}") as { message: { content: { image: Record<string, unknown> }[] } })
      .message.content[0]?.image;
    assert.equal(reference?.media_type, "image/png");
    assert.equal(reference?.bytes, 6000);
    assert.equal(reference?.line, lineStart);
    const file = await readFile(path);
    assert.equal(file.subarray(reference?.start as number, reference?.end as number).toString("utf8"), picture);
    follower.close();
  });

  it("answers reset with the new latest window when the file is cut shorter", async () => {
    const lines = linesOf(20);
    const path = await transcript(asFile(lines));
    const follower = followerOf(path);
    await opened(follower);
    const keep = asFile(lines.slice(0, 5));

    const waiting = tracked(follower.next());
    await pause(150);
    await truncate(path, Buffer.byteLength(keep));
    const answer = await waiting.result;
    assert.equal(answer.kind, "lines");
    assert.equal(answer.kind === "lines" && answer.reset, true);
    assert.deepEqual(answer.kind === "lines" ? answer.lines.map(numberOf) : answer, [0, 1, 2, 3, 4]);

    const growing = tracked(follower.next());
    await pause(100);
    await appendFile(path, `${conversationLine(5)}\n`);
    const grown = await growing.result;
    assert.deepEqual(grown.kind === "lines" ? [grown.reset, grown.lines.map(numberOf)] : grown, [false, [5]]);
    follower.close();
  });

  it("answers reset with the new latest window when the file is replaced by a shorter one", async () => {
    const path = await transcript(asFile(linesOf(20)));
    const follower = followerOf(path);
    await opened(follower);
    const waiting = tracked(follower.next());
    await pause(150);
    const replacement = `${path}.replacement`;
    await writeFile(replacement, asFile([100, 101, 102].map((n) => conversationLine(n))));
    await rename(replacement, path);
    const answer = await waiting.result;
    assert.equal(answer.kind, "lines");
    assert.equal(answer.kind === "lines" && answer.reset, true);
    assert.deepEqual(answer.kind === "lines" ? answer.lines.map(numberOf) : answer, [100, 101, 102]);
    follower.close();
  });

  it("answers reset with the new file's tail when a longer file is renamed over the transcript between two calls", async () => {
    const path = await transcript(asFile(linesOf(5)));
    const follower = followerOf(path);
    await opened(follower);
    const replacement = `${path}.replacement`;
    await writeFile(replacement, asFile([100, 101, 102, 103, 104, 105, 106, 107].map((n) => conversationLine(n))));
    await rename(replacement, path);
    const answer = await follower.next();
    assert.equal(answer.kind, "lines");
    assert.equal(answer.kind === "lines" && answer.reset, true);
    assert.deepEqual(
      answer.kind === "lines" ? answer.lines.map(numberOf) : answer,
      [100, 101, 102, 103, 104, 105, 106, 107],
    );
    follower.close();
  });

  it("walks back with earlier pages to the first line, so that nothing is missing or twice", async () => {
    const path = await transcript(asFile(linesOf(300)));
    const follower = followerOf(path);
    let everything = await opened(follower);
    for (let page = 0; page < 400; page += 1) {
      const answer = await follower.earlier();
      if (answer.kind === "beginning") break;
      assert.equal(answer.kind, "lines", JSON.stringify(answer));
      if (answer.kind !== "lines") return;
      assert.ok(answer.lines.length > 0);
      everything = [...answer.lines, ...everything];
    }
    assert.deepEqual(
      everything.map(numberOf),
      Array.from({ length: 300 }, (_, n) => n),
    );
    assert.equal(everything[0]?.start, 0);
    await assertWholeLinesOf(path, everything);
    assert.deepEqual(await follower.earlier(), { kind: "beginning" });
    follower.close();
  });
});
