import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addUsageTotals,
  EMPTY_USAGE_TOTALS,
  parseUsageCheckpoint,
  parseUsageScan,
  serializeUsageCheckpoint,
  usageKeysFor,
  usageRescanOrder,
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
  version: 2,
  machine: null,
  transcript: SESSION,
  files: new Map([
    [SESSION, { offset: 4096, recent: ["msg_1:req_1", "msg_2:req_2"] }],
    [`${SESSION.slice(0, -".jsonl".length)}/subagents/agent-a1.jsonl`, { offset: 0, recent: ["msg_3:req_3"] }],
  ]),
  totals: totals({ messages: 2, input: 7, output: 8, cacheRead: 9, cacheWrite: 10 }),
  ...fields,
});

const OWN = { machine: null, transcript: SESSION };

const keys = (count: number): string[] => Array.from({ length: count }, (_, at) => `m${at}:r${at}`);

/** A message key of the length Claude Code's ids have, distinct for each file and position. */
const realisticKey = (file: number, at: number): string => {
  const id = `${String(file).padStart(6, "0")}${at}abcdefghijklmn`;
  return `msg_01${id}:req_01${id}`;
};

/** The checkpoint's JSON with one field replaced. */
const altered = (fields: Record<string, unknown>): string =>
  JSON.stringify({ ...(JSON.parse(serializeUsageCheckpoint(checkpoint())) as Record<string, unknown>), ...fields });

