import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFile, copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Body, ConversationSource, Turn, TurnItem } from "@herdr-ade/agent-port/conversation.ts";
import { ClaudeCodeConversation } from "@herdr-ade/agent-claude-code";
import { createTranscriptFollower } from "../../src/follow/follow.ts";
import { createHelperRunners, type HelperHost, type HelperTarget } from "../../src/helper/runner.ts";
import { HELPER_VERSION } from "../../src/helper/version.ts";
import type { Exec } from "../../src/reader/read.ts";
import { helperTargetDir } from "./helper-target-dir.ts";

// The Claude Code adapter on the lines of the harness turn that the real helper delivers: the follower reads each
// transcript through the helper, and the adapter draws the lines it brings. The captured fixtures are the Claude Code
// package's own. Nothing here touches a real Claude Code session.

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, "../../../../agents/claude-code/tests/fixtures");

const at = (second: number): string => `2026-12-17T10:00:${String(second).padStart(2, "0")}.000Z`;
const person = (uuid: string, parent: string | null, second: number, content: unknown) => ({
  type: "user",
  uuid,
  parentUuid: parent,
  isSidechain: false,
  timestamp: at(second),
  message: { role: "user", content },
});
const agent = (
  uuid: string,
  parent: string | null,
  second: number,
  id: string,
  content: unknown[],
  stop: string | null,
) => ({
  type: "assistant",
  uuid,
  parentUuid: parent,
  isSidechain: false,
  timestamp: at(second),
  message: { id, role: "assistant", content, stop_reason: stop },
});

const flat = (body: Body): string =>
  body.map((part) => (part.kind === "text" ? part.text : `[${part.bytes} bytes]`)).join("");

/** One short text per item, so a whole conversation reads as one list. */
function outline(turns: readonly Turn[]): string[][] {
  const describeItem = (item: TurnItem): string => {
    switch (item.kind) {
      case "person":
        return `person: ${flat(item.body)}`;
      case "agent-text":
        return `agent: ${flat(item.body)}`;
      case "tool-call":
        return `tool: ${item.name}`;
      case "notice":
        return `notice: ${item.reason}`;
      default: {
        const unreachable: never = item;
        return unreachable;
      }
    }
  };
  return turns.map((turn) => turn.items.map(describeItem));
}

const toolCall = (turns: readonly Turn[], callId: string) => {
  for (const turn of turns)
    for (const item of turn.items) if (item.kind === "tool-call" && item.callId === callId) return item;
  return undefined;
};

/** The text of the last reply of a fixture, read from the fixture's own last assistant line. */
function lastReplyOf(name: string): string {
  const last = readFileSync(join(FIXTURES, name), "utf8")
    .trimEnd()
    .split("\n")
    .filter((line) => line.includes('"type":"assistant"'))
    .at(-1);
  const content = (JSON.parse(last ?? "{}") as { message: { content: { text: string }[] } }).message.content;
  return content[0]?.text ?? "";
}
const replyOfHarness = (): string => lastReplyOf("harness-turn.jsonl");
const replyOfSteer = (): string => lastReplyOf("harness-steer.jsonl");

const STEERED = "Steered from the card into the running turn.";
const QUEUED = "Queued from the card while the turn runs.";

const CRATE = resolve(HERE, "../../helper");
const BUILD_TIMEOUT_MS = 570_000;
const LOCAL: HelperTarget = { terminal: "t1", machine: null, local: true };

/** The release target the runner picks on this computer, or undefined for a system the helper is not released for. */
function targetOfThisComputer(): string | undefined {
  const cpu = process.arch === "arm64" ? "aarch64" : process.arch === "x64" ? "x86_64" : undefined;
  if (cpu === undefined) return undefined;
  if (process.platform === "linux") return `${cpu}-unknown-linux-musl`;
  if (process.platform === "darwin") return `${cpu}-apple-darwin`;
  return undefined;
}

const skipReason = (): string | false => {
  if (spawnSync("cargo", ["--version"], { stdio: "ignore" }).status !== 0)
    return "cargo is not installed: the adapter is not run against the real helper";
  if (targetOfThisComputer() === undefined) return `no helper is released for ${process.platform} ${process.arch}`;
  return false;
};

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

