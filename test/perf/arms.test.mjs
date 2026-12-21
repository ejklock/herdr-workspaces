import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import {
  appendFileSync,
  closeSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { turnsFromLines } from "./control-reader.mjs";
import { appendLines, writeScenario } from "./generate.mjs";
import { parseFollowOutput } from "./arms/sh-follow.mjs";
import {
  BOOKKEEPING_ATTACHMENT_TYPES,
  BOOKKEEPING_LINE_TYPES,
  DEFAULT_BUDGET,
  OVERSIZED_PART_BYTES,
  elideRange,
  scanUsage,
} from "./arms/elide-reference.mjs";

// Test design for the reference filter. Each row names its case; the arms are held to this filter below.
//
// | Case                    | Level | Input                                       | Asserts                                          |
// | whole lines only        | unit  | two lines and a partial third               | two lines with byte ranges, next after the 2nd   |
// | multibyte ranges        | unit  | a line with a two-byte character            | ranges count bytes, not characters               |
// | image reference         | unit  | a base64 image part                         | reference with the data's exact byte range       |
// | oversize boundary       | unit  | strings of 64 KiB and 64 KiB + 1            | the first kept, the second a reference           |
// | oversize key            | unit  | an object key longer than 64 KiB            | kept                                             |
// | bookkeeping             | unit  | every listed type, assistant, attachments   | listed dropped, others kept                      |
// | nested type             | unit  | `type` inside message and inside a string   | does not decide the line type                    |
// | escapes                 | unit  | escaped quotes and backslashes              | string ends where the JSON string ends           |
// | unterminated string     | unit  | a line with an open string                  | delivered unchanged                              |
// | shape mismatch          | unit  | an image part with spaces or other key order| not an image reference; oversize rule applies    |
// | alignment               | unit  | a range that starts in the middle of a line | the first record is dropped                      |
// | budget                  | unit  | lines past the byte budget                  | stops after the line that crossed it, `more`     |

const text = (value) => Buffer.from(value, "utf8");
const range = (value, base = 0) => elideRange(text(value), { base });
const decoded = (result) =>
  result.lines.map((line) => ({ start: line.start, end: line.end, text: line.text.toString("utf8") }));

function imagePart(data, mediaType = "image/png") {
  return `{"type":"image","source":{"type":"base64","media_type":"${mediaType}","data":"${data}"}}`;
}

test("only whole lines are delivered, each with its byte range, and a partial last line waits", () => {
  const result = range('{"a":1}\n{"b":2}\n{"c":', 100);
  assert.deepEqual(decoded(result), [
    { start: 100, end: 108, text: '{"a":1}' },
    { start: 108, end: 116, text: '{"b":2}' },
  ]);
  assert.equal(result.next, 116);
  assert.equal(result.first, 100);
  assert.equal(result.more, false);
});

test("a range without a complete line delivers nothing and stays where it was", () => {
  const result = range('{"partial":', 40);
  assert.deepEqual(result.lines, []);
  assert.equal(result.next, 40);
  assert.equal(result.first, undefined);
});

test("byte ranges count bytes, not characters", () => {
  const result = range('{"a":"é"}\n{"b":1}\n', 0);
  assert.deepEqual(
    decoded(result).map(({ start, end }) => [start, end]),
    [
      [0, 11],
      [11, 19],
    ],
  );
});

test("a base64 image part becomes a reference holding the exact byte range of its data", () => {
  const line = `{"message":{"content":[{"type":"text","text":"hi"},${imagePart("QUJDRA==")}]},"uuid":"u1"}`;
  const result = range(`${line}\n`, 1000);
  const data = 1000 + text(line).indexOf("QUJDRA==");
  assert.deepEqual(decoded(result), [
    {
      start: 1000,
      end: 1000 + text(line).length + 1,
      text:
        `{"message":{"content":[{"type":"text","text":"hi"},` +
        `{"image":{"line":1000,"start":${data},"end":${data + 8},"media_type":"image/png","bytes":4}}]},"uuid":"u1"}`,
    },
  ]);
});

test("the decoded size of an image drops its padding", () => {
  const sizes = ["QQ==", "QUI=", "QUJD", ""].map(
    (data) => JSON.parse(range(`${imagePart(data)}\n`).lines[0].text.toString()).image.bytes,
  );
  assert.deepEqual(sizes, [1, 2, 3, 0]);
});

test("a string of 64 KiB stays and one byte more becomes a reference with its size and range", () => {
  const kept = "a".repeat(OVERSIZED_PART_BYTES);
  const cut = "b".repeat(OVERSIZED_PART_BYTES + 1);
  const line = `{"stdout":"${kept}","other":"${cut}","tail":1}`;
  const result = range(`${line}\n`, 7);
  const start = 7 + text(line).indexOf(cut);
  assert.equal(
    result.lines[0].text.toString(),
    `{"stdout":"${kept}","other":{"elided":{"line":7,"start":${start},"end":${start + cut.length},"bytes":${cut.length}}},"tail":1}`,
  );
});

test("an object key longer than 64 KiB is kept", () => {
  const line = `{"${"k".repeat(OVERSIZED_PART_BYTES + 5)}":1}`;
  assert.equal(range(`${line}\n`).lines[0].text.toString(), line);
});

test("escaped quotes and backslashes do not end a string and count as written", () => {
  const body = 'say \\"hi\\" \\\\'.repeat(9000);
  const line = `{"a":"${body}","b":"x"}`;
  const result = range(`${line}\n`);
  assert.equal(body.length > OVERSIZED_PART_BYTES, true);
  assert.deepEqual(JSON.parse(result.lines[0].text.toString()), {
    a: { elided: { line: 0, start: 6, end: 6 + body.length, bytes: body.length } },
    b: "x",
  });
});

test("every bookkeeping line type is dropped and the conversation lines stay", () => {
  const lines = [
    ...BOOKKEEPING_LINE_TYPES.map((type) => `{"sessionId":"s","type":"${type}","extra":{"type":"assistant"}}`),
    '{"type":"assistant","message":{"type":"message","content":[]},"uuid":"keep-1"}',
    '{"type":"user","uuid":"keep-2"}',
    '{"type":"cost-state","totalCostUSD":1}',
    '{"type":"system","subtype":"turn_duration"}',
  ];
  const result = range(`${lines.join("\n")}\n`);
  assert.deepEqual(
    decoded(result).map((line) => JSON.parse(line.text).type),
    ["assistant", "user", "cost-state", "system"],
  );
});

test("an attachment is dropped only for the kinds the harness writes as context", () => {
  const kinds = [...BOOKKEEPING_ATTACHMENT_TYPES, "queued_command", "edited_text_file"];
  const lines = kinds.map((kind) => `{"type":"attachment","attachment":{"type":"${kind}"},"uuid":"${kind}"}`);
  const result = range(`${lines.join("\n")}\n`);
  assert.deepEqual(
    decoded(result).map((line) => JSON.parse(line.text).uuid),
    ["queued_command", "edited_text_file"],
  );
});

test("a type nested in the message or written inside a string does not decide the line type", () => {
  const lines = [
    '{"message":{"type":"api-request"},"type":"assistant","uuid":"a"}',
    '{"note":"\\"type\\":\\"api-request\\"","type":"user","uuid":"b"}',
    '{"data":{"type":"last-prompt"},"uuid":"c"}',
    '{"type":"api-request","message":{"type":"assistant"}}',
  ];
  const result = range(`${lines.join("\n")}\n`);
  assert.deepEqual(
    decoded(result).map((line) => JSON.parse(line.text).uuid),
    ["a", "b", "c"],
  );
});

test("a line whose string never closes is delivered unchanged", () => {
  const line = `{"type":"api-request","note":"${"x".repeat(OVERSIZED_PART_BYTES + 10)}`;
  const result = range(`${line}\n`);
  assert.equal(result.lines[0].text.toString(), line);
});

test("an image part written with other spacing or key order is not an image reference", () => {
  const spaced = `{"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "QQ=="}}`;
  const reordered = `{"source":{"type":"base64","media_type":"image/png","data":"QQ=="},"type":"image"}`;
  const huge = "A".repeat(OVERSIZED_PART_BYTES + 1);
  const bigReordered = `{"source":{"data":"${huge}","type":"base64","media_type":"image/png"},"type":"image"}`;
  const result = range(`${spaced}\n${reordered}\n${bigReordered}\n`);
  assert.equal(result.lines[0].text.toString(), spaced);
  assert.equal(result.lines[1].text.toString(), reordered);
  const third = JSON.parse(result.lines[2].text.toString());
  assert.equal(third.source.data.elided.bytes, huge.length);
  assert.equal(third.source.data.image, undefined);
});

test("an image whose media type holds an escape falls back to the oversize rule", () => {
  const data = "A".repeat(OVERSIZED_PART_BYTES + 1);
  const part = imagePart(data, "image\\/png");
  const result = range(`{"c":[${part}]}\n`);
  assert.equal(JSON.parse(result.lines[0].text.toString()).c[0].source.data.elided.bytes, data.length);
});

test("a range that starts inside a line drops that first record and reports where the first whole line starts", () => {
  const result = elideRange(text('rest of a line\n{"a":1}\n{"b":2}\n'), { base: 99, alignStart: true });
  assert.deepEqual(
    decoded(result).map(({ start, text: line }) => [start, line]),
    [
      [114, '{"a":1}'],
      [122, '{"b":2}'],
    ],
  );
  assert.equal(result.first, 114);
});

test("a range that starts on a line boundary drops only the newline that precedes it", () => {
  const result = elideRange(text('\n{"a":1}\n'), { base: 9, alignStart: true });
  assert.deepEqual(
    decoded(result).map(({ start }) => start),
    [10],
  );
});

test("the first whole line of a range counts even when the line is dropped", () => {
  const result = range('{"type":"atis-latch"}\n{"type":"user"}\n', 5);
  assert.equal(result.first, 5);
  assert.equal(result.lines[0].start, 27);
});

test("lines stop after the one that crosses the byte budget, and the range is marked as having more", () => {
  const lines = ['{"n":1}', '{"n":2}', '{"n":3}'].map((line) => `${line}\n`).join("");
  const result = elideRange(text(lines), { budget: 9 });
  assert.deepEqual(
    decoded(result).map((line) => line.text),
    ['{"n":1}', '{"n":2}'],
  );
  assert.equal(result.next, 16);
  assert.equal(result.more, true);
});

// Test design for the usage scan.
//
// | Case               | Input                                        | Asserts                                  |
// | repeated message   | one message id and request id on three lines | counted once, first line's numbers       |
// | distinct messages  | same id, other request id                    | counted twice                            |
// | checkpoint         | scan split in two with the recent keys       | totals equal the single scan             |
// | partial last line  | a line without its newline                   | not counted; next stops before it        |
// | no usage           | user lines, a malformed line                 | ignored                                  |

function assistantLine(id, requestId, usage) {
  return `${JSON.stringify({ type: "assistant", requestId, message: { id, role: "assistant", content: [], usage } })}\n`;
}

test("a message repeated across lines is counted once, with the numbers of its first line", () => {
  const first = { input_tokens: 10, output_tokens: 1, cache_creation_input_tokens: 5, cache_read_input_tokens: 7 };
  const later = { input_tokens: 10, output_tokens: 99, cache_creation_input_tokens: 5, cache_read_input_tokens: 7 };
  const data =
    assistantLine("msg_1", "req_1", first) +
    assistantLine("msg_1", "req_1", later) +
    assistantLine("msg_1", "req_1", later);
  const result = scanUsage(text(data));
  assert.deepEqual(
    [
      result.messages,
      result.input_tokens,
      result.output_tokens,
      result.cache_creation_input_tokens,
      result.cache_read_input_tokens,
    ],
    [1, 10, 1, 5, 7],
  );
  assert.equal(result.next, text(data).length);
});

test("the same message id under another request id is another message", () => {
  const usage = { input_tokens: 1, output_tokens: 2 };
  const result = scanUsage(text(assistantLine("msg_1", "req_1", usage) + assistantLine("msg_1", "req_2", usage)));
  assert.deepEqual([result.messages, result.input_tokens, result.output_tokens], [2, 2, 4]);
});

test("a scan resumed from a checkpoint with its recent keys counts what one scan counts", () => {
  const usage = (n) => ({ input_tokens: n, output_tokens: 1 });
  const data = text(
    assistantLine("msg_1", "req_1", usage(1)) +
      assistantLine("msg_2", "req_2", usage(2)) +
      assistantLine("msg_2", "req_2", usage(2)) +
      assistantLine("msg_3", "req_3", usage(3)),
  );
  const cut = data.indexOf("msg_2") + 30;
  const split = data.indexOf("\n", cut) + 1;
  const head = scanUsage(data.subarray(0, split));
  const tail = scanUsage(data.subarray(split), { recent: head.recent, base: split });
  const whole = scanUsage(data);
  assert.deepEqual(
    [head.messages + tail.messages, head.input_tokens + tail.input_tokens, head.output_tokens + tail.output_tokens],
    [whole.messages, whole.input_tokens, whole.output_tokens],
  );
  assert.equal(whole.messages, 3);
  assert.equal(tail.next, data.length);
});

test("a line without its newline is not counted and the scan stops before it", () => {
  const whole = assistantLine("msg_1", "req_1", { input_tokens: 4 });
  const partial = assistantLine("msg_2", "req_2", { input_tokens: 8 }).slice(0, -1);
  const result = scanUsage(text(whole + partial));
  assert.deepEqual([result.messages, result.input_tokens, result.next], [1, 4, text(whole).length]);
});

test("lines without usage and lines that are not JSON add nothing", () => {
  const data =
    '{"type":"user","message":{"role":"user","content":"hi"}}\nnot json at all "usage"\n{"message":{"id":"msg_9","usage":{"input_tokens":3}}\n';
  const result = scanUsage(text(data));
  assert.deepEqual([result.messages, result.input_tokens], [0, 0]);
  assert.equal(result.next, text(data).length);
});

// The follow arms. Each arm is held to the reference filter above, on this machine, through its public surface: the
// command it sends (`followRange`, `usageScan`, `createRunner`) and the reader it builds (`createReader`).
//
// Test design for the arms.
//
// | Case                      | Level       | Input                                          | Asserts                                      |
// | parity on short           | integration | the short transcript from byte 0               | lines, ranges, references equal the reference|
// | parity on sub-agents      | integration | 11 files at once, from 0, tail and before      | same, file by file                           |
// | parity on long            | integration | the first 12 MiB of the long transcript, budget| same across `more` continuations             |
// | parity on an appended range| integration| lines appended after a first read              | the new range equals the reference's         |
// | split line                | integration | a line written in two halves                   | delivered once, whole, after the second half |
// | no growth                 | integration | a file that does not grow, 1 s wait            | nothing, after about the wait                |
// | 64 KiB boundary           | integration | strings of 64 KiB and 64 KiB + 1               | kept / reference, as the reference           |
// | usage                     | integration | repeated messages, a resumed scan              | totals, next and recent equal the reference  |
// | hostile arguments         | integration | `../x`, `$(touch ...)`, newline, `..`, symlink | non-zero exit, nothing on stdout, nothing run|
// | supersede                 | integration | the wanted files change during a wait          | the pending follow answers for the new files |
// | retry                     | integration | the transport fails twice, then works          | the follow succeeds; a third failure rejects |
// | refused arguments         | integration | a root that is not absolute, a bad where       | exit 2                                       |

const SESSION = "11111111-2222-4333-8444-555555555555";
const ARTIFACTS = process.env.PERF_ARTIFACTS ?? `/tmp/claude-${process.getuid()}/perf/artifacts`;

function scratch(prefix = "perf-arms-") {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** The transport of the mod on this machine: `exec(cmd, args, {timeout})`, rejecting with the exit code on failure. */
function localExec(env = process.env) {
  return (cmd, args, { timeout = 60 } = {}) =>
    new Promise((resolve, reject) => {
      const child = spawn(cmd, args, { env, stdio: ["ignore", "pipe", "pipe"] });
      const out = [];
      const err = [];
      const timer = setTimeout(() => child.kill("SIGKILL"), timeout * 1000);
      child.stdout.on("data", (chunk) => out.push(chunk));
      child.stderr.on("data", (chunk) => err.push(chunk));
      child.on("error", reject);
      child.on("close", (code) => {
        clearTimeout(timer);
        const stdout = Buffer.concat(out);
        const stderr = Buffer.concat(err);
        if (code === 0) resolve({ stdout, stderr });
        else
          reject(
            Object.assign(new Error(`${cmd} exited ${code}: ${stderr.toString().slice(0, 200)}`), {
              code,
              stdout,
              stderr,
            }),
          );
      });
    });
}

/** The transport's file write on this machine: `put(path, bytes, {on})`. */
async function localPut(path, bytes) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
}

function readBytes(path, from, to) {
  const buffer = Buffer.alloc(Math.max(0, to - from));
  const fd = openSync(path, "r");
  try {
    readSync(fd, buffer, 0, buffer.length, from);
  } finally {
    closeSync(fd);
  }
  return buffer;
}

/** What the reference gives for one wanted file, computed here from the bytes, not from the arm. */
function reference(path, where, budget) {
  const size = statSync(path).size;
  const [kind, first, second] = where.split(":");
  const plain = /^\d+$/.test(where);
  if (plain) {
    const from = Number(where);
    return { size, plain, ...elideRange(readBytes(path, from, size), { base: from, budget }) };
  }
  const to = kind === "tail" ? size : Math.min(Number(first), size);
  const width = Number(kind === "tail" ? first : second);
  const start = Math.max(0, to - width);
  const from = start > 0 ? start - 1 : 0;
  return { size, plain, ...elideRange(readBytes(path, from, to), { base: from, alignStart: start > 0, budget }) };
}

const shown = (lines) =>
  lines.map((line) => ({ start: line.start, end: line.end, text: line.text.toString("latin1") }));

async function assertParity(arm, { root, wanted, budget = DEFAULT_BUDGET, seconds = 0, exec, put }) {
  const got = await arm.followRange({ exec, put, on: undefined, root, seconds, budget, wanted });
  assert.deepEqual(got.shrunk, [], "no file shrank");
  wanted.forEach(({ path, where }, index) => {
    const want = reference(path, where, budget);
    const file = got.files.find((candidate) => candidate.index === index);
    if (want.plain && want.first === undefined) {
      assert.equal(file, undefined, `${path} ${where}: no whole line, nothing said`);
      return;
    }
    assert.ok(file, `${path} ${where}: answered`);
    assert.deepEqual(shown(file.lines), shown(want.lines), `${path} ${where}: lines`);
    assert.equal(file.next, want.next, `${path} ${where}: next`);
    assert.equal(file.first, want.first, `${path} ${where}: first`);
    assert.equal(file.more, want.more, `${path} ${where}: more`);
    assert.equal(file.size, want.size, `${path} ${where}: size`);
  });
}

let fixturesPromise;

/** The short and sub-agents scenarios and the first 12 MiB of the long one, written once for the whole file. */
function fixtures() {
  fixturesPromise ??= (async () => {
    const dir = scratch();
    const short = join(dir, "short");
    const subagents = join(dir, "subagents");
    const longFull = join(dir, "long-full");
    const shortManifest = await writeScenario({ scenario: "short", agent: "claude", seed: 1, dir: short });
    const subagentsManifest = await writeScenario({ scenario: "subagents", agent: "claude", seed: 1, dir: subagents });
    const longManifest = await writeScenario({ scenario: "long", agent: "claude", seed: 1, dir: longFull });
    const long = join(dir, "long");
    const name = longManifest.files[0].path;
    mkdirSync(dirname(join(long, name)), { recursive: true });
    writeFileSync(join(long, name), readBytes(join(longFull, name), 0, 12 << 20));
    rmSync(longFull, { recursive: true, force: true });
    return {
      dir,
      short: { root: short, files: shortManifest.files.map((file) => join(short, file.path)), manifest: shortManifest },
      subagents: {
        root: subagents,
        files: subagentsManifest.files.map((file) => join(subagents, file.path)),
        manifest: subagentsManifest,
      },
      long: { root: long, files: [join(long, name)] },
    };
  })();
  return fixturesPromise;
}

after(() => {
  if (fixturesPromise) fixturesPromise.then((state) => rmSync(state.dir, { recursive: true, force: true }));
});

/** A projects folder holding one transcript with the given text, and the transcript's path. */
function transcriptWith(content) {
  const root = scratch("perf-arms-root-");
  const path = join(root, "-work", `${SESSION}.jsonl`);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
  return { root, path };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The assertion of parity with the reference for the arm a context holds. */
const parityOf = (context) => (spec) => assertParity(context.arm, { exec: context.exec, put: context.put, ...spec });
const turnIds = (turns) => turns.map((turn) => turn.id);

/** The tests that hold an arm's answer for whole ranges of generated transcripts to the reference. */
function defineParityTests(name, context) {
  const parity = parityOf(context);

  test(`${name}: the short transcript from byte 0 is delivered as the reference delivers it`, async () => {
    const { short } = await fixtures();
    await parity({ root: short.root, wanted: [{ path: short.files[0], where: "0" }] });
  });

  test(`${name}: the sub-agents' eleven files, read from 0, from the tail and before a line, match the reference`, async () => {
    const { subagents } = await fixtures();
    const [main] = subagents.files;
    const mainSize = statSync(main).size;
    const wanted = [
      ...subagents.files.map((path) => ({ path, where: "0" })),
      { path: main, where: "tail:20000" },
      { path: subagents.files[1], where: "tail:1000000" },
      { path: main, where: `before:${mainSize - 30000}:9000` },
    ];
    await parity({ root: subagents.root, wanted });
  });

  test(`${name}: the long transcript's first 12 MiB match the reference, with images and multi-MB outputs elided`, async () => {
    const { long } = await fixtures();
    const [path] = long.files;
    const size = statSync(path).size;
    await parity({ root: long.root, wanted: [{ path, where: "0" }], budget: 1 << 20 });
    await parity({
      root: long.root,
      wanted: [
        { path, where: "tail:3000000" },
        { path, where: `before:${size - 7000000}:2000000` },
      ],
    });
    const delivered = reference(path, "0", DEFAULT_BUDGET);
    assert.ok(
      delivered.lines.some((line) => line.text.includes('{"image":{"line":')),
      "the range holds an image reference",
    );
    assert.ok(
      delivered.lines.some((line) => line.text.includes('{"elided":{"line":')),
      "the range holds an oversized reference",
    );
  });

  test(`${name}: a continuation after the budget stopped a file delivers the rest, so the pieces equal one pass`, async () => {
    const { long } = await fixtures();
    const [path] = long.files;
    const pieces = [];
    let from = 0;
    for (let pass = 0; pass < 100; pass += 1) {
      const got = await context.arm.followRange({
        exec: context.exec,
        put: context.put,
        root: long.root,
        seconds: 0,
        budget: 300000,
        wanted: [{ path, where: String(from) }],
      });
      const file = got.files[0];
      if (!file) break;
      pieces.push(...shown(file.lines));
      from = file.next;
      if (!file.more) break;
    }
    const whole = shown(reference(path, "0", Infinity).lines);
    assert.deepEqual(pieces, whole);
  });

  test(`${name}: lines appended after a first read arrive as the reference gives them for that range`, async () => {
    const { dir, subagents } = await fixtures();
    const copy = join(dir, "appended");
    const manifest = await writeScenario({ scenario: "subagents", agent: "claude", seed: 3, dir: copy });
    const files = manifest.files.map((file) => join(copy, file.path));
    const before = files.map((path) => statSync(path).size);
    await appendLines({ dir: copy, manifest, seconds: 1, rate: 12, seed: 5 });
    assert.ok(files.every((path, index) => statSync(path).size > before[index]));
    await parity({ root: copy, wanted: files.map((path, index) => ({ path, where: String(before[index]) })) });
    assert.ok(subagents.files.length > 0);
  });
}

/** The tests of the filter's rules on crafted transcripts, and of a line that is written in two halves. */
function defineFilterTests(name, context) {
  const parity = parityOf(context);

  test(`${name}: a line written in two halves arrives once, whole, after its second half`, async () => {
    const first = `${JSON.stringify({ type: "user", uuid: "aaaa", message: { role: "user", content: "one" } })}\n`;
    const second = JSON.stringify({
      type: "assistant",
      uuid: "bbbb",
      message: { role: "assistant", content: [{ type: "text", text: "two" }] },
    });
    const { root, path } = transcriptWith(first);
    try {
      const pending = context.arm.followRange({
        exec: context.exec,
        put: context.put,
        root,
        seconds: 4,
        budget: DEFAULT_BUDGET,
        wanted: [{ path, where: String(text(first).length) }],
      });
      await sleep(500);
      appendFileSync(path, second.slice(0, 20));
      await sleep(700);
      appendFileSync(path, `${second.slice(20)}\n`);
      const got = await pending;
      const lines = shown(got.files[0].lines);
      assert.deepEqual(lines, [
        { start: text(first).length, end: text(first).length + text(second).length + 1, text: second },
      ]);
      assert.equal(got.files[0].next, text(first).length + text(second).length + 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${name}: a file that does not grow answers nothing once the wait is over`, async () => {
    const { root, path } = transcriptWith('{"type":"user","uuid":"a"}\n');
    try {
      const started = Date.now();
      const got = await context.arm.followRange({
        exec: context.exec,
        put: context.put,
        root,
        seconds: 1,
        budget: DEFAULT_BUDGET,
        wanted: [{ path, where: "27" }],
      });
      const elapsed = Date.now() - started;
      assert.deepEqual(got, { files: [], shrunk: [] });
      assert.ok(elapsed >= 900, `waited ${elapsed} ms`);
      assert.ok(elapsed < 4000, `waited ${elapsed} ms`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${name}: a part of 64 KiB is kept and one of 64 KiB plus a byte becomes a reference, as the reference says`, async () => {
    const kept = "a".repeat(OVERSIZED_PART_BYTES);
    const cut = "b".repeat(OVERSIZED_PART_BYTES + 1);
    const line = (id, value) => `${JSON.stringify({ type: "user", uuid: id })}`.replace("}", `,"stdout":"${value}"}`);
    const content = `${line("k", kept)}\n${line("c", cut)}\n`;
    const { root, path } = transcriptWith(content);
    try {
      await parity({ root, wanted: [{ path, where: "0" }] });
      const got = await context.arm.followRange({
        exec: context.exec,
        put: context.put,
        root,
        seconds: 0,
        budget: DEFAULT_BUDGET,
        wanted: [{ path, where: "0" }],
      });
      const [one, two] = got.files[0].lines.map((candidate) => JSON.parse(candidate.text.toString()));
      assert.equal(one.stdout.length, OVERSIZED_PART_BYTES);
      assert.equal(two.stdout.elided.bytes, OVERSIZED_PART_BYTES + 1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${name}: an image line becomes a reference with the exact byte range of its data`, async () => {
    const data = "iVBORw0KGgo".repeat(40);
    const line = JSON.stringify({
      type: "user",
      uuid: "u",
      message: {
        role: "user",
        content: [
          { type: "text", text: "see" },
          { type: "image", source: { type: "base64", media_type: "image/png", data } },
        ],
      },
    });
    const lead = '{"type":"api-request"}\n';
    const { root, path } = transcriptWith(`${lead}${line}\n`);
    try {
      const got = await context.arm.followRange({
        exec: context.exec,
        put: context.put,
        root,
        seconds: 0,
        budget: DEFAULT_BUDGET,
        wanted: [{ path, where: "0" }],
      });
      const delivered = got.files[0].lines;
      assert.equal(delivered.length, 1);
      const start = text(lead).length + text(line).indexOf(data);
      assert.deepEqual(JSON.parse(delivered[0].text.toString()).message.content[1], {
        image: {
          line: text(lead).length,
          start,
          end: start + data.length,
          media_type: "image/png",
          bytes: Math.floor((data.length * 3) / 4),
        },
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${name}: every bookkeeping line type is dropped by the arm as by the reference`, async () => {
    const lines = [
      ...BOOKKEEPING_LINE_TYPES.map((type) => `{"type":"${type}","sessionId":"s"}`),
      ...BOOKKEEPING_ATTACHMENT_TYPES.map((kind) => `{"type":"attachment","attachment":{"type":"${kind}"},"uuid":"x"}`),
      '{"type":"attachment","attachment":{"type":"queued_command"},"uuid":"keep"}',
      '{"type":"cost-state","totalCostUSD":1}',
      '{"type":"assistant","message":{"type":"api-request"},"uuid":"keep-2"}',
    ];
    const { root, path } = transcriptWith(`${lines.join("\n")}\n`);
    try {
      await parity({ root, wanted: [{ path, where: "0" }] });
      const got = await context.arm.followRange({
        exec: context.exec,
        put: context.put,
        root,
        seconds: 0,
        budget: DEFAULT_BUDGET,
        wanted: [{ path, where: "0" }],
      });
      assert.equal(got.files[0].lines.length, 3);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${name}: crafted lines (escapes, spacing, an open string, a line with no JSON) are treated as the reference treats them`, async () => {
    const huge = "z".repeat(OVERSIZED_PART_BYTES + 50);
    const lines = [
      `{"type":"user","a":"say \\"hi\\" \\\\","b":"${huge}"}`,
      `{"type": "user", "uuid": "spaced", "big" : "${huge}"}`,
      `{"type":"user","note":"${"q".repeat(10)}`,
      "not json at all",
      "",
      `{"c":["${huge}","small"],"d":{"type":"attachment","attachment":{"type":"date"}}}`,
      `{"type":"attachment","attachment":{"data":"x","type":"date"}}`,
      `{"type":"user","message":{"content":[{"type":"image","source":{"type":"base64","media_type":"image/jpeg","data":"/9j/4AAQ=="}}]}}`,
    ];
    const { root, path } = transcriptWith(`${lines.join("\n")}\n`);
    try {
      await parity({ root, wanted: [{ path, where: "0" }] });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}

/** The tests of the usage scan. */
function defineUsageTests(name, context) {
  test(`${name}: the usage scan counts a repeated message once and a resumed scan adds what is new`, async () => {
    const { subagents, short } = await fixtures();
    for (const path of [subagents.files[0], short.files[0]]) {
      const root = path.startsWith(subagents.root) ? subagents.root : short.root;
      const bytes = readFileSync(path);
      const want = scanUsage(bytes);
      const got = await context.arm.usageScan({
        exec: context.exec,
        put: context.put,
        root,
        path,
        offset: 0,
        recent: [],
      });
      assert.deepEqual(got, want, `${path}: whole file`);
      const half = bytes.indexOf("\n", bytes.length >> 1) + 1;
      assert.equal(got.next, bytes.length);
      const cutHead = scanUsage(bytes.subarray(0, half));
      const tail = await context.arm.usageScan({
        exec: context.exec,
        put: context.put,
        root,
        path,
        offset: half,
        recent: cutHead.recent,
      });
      const wantTail = scanUsage(bytes.subarray(half), { base: half, recent: cutHead.recent });
      assert.deepEqual(tail, wantTail, `${path}: resumed scan`);
      assert.equal(cutHead.messages + tail.messages, want.messages, `${path}: pieces add up to one scan`);
    }
  });

  test(`${name}: the usage scan over repeated lines of one message counts it once`, async () => {
    const lines = [];
    for (let repeat = 0; repeat < 3; repeat += 1)
      lines.push(
        assistantLine("msg_a", "req_a", { input_tokens: 5, output_tokens: repeat + 1, cache_read_input_tokens: 9 }),
      );
    lines.push(assistantLine("msg_b", "req_b", { input_tokens: 2, output_tokens: 2 }));
    const { root, path } = transcriptWith(`${lines.join("")}{"type":"user"}\n`);
    try {
      const got = await context.arm.usageScan({
        exec: context.exec,
        put: context.put,
        root,
        path,
        offset: 0,
        recent: [],
      });
      assert.deepEqual([got.messages, got.input_tokens, got.output_tokens, got.cache_read_input_tokens], [2, 7, 3, 9]);
      assert.deepEqual(got.recent, ["msg_a:req_a", "msg_b:req_b"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}

/** The tests of the arguments an arm refuses, of the paths it will not read, and of a shrunk file. */
function defineRefusalTests(name, context) {
  const hostile = async (build) => {
    const root = scratch("perf-arms-hostile-");
    const outside = scratch("perf-arms-outside-");
    try {
      mkdirSync(join(root, "-work"), { recursive: true });
      writeFileSync(join(outside, "secret.jsonl"), '{"type":"user","uuid":"secret"}\n');
      const path = build({ root, outside });
      const run = await context.arm.createRunner({ exec: context.exec, put: context.put, on: undefined });
      let failure;
      try {
        await run(["follow", root, "1", "1000", path, "0"], { timeout: 10 });
      } catch (error) {
        failure = error;
      }
      assert.ok(failure, `${path} is refused`);
      assert.notEqual(failure.code, 0);
      assert.equal(failure.stdout.length, 0, "nothing was read");
      assert.equal(existsSync(join(outside, "pwned")), false, "no command ran");
      try {
        await run(["usage", root, path, "0"], { timeout: 10 });
        assert.fail("usage accepted the path too");
      } catch (error) {
        assert.notEqual(error.code, 0);
        assert.equal(error.stdout.length, 0);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  };

  // The file the path reaches exists under the root, and its leaf is a valid sub-agent name, so only the session
  // id (`..`) stands between the path and a read.
  test(`${name}: a session id of .. before a sub-agent file is refused with nothing read`, () =>
    hostile(({ root }) => {
      mkdirSync(join(root, "subagents"), { recursive: true });
      writeFileSync(join(root, "subagents", "agent-x.jsonl"), '{"type":"user","uuid":"reached"}\n');
      return `${root}/-work/../subagents/agent-x.jsonl`;
    }));

  test(`${name}: a session id holding a command substitution is refused and the command does not run`, () =>
    hostile(({ root, outside }) => join(root, "-work", `$(touch ${join(outside, "pwned")}).jsonl`)));

  test(`${name}: a session id with a newline is refused`, () =>
    hostile(({ root }) => join(root, "-work", `${SESSION}\n.jsonl`)));

  test(`${name}: a path that leaves its root through .. is refused`, () =>
    hostile(({ root }) => `${root}/-work/${SESSION}.jsonl/../../../../etc/passwd`));

  test(`${name}: a path that leaves its root through a symlink is refused`, () =>
    hostile(({ root, outside }) => {
      const path = join(root, "-work", `${SESSION}.jsonl`);
      symlinkSync(join(outside, "secret.jsonl"), path);
      return path;
    }));

  test(`${name}: a symlinked folder that leaves the root is refused`, () =>
    hostile(({ root, outside }) => {
      symlinkSync(outside, join(root, "-link"));
      mkdirSync(join(outside, SESSION), { recursive: true });
      copyFileSync(join(outside, "secret.jsonl"), join(outside, `${SESSION}.jsonl`));
      return join(root, "-link", `${SESSION}.jsonl`);
    }));

  test(`${name}: arguments that are not numbers, roots that are not absolute and unknown commands exit 2`, async () => {
    const { root, path } = transcriptWith('{"type":"user"}\n');
    try {
      const run = await context.arm.createRunner({ exec: context.exec, put: context.put, on: undefined });
      const attempts = [
        ["follow", "relative/root", "1", "1000", path, "0"],
        ["follow", root, "x", "1000", path, "0"],
        ["follow", root, "1", "1000", path, "tail:x"],
        ["follow", root, "1", "1000", path, "before:5"],
        ["follow", root, "1", "1000", path],
        ["usage", root, path, "-1"],
        ["frobnicate", root],
        [],
      ];
      for (const args of attempts) {
        await assert.rejects(
          run(args, { timeout: 10 }),
          (error) => error.code === 2 && error.stdout.length === 0,
          `exit 2 for ${JSON.stringify(args)}`,
        );
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${name}: a file shorter than the offset asked is reported as shrunk`, async () => {
    const { root, path } = transcriptWith('{"type":"user"}\n');
    try {
      const got = await context.arm.followRange({
        exec: context.exec,
        put: context.put,
        root,
        seconds: 0,
        budget: DEFAULT_BUDGET,
        wanted: [{ path, where: "500" }],
      });
      assert.deepEqual(got, { files: [], shrunk: [{ index: 0, size: 16 }] });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}

/** The tests of a reader built on the arm: open, follow, page, close, change of files and retry. */
function defineReaderTests(name, context) {
  const newReader = (root, files, extra = {}) => {
    const stats = { parseMs: 0, execs: 0, bytes: 0, execBusyMs: 0 };
    return {
      stats,
      reader: context.arm.createReader({
        exec: context.exec,
        put: context.put,
        files,
        root,
        interval: 50,
        stats,
        seconds: 2,
        backoffMs: 10,
        ...extra,
      }),
    };
  };

  test(`${name}: a reader opens on the latest turns, follows appended lines once each, and pages back`, async () => {
    const { dir } = await fixtures();
    const copy = join(dir, "reader");
    const manifest = await writeScenario({ scenario: "short", agent: "claude", seed: 4, dir: copy });
    const path = join(copy, manifest.files[0].path);
    const { reader } = newReader(copy, [path]);
    try {
      const opened = await reader.open();
      const want = turnsFromLines(path, readFileSync(path));
      assert.deepEqual(turnIds(opened), turnIds(want));
      const arrived = [];
      const collecting = (async () => {
        for (let turns = await reader.follow(); turns.length > 0; turns = await reader.follow())
          arrived.push(...turnIds(turns));
      })();
      const written = (await appendLines({ dir: copy, manifest, seconds: 1, rate: 6, seed: 9 })).map(
        (write) => write.id,
      );
      for (let waited = 0; waited < 60 && arrived.length < written.length; waited += 1) await sleep(100);
      reader.close();
      await collecting;
      assert.deepEqual(arrived, written, "each appended turn arrives once, in order");
      assert.deepEqual(await reader.page(path), [], "the window already starts at the file's first line");
    } finally {
      reader.close();
    }
  });

  test(`${name}: closing a reader ends a pending follow with no turns`, async () => {
    const { root, path } = transcriptWith('{"type":"user","uuid":"a","message":{"role":"user","content":"x"}}\n');
    const { reader } = newReader(root, [path]);
    try {
      await reader.open();
      let settled = false;
      const pending = reader.follow().then((turns) => {
        settled = true;
        return turns;
      });
      await sleep(400);
      assert.equal(settled, false, "the wait goes on while the file does not grow");
      reader.close();
      assert.deepEqual(await pending, []);
    } finally {
      reader.close();
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${name}: a change of the wanted files ends the pending wait and answers with the new files' latest turns`, async () => {
    const first = transcriptWith('{"type":"user","uuid":"a","message":{"role":"user","content":"x"}}\n');
    const second = transcriptWith('{"type":"user","uuid":"b","message":{"role":"user","content":"y"}}\n');
    const { reader } = newReader(first.root, [first.path], { seconds: 5 });
    try {
      await reader.open();
      const pending = reader.follow();
      await sleep(300);
      reader.setFiles([second.path], second.root);
      appendFileSync(first.path, '{"type":"assistant","uuid":"stale","message":{"role":"assistant","content":[]}}\n');
      assert.deepEqual(turnIds(await pending), ["b"]);
      appendFileSync(second.path, '{"type":"assistant","uuid":"c","message":{"role":"assistant","content":[]}}\n');
      assert.deepEqual(turnIds(await reader.follow()), ["c"]);
    } finally {
      reader.close();
      rmSync(first.root, { recursive: true, force: true });
      rmSync(second.root, { recursive: true, force: true });
    }
  });

  test(`${name}: a failing transport is retried with backoff and the third failure in a row is reported`, async () => {
    const { root, path } = transcriptWith('{"type":"user","uuid":"a","message":{"role":"user","content":"x"}}\n');
    let failures = 0;
    const flaky = (cmd, args, options) => {
      if (args.includes("follow") && failures > 0) {
        failures -= 1;
        return Promise.reject(
          Object.assign(new Error("transport lost"), { code: 255, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }),
        );
      }
      return context.exec(cmd, args, options);
    };
    const stats = { parseMs: 0, execs: 0, bytes: 0, execBusyMs: 0 };
    const reader = context.arm.createReader({
      exec: flaky,
      put: context.put,
      files: [path],
      root,
      interval: 50,
      stats,
      seconds: 1,
      backoffMs: 10,
      retries: 2,
    });
    try {
      await reader.open();
      failures = 2;
      appendFileSync(path, '{"type":"assistant","uuid":"b","message":{"role":"assistant","content":[]}}\n');
      assert.deepEqual(turnIds(await reader.follow()), ["b"]);
      failures = 3;
      appendFileSync(path, '{"type":"assistant","uuid":"c","message":{"role":"assistant","content":[]}}\n');
      await assert.rejects(reader.follow(), /transport lost/);
    } finally {
      reader.close();
      rmSync(root, { recursive: true, force: true });
    }
  });
}

/**
 * Defines every test of an arm that follows transcripts.
 *
 * @param {string} name - The arm's name, which starts each test's title.
 * @param {() => Promise<object>} load - Loads the arm's module.
 */
function defineArmTests(name, load) {
  const context = { arm: undefined, exec: undefined, put: localPut, home: undefined };
  before(async () => {
    context.arm = await load();
    context.home = scratch("perf-arms-home-");
    context.exec = localExec({ ...process.env, HOME: context.home });
  });
  after(() => rmSync(context.home, { recursive: true, force: true }));
  defineParityTests(name, context);
  defineFilterTests(name, context);
  defineUsageTests(name, context);
  defineRefusalTests(name, context);
  defineReaderTests(name, context);
}

defineArmTests("sh/awk arm", () => import("./arms/sh-follow.mjs"));
defineArmTests("rust arm", () => import("./arms/rust-follow.mjs"));

/** The Rust arm with the helper's look step set to `tick` milliseconds, loaded the way the harness loads `path#name`. */
function rustArmWithTick(tick, readerName) {
  return async () => {
    const module = await import("./arms/rust-follow.mjs");
    return {
      ...module,
      followRange: (options) => module.followRange({ ...options, tick }),
      createRunner: (options) => module.createRunner({ ...options, tick }),
      createReader: module[readerName],
    };
  };
}

defineArmTests("rust arm, 20 ms look step", rustArmWithTick(20, "createReaderTick20"));

// The look step of the Rust arm's helper.
//
// | Case               | Input                                                 | Asserts                                      |
// | 20 ms look step    | a line appended while the reader waits, eight times   | the median write-to-turn delay is under 80 ms, and below the 200 ms step's |

/** The median milliseconds from appending a line to the reader returning its turn, over eight lines a little apart. */
async function medianDelivery(createReader, exec) {
  const line = (id) =>
    `${JSON.stringify({ type: "assistant", uuid: id, message: { role: "assistant", content: [] } })}\n`;
  const { root, path } = transcriptWith(line("first"));
  const stats = { parseMs: 0, execs: 0, bytes: 0, execBusyMs: 0 };
  const reader = createReader({
    exec,
    put: localPut,
    files: [path],
    root,
    interval: 50,
    stats,
    seconds: 5,
    backoffMs: 10,
  });
  const written = new Map();
  const delays = [];
  try {
    await reader.open();
    const collecting = (async () => {
      for (let turns = await reader.follow(); turns.length > 0; turns = await reader.follow()) {
        const now = performance.now();
        for (const turn of turns) delays.push(now - written.get(turn.id));
      }
    })();
    for (let index = 0; index < 8; index += 1) {
      await sleep(130 + ((index * 37) % 90));
      written.set(`line-${index}`, performance.now());
      appendFileSync(path, line(`line-${index}`));
    }
    await sleep(500);
    reader.close();
    await collecting;
    assert.equal(delays.length, 8, "every appended line arrived");
    return delays.toSorted((a, b) => a - b)[3];
  } finally {
    reader.close();
    rmSync(root, { recursive: true, force: true });
  }
}

test("rust arm, 20 ms look step: a line appended while the reader waits is delivered within about the step, not the default 200 ms", async () => {
  const arm = await import("./arms/rust-follow.mjs");
  const home = scratch("perf-arms-home-");
  const exec = localExec({ ...process.env, HOME: home });
  try {
    await arm.installHelper({ exec, put: localPut, on: undefined });
    const fast = await medianDelivery(arm.createReaderTick20, exec);
    const plain = await medianDelivery(arm.createReader, exec);
    assert.ok(fast < 80, `the 20 ms variant's median delay was ${fast.toFixed(0)} ms`);
    assert.ok(
      fast < plain,
      `the 20 ms variant (${fast.toFixed(0)} ms) is faster than the 200 ms one (${plain.toFixed(0)} ms)`,
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// The push arm: a Rust helper on the agent's machine serves new transcript lines on 127.0.0.1 to one client that
// holds a token; the reader reaches it directly (local) or through an `ssh -N -L` tunnel (SSH machine). These tests
// run the arm on this machine against a stand-in for `hc run --bg` that starts the same command as a child process (the
// container test below runs the real `hc` and `ssh`), and hold what the arm delivers to the reference filter.
//
// | Case                    | Level       | Input                                                    | Asserts                                      |
// | pushed records          | integration | short, sub-agents, long (12 MiB) from offset 0           | records equal the reference's, file by file  |
// | pushed appended range   | integration | lines appended to the 11 sub-agent files                 | records equal the reference's range          |
// | reader turns, short     | integration | open, then lines appended                                | turns equal the reference's, once, in order  |
// | reader turns, sub-agents| integration | open, then lines appended to 11 files                    | per file, turns equal the reference's        |
// | reader turns, long      | integration | a prefix of the long file, then crafted lines appended   | image/oversize/bookkeeping as the reference  |
// | wrong token             | integration | a connection that sends another token                    | closed, zero bytes; the right token still works |
// | close                   | integration | close during a pending follow                            | follow answers [], process gone, ready file gone |
// | token handling          | integration | a running server                                         | the token is in no argv, exec argument or cmdline |
// | server lost             | integration | the serve process is killed during a follow              | follow rejects                               |
// | timings                 | integration | a local reader after its first records                   | the first-connection figures, tunnel "none"  |

const NO_BINARY = existsSync(join(ARTIFACTS, "reader-helper"))
  ? false
  : `the helper binary is not built in ${ARTIFACTS} (sh test/perf/run.sh build)`;

/** A stand-in for `hc run --bg`: starts the command as a child process of this test and stops it by signal. */
function processTerminals(home) {
  const started = [];
  return {
    started,
    async start({ name, argv, on }) {
      const child = spawn(argv[0], argv.slice(1), { env: { ...process.env, HOME: home }, stdio: "ignore" });
      started.push({ name, argv, on, child });
      return { address: name, name, pid: child.pid };
    },
    async stop({ pid }) {
      const entry = started.find(({ child }) => child.pid === pid);
      if (entry.child.exitCode === null && entry.child.signalCode === null) {
        const ended = new Promise((resolve) => entry.child.once("exit", resolve));
        entry.child.kill("SIGTERM");
        await ended;
      }
    },
    async isListed({ pid }) {
      const entry = started.find(({ child }) => child.pid === pid);
      return entry.child.exitCode === null && entry.child.signalCode === null;
    },
  };
}

/** The ready files of every server started with this home. */
function readyFiles(home) {
  const folder = join(home, ".cache", "herdr-workspaces", "reader-helper", "serve");
  return existsSync(folder)
    ? readdirSync(folder)
        .filter((name) => name.endsWith(".ready"))
        .map((name) => join(folder, name))
    : [];
}

/** The arm, a transport on this machine that records what it was asked to run, and the stand-in terminals. */
async function pushRig() {
  const arm = await import("./arms/push.mjs");
  const home = scratch("perf-push-home-");
  const run = localExec({ ...process.env, HOME: home });
  const commands = [];
  const exec = (cmd, args, options) => {
    commands.push([cmd, ...args]);
    return run(cmd, args, options);
  };
  const terminals = processTerminals(home);
  const stats = { parseMs: 0, execs: 0, bytes: 0, execBusyMs: 0 };
  const reader = (root, files, extra = {}) =>
    arm.createReader({ exec, put: localPut, files, root, interval: 50, stats, terminals, backoffMs: 10, ...extra });
  return {
    arm,
    home,
    exec,
    commands,
    terminals,
    stats,
    reader,
    cleanup: () => rmSync(home, { recursive: true, force: true }),
  };
}

/** What a server writes to a client that sends `first`, until the server closes or says nothing for `quietMs`. */
function talkTo(port, first, { quietMs = 700, limitMs = 60_000, during } = {}) {
  return new Promise((resolve) => {
    const chunks = [];
    let closed = false;
    let quiet;
    const finish = () => {
      clearTimeout(quiet);
      clearTimeout(limit);
      socket.destroy();
      resolve({ bytes: Buffer.concat(chunks), closed });
    };
    const limit = setTimeout(finish, limitMs);
    const socket = net.connect(port, "127.0.0.1", () => {
      socket.write(first);
      during?.();
      quiet = setTimeout(finish, quietMs);
    });
    socket.on("data", (chunk) => {
      chunks.push(chunk);
      clearTimeout(quiet);
      quiet = setTimeout(finish, quietMs);
    });
    socket.on("close", () => {
      closed = true;
      finish();
    });
    socket.on("error", () => {});
  });
}

/** The turns the reference derives from the bytes `path` gained after `from`, as a reader would return them. */
function referenceTurns(path, from) {
  const { lines } = elideRange(readBytes(path, from, statSync(path).size), { base: from, budget: Infinity });
  return lines.length === 0
    ? []
    : turnsFromLines(path, Buffer.concat(lines.flatMap((line) => [line.text, Buffer.from("\n")])));
}

/**
 * Follows with `reader` while `writing` (a promise of the lines being appended) runs, until every line written has
 * arrived or `limitMs` passes, closes the reader, and returns the turns and the lines written.
 */
async function arrivals(reader, writing, limitMs = 15_000) {
  const got = [];
  const collecting = (async () => {
    for (let turns = await reader.follow(); turns.length > 0; turns = await reader.follow()) got.push(...turns);
  })();
  const writes = await writing;
  const deadline = Date.now() + limitMs;
  while (Date.now() < deadline && !writes.every((write) => got.some((turn) => turn.id === write.id))) await sleep(50);
  await reader.close();
  await collecting;
  return { got, writes };
}

/** Asserts that a server's records for each file equal what the reference gives for the range from `offsets`. */
function assertRecordsMatchReference(bytes, paths, offsets) {
  const parsed = parseFollowOutput(bytes);
  assert.deepEqual(parsed.shrunk, [], "no file shrank");
  paths.forEach((path, index) => {
    const want = reference(path, String(offsets[index]), Infinity);
    const file = parsed.files.find((candidate) => candidate.index === index);
    if (want.first === undefined) {
      assert.equal(file, undefined, `${path}: no whole line, nothing said`);
      return;
    }
    assert.ok(file, `${path}: answered`);
    assert.deepEqual(shown(file.lines), shown(want.lines), `${path}: lines`);
    assert.equal(file.next, want.next, `${path}: next`);
    assert.equal(file.size, want.size, `${path}: size`);
    assert.equal(file.more, false, `${path}: the server went on until the budget no longer stopped it`);
  });
}

test(
  "push arm: the records the server pushes for the short, sub-agents and long scenarios equal the reference's",
  { skip: NO_BINARY },
  async () => {
    const rig = await pushRig();
    const { short, subagents, long } = await fixtures();
    try {
      for (const { root, files, budget } of [
        { root: short.root, files: short.files, budget: DEFAULT_BUDGET },
        { root: subagents.root, files: subagents.files, budget: DEFAULT_BUDGET },
        { root: long.root, files: long.files, budget: 1 << 20 },
      ]) {
        const server = await rig.arm.startServer({
          exec: rig.exec,
          put: localPut,
          root,
          budget,
          wanted: files.map((path) => ({ path, offset: 0 })),
          terminals: rig.terminals,
        });
        const { bytes } = await talkTo(server.port, `${server.token}\n`);
        await server.stop();
        assertRecordsMatchReference(
          bytes,
          files,
          files.map(() => 0),
        );
      }
    } finally {
      rig.cleanup();
    }
  },
);

test(
  "push arm: lines appended to the eleven sub-agent files after the server started are pushed as the reference gives them",
  { skip: NO_BINARY },
  async () => {
    const rig = await pushRig();
    const { dir } = await fixtures();
    const copy = join(dir, "push-subagents-range");
    const manifest = await writeScenario({ scenario: "subagents", agent: "claude", seed: 8, dir: copy });
    const files = manifest.files.map((file) => join(copy, file.path));
    const before = files.map((path) => statSync(path).size);
    try {
      const server = await rig.arm.startServer({
        exec: rig.exec,
        put: localPut,
        root: copy,
        budget: DEFAULT_BUDGET,
        wanted: files.map((path, index) => ({ path, offset: before[index] })),
        terminals: rig.terminals,
      });
      const { bytes } = await talkTo(server.port, `${server.token}\n`, {
        during: () => void appendLines({ dir: copy, manifest, seconds: 1, rate: 12, seed: 5 }),
      });
      await server.stop();
      assert.ok(
        files.every((path, index) => statSync(path).size > before[index]),
        "every file grew",
      );
      assertRecordsMatchReference(bytes, files, before);
    } finally {
      rig.cleanup();
    }
  },
);

test(
  "push arm: a reader opens on the latest turns and returns each appended turn once, in order, equal to the reference's",
  { skip: NO_BINARY },
  async () => {
    const rig = await pushRig();
    const { dir } = await fixtures();
    const copy = join(dir, "push-short");
    const manifest = await writeScenario({ scenario: "short", agent: "claude", seed: 4, dir: copy });
    const path = join(copy, manifest.files[0].path);
    const reader = rig.reader(copy, [path]);
    try {
      assert.deepEqual(
        (await reader.open()).map((turn) => turn.id),
        turnsFromLines(path, readFileSync(path)).map((turn) => turn.id),
      );
      const before = statSync(path).size;
      const { got, writes } = await arrivals(
        reader,
        appendLines({ dir: copy, manifest, seconds: 1, rate: 6, seed: 9 }),
      );
      assert.deepEqual(got, referenceTurns(path, before));
      assert.deepEqual(
        got.map((turn) => turn.id),
        writes.map((write) => write.id),
      );
      assert.deepEqual(await reader.page(path), [], "the window already starts at the file's first line");
    } finally {
      await reader.close();
      rig.cleanup();
    }
  },
);

test(
  "push arm: a reader of the eleven sub-agent files returns, for each file, the turns the reference derives from what it gained",
  { skip: NO_BINARY },
  async () => {
    const rig = await pushRig();
    const { dir } = await fixtures();
    const copy = join(dir, "push-subagents");
    const manifest = await writeScenario({ scenario: "subagents", agent: "claude", seed: 6, dir: copy });
    const files = manifest.files.map((file) => join(copy, file.path));
    const reader = rig.reader(copy, files);
    try {
      await reader.open();
      const before = files.map((path) => statSync(path).size);
      const { got, writes } = await arrivals(
        reader,
        appendLines({ dir: copy, manifest, seconds: 1, rate: 8, seed: 11 }),
      );
      assert.equal(writes.length > files.length, true);
      files.forEach((path, index) => {
        assert.deepEqual(
          got.filter((turn) => turn.file === path),
          referenceTurns(path, before[index]),
          path,
        );
      });
    } finally {
      await reader.close();
      rig.cleanup();
    }
  },
);

test(
  "push arm: appended lines of the long transcript's kinds (an image, an oversized string, bookkeeping) arrive as the reference gives them",
  { skip: NO_BINARY },
  async () => {
    const rig = await pushRig();
    const { dir, long } = await fixtures();
    const whole = readFileSync(long.files[0]);
    const root = join(dir, "push-long");
    const path = join(root, "-work", `${SESSION}.jsonl`);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, whole.subarray(0, whole.lastIndexOf("\n") + 1));
    const reader = rig.reader(root, [path]);
    try {
      await reader.open();
      const before = statSync(path).size;
      const crafted = [
        {
          type: "user",
          uuid: "p-image",
          message: {
            role: "user",
            content: [
              { type: "image", source: { type: "base64", media_type: "image/png", data: "QUJDRA==".repeat(30) } },
            ],
          },
        },
        { type: "api-request", uuid: "p-bookkeeping", note: "dropped" },
        {
          type: "assistant",
          uuid: "p-oversized",
          message: { role: "assistant", content: [{ type: "text", text: "x".repeat(OVERSIZED_PART_BYTES + 1) }] },
        },
        {
          type: "assistant",
          uuid: "p-plain",
          message: { role: "assistant", content: [{ type: "text", text: "kept" }] },
        },
      ];
      const writing = (async () => {
        await sleep(300);
        for (const line of crafted) appendFileSync(path, `${JSON.stringify(line)}\n`);
        return crafted.filter((line) => line.type !== "api-request").map((line) => ({ id: line.uuid }));
      })();
      const { got } = await arrivals(reader, writing);
      assert.deepEqual(got, referenceTurns(path, before));
      assert.deepEqual(
        got.map((turn) => turn.id),
        ["p-image", "p-oversized", "p-plain"],
      );
    } finally {
      await reader.close();
      rig.cleanup();
    }
  },
);

test(
  "push arm: a client that sends another token gets no byte, and the right token still gets the records",
  { skip: NO_BINARY },
  async () => {
    const rig = await pushRig();
    const { root, path } = transcriptWith('{"type":"user","uuid":"a"}\n');
    try {
      const server = await rig.arm.startServer({
        exec: rig.exec,
        put: localPut,
        root,
        budget: DEFAULT_BUDGET,
        wanted: [{ path, offset: 0 }],
        terminals: rig.terminals,
      });
      const other = `${server.token.slice(0, -1)}${server.token.endsWith("0") ? "1" : "0"}`;
      const wrong = await talkTo(server.port, `${other}\n`);
      assert.deepEqual([wrong.bytes.length, wrong.closed], [0, true]);
      const right = await talkTo(server.port, `${server.token}\n`);
      assert.match(right.bytes.toString("utf8"), /^L\t0\t0\t/);
      await server.stop();
    } finally {
      rig.cleanup();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test(
  "push arm: closing a reader ends its pending follow and leaves no serve process, no ready file and no terminal",
  { skip: NO_BINARY },
  async () => {
    const rig = await pushRig();
    const { root, path } = transcriptWith('{"type":"user","uuid":"a","message":{"role":"user","content":"x"}}\n');
    const reader = rig.reader(root, [path]);
    try {
      await reader.open();
      const pending = reader.follow();
      await sleep(700);
      assert.equal(rig.terminals.started.length, 1, "one server started");
      const [{ child }] = rig.terminals.started;
      assert.equal(child.exitCode === null && child.signalCode === null, true, "the server is running");
      assert.equal(readyFiles(rig.home).length, 1);
      const closing = reader.close();
      assert.deepEqual(await pending, []);
      await closing;
      assert.equal(await rig.terminals.isListed({ pid: child.pid }), false, "the server's terminal is gone");
      assert.deepEqual(readyFiles(rig.home), [], "the server removed its ready file");
      await reader.close();
      assert.deepEqual(await reader.follow(), [], "a closed reader has nothing more");
    } finally {
      await reader.close();
      rig.cleanup();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test(
  "push arm: the token appears in no argument of the server's command, of any exec, or in the server's command line",
  { skip: NO_BINARY },
  async () => {
    const rig = await pushRig();
    const { root, path } = transcriptWith('{"type":"user","uuid":"a","message":{"role":"user","content":"x"}}\n');
    const reader = rig.reader(root, [path]);
    try {
      await reader.open();
      const pending = reader.follow();
      await sleep(700);
      const [ready] = readyFiles(rig.home);
      const [port, token] = readFileSync(ready, "utf8").trim().split(" ");
      assert.equal(Number(port) > 0 && token.length === 64, true, "the ready file holds a port and a token");
      const [{ child, argv }] = rig.terminals.started;
      const everywhere = [...rig.commands.flat(), ...argv, readFileSync(`/proc/${child.pid}/cmdline`, "latin1")];
      assert.equal(
        everywhere.some((text) => text.includes(token)),
        false,
      );
      await reader.close();
      await pending;
    } finally {
      await reader.close();
      rig.cleanup();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test("push arm: a follow rejects when the server dies, instead of waiting for ever", { skip: NO_BINARY }, async () => {
  const rig = await pushRig();
  const { root, path } = transcriptWith('{"type":"user","uuid":"a","message":{"role":"user","content":"x"}}\n');
  const reader = rig.reader(root, [path]);
  try {
    await reader.open();
    const pending = reader.follow();
    pending.catch(() => {});
    await sleep(700);
    rig.terminals.started[0].child.kill("SIGKILL");
    await assert.rejects(pending, /closed|lost|ended/);
  } finally {
    await reader.close();
    rig.cleanup();
    rmSync(root, { recursive: true, force: true });
  }
});

test(
  "push arm: a local reader reports how long the server took to come up and to connect, and that no tunnel was used",
  { skip: NO_BINARY },
  async () => {
    const rig = await pushRig();
    const { root, path } = transcriptWith('{"type":"user","uuid":"a","message":{"role":"user","content":"x"}}\n');
    const reader = rig.reader(root, [path]);
    try {
      await reader.open();
      const collecting = reader.follow();
      await sleep(500);
      appendFileSync(path, '{"type":"assistant","uuid":"b","message":{"role":"assistant","content":[]}}\n');
      assert.deepEqual(
        (await collecting).map((turn) => turn.id),
        ["b"],
      );
      await reader.close();
      const timings = reader.timings();
      assert.equal(timings.tunnel, "none");
      for (const key of ["serveToReadyMs", "connectMs", "tokenToFirstRecordMs", "startToFirstByteMs"]) {
        assert.equal(Number.isFinite(timings[key]) && timings[key] >= 0, true, `${key}: ${timings[key]}`);
      }
      assert.equal(timings.serveToReadyMs <= timings.startToFirstByteMs, true);
      assert.equal(timings.stopped, true);
    } finally {
      await reader.close();
      rig.cleanup();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test(
  "push arm: a file that shrinks while followed is opened again as the follow arms open it, and what is appended after arrives once",
  { skip: NO_BINARY },
  async () => {
    const rig = await pushRig();
    const entry = (id, text) =>
      `${JSON.stringify({ type: "user", uuid: id, message: { role: "user", content: text } })}\n`;
    const { root, path } = transcriptWith(entry("a", "x".repeat(200)) + entry("b", "y".repeat(200)));
    const reader = rig.reader(root, [path]);
    try {
      await reader.open();
      const shrunk = reader.follow();
      await sleep(500);
      writeFileSync(path, entry("c", "z"));
      const ids = async (pending) => (await pending).map((turn) => turn.id);
      assert.deepEqual(await ids(shrunk), ["c"], "the shrunk file's latest turns");
      const appended = reader.follow();
      await sleep(500);
      appendFileSync(path, entry("d", "w"));
      assert.deepEqual(await ids(appended), ["d"], "the line appended after arrives once");
      assert.equal(rig.terminals.started.length, 2, "the server was started again from the new cursors");
      assert.equal(readyFiles(rig.home).length, 1, "only the new server's ready file is left");
    } finally {
      await reader.close();
      assert.deepEqual(readyFiles(rig.home), []);
      rig.cleanup();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test(
  "push arm: a reader whose run fails is closed first, so its server, ready file and terminal are gone",
  { skip: NO_BINARY },
  async () => {
    const { closingAfter } = await import("./measure.mjs");
    const rig = await pushRig();
    const { root, path } = transcriptWith('{"type":"user","uuid":"a","message":{"role":"user","content":"x"}}\n');
    const reader = rig.reader(root, [path]);
    try {
      await reader.open();
      reader.follow().catch(() => {});
      await sleep(700);
      const [{ child }] = rig.terminals.started;
      assert.equal(child.exitCode === null && child.signalCode === null, true, "the server runs while the run goes on");
      await assert.rejects(
        closingAfter(reader, async () => {
          throw new Error("the run failed");
        }),
        /the run failed/,
      );
      assert.equal(await rig.terminals.isListed({ pid: child.pid }), false, "the terminal is gone");
      assert.deepEqual(readyFiles(rig.home), [], "no ready file is left");
      assert.equal(reader.timings().stopped, true);
    } finally {
      await reader.close();
      rig.cleanup();
      rmSync(root, { recursive: true, force: true });
    }
  },
);

test("a run's action is followed by closing the reader, whatever it returns", async () => {
  const { closingAfter } = await import("./measure.mjs");
  let closed = 0;
  const reader = { close: () => (closed += 1) };
  assert.equal(await closingAfter(reader, async () => "answer"), "answer");
  assert.equal(closed, 1);
});

// What only the Rust arm does: it sends its binary to the machine, and it binds a process and reads image bytes.
//
// | Case               | Input                                              | Asserts                                        |
// | first run          | an empty cache                                     | one send; the cached file has the binary's hash; the same call answers |
// | later run          | the cache holds the binary                         | no send; the first call of a runner is one exec, later calls one each |
// | damaged cache      | the cached file differs from the binary            | sent again; the same call answers              |
// | binary lost later  | the file removed after the runner had checked it   | sent again; the call answers                   |
// | open               | the cache holds the binary                         | one exec for the whole open                    |
// | per-version path   | the installed path                                 | names the version and the hash                 |
// | bind               | a live process and its session file                | the session id; stale file: undefined          |
// | image              | a range longer than one chunk                      | the bytes of the range, in chunks              |

test("rust arm: the binary is sent when the machine lacks it or holds another, checked by its sha256 in the first call of a runner, and kept under a per-version path", async () => {
  const arm = await import("./arms/rust-follow.mjs");
  const home = scratch("perf-arms-home-");
  const plain = localExec({ ...process.env, HOME: home });
  let execs = 0;
  const exec = (...args) => {
    execs += 1;
    return plain(...args);
  };
  const sends = [];
  const put = async (path, bytes) => {
    sends.push(path);
    await localPut(path, bytes);
  };
  const { root, path } = transcriptWith('{"type":"user","uuid":"a","message":{"role":"user","content":"x"}}\n');
  const call = ["follow", root, "0", "100000", path, "tail:100000"];
  const answers = async (run) => (await run(call)).stdout.toString("utf8").startsWith("L\t0\t0\t");
  try {
    assert.equal(await answers(await arm.createRunner({ exec, put, on: undefined })), true, "the first call answers");
    assert.equal(sends.length, 1, "sent on the first run");
    const [installed] = sends;
    const info = arm.helperInfo();
    assert.ok(installed.startsWith(`${home}/.cache/`), installed);
    assert.ok(
      installed.includes(info.version) && installed.includes(info.sha256.slice(0, 16)),
      `the path names the version and the hash: ${installed}`,
    );
    assert.equal(statSync(installed).mode & 0o111, 0o111, "executable");
    assert.deepEqual(readFileSync(installed), readFileSync(join(ARTIFACTS, "reader-helper")));
    const later = await arm.createRunner({ exec, put, on: undefined });
    execs = 0;
    assert.equal(await answers(later), true);
    assert.equal(
      execs,
      1,
      "the first call of a runner on a machine that holds the binary is one exec, hash check included",
    );
    assert.equal(await answers(later), true);
    assert.equal(execs, 2, "later calls are one exec each");
    assert.equal(sends.length, 1, "not sent again");
    writeFileSync(installed, "damaged");
    assert.equal(
      await answers(await arm.createRunner({ exec, put, on: undefined })),
      true,
      "the call that found the damage answers",
    );
    assert.equal(sends.length, 2, "sent again when the hash differs");
    assert.deepEqual(readFileSync(installed), readFileSync(join(ARTIFACTS, "reader-helper")));
    rmSync(installed);
    assert.equal(await answers(later), true, "a binary lost after the check is sent again and the call answers");
    assert.equal(sends.length, 3);
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("rust arm: a reader opens with one exec on a machine that already holds the binary", async () => {
  const arm = await import("./arms/rust-follow.mjs");
  const home = scratch("perf-arms-home-");
  const plain = localExec({ ...process.env, HOME: home });
  let execs = 0;
  const exec = (...args) => {
    execs += 1;
    return plain(...args);
  };
  const { root, path } = transcriptWith('{"type":"user","uuid":"a","message":{"role":"user","content":"x"}}\n');
  try {
    await arm.installHelper({ exec, put: localPut, on: undefined });
    execs = 0;
    const stats = { execs: 0, bytes: 0, execBusyMs: 0, parseMs: 0 };
    const reader = arm.createReader({ exec, put: localPut, files: [path], root, interval: 50, stats, seconds: 1 });
    const turns = await reader.open();
    reader.close();
    assert.equal(turns.length, 1);
    assert.equal(execs, 1, "the open is one exec, the binary's hash check inside it");
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

test("rust arm: a process binds to its session id only while its session file matches its start time", async () => {
  const arm = await import("./arms/rust-follow.mjs");
  const home = scratch("perf-arms-home-");
  const config = scratch("perf-arms-config-");
  const exec = localExec({ ...process.env, HOME: home });
  const child = spawn("sleep", ["30"], { stdio: "ignore" });
  try {
    const stat = readFileSync(`/proc/${child.pid}/stat`, "utf8");
    const start = stat.slice(stat.lastIndexOf(") ") + 2).split(" ")[19];
    mkdirSync(join(config, "sessions"), { recursive: true });
    const write = (procStart) =>
      writeFileSync(
        join(config, "sessions", `${child.pid}.json`),
        JSON.stringify({ pid: child.pid, sessionId: SESSION, procStart }),
      );
    write(start);
    assert.equal(await arm.bindSession({ exec, put: localPut, on: undefined, pid: child.pid, root: config }), SESSION);
    write(String(Number(start) + 1));
    assert.equal(
      await arm.bindSession({ exec, put: localPut, on: undefined, pid: child.pid, root: config }),
      undefined,
    );
  } finally {
    child.kill();
    rmSync(home, { recursive: true, force: true });
    rmSync(config, { recursive: true, force: true });
  }
});

test("rust arm: an image range longer than one chunk comes back whole, in chunks", async () => {
  const arm = await import("./arms/rust-follow.mjs");
  const home = scratch("perf-arms-home-");
  const exec = localExec({ ...process.env, HOME: home });
  const data = Buffer.from("QUJDRA==".repeat(900_000));
  const line = Buffer.concat([Buffer.from('{"data":"'), data, Buffer.from('"}\n')]);
  const { root, path } = transcriptWith(line);
  try {
    const got = await arm.readImage({ exec, put: localPut, on: undefined, root, path, start: 9, end: 9 + data.length });
    assert.equal(data.length > 4 << 20, true);
    assert.deepEqual(got, data);
  } finally {
    rmSync(home, { recursive: true, force: true });
    rmSync(root, { recursive: true, force: true });
  }
});

// The push arm through the real `hc run --bg`, `hc kill` and `ssh -N -L`, in the harness's own containers (the image
// `herdr-perf`, one container for the reading machine and one reached over SSH), each with a core of its own, so no
// terminal of the machine running this test is touched. It skips when Docker, the image or the binary is missing.
//
// | Case                  | Level | Input                                                        | Asserts                                              |
// | reader, both machines | e2e   | open, 2 s of appended lines, follow, close                   | turns equal the reference's                          |
// | wrong token           | e2e   | a connection with another token (through the tunnel on ssh)  | zero bytes                                           |
// | after close           | e2e   | `hc ls`, the process lists of both machines                  | no terminal, no serve process, no ssh tunnel         |

const NO_DOCKER =
  spawnSync("docker", ["image", "inspect", "herdr-perf"], { stdio: "ignore" }).status === 0
    ? false
    : "Docker or the image herdr-perf is not available (docker build -t herdr-perf test/perf)";
const REPO = new URL("../..", import.meta.url).pathname;

/** The script a container runs for one machine; it prints one JSON line. The machine comes in the environment. */
const CONTAINER_SCRIPT = String.raw`
import { spawnSync } from "node:child_process";
import { closeSync, openSync, readSync, statSync } from "node:fs";
import { elideRange } from "/perf/repo/test/perf/arms/elide-reference.mjs";
import { turnsFromLines } from "/perf/repo/test/perf/control-reader.mjs";
import { writeScenario } from "/perf/repo/test/perf/generate.mjs";
import { createExec, createPut } from "/perf/repo/test/perf/measure.mjs";
import { createReader, openTunnel, startServer } from "/perf/repo/test/perf/arms/push.mjs";
import net from "node:net";

const machine = process.env.MACHINE;
const on = machine === "remote" ? "remote" : undefined;
const dir = "/perf/data/" + machine;
const manifest = await writeScenario({ scenario: "short", agent: "claude", seed: 3, dir });
const path = dir + "/" + manifest.files[0].path;
const stats = { execs: 0, bytes: 0, execBusyMs: 0, parseMs: 0, agentCpuMs: 0 };
const exec = createExec(stats);
const put = createPut();
const reader = createReader({ exec, put, files: [path], on, root: dir, interval: 500, stats });
await reader.open();
const before = statSync(path).size;
const got = [];
const loop = (async () => {
  for (let turns = await reader.follow(); turns.length > 0; turns = await reader.follow()) got.push(...turns);
})();
const appended = spawnSync("hc", ["exec", ...(on ? ["--on", on] : []), "--timeout", "60", "--", "node", "/perf/repo/test/perf/generate.mjs", "append", "--dir", dir, "--seconds", "2", "--rate", "6", "--seed", "9"], { encoding: "utf8" });
const writes = appended.stdout.split("\n").filter(Boolean).map((line) => JSON.parse(line));
const deadline = Date.now() + 15000;
while (Date.now() < deadline && !writes.every((write) => got.some((turn) => turn.id === write.id))) await new Promise((resolve) => setTimeout(resolve, 50));
const timings = reader.timings();
await reader.close();
await loop;

const bytes = Buffer.alloc(statSync(path).size - before);
const fd = openSync(path, "r");
readSync(fd, bytes, 0, bytes.length, before);
closeSync(fd);
const { lines } = elideRange(bytes, { base: before, budget: Infinity });
const want = turnsFromLines(path, Buffer.concat(lines.flatMap((line) => [line.text, Buffer.from("\n")])));

const server = await startServer({ exec, put, on, root: dir, budget: 1 << 20, wanted: [{ path, offset: before }] });
const tunnel = on ? await openTunnel({ on, port: server.port }) : undefined;
const wrong = await new Promise((resolve) => {
  const chunks = [];
  const socket = tunnel ? net.connect(tunnel.path) : net.connect(server.port, "127.0.0.1");
  socket.on("connect", () => socket.write("0".repeat(64) + "\n"));
  socket.on("data", (chunk) => chunks.push(chunk));
  socket.on("close", () => resolve(Buffer.concat(chunks).length));
  socket.on("error", () => {});
  setTimeout(() => { socket.destroy(); resolve(-1); }, 5000);
});
await tunnel?.close();
await server.stop();

const count = (command) => Number(spawnSync("sh", ["-c", command], { encoding: "utf8" }).stdout.trim() || "0");
const hcCount = (command) => Number(spawnSync("hc", ["exec", ...(on ? ["--on", on] : []), "--", "sh", "-c", command], { encoding: "utf8" }).stdout.trim() || "0");
const terminals = JSON.parse(spawnSync("hc", ["ls", "--json"], { encoding: "utf8" }).stdout).terminals.length;
process.stdout.write(JSON.stringify({
  machine,
  tunnelFolders: count("ls -d /tmp/push-tunnel-* 2>/dev/null | wc -l"),
  equal: JSON.stringify(got) === JSON.stringify(want) && want.length > 0,
  arrived: got.length,
  wanted: want.length,
  wrongTokenBytes: wrong,
  terminals,
  serveProcessesWhereItRan: hcCount("pgrep -f '[r]eader-helper.* serve' | wc -l"),
  tunnelProcesses: count("pgrep -f '[s]sh -N' | wc -l"),
  timings,
}) + "\n");
`;

/** Runs a command with the docker CLI and returns its standard output. */
function docker(...args) {
  return execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/** The reading container and the one reached over SSH, as run.sh makes them, without the added latency. */
async function startContainers(tag) {
  const names = {
    network: `herdr-perf-push-${tag}-net`,
    local: `herdr-perf-push-${tag}-local`,
    remote: `herdr-perf-push-${tag}-remote`,
  };
  const data = scratch("perf-push-data-");
  docker("network", "create", names.network);
  docker(
    "run",
    "-d",
    "--name",
    names.remote,
    "--network",
    names.network,
    "-v",
    `${data}:/perf/data`,
    "-v",
    `${REPO}:/perf/repo:ro`,
    "herdr-perf",
    "sh",
    "-c",
    "ssh-keygen -A >/dev/null && exec /usr/sbin/sshd -D -e",
  );
  docker(
    "run",
    "-d",
    "--name",
    names.local,
    "--network",
    names.network,
    "-v",
    `${data}:/perf/data`,
    "-v",
    `${REPO}:/perf/repo:ro`,
    "-v",
    `${ARTIFACTS}:/perf/artifacts:ro`,
    "herdr-perf",
    "sleep",
    "infinity",
  );
  const key = docker(
    "exec",
    names.local,
    "sh",
    "-c",
    `ssh-keygen -q -t ed25519 -N '' -f /root/.ssh/id_ed25519 && printf 'Host ${names.remote}\\n  User root\\n  StrictHostKeyChecking accept-new\\n  BatchMode yes\\n' > /root/.ssh/config && cat /root/.ssh/id_ed25519.pub`,
  );
  execFileSync(
    "docker",
    [
      "exec",
      "-i",
      names.remote,
      "sh",
      "-c",
      "cat >> /root/.ssh/authorized_keys && chmod 600 /root/.ssh/authorized_keys",
    ],
    { input: key },
  );
  for (let tries = 0; ; tries += 1) {
    if (spawnSync("docker", ["exec", names.local, "ssh", names.remote, "true"], { stdio: "ignore" }).status === 0)
      break;
    assert.ok(tries < 30, "sshd never answered");
    await sleep(1000);
  }
  docker("exec", names.local, "hc", "machine", "add", names.remote, "--name", "remote");
  for (let tries = 0; ; tries += 1) {
    if (
      spawnSync("docker", ["exec", names.local, "hc", "exec", "--on", "remote", "--", "true"], { stdio: "ignore" })
        .status === 0
    )
      break;
    assert.ok(tries < 30, "hc never reached the remote container");
    await sleep(1000);
  }
  const stop = () => {
    spawnSync("docker", ["exec", names.local, "sh", "-c", "rm -rf /perf/data/*"], { stdio: "ignore" });
    spawnSync("docker", ["rm", "-f", names.local, names.remote], { stdio: "ignore" });
    spawnSync("docker", ["network", "rm", names.network], { stdio: "ignore" });
    rmSync(data, { recursive: true, force: true });
  };
  return { names, stop };
}

test(
  "push arm: through hc and ssh in containers, a reader's turns equal the reference's and closing leaves no terminal, server or tunnel",
  { skip: NO_DOCKER || NO_BINARY, timeout: 400_000 },
  async () => {
    const containers = await startContainers(String(process.pid));
    try {
      for (const machine of ["local", "remote"]) {
        const result = spawnSync(
          "docker",
          [
            "exec",
            "-e",
            `MACHINE=${machine}`,
            "-e",
            "PERF_ARTIFACTS=/perf/artifacts",
            containers.names.local,
            "node",
            "--input-type=module",
            "-e",
            CONTAINER_SCRIPT,
          ],
          { encoding: "utf8", timeout: 200_000 },
        );
        assert.equal(result.status, 0, `${machine}: ${result.stderr.slice(0, 600)}`);
        const report = JSON.parse(result.stdout.trim().split("\n").at(-1));
        assert.equal(
          report.equal,
          true,
          `${machine}: ${report.arrived} of ${report.wanted} turns, equal to the reference's`,
        );
        assert.equal(report.wrongTokenBytes, 0, `${machine}: a wrong token gets no byte`);
        assert.equal(report.terminals, 0, `${machine}: hc ls lists no terminal after close`);
        assert.equal(report.serveProcessesWhereItRan, 0, `${machine}: no serve process is left`);
        assert.equal(report.tunnelProcesses, 0, `${machine}: no ssh tunnel is left`);
        assert.equal(report.tunnelFolders, 0, `${machine}: no tunnel socket folder is left`);
        assert.equal(report.timings.tunnel, machine === "remote" ? "up" : "none");
      }
    } finally {
      containers.stop();
    }
  },
);