describe("the usage checkpoint", () => {
  it("is read back as it was written", () => {
    assert.deepEqual(parseUsageCheckpoint(serializeUsageCheckpoint(checkpoint()), OWN), checkpoint());
  });

  it("is read back for a session on another machine, carrying no files yet", () => {
    const remote = checkpoint({ machine: "box", files: new Map() });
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
    assert.equal(parseUsageCheckpoint(altered({ version: 1 }), OWN), undefined);
    assert.equal(parseUsageCheckpoint(altered({ version: 3 }), OWN), undefined);
    assert.equal(parseUsageCheckpoint(altered({ version: "2" }), OWN), undefined);
  });

  it("is absent for a checkpoint that keeps one list of keys for the whole session and an offset for each file", () => {
    const single = JSON.stringify({
      version: 1,
      machine: null,
      transcript: SESSION,
      offsets: [[SESSION, 4096]],
      recent: ["msg_1:req_1"],
      totals: totals({ messages: 1 }),
    });
    assert.equal(parseUsageCheckpoint(single, OWN), undefined);
  });

  it("keeps each file's own keys, so that a file resumes with the keys it left", () => {
    const back = parseUsageCheckpoint(serializeUsageCheckpoint(checkpoint()), OWN);
    assert.deepEqual(back?.files.get(SESSION)?.recent, ["msg_1:req_1", "msg_2:req_2"]);
    assert.deepEqual(back?.files.get(agent("a1"))?.recent, ["msg_3:req_3"]);
  });

  it("writes only the last 8 keys of a file whose scan carried 64, in order", () => {
    const scanned = checkpoint({ files: new Map([[SESSION, { offset: 9, recent: keys(64) }]]) });
    const written = JSON.parse(serializeUsageCheckpoint(scanned)) as { files: [string, { recent: string[] }][] };
    assert.deepEqual(written.files[0]?.[1].recent, keys(64).slice(-8));
    assert.deepEqual(parseUsageCheckpoint(serializeUsageCheckpoint(scanned), OWN)?.files.get(SESSION), {
      offset: 9,
      recent: keys(64).slice(-8),
    });
  });

  it("writes a file's keys whole when it has 8 or fewer", () => {
    for (const count of [0, 1, 8]) {
      const small = checkpoint({ files: new Map([[SESSION, { offset: 9, recent: keys(count) }]]) });
      assert.deepEqual(parseUsageCheckpoint(serializeUsageCheckpoint(small), OWN), small);
    }
  });

  it("reads a saved checkpoint that holds 64 keys for a file as its last 8", () => {
    const saved = altered({ files: [[SESSION, { offset: 9, recent: keys(64) }]] });
    assert.deepEqual(parseUsageCheckpoint(saved, OWN)?.files.get(SESSION), { offset: 9, recent: keys(64).slice(-8) });
  });

  it("still hands the keys it kept to the next scan of a file, so that a reply split across two reads counts once", () => {
    const scanned = checkpoint({ files: new Map([[SESSION, { offset: 9, recent: [...keys(63), "split:req_s"] }]]) });
    const kept = parseUsageCheckpoint(serializeUsageCheckpoint(scanned), OWN)?.files.get(SESSION);
    const given = usageKeysFor(["other:req_o"], kept?.recent);
    assert.equal(given.at(-1), "split:req_s");
    assert.equal(given.filter((key) => key === "split:req_s").length, 1);
    assert.equal(given.length, 9);
  });

  it("stays under 1 MiB for 500 files with 8 keys each", () => {
    const files = new Map(
      Array.from({ length: 500 }, (_unused, file): [string, { offset: number; recent: string[] }] => [
        agent(`a${String(file).padStart(16, "0")}`),
        { offset: 1_000_000 + file, recent: Array.from({ length: 8 }, (_key, at) => realisticKey(file, at)) },
      ]),
    );
    const text = serializeUsageCheckpoint(checkpoint({ files }));
    assert.ok(text.length < MIB, `${text.length} characters`);
    assert.deepEqual(parseUsageCheckpoint(text, OWN)?.files, files);
  });

  const malformed: [string, string][] = [
    ["malformed JSON", "{"],
    ["empty text", ""],
    ["JSON that is not an object", "[]"],
    ["a negative offset", altered({ files: [[SESSION, { offset: -1, recent: [] }]] })],
    ["a fractional offset", altered({ files: [[SESSION, { offset: 1.5, recent: [] }]] })],
    ["a file that is not a pair", altered({ files: [[SESSION]] })],
    ["a file with no keys field", altered({ files: [[SESSION, { offset: 1 }]] })],
    ["files that are not a list", altered({ files: { [SESSION]: { offset: 1, recent: [] } } })],
    [
      "a file listed twice",
      altered({
        files: [
          [SESSION, { offset: 1, recent: [] }],
          [SESSION, { offset: 2, recent: [] }],
        ],
      }),
    ],
    ["a negative total", altered({ totals: { messages: 1, input: -1, output: 0, cacheRead: 0, cacheWrite: 0 } })],
    ["a missing total", altered({ totals: { messages: 1, input: 1, output: 0, cacheRead: 0 } })],
    ["a key that is not a message and request pair", altered({ files: [[SESSION, { offset: 1, recent: ["nope"] }]] })],
    ["a key that is not text", altered({ files: [[SESSION, { offset: 1, recent: [7] }]] })],
    [
      "more than 64 keys in a file",
      altered({
        files: [[SESSION, { offset: 1, recent: Array.from({ length: 65 }, (_, at) => `m${at}:r${at}`) }]],
      }),
    ],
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

describe("the files a rescan from the start covers", () => {
  const listed = usageScanOrder(SESSION, ["b2"]);

  it("are the files listed now, then the files the checkpoint holds that are no longer listed, in the order they are kept", () => {
    const saved = checkpoint({
      files: new Map([
        [SESSION, { offset: 1, recent: [] }],
        [agent("a1"), { offset: 1, recent: [] }],
        [agent("b2"), { offset: 1, recent: [] }],
        [agent("c3"), { offset: 1, recent: [] }],
      ]),
    });
    assert.deepEqual(usageRescanOrder(listed, saved), [SESSION, agent("b2"), agent("a1"), agent("c3")]);
  });

  it("are the files listed now when there is no checkpoint, or it holds nothing else", () => {
    assert.deepEqual(usageRescanOrder(listed, undefined), listed);
    assert.deepEqual(
      usageRescanOrder(listed, checkpoint({ files: new Map([[agent("b2"), { offset: 1, recent: [] }]]) })),
      listed,
    );
  });
});

describe("the keys a file is given to scan with", () => {
  it("are the keys of the file scanned before it when the file has none of its own yet", () => {
    assert.deepEqual(usageKeysFor(["m1:r1", "m2:r2"], undefined), ["m1:r1", "m2:r2"]);
  });

  it("are the file's own keys, after the keys of the file scanned before it, each once", () => {
    assert.deepEqual(usageKeysFor(["m1:r1", "m2:r2"], ["m2:r2", "m3:r3"]), ["m1:r1", "m2:r2", "m3:r3"]);
  });

  it("are the file's own keys, with none lost, when the two lists together pass 64", () => {
    const before = Array.from({ length: 64 }, (_, at) => `b${at}:r${at}`);
    const own = Array.from({ length: 64 }, (_, at) => `o${at}:r${at}`);
    assert.deepEqual(usageKeysFor(before, own), own);
    const some = usageKeysFor(before.slice(0, 10), own.slice(0, 60));
    assert.equal(some.length, 64);
    assert.deepEqual(some.slice(-60), own.slice(0, 60));
  });
});
