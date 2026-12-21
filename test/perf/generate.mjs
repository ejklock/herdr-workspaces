/**
 * Seeded Claude Code and Pi transcripts in the line shapes those agents write (Claude Code 2.1.351, Pi 0.73.1), for
 * measuring conversation readers: a one-turn session, a long session of about 50,000 lines and 200 MB with pasted PNGs
 * and multi-MB tool outputs, and a session with ten sub-agents. A seed always writes the same bytes. An append mode
 * writes new lines at a chosen rate, as a working agent does, and reports when each conversation line landed.
 *
 *   node generate.mjs write --scenario short|long|subagents --agent claude|pi --seed 1 --out DIR
 *   node generate.mjs append --dir DIR --seconds 8 --rate 8 --seed 2
 */
import {
  appendFileSync,
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  statSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const VERSION = "2.1.351";
const MODEL = "claude-opus-5-5";
const CWD = "/work";
const START = Date.parse("2026-12-17T03:50:10.000Z");
const LONG_LINES = 50_000;
// One tool call in this many writes a multi-MB output, and one prompt in this many pastes a PNG: with about 1,250
// turns of 4.5 tool calls, the long session carries about 24 such outputs and 50 images, which puts it near 200 MB.
const BIG_OUTPUT_EVERY = 240;
const IMAGE_EVERY = 25;
const SNAPSHOT_EVERY = 100;
const SUB_AGENTS = 10;
const WORDS = (
  "the reader opens at its latest turns and follows each new line while older pages load on scroll so a long " +
  "session stays fast test build parse render chain usage image tool output file folder agent conversation " +
  "window budget offset byte line request response cache token model machine latency update delta"
).split(" ");
const TOOLS = ["Bash", "Read", "Edit", "Grep", "Glob"];

/**
 * A small seeded generator (sfc32 fed by splitmix32), so a seed gives the same stream on every Node version.
 */
class Random {
  /**
   * @param {number} seed - Any integer.
   */
  constructor(seed) {
    let state = seed >>> 0;
    const split = () => {
      state = (state + 0x9e3779b9) >>> 0;
      let z = state;
      z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
      z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
      return (z ^ (z >>> 16)) >>> 0;
    };
    this.s = [split(), split(), split(), split()];
  }

  /**
   * @returns {number} A 32-bit unsigned integer.
   */
  u32() {
    const s = this.s;
    const t = (((s[0] + s[1]) >>> 0) + s[3]) >>> 0;
    s[3] = (s[3] + 1) >>> 0;
    s[0] = s[1] ^ (s[1] >>> 9);
    s[1] = (s[2] + (s[2] << 3)) >>> 0;
    s[2] = ((s[2] << 21) | (s[2] >>> 11)) >>> 0;
    s[2] = (s[2] + t) >>> 0;
    return t;
  }

  /**
   * @param {number} low - Smallest value.
   * @param {number} high - Largest value, included.
   * @returns {number} An integer between both.
   */
  int(low, high) {
    return low + (this.u32() % (high - low + 1));
  }

  /**
   * @template T
   * @param {T[]} items - Items to pick from.
   * @returns {T} One of them.
   */
  pick(items) {
    return items[this.u32() % items.length];
  }

  /**
   * @param {number} length - Hex digits wanted.
   * @returns {string} Lowercase hex digits.
   */
  hex(length) {
    let out = "";
    while (out.length < length) out += this.u32().toString(16).padStart(8, "0");
    return out.slice(0, length);
  }

  /**
   * @returns {string} A version-4-shaped UUID.
   */
  uuid() {
    const h = this.hex(32);
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
  }

  /**
   * @param {number} length - Bytes wanted.
   * @returns {Buffer} Seeded bytes.
   */
  bytes(length) {
    const out = Buffer.alloc(length + 3);
    for (let at = 0; at < length; at += 4) out.writeUInt32LE(this.u32(), at);
    return out.subarray(0, length);
  }
}

function sentence(rng, low = 6, high = 16) {
  const count = rng.int(low, high);
  const words = Array.from({ length: count }, () => rng.pick(WORDS));
  return `${words.join(" ").replace(/^./, (c) => c.toUpperCase())}.`;
}

function markdownReply(rng) {
  const items = Array.from({ length: rng.int(2, 4) }, () => `- ${sentence(rng, 3, 8)}`);
  return [
    sentence(rng),
    "",
    ...items,
    "",
    "```sh",
    `$ npm test -- ${rng.pick(WORDS)}`,
    `ok ${rng.int(1, 400)}`,
    "```",
  ].join("\n");
}

/**
 * Tool output shaped like a test or build log, about `length` characters long.
 *
 * @param {Random} rng - The scenario's generator.
 * @param {number} length - Characters wanted.
 * @returns {string} Newline-separated log lines.
 */
function logOutput(rng, length) {
  const lines = [];
  let size = 0;
  while (size < length) {
    const line = `src/${rng.pick(WORDS)}/${rng.pick(WORDS)}.js:${rng.int(1, 900)}: ${rng.pick(["ok", "PASS", "warn", "info"])} ${rng.pick(WORDS)} ${rng.pick(WORDS)} ${rng.int(0, 99999)} ms`;
    lines.push(line);
    size += line.length + 1;
  }
  return lines.join("\n").slice(0, length);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

// Stored (uncompressed) deflate blocks: the bytes depend only on the input, never on the zlib build Node ships.
function storedZlib(raw) {
  const parts = [Buffer.from([0x78, 0x01])];
  for (let at = 0; at < raw.length || at === 0; at += 65535) {
    const block = raw.subarray(at, at + 65535);
    const head = Buffer.alloc(5);
    head[0] = at + 65535 >= raw.length ? 1 : 0;
    head.writeUInt16LE(block.length, 1);
    head.writeUInt16LE(~block.length & 0xffff, 3);
    parts.push(head, block);
  }
  let a = 1;
  let b = 0;
  for (const byte of raw) {
    a = (a + byte) % 65521;
    b = (b + a) % 65521;
  }
  const adler = Buffer.alloc(4);
  adler.writeUInt32BE(((b << 16) | a) >>> 0, 0);
  parts.push(adler);
  return Buffer.concat(parts);
}

/**
 * A valid RGB PNG of seeded noise, as base64, the way a pasted screenshot sits in a transcript.
 *
 * @param {Random} rng - The scenario's generator.
 * @returns {string} The PNG's bytes in base64.
 */
function pngBase64(rng) {
  const width = rng.int(240, 480);
  const height = rng.int(240, 480);
  const raw = rng.bytes(height * (width * 3 + 1));
  for (let row = 0; row < height; row += 1) raw[row * (width * 3 + 1)] = 0;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = Buffer.concat([
    signature,
    pngChunk("IHDR", header),
    pngChunk("IDAT", storedZlib(raw)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
  return png.toString("base64");
}

/**
 * Writes JSON lines to a file through a buffer, counting them.
 */
class FileSink {
  /**
   * @param {string} path - The file to create or replace.
   */
  constructor(path) {
    mkdirSync(dirname(path), { recursive: true });
    this.fd = openSync(path, "w");
    this.parts = [];
    this.size = 0;
    this.lines = 0;
  }

  /**
   * @param {object} line - One transcript line.
   */
  push(line) {
    const text = `${JSON.stringify(line)}\n`;
    this.parts.push(text);
    this.size += text.length;
    this.lines += 1;
    if (this.size > 8 << 20) this.flush();
  }

  flush() {
    if (this.parts.length > 0) writeSync(this.fd, this.parts.join(""));
    this.parts = [];
    this.size = 0;
  }

  close() {
    this.flush();
    closeSync(this.fd);
  }
}

/**
 * Collects lines in memory, for the append mode to write one at a time.
 */
class QueueSink {
  constructor() {
    this.queue = [];
  }

  /**
   * @param {object} line - One transcript line.
   */
  push(line) {
    this.queue.push(line);
  }
}

function usage(rng) {
  return {
    input_tokens: rng.int(2, 40),
    cache_creation_input_tokens: rng.int(0, 4000),
    cache_read_input_tokens: rng.int(10000, 180000),
    output_tokens: rng.int(10, 2000),
    output_tokens_details: { thinking_tokens: 0 },
    server_tool_use: { web_search_requests: 0, web_fetch_requests: 0 },
    service_tier: "standard",
    cache_creation: { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 0 },
    inference_geo: "",
    iterations: [],
    speed: "standard",
    fallback_credit: null,
  };
}

/**
 * Claude Code's transcript lines: the conversation (user, assistant, tool results) chained by uuid and parentUuid,
 * with the bookkeeping lines Claude Code writes around each request.
 */
class ClaudeTranscript {
  /**
   * @param {{rng: Random, sink: {push: (line: object) => void}, sessionId: string, clock: number, leaf?: string,
   *   agentId?: string}} options - Where lines go, the session they belong to, the line they follow and, for a
   *   sub-agent, its id.
   */
  constructor({ rng, sink, sessionId, clock, leaf = null, agentId }) {
    Object.assign(this, { rng, sink, sessionId, clock, leaf, agentId });
    this.promptId = rng.uuid();
    this.lastRequest = null;
    this.requests = 0;
    this.toolCalls = 0;
    this.prompts = 0;
    this.usedTools = new Set();
    this.lastConversation = null;
    this.lastPrompt = "";
  }

  stamp(step = this.rng.int(5, 400)) {
    this.clock += step;
    return new Date(this.clock).toISOString();
  }

  tail() {
    return {
      userType: "external",
      entrypoint: "sdk-cli",
      cwd: CWD,
      sessionId: this.sessionId,
      version: VERSION,
      gitBranch: "main",
    };
  }

  chained(fields, extra = {}) {
    const uuid = this.rng.uuid();
    const head = {
      parentUuid: this.leaf,
      isSidechain: Boolean(this.agentId),
      ...(this.agentId ? { agentId: this.agentId } : {}),
    };
    const line = { ...head, ...fields(uuid), ...extra, ...this.tail() };
    this.leaf = uuid;
    this.sink.push(line);
    return uuid;
  }

  bookkeeping(line) {
    this.sink.push(line);
  }

  attachment(attachment, rendered) {
    this.chained((uuid) => ({ attachment, type: "attachment", uuid, timestamp: this.stamp(), ...rendered }));
  }

  systemRendered(text) {
    return { rendered: [{ content: `<system-reminder>\n${text}\n</system-reminder>` }], renderedRole: "system" };
  }

  sessionAttachments() {
    const rng = this.rng;
    const names = Array.from({ length: 11 }, () => rng.pick(WORDS));
    const env = {
      workingDirectory: CWD,
      isWorktree: false,
      isGitRepo: true,
      additionalWorkingDirectories: [],
      platform: "linux",
      shell: "bash",
      osVersion: "Linux 6.8.0",
    };
    this.attachment(
      { type: "environment", snapshot: env },
      this.systemRendered(`# Environment\n${sentence(rng, 60, 90)}`),
    );
    const identity = { modelId: MODEL, marketingName: "Opus 5.5", knowledgeCutoff: "June 2026" };
    this.attachment({ type: "model", identity, text: sentence(rng) }, this.systemRendered(sentence(rng)));
    this.attachment(
      {
        type: "deferred_tools_delta",
        addedNames: names,
        addedLines: names,
        removedNames: [],
        wireHiddenNames: [],
        readdedNames: [],
        pendingMcpServers: [],
        needsAuthMcpServers: [],
        failedMcpServers: [],
      },
      this.systemRendered(sentence(rng, 30, 50)),
    );
    const types = ["claude", "Explore", "general-purpose", "Plan", "statusline-setup"];
    this.attachment(
      {
        type: "agent_listing_delta",
        addedTypes: types,
        addedLines: types.map((type) => `- ${type}: ${sentence(rng, 20, 60)}`),
        builtInTypes: types,
        builtInPluginTypes: [],
        removedTypes: [],
        isInitial: true,
        showConcurrencyNote: true,
      },
      this.systemRendered(sentence(rng, 200, 260)),
    );
    const skills = Array.from({ length: 13 }, () => rng.pick(WORDS));
    this.attachment(
      {
        type: "skill_listing",
        content: sentence(rng, 800, 1000),
        skillCount: skills.length,
        isInitial: true,
        names: skills,
        digests: skills.map(() => rng.hex(16)),
      },
      this.systemRendered(sentence(rng, 800, 1000)),
    );
  }

  contextAttachments() {
    const rng = this.rng;
    this.attachment({ type: "session_context", context: {} });
    this.attachment({ type: "date", date: "2026-12-17" }, this.systemRendered("Today's date is 2026-12-17."));
    this.attachment(
      {
        type: "remote_session_change",
        url: null,
        commit: sentence(rng, 4, 6),
        pr: sentence(rng, 4, 8),
        sendUserFileHint: false,
        managedCommit: false,
        managedPr: false,
      },
      { rendered: [{ content: sentence(rng, 70, 90) }], renderedRole: "user", renderedBesideToolResult: true },
    );
    this.attachment({
      type: "prompt_snapshot",
      systemPrompt: [sentence(rng, 300, 400), sentence(rng, 50, 70)],
      reminderFold: false,
      echoWireToolInputs: false,
      contextRendering: "announced",
    });
  }

  fullSnapshot() {
    const rng = this.rng;
    const tools = TOOLS.map((name) => {
      const description = sentence(rng, 300, 500);
      return {
        name,
        description,
        schema: {
          name,
          description,
          input_schema: {
            $schema: "https://json-schema.org/draft/2020-12/schema",
            type: "object",
            properties: {},
            required: [],
            additionalProperties: false,
          },
        },
      };
    });
    this.attachment({
      type: "prompt_snapshot",
      systemPrompt: Array.from({ length: 10 }, () => sentence(rng, 200, 400)),
      tools,
      cliPrefix: "You are a Claude agent, built on Anthropic's Claude Agent SDK.",
      reminderFold: false,
      systemTurns: true,
      toolChangeHeader: true,
      inlineTools: false,
      keptReminders: false,
      echoWireToolInputs: false,
      contextRendering: "announced",
    });
  }

  requestShape() {
    const rng = this.rng;
    this.shapeHash = rng.hex(64);
    const tools = TOOLS.map((name) => ({
      name,
      description: sentence(rng, 300, 400),
      input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
    }));
    this.bookkeeping({
      type: "api-request-shape",
      sessionId: this.sessionId,
      shapeHash: this.shapeHash,
      timestamp: this.stamp(),
      version: VERSION,
      shape: {
        system: [
          { type: "text", text: sentence(rng) },
          { type: "text", text: sentence(rng, 900, 1100) },
        ],
        tools,
      },
    });
  }

  requestBlob(role, text) {
    const message = { role, content: [{ type: "text", text }] };
    if (role === "system") message.output_config = { effort: "medium" };
    this.bookkeeping({ type: "api-request-blob", sessionId: this.sessionId, hash: this.rng.hex(64), message });
  }

  request() {
    const rng = this.rng;
    const id = rng.uuid();
    const params = {
      model: MODEL,
      betas: ["claude-code-20250219", "interleaved-thinking-2025-05-14", "context-management-2025-06-27"],
      max_tokens: 128000,
      thinking: { type: "adaptive", display: "omitted" },
      context_management: { edits: [{ type: "clear_thinking_20251015", keep: "all" }] },
      output_config: { effort: "medium" },
    };
    const line = {
      type: "api-request",
      sessionId: this.sessionId,
      id,
      timestamp: this.stamp(),
      version: VERSION,
      querySource: "sdk",
      shapeHash: this.shapeHash,
      params,
      thread: { type: "none" },
      echoWireToolInputs: false,
    };
    if (this.lastRequest) line.base = this.lastRequest;
    Object.assign(line, {
      keep: this.lastRequest ? 2 : 0,
      tail: [rng.hex(64), rng.hex(64)],
      cacheControl: [{ path: ["system", 0], value: { type: "ephemeral" } }],
      requestDigest: rng.hex(64),
    });
    this.bookkeeping(line);
    this.lastRequest = id;
    this.requests += 1;
    if (this.requests % SNAPSHOT_EVERY === 0) this.fullSnapshot();
  }

  latches() {
    this.bookkeeping({ type: "atis-latch", atis: "", sessionId: this.sessionId });
    this.bookkeeping({
      type: "api-request-route",
      provider: "customEndpoint",
      credential: "apiKey",
      sessionId: this.sessionId,
    });
  }

  userPrompt(text, imageBase64) {
    const rng = this.rng;
    this.bookkeeping({
      type: "queue-operation",
      operation: "enqueue",
      timestamp: this.stamp(),
      sessionId: this.sessionId,
      content: text,
    });
    this.bookkeeping({
      type: "queue-operation",
      operation: "dequeue",
      timestamp: this.stamp(1),
      sessionId: this.sessionId,
    });
    this.promptId = rng.uuid();
    this.lastPrompt = text;
    const content = imageBase64
      ? [
          { type: "text", text },
          { type: "image", source: { type: "base64", media_type: "image/png", data: imageBase64 } },
        ]
      : text;
    const position = { promptIndex: this.prompts, turnIndex: this.prompts + 1 };
    this.prompts += 1;
    this.lastConversation = this.chained((uuid) => ({
      promptId: this.promptId,
      type: "user",
      message: { role: "user", content },
      uuid,
      timestamp: this.stamp(),
      permissionMode: "default",
      promptSource: "sdk",
      sentAtMs: this.clock,
      rowSource: "local",
      turnOrigin: "sdk",
      turnPromptId: this.promptId,
      turnPosition: position,
    }));
  }

  /**
   * The first line of a sub-agent's transcript: the task its parent handed it.
   *
   * @param {string} text - The task.
   */
  subAgentPrompt(text) {
    this.lastConversation = this.chained((uuid) => ({
      promptId: this.promptId,
      type: "user",
      message: { role: "user", content: text },
      rowSource: "local",
      uuid,
      timestamp: this.stamp(),
      brief: false,
      toolLimits: null,
    }));
  }

  /**
   * One assistant message, written as Claude Code does: a line per content block, each repeating the message's id
   * and usage.
   *
   * @param {object[]} blocks - The message's content blocks.
   * @param {string} stopReason - Why the model stopped.
   * @returns {string[]} The uuid of each line.
   */
  assistant(blocks, stopReason) {
    const rng = this.rng;
    const id = `msg_${rng.hex(24)}`;
    const shared = usage(rng);
    const uuids = blocks.map((block, index) =>
      this.chained((uuid) => ({
        message: {
          id,
          type: "message",
          role: "assistant",
          model: MODEL,
          content: [block],
          stop_reason: stopReason,
          stop_sequence: null,
          usage: shared,
          stop_details: null,
        },
        ...(block.type === "tool_use" ? { toolInputStreamMs: rng.int(1, 900) } : {}),
        apiBlockIndex: index,
        requestId: `req_${rng.hex(24)}`,
        requestRef: this.lastRequest,
        requestedModel: MODEL,
        promptCacheRequested: "5m",
        type: "assistant",
        uuid,
        timestamp: this.stamp(rng.int(200, 4000)),
        effort: "medium",
        perTurnEffort: "medium",
        madeBy: "model",
      })),
    );
    this.lastConversation = uuids.at(-1);
    this.bookkeeping({
      type: "last-prompt",
      lastPrompt: this.lastPrompt,
      leafUuid: this.lastConversation,
      sessionId: this.sessionId,
    });
    return uuids;
  }

  toolResult(call, output, toolUseResult) {
    this.lastConversation = this.chained((uuid) => ({
      promptId: this.promptId,
      type: "user",
      message: {
        role: "user",
        content: [{ tool_use_id: call.id, type: "tool_result", content: output, is_error: false }],
      },
      uuid,
      timestamp: this.stamp(this.rng.int(50, 6000)),
      toolUseResult,
      sandboxed: false,
      sourceToolAssistantUUID: call.assistantUuid,
      toolResultScreened: false,
      permissionDecision: {
        decision: "accept",
        source: "user_permanent",
        reasonType: "rule",
        ruleSource: "userSettings",
      },
    }));
  }

  toolInput(name) {
    const rng = this.rng;
    const path = `${CWD}/src/${rng.pick(WORDS)}/${rng.pick(WORDS)}.js`;
    if (name === "Bash") return { command: `npm test -- ${rng.pick(WORDS)}`, description: sentence(rng, 3, 6) };
    if (name === "Edit") return { file_path: path, old_string: sentence(rng), new_string: sentence(rng) };
    if (name === "Read") return { file_path: path };
    return { pattern: rng.pick(WORDS), path: `${CWD}/src` };
  }

  /**
   * A tool call and its result, with the requests around them.
   *
   * @param {number} outputLength - Characters of tool output.
   */
  toolCycle(outputLength) {
    const rng = this.rng;
    const name = rng.pick(TOOLS);
    const id = `toolu_${rng.hex(24)}`;
    const blocks = rng.int(0, 9) < 3 ? [{ type: "text", text: sentence(rng) }] : [];
    blocks.push({ type: "tool_use", id, name, input: this.toolInput(name) });
    if (!this.usedTools.has(name)) {
      this.usedTools.add(name);
      this.bookkeeping({ type: "tools-used", tools: [...this.usedTools], sessionId: this.sessionId });
    }
    const assistantUuid = this.assistant(blocks, "tool_use").at(-1);
    this.latches();
    const output = logOutput(rng, outputLength);
    const result =
      name === "Read"
        ? {
            type: "text",
            file: {
              filePath: blocks.at(-1).input.file_path,
              content: output,
              numLines: output.split("\n").length,
              startLine: 1,
              totalLines: output.split("\n").length,
            },
          }
        : { stdout: output, stderr: "", interrupted: false, isImage: false, noOutputExpected: false };
    this.toolResult({ id, assistantUuid }, output, result);
    this.toolCalls += 1;
    this.request();
  }

  finalText() {
    this.assistant([{ type: "text", text: markdownReply(this.rng) }], "end_turn");
    this.latches();
  }

  sessionStart(prompt, imageBase64) {
    this.latches();
    this.userPrompt(prompt, imageBase64);
    this.sessionAttachments();
    this.bookkeeping({ type: "atis-latch", atis: "", sessionId: this.sessionId });
    this.contextAttachments();
    this.requestShape();
    this.requestBlob("user", sentence(this.rng, 80, 100));
    this.requestBlob("system", sentence(this.rng, 1200, 1400));
    this.request();
  }

  nextPrompt(text, imageBase64) {
    this.userPrompt(text, imageBase64);
    if (this.prompts % 10 === 0)
      this.attachment({ type: "date", date: "2026-12-17" }, this.systemRendered("Today's date is 2026-12-17."));
    this.requestBlob("user", text);
    this.request();
    this.latches();
  }

  costState() {
    this.bookkeeping({
      type: "cost-state",
      sessionId: this.sessionId,
      totalCostUSD: this.requests * 0.05,
      totalAPIDuration: this.requests * 900,
      totalAPIDurationWithoutRetries: this.requests * 880,
      totalToolDuration: this.toolCalls * 400,
      totalLinesAdded: 0,
      totalLinesRemoved: 0,
      totalDuration: this.clock - START,
      startTime: START,
      modelUsage: {
        [MODEL]: {
          inputTokens: this.requests * 12000,
          outputTokens: this.requests * 300,
          thinkingTokens: 0,
          cacheReadInputTokens: 0,
          cacheCreationInputTokens: 0,
          cacheCreationEphemeral5mInputTokens: 0,
          cacheCreationEphemeral1hInputTokens: 0,
          webSearchRequests: 0,
          costUSD: this.requests * 0.05,
        },
      },
      hasUnknownModelCost: false,
    });
  }
}

/**
 * Pi's session file lines: a session header, then entries chained by id and parentId.
 */
class PiTranscript {
  /**
   * @param {{rng: Random, sink: {push: (line: object) => void}, clock: number, leaf?: string}} options - Where lines
   *   go, the clock and the entry they follow.
   */
  constructor({ rng, sink, clock, leaf = null }) {
    Object.assign(this, { rng, sink, clock, leaf });
    this.lastConversation = null;
    this.calls = 0;
  }

  stamp(step = this.rng.int(5, 400)) {
    this.clock += step;
    return new Date(this.clock).toISOString();
  }

  entry(type, fields) {
    const id = this.rng.hex(8);
    this.sink.push({ type, id, parentId: this.leaf, timestamp: this.stamp(), ...fields });
    this.leaf = id;
    return id;
  }

  start(sessionId) {
    this.sink.push({ type: "session", version: 3, id: sessionId, timestamp: this.stamp(), cwd: CWD });
    this.entry("model_change", { provider: "fake", modelId: "fake-model" });
    this.entry("thinking_level_change", { thinkingLevel: "off" });
  }

  message(message) {
    this.lastConversation = this.entry("message", { message: { ...message, timestamp: this.clock } });
  }

  user(text, imageBase64) {
    const content = [{ type: "text", text }];
    if (imageBase64) content.push({ type: "image", data: imageBase64, mimeType: "image/png" });
    this.message({ role: "user", content });
  }

  assistant(content, stopReason) {
    const rng = this.rng;
    const input = rng.int(1000, 90000);
    const output = rng.int(10, 2000);
    const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
    this.message({
      role: "assistant",
      content,
      api: "openai-completions",
      provider: "fake",
      model: "fake-model",
      usage: { input, output, cacheRead: 0, cacheWrite: 0, totalTokens: input + output, cost },
      stopReason,
      responseId: `chatcmpl-${rng.hex(12)}`,
    });
  }

  toolCycle(outputLength) {
    const id = `call_${this.rng.hex(12)}`;
    this.assistant(
      [{ type: "toolCall", id, name: "bash", arguments: { command: `npm test -- ${this.rng.pick(WORDS)}` } }],
      "toolUse",
    );
    this.message({
      role: "toolResult",
      toolCallId: id,
      toolName: "bash",
      content: [{ type: "text", text: logOutput(this.rng, outputLength) }],
      isError: false,
    });
    this.calls += 1;
  }

  finalText() {
    this.assistant([{ type: "text", text: markdownReply(this.rng) }], "stop");
  }
}

function regularOutputLength(rng) {
  return Math.round(200 * 2 ** (rng.int(0, 600) / 100));
}

function longOutputLength(rng, calls) {
  return (calls + 1) % BIG_OUTPUT_EVERY === 0 ? rng.int(1_500_000, 3_000_000) : regularOutputLength(rng);
}

function claudeLongTurns(transcript, sink) {
  const rng = transcript.rng;
  let turn = 0;
  while (sink.lines < LONG_LINES) {
    turn += 1;
    const image = turn % IMAGE_EVERY === 0 ? pngBase64(rng) : undefined;
    transcript.nextPrompt(sentence(rng), image);
    const calls = rng.int(1, 8);
    for (let call = 0; call < calls; call += 1) transcript.toolCycle(longOutputLength(rng, transcript.toolCalls));
    transcript.finalText();
  }
}

function claudeSubAgent(rng, folder, parent, index) {
  const agentId = parent.agentIds[index];
  const sink = new FileSink(join(folder, `agent-${agentId}.jsonl`));
  const transcript = new ClaudeTranscript({
    rng,
    sink,
    sessionId: parent.sessionId,
    clock: parent.clock + index,
    agentId,
  });
  transcript.subAgentPrompt(`Sub-task ${index + 1}: ${sentence(rng)}`);
  transcript.attachment({ type: "date", date: "2026-12-17" }, transcript.systemRendered("Today's date is 2026-12-17."));
  transcript.requestShape();
  transcript.requestBlob("user", sentence(rng));
  transcript.request();
  for (let call = 0; call < 3; call += 1) transcript.toolCycle(regularOutputLength(rng));
  sink.close();
  const meta = {
    agentType: "general-purpose",
    isBuiltIn: true,
    launchedWithDefaults: true,
    description: `Sub-task ${index + 1}`,
    toolUseId: parent.calls[index],
    spawnDepth: 1,
    requestShape: "background",
    requestNonInteractive: true,
    model: MODEL,
    modelNotNamed: true,
    pickedEffortModel: MODEL,
  };
  writeFileSync(join(folder, `agent-${agentId}.meta.json`), JSON.stringify(meta));
  return { agentId, transcript };
}

function launchSubAgents(transcript, agentIds, sessionDir) {
  const rng = transcript.rng;
  const calls = agentIds.map((_, index) => ({
    type: "tool_use",
    id: `toolu_${rng.hex(24)}`,
    name: "Agent",
    input: {
      description: `Sub-task ${index + 1}`,
      prompt: sentence(rng),
      subagent_type: "general-purpose",
      run_in_background: true,
    },
  }));
  transcript.usedTools.add("Agent");
  transcript.bookkeeping({ type: "tools-used", tools: ["Agent"], sessionId: transcript.sessionId });
  const uuids = transcript.assistant(calls, "tool_use");
  transcript.latches();
  calls.forEach((call, index) => {
    const agentId = agentIds[index];
    const text = `Async agent launched successfully. agentId: ${agentId}`;
    const result = {
      isAsync: true,
      status: "async_launched",
      agentId,
      description: call.input.description,
      resolvedModel: MODEL,
      prompt: call.input.prompt,
      outputFile: `/tmp/claude-0/-work/${sessionDir}/tasks/${agentId}.output`,
      canReadOutputFile: true,
      canContinueAgent: true,
    };
    transcript.toolResult({ id: call.id, assistantUuid: uuids[index] }, text, result);
  });
  transcript.request();
  return calls.map((call) => call.id);
}

function fileRecord(dir, path, sink, transcript, extra = {}) {
  return {
    path,
    lines: sink.lines,
    bytes: statSync(join(dir, path)).size,
    leafId: transcript.leaf,
    lastConversationId: transcript.lastConversation,
    ...extra,
  };
}

function writeClaude(scenario, rng, dir) {
  const sessionId = rng.uuid();
  const path = join("-work", `${sessionId}.jsonl`);
  const sink = new FileSink(join(dir, path));
  const transcript = new ClaudeTranscript({ rng, sink, sessionId, clock: START });
  transcript.sessionStart(sentence(rng));
  if (scenario === "short") {
    transcript.toolCycle(regularOutputLength(rng));
    transcript.finalText();
    transcript.costState();
  }
  if (scenario === "long") claudeLongTurns(transcript, sink);
  const subAgents = [];
  if (scenario === "subagents") {
    const agentRng = new Random(rng.u32());
    const agentIds = Array.from({ length: SUB_AGENTS }, () => `a${agentRng.hex(16)}`);
    const calls = launchSubAgents(transcript, agentIds, sessionId);
    transcript.finalText();
    const folder = join(dir, "-work", sessionId, "subagents");
    const parent = { sessionId, clock: transcript.clock, calls, agentIds };
    for (let index = 0; index < SUB_AGENTS; index += 1) {
      const sub = claudeSubAgent(new Random(rng.u32()), folder, parent, index);
      const subPath = join("-work", sessionId, "subagents", `agent-${sub.agentId}.jsonl`);
      subAgents.push(
        fileRecord(dir, subPath, sub.transcript.sink, sub.transcript, { sessionId, agentId: sub.agentId }),
      );
    }
  }
  sink.close();
  return [fileRecord(dir, path, sink, transcript, { sessionId }), ...subAgents];
}

function writePi(scenario, rng, dir) {
  const sessionId = rng.uuid();
  const stamp = new Date(START).toISOString().replace(/[:.]/g, "-");
  const path = join("--work--", `${stamp}_${sessionId}.jsonl`);
  const sink = new FileSink(join(dir, path));
  const transcript = new PiTranscript({ rng, sink, clock: START });
  transcript.start(sessionId);
  let turn = 0;
  do {
    turn += 1;
    const image = scenario === "long" && turn % IMAGE_EVERY === 0 ? pngBase64(rng) : undefined;
    transcript.user(sentence(rng), image);
    const calls = scenario === "long" ? rng.int(1, 8) : 1;
    for (let call = 0; call < calls; call += 1)
      transcript.toolCycle(scenario === "long" ? longOutputLength(rng, transcript.calls) : 13);
    transcript.finalText();
  } while (scenario === "long" && sink.lines < LONG_LINES);
  sink.close();
  return [fileRecord(dir, path, sink, transcript, { sessionId })];
}

/**
 * Writes one scenario's transcripts into `dir`, and its manifest beside them.
 *
 * @param {{scenario: "short"|"long"|"subagents", agent?: "claude"|"pi", seed: number, dir: string}} options - What to
 *   write, for which agent, from which seed, and where.
 * @returns {Promise<{scenario: string, agent: string, seed: number, files: {path: string, lines: number,
 *   bytes: number, leafId: string, lastConversationId: string, sessionId: string, agentId?: string}[]}>} The manifest:
 *   each file relative to `dir`, its line and byte counts, the id its last chained line carries and the id of its last
 *   conversation line.
 * @throws {Error} When the scenario or the agent is unknown, or Pi is asked for sub-agents.
 */
export async function writeScenario({ scenario, agent = "claude", seed, dir }) {
  if (!["short", "long", "subagents"].includes(scenario)) throw new Error(`unknown scenario ${scenario}`);
  if (!["claude", "pi"].includes(agent)) throw new Error(`unknown agent ${agent}`);
  if (agent === "pi" && scenario === "subagents") throw new Error("Pi has no sub-agents");
  const rng = new Random(seed);
  const files = agent === "claude" ? writeClaude(scenario, rng, dir) : writePi(scenario, rng, dir);
  const manifest = { scenario, agent, seed, files };
  writeFileSync(join(dir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

function* claudeWork(transcript) {
  const rng = transcript.rng;
  for (;;) {
    if (!transcript.agentId) transcript.nextPrompt(sentence(rng));
    const calls = rng.int(1, 6);
    for (let call = 0; call < calls; call += 1) transcript.toolCycle(regularOutputLength(rng));
    transcript.finalText();
    yield;
  }
}

function* piWork(transcript) {
  const rng = transcript.rng;
  for (;;) {
    transcript.user(sentence(rng));
    const calls = rng.int(1, 6);
    for (let call = 0; call < calls; call += 1) transcript.toolCycle(regularOutputLength(rng));
    transcript.finalText();
    yield;
  }
}

function worker(agent, file, rng) {
  const sink = new QueueSink();
  const clock = Date.now();
  const transcript =
    agent === "pi"
      ? new PiTranscript({ rng, sink, clock, leaf: file.leafId })
      : new ClaudeTranscript({ rng, sink, sessionId: file.sessionId, clock, leaf: file.leafId, agentId: file.agentId });
  const work = agent === "pi" ? piWork(transcript) : claudeWork(transcript);
  return {
    next() {
      if (sink.queue.length === 0) work.next();
      return sink.queue.shift();
    },
  };
}

function conversationId(line) {
  if (line.type === "user" || line.type === "assistant") return line.uuid;
  if (line.type === "message") return line.id;
  return undefined;
}

/**
 * Appends lines to every file of a written scenario at once, `rate` lines a second to each, as a working agent and
 * its sub-agents do, continuing each file's chain from its manifest leaf.
 *
 * @param {{dir: string, manifest: {agent: string, files: {path: string, leafId: string, sessionId?: string,
 *   agentId?: string}[]}, seconds: number, rate: number, seed: number}} options - The scenario's folder and manifest,
 *   how long to write, how many lines a second to each file, and the seed of the new lines' content.
 * @returns {Promise<{file: string, id: string, t: number}[]>} Each conversation line written: its file, its id and the
 *   epoch milliseconds right after it was written.
 */
export async function appendLines({ dir, manifest, seconds, rate, seed }) {
  const rng = new Random(seed);
  const writers = manifest.files.map((file) => ({
    file,
    next: worker(manifest.agent, file, new Random(rng.u32())).next,
  }));
  const writes = [];
  const begin = Date.now();
  const ticks = Math.round(seconds * rate);
  for (let tick = 0; tick < ticks; tick += 1) {
    const due = begin + (tick * 1000) / rate;
    if (due > Date.now()) await new Promise((resolve) => setTimeout(resolve, due - Date.now()));
    for (const writer of writers) {
      const line = writer.next();
      appendFileSync(join(dir, writer.file.path), `${JSON.stringify(line)}\n`);
      const id = conversationId(line);
      if (id) writes.push({ file: writer.file.path, id, t: Date.now() });
    }
  }
  return writes;
}

async function main(argv) {
  const [command, ...rest] = argv;
  const { values } = parseArgs({
    args: rest,
    options: {
      scenario: { type: "string" },
      agent: { type: "string", default: "claude" },
      seed: { type: "string", default: "1" },
      out: { type: "string" },
      dir: { type: "string" },
      seconds: { type: "string", default: "8" },
      rate: { type: "string", default: "8" },
    },
  });
  if (command === "write") {
    const manifest = await writeScenario({
      scenario: values.scenario,
      agent: values.agent,
      seed: Number(values.seed),
      dir: values.out,
    });
    process.stdout.write(`${JSON.stringify(manifest)}\n`);
    return;
  }
  if (command === "append") {
    const manifest = JSON.parse(readFileSync(join(values.dir, "manifest.json"), "utf8"));
    const writes = await appendLines({
      dir: values.dir,
      manifest,
      seconds: Number(values.seconds),
      rate: Number(values.rate),
      seed: Number(values.seed),
    });
    process.stdout.write(writes.map((write) => `${JSON.stringify(write)}\n`).join(""));
    return;
  }
  throw new Error("usage: node generate.mjs write|append [options]");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