describe("the adapter on what the real helper delivers", { skip: skipReason() }, () => {
  let scratch = "";
  let runners: ReturnType<typeof createHelperRunners>;

  before(
    async () => {
      scratch = await mkdtemp(join(tmpdir(), "conversation-real-"));
      const appHome = join(scratch, "app-home");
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

  it("draws the whole turn, an image reference inside the file, and adds a later line to the last turn", async () => {
    const harness = readFileSync(join(FIXTURES, "harness-turn.jsonl"), "utf8");
    const lastReply =
      harness
        .trimEnd()
        .split("\n")
        .filter((line) => line.includes('"type":"assistant"'))
        .at(-1) ?? "";
    const replyUuid = (JSON.parse(lastReply) as { uuid: string }).uuid;
    const picture = Buffer.from("not really a picture, but bytes of one").toString("base64");
    const imageLine = JSON.stringify({
      type: "user",
      uuid: randomUUID(),
      parentUuid: replyUuid,
      isSidechain: false,
      timestamp: "2026-12-18T00:07:00.000Z",
      message: {
        role: "user",
        content: [
          { type: "text", text: "and this picture?" },
          { type: "image", source: { type: "base64", media_type: "image/png", data: picture } },
        ],
      },
    });
    const imageUuid = (JSON.parse(imageLine) as { uuid: string }).uuid;
    const folder = join(scratch, "projects", "-work");
    await mkdir(folder, { recursive: true });
    const path = join(folder, `${randomUUID()}.jsonl`);
    await writeFile(path, `${harness}${imageLine}\n`);

    const follower = createTranscriptFollower(runners, LOCAL, path, { window: 1 << 20, waitSeconds: 5 });
    const source: ConversationSource = new ClaudeCodeConversation();
    const opened = await follower.open();
    assert.equal(opened.kind, "lines");
    if (opened.kind !== "lines") return;
    source.reset(opened.lines);

    const turns = source.turns();
    assert.deepEqual(outline(turns), [
      [
        "person: Run the shell command `echo fake-tool-ok` and tell me what it printed.",
        "tool: Bash",
        `agent: ${replyOfHarness()}`,
      ],
      ["person: and this picture?"],
    ]);
    assert.equal(toolCall(turns, "toolu_mock_1")?.result?.body.length, 1);
    const picked = turns[1]?.items[0];
    const reference = picked?.kind === "person" ? picked.images[0] : undefined;
    assert.ok(reference, "the image reference");
    const size = (await stat(path)).size;
    assert.ok(
      reference.start >= 0 && reference.start < reference.end && reference.end <= size,
      "the range lies inside the file",
    );
    assert.equal((await readFile(path)).subarray(reference.start, reference.end).toString("utf8"), picture);
    assert.equal(reference.mediaType, "image/png");

    const reply = JSON.stringify({
      type: "assistant",
      uuid: randomUUID(),
      parentUuid: imageUuid,
      isSidechain: false,
      timestamp: "2026-12-18T00:07:05.000Z",
      message: {
        id: "msg_after",
        role: "assistant",
        content: [{ type: "text", text: "a nice picture" }],
        stop_reason: "end_turn",
      },
    });
    await appendFile(path, `${reply}\n`);
    const next = await follower.next();
    assert.equal(next.kind, "lines");
    if (next.kind !== "lines") return;
    assert.equal(next.reset, false);
    source.append(next.lines);
    assert.deepEqual(outline(source.turns()).at(-1), ["person: and this picture?", "agent: a nice picture"]);
    follower.close();
  });

  it("draws a message steered into a running turn once, in its place, from the file the helper read", async () => {
    const folder = join(scratch, "projects", "-work");
    await mkdir(folder, { recursive: true });
    const path = join(folder, `${randomUUID()}.jsonl`);
    await copyFile(join(FIXTURES, "harness-steer.jsonl"), path);

    const follower = createTranscriptFollower(runners, LOCAL, path, { window: 1 << 20, waitSeconds: 5 });
    const opened = await follower.open();
    assert.equal(opened.kind, "lines");
    if (opened.kind !== "lines") return;
    const source: ConversationSource = new ClaudeCodeConversation();
    source.reset(opened.lines);

    assert.deepEqual(outline(source.turns()), [
      ["person: Wait here until I stop you.", "agent: Holding here until you stop me.", "tool: Bash"],
      [`person: ${STEERED}`, `agent: ${replyOfSteer()}`],
      [`person: ${QUEUED}`, `agent: ${replyOfSteer()}`],
    ]);
    follower.close();
  });

  it("draws the picture a tool result returns with its data written before its media type", async () => {
    const picture = Buffer.from("bytes of a picture a tool read").toString("base64");
    const folder = join(scratch, "projects", "-work");
    await mkdir(folder, { recursive: true });
    const path = join(folder, `${randomUUID()}.jsonl`);
    const call = JSON.stringify(
      agent(
        "a1",
        null,
        1,
        "m1",
        [{ type: "tool_use", id: "toolu_read", name: "Read", input: { file_path: "/work/picture.png" } }],
        "tool_use",
      ),
    );
    const part = `{"type":"image","source":{"type":"base64","data":"${picture}","media_type":"image/png"}}`;
    const result = `{"type":"user","uuid":"r1","parentUuid":"a1","isSidechain":false,"timestamp":"${at(2)}","message":{"role":"user","content":[{"tool_use_id":"toolu_read","type":"tool_result","content":[${part}]}]}}`;
    await writeFile(path, `${JSON.stringify(person("p1", null, 0, "look"))}\n${call}\n${result}\n`);

    const follower = createTranscriptFollower(runners, LOCAL, path, { window: 1 << 20, waitSeconds: 5 });
    const opened = await follower.open();
    assert.equal(opened.kind, "lines");
    if (opened.kind !== "lines") return;
    const source: ConversationSource = new ClaudeCodeConversation();
    source.reset(opened.lines);

    const images = toolCall(source.turns(), "toolu_read")?.result?.images ?? [];
    assert.equal(images.length, 1);
    const reference = images[0];
    assert.ok(reference, "the image reference");
    assert.equal(reference.mediaType, "image/png");
    assert.equal(reference.bytes, Buffer.from(picture, "base64").length);
    assert.equal((await readFile(path)).subarray(reference.start, reference.end).toString("utf8"), picture);
    follower.close();
  });
});
