import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addUsageTotals,
  EMPTY_USAGE_TOTALS,
  parseUsageCheckpoint,
  parseUsageScan,
  serializeUsageCheckpoint,
  usageScanOrder,
  type UsageCheckpoint,
  type UsageTotals,
} from "#claude-code/usage.ts";

// What the helper's `usage` command prints, read into totals and a resume point; the totals' arithmetic; the
// checkpoint a long session is resumed from; and the order the session's files are scanned in.

const SESSION = "/home/u/.claude/projects/-work/0aaaaaaa-0000-4000-8000-000000000001.jsonl";
const MIB = 1024 * 1024;

const line = (fields: Record<string, unknown>): string =>
  `${JSON.stringify({
    messages: 3,
    input_tokens: 10,
    output_tokens: 20,
    cache_creation_input_tokens: 30,
    cache_read_input_tokens: 40,
    next: 512,
    recent: ["msg_1:req_1", "msg_2:req_2"],
    ...fields,
  })}\n`;

const withoutField = (name: string): string => {
  const fields = JSON.parse(line({})) as Record<string, unknown>;
  delete fields[name];
  return `${JSON.stringify(fields)}\n`;
};

const totals = (fields: Partial<UsageTotals> = {}): UsageTotals => ({
  messages: 0,
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  ...fields,
});

describe("the helper's usage line", () => {
  it("is read into the five counts, where the next scan starts and the keys it carries", () => {
    assert.deepEqual(parseUsageScan(line({})), {
      kind: "scan",
      scan: {
        totals: { messages: 3, input: 10, output: 20, cacheWrite: 30, cacheRead: 40 },
        next: 512,
        recent: ["msg_1:req_1", "msg_2:req_2"],
      },
    });
  });

  it("is read the same with or without its line break, and with no keys carried", () => {
    const bare = line({ recent: [] }).trimEnd();
    const parsed = parseUsageScan(bare);
    assert.equal(parsed.kind, "scan");
    assert.deepEqual(parsed, parseUsageScan(`${bare}\n`));
  });

  const refused: [string, string][] = [
    ["an empty output", ""],
    ["only a line break", "\n"],
    ["a line that is not JSON", "totals: 3\n"],
    ["JSON that is not an object", "[1,2,3]\n"],
    ["more than one line", line({}) + line({})],
    ["a blank line after the line", `${line({})}\n`],
    ["a missing messages count", withoutField("messages")],
    ["a missing input count", withoutField("input_tokens")],
    ["a missing output count", withoutField("output_tokens")],
    ["a missing cache write count", withoutField("cache_creation_input_tokens")],
    ["a missing cache read count", withoutField("cache_read_input_tokens")],
    ["a missing resume point", withoutField("next")],
    ["a missing key list", withoutField("recent")],
    ["a negative count", line({ input_tokens: -1 })],
    ["a fractional count", line({ output_tokens: 1.5 })],
    ["a count that is text", line({ cache_read_input_tokens: "40" })],
    ["a null count", line({ messages: null })],
    ["a negative resume point", line({ next: -1 })],
    ["a fractional resume point", line({ next: 0.5 })],
    ["a resume point past what a number holds exactly", line({ next: 2 ** 60 })],
    ["a key list that is not a list", line({ recent: "msg_1:req_1" })],
    ["a key that is not a message and request pair", line({ recent: ["msg_1"] })],
    ["a key that is not text", line({ recent: [7] })],
    ["more than 64 keys", line({ recent: Array.from({ length: 65 }, (_, at) => `m${at}:r${at}`) })],
  ];
  for (const [title, output] of refused) {
    it(`is a typed failure, never zero totals, for ${title}`, () => {
      const parsed = parseUsageScan(output);
      assert.equal(parsed.kind, "failed");
      if (parsed.kind === "failed") assert.notEqual(parsed.message, "");
    });
  }

  it("stops a count past what a number holds exactly at the largest number that is exact", () => {
    const parsed = parseUsageScan(line({ input_tokens: 1.8446744073709552e19 }));
    assert.equal(parsed.kind === "scan" && parsed.scan.totals.input, Number.MAX_SAFE_INTEGER);
  });

  it("keeps 64 keys, the most the helper carries", () => {
    const recent = Array.from({ length: 64 }, (_, at) => `m${at}:r${at}`);
    const parsed = parseUsageScan(line({ recent }));
    assert.deepEqual(parsed.kind === "scan" && parsed.scan.recent, recent);
  });
});

describe("the totals of token counts", () => {
  it("add field by field", () => {
    const sum = addUsageTotals(
      totals({ messages: 1, input: 2, output: 3, cacheRead: 4, cacheWrite: 5 }),
      totals({ messages: 10, input: 20, output: 30, cacheRead: 40, cacheWrite: 50 }),
    );
    assert.deepEqual(sum, { messages: 11, input: 22, output: 33, cacheRead: 44, cacheWrite: 55 });
  });

  it("are unchanged by adding nothing", () => {
    const some = totals({ messages: 4, input: 3, output: 2, cacheRead: 1, cacheWrite: 9 });
    assert.deepEqual(addUsageTotals(some, EMPTY_USAGE_TOTALS), some);
    assert.deepEqual(addUsageTotals(EMPTY_USAGE_TOTALS, some), some);
  });

  it("stop at the largest exact number instead of losing precision, one field at a time", () => {
    const sum = addUsageTotals(
      totals({ input: Number.MAX_SAFE_INTEGER - 1, output: 5, messages: Number.MAX_SAFE_INTEGER }),
      totals({ input: 1, output: 6, messages: 1 }),
    );
    assert.deepEqual(sum, totals({ input: Number.MAX_SAFE_INTEGER, output: 11, messages: Number.MAX_SAFE_INTEGER }));
    assert.deepEqual(
      addUsageTotals(totals({ cacheRead: Number.MAX_SAFE_INTEGER }), totals({ cacheRead: Number.MAX_SAFE_INTEGER })),
      totals({ cacheRead: Number.MAX_SAFE_INTEGER }),
    );
  });
});

const checkpoint = (fields: Partial<UsageCheckpoint> = {}): UsageCheckpoint => ({
  version: 1,
  machine: null,
  transcript: SESSION,
  offsets: new Map([
    [SESSION, 4096],
    [`${SESSION.slice(0, -".jsonl".length)}/subagents/agent-a1.jsonl`, 0],
  ]),
  recent: ["msg_1:req_1", "msg_2:req_2"],
  totals: totals({ messages: 2, input: 7, output: 8, cacheRead: 9, cacheWrite: 10 }),
  ...fields,
});

const OWN = { machine: null, transcript: SESSION };

/** The checkpoint's JSON with one field replaced. */
const altered = (fields: Record<string, unknown>): string =>
  JSON.stringify({ ...(JSON.parse(serializeUsageCheckpoint(checkpoint())) as Record<string, unknown>), ...fields });

describe("the usage checkpoint", () => {
  it("is read back as it was written", () => {
    assert.deepEqual(parseUsageCheckpoint(serializeUsageCheckpoint(checkpoint()), OWN), checkpoint());
  });

  it("is read back for a session on another machine, carrying no keys and no files yet", () => {
    const remote = checkpoint({ machine: "box", offsets: new Map(), recent: [] });
    assert.deepEqual(
      parseUsageCheckpoint(serializeUsageCheckpoint(remote), { machine: "box", transcript: SESSION }),
      remote,
    );
  });

  it("is absent for the same session read on another machine, or this computer's read as a machine's", () => {
    const own = serializeUsageCheckpoint(checkpoint());
    assert.equal(parseUsageCheckpoint(own, { machine: "box", transcript: SESSION }), undefined);
    const remote = serializeUsageCheckpoint(checkpoint({ machine: "box" }));
    assert.equal(parseUsageCheckpoint(remote, OWN), undefined);
    assert.equal(parseUsageCheckpoint(remote, { machine: "other", transcript: SESSION }), undefined);
  });

  it("is absent for another session's transcript", () => {
    const other = `${SESSION.slice(0, -".jsonl".length)}-2.jsonl`;
    const text = serializeUsageCheckpoint(checkpoint());
    assert.equal(parseUsageCheckpoint(text, { machine: null, transcript: other }), undefined);
  });

  it("is absent for another version", () => {
    assert.equal(parseUsageCheckpoint(altered({ version: 2 }), OWN), undefined);
    assert.equal(parseUsageCheckpoint(altered({ version: "1" }), OWN), undefined);
  });

  const malformed: [string, string][] = [
    ["malformed JSON", "{"],
    ["empty text", ""],
    ["JSON that is not an object", "[]"],
    ["a negative offset", altered({ offsets: [[SESSION, -1]] })],
    ["a fractional offset", altered({ offsets: [[SESSION, 1.5]] })],
    ["an offset that is not a pair", altered({ offsets: [[SESSION]] })],
    ["offsets that are not a list", altered({ offsets: { [SESSION]: 1 } })],
    [
      "a file listed twice",
      altered({
        offsets: [
          [SESSION, 1],
          [SESSION, 2],
        ],
      }),
    ],
    ["a negative total", altered({ totals: { messages: 1, input: -1, output: 0, cacheRead: 0, cacheWrite: 0 } })],
    ["a missing total", altered({ totals: { messages: 1, input: 1, output: 0, cacheRead: 0 } })],
    ["a key that is not a message and request pair", altered({ recent: ["nope"] })],
    ["more than 64 keys", altered({ recent: Array.from({ length: 65 }, (_, at) => `m${at}:r${at}`) })],
    ["a machine that is neither null nor a name", altered({ machine: 3 })],
  ];
  for (const [title, text] of malformed) {
    it(`is absent for ${title}`, () => {
      assert.equal(parseUsageCheckpoint(text, OWN), undefined);
    });
  }

  it("is absent past 1 MiB and read at exactly 1 MiB", () => {
    const text = serializeUsageCheckpoint(checkpoint());
    assert.deepEqual(parseUsageCheckpoint(text.padEnd(MIB, " "), OWN), checkpoint());
    assert.equal(parseUsageCheckpoint(text.padEnd(MIB + 1, " "), OWN), undefined);
  });
});

const agent = (id: string): string => `${SESSION.slice(0, -".jsonl".length)}/subagents/agent-${id}.jsonl`;

describe("the order a session's files are scanned in", () => {
  it("is the session's transcript, then its sub-agents' in the order of their ids whatever order they were found in", () => {
    assert.deepEqual(usageScanOrder(SESSION, ["b2", "a1", "c3"]), [SESSION, agent("a1"), agent("b2"), agent("c3")]);
    assert.deepEqual(usageScanOrder(SESSION, ["c3", "b2", "a1"]), usageScanOrder(SESSION, ["a1", "b2", "c3"]));
  });

  it("is the session's transcript alone when it has no sub-agents", () => {
    assert.deepEqual(usageScanOrder(SESSION, []), [SESSION]);
  });

  it("names a sub-agent once and leaves out an id that is not a plain one", () => {
    assert.deepEqual(usageScanOrder(SESSION, ["a1", "a/../2", "a1", ""]), [SESSION, agent("a1")]);
  });

  it("is the path alone when it is not a session's transcript", () => {
    const sub = agent("a1");
    assert.deepEqual(usageScanOrder(sub, ["b2"]), [sub]);
  });
});
