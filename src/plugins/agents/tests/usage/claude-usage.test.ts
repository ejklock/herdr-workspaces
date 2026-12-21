import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { ClaudeUsage, type UsageHost } from "../../src/usage/claude-usage.ts";
import type { HelperRun, HelperRunner, HelperRunners, HelperTarget } from "@herdr-ade/agent-port";

// The totals of a Claude Code session, read the way the plugin reads them. The helper is a scripted runner that counts
// transcripts held in memory by the rules its README states (each message once, resumable from an offset, the last 64
// keys carried), and the app home is a folder of text files in memory that refuses a stale write as the real one does.

const ROOT = "/home/u/.claude/projects";
const SESSION = `${ROOT}/-work/0aaaaaaa-0000-4000-8000-000000000001.jsonl`;
const agentFile = (id: string): string => `${SESSION.slice(0, -".jsonl".length)}/subagents/agent-${id}.jsonl`;
const LOCAL: HelperTarget = { terminal: "t1", machine: null, local: true };
const REMOTE: HelperTarget = { terminal: "box/t3", machine: "box", local: false };
const PAST_END = "offset is past the end of the file\n";

type Counts = { input: number; output: number; cacheRead: number; cacheWrite: number };

/** One transcript line of a message the agent answered, in the shape Claude Code writes it. */
const message = (id: string, request: string, counts: Counts): string =>
  `${JSON.stringify({
    requestId: request,
    message: {
      id,
      usage: {
        input_tokens: counts.input,
        output_tokens: counts.output,
        cache_read_input_tokens: counts.cacheRead,
        cache_creation_input_tokens: counts.cacheWrite,
      },
    },
  })}\n`;

const M1 = message("m1", "r1", { input: 10, output: 1, cacheRead: 100, cacheWrite: 5 });
const M2 = message("m2", "r2", { input: 20, output: 2, cacheRead: 200, cacheWrite: 6 });
const M3 = message("m3", "r3", { input: 30, output: 3, cacheRead: 300, cacheWrite: 7 });
const M4 = message("m4", "r4", { input: 40, output: 4, cacheRead: 0, cacheWrite: 0 });
const M9 = message("m9", "r9", { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 });

/** The session repeats m2; the sub-agent repeats it too and adds m3. Counted once each: three messages. */
const SESSION_TEXT = M1 + M2 + M2;
const AGENT_TEXT = M2 + M3;
const SESSION_AND_AGENT = { messages: 3, input: 60, output: 6, cacheRead: 600, cacheWrite: 18 };

type Files = Map<string, string>;

const ran = (stdout: string, code = 0, stderr = ""): HelperRun => ({ kind: "ran", code, stdout, stderr });

const COUNTED = ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"] as const;

/** The helper's `subagents` command: one line for each transcript in the session's sub-agents' folder. */
function subagentsOf(files: Files, path: string): HelperRun {
  const prefix = `${path.slice(0, -".jsonl".length)}/subagents/agent-`;
  const lines = [...files.keys()]
    .filter((file) => file.startsWith(prefix))
    .map((file) => file.slice(prefix.length, -".jsonl".length))
    .map((agentId) => JSON.stringify({ agentId, toolUseId: `toolu_${agentId}` }));
  return ran(lines.map((line) => `${line}\n`).join(""));
}

const KEY_PART = /^[A-Za-z0-9_.-]{1,128}$/;
const MOST_KEYS = 64;

/** The key of a transcript line the helper counts: JSON with `message.usage` an object and a plain id and request. */
function countedLine(line: string): { key: string; usage: Record<string, unknown> } | undefined {
  const parsed = parsedOrUndefined(line) as Transcript | undefined;
  const id = parsed?.message?.id;
  const requestId = parsed?.requestId;
  const usage = parsed?.message?.usage;
  if (!isPart(id) || !isPart(requestId) || !isObject(usage)) return undefined;
  return { key: `${id}:${requestId}`, usage };
}

type Transcript = { requestId?: unknown; message?: { id?: unknown; usage?: unknown } };

const isPart = (value: unknown): value is string => typeof value === "string" && KEY_PART.test(value);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What a line parses to; undefined for text that is not JSON, as the helper skips it. */
function parsedOrUndefined(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    return undefined;
  }
}

/** Whether a carried key is a message id and a request id, as the helper's argument check demands. */
const isMessageKey = (key: string): boolean => key.split(":").length === 2 && key.split(":").every(isPart);

/** The helper's `usage` command: each message once, from a byte offset on, the last 64 keys carried. */
function usageOf(files: Files, path: string, offset: number, carried: string[]): HelperRun {
  const text = files.get(path);
  if (text === undefined) return ran("", 3, "no such file\n");
  if (carried.length > MOST_KEYS) return ran("", 2, "at most 64 keys\n");
  if (!carried.every(isMessageKey)) return ran("", 2, "not a message key\n");
  const bytes = Buffer.from(text);
  if (offset > bytes.length) return ran("", 2, PAST_END);
  const seen = new Set(carried);
  const order = [...carried];
  const sums: Record<string, number> = { messages: 0, ...Object.fromEntries(COUNTED.map((field) => [field, 0])) };
  let next = offset;
  for (const line of bytes.subarray(offset).toString("utf8").split("\n").slice(0, -1)) {
    next += Buffer.byteLength(line) + 1;
    const counted = countedLine(line);
    if (counted === undefined || seen.has(counted.key)) continue;
    seen.add(counted.key);
    order.push(counted.key);
    sums.messages = (sums.messages ?? 0) + 1;
    for (const field of COUNTED) sums[field] = (sums[field] ?? 0) + Number(counted.usage[field] ?? 0);
  }
  return ran(`${JSON.stringify({ ...sums, next, recent: order.slice(-MOST_KEYS) })}\n`);
}

/** The helper's `usage` and `subagents` commands over files in memory, by the rules its README states. */
function helperOver(files: Files): (args: string[]) => HelperRun {
  return (args) => {
    const [command, , path, offset, ...carried] = args;
    if (command === "subagents" && path !== undefined) return subagentsOf(files, path);
    if (command === "usage" && path !== undefined) return usageOf(files, path, Number(offset), carried);
    return ran("", 2, "unknown command\n");
  };
}

type Harness = {
  files: Files;
  calls: string[][];
  targets: HelperTarget[];
  appFiles: Map<string, string>;
  writes: { path: string; expected: string | null }[];
  /** How many of the next writes the app home refuses as stale. */
  refuseWrites: { count: number };
  /** What the helper answers instead of the scripted answer, for a call that this returns something for. */
  override: { answer: (args: string[]) => HelperRun | undefined };
  usage: ClaudeUsage;
};

function harness(): Harness {
  const files: Files = new Map([[SESSION, SESSION_TEXT]]);
  const calls: string[][] = [];
  const targets: HelperTarget[] = [];
  const appFiles = new Map<string, string>();
  const writes: { path: string; expected: string | null }[] = [];
  const refuseWrites = { count: 0 };
  const override: Harness["override"] = { answer: () => undefined };
  const scripted = helperOver(files);
  const runner: HelperRunner = {
    run: async (args) => {
      calls.push(args);
      return override.answer(args) ?? scripted(args);
    },
  };
  const runners: HelperRunners = {
    runnerFor: (target) => (targets.push(target), runner),
  };
  const host: UsageHost = {
    appHome: () => "/app",
    readTextFile: async (path) => appFiles.get(path) ?? null,
    writeTextFile: async (path, text, expected) => {
      writes.push({ path, expected });
      if (refuseWrites.count > 0) {
        refuseWrites.count -= 1;
        throw new Error("the file is not what was expected");
      }
      if ((appFiles.get(path) ?? null) !== expected) throw new Error("the file is not what was expected");
      appFiles.set(path, text);
      return null;
    },
  };
  return { files, calls, targets, appFiles, writes, refuseWrites, override, usage: new ClaudeUsage(runners, host) };
}

const usageCalls = (calls: string[][]): string[][] => calls.filter(([command]) => command === "usage");
const totalsOf = (answer: Awaited<ReturnType<ClaudeUsage["read"]>>): unknown =>
  answer.kind === "totals" ? answer.totals : answer;

describe("the totals of a session read with no checkpoint", () => {
  let world: Harness;
  beforeEach(() => {
    world = harness();
    world.files.set(agentFile("a1"), AGENT_TEXT);
  });

  it("scans the session's transcript and then each sub-agent's from the start, handing on the keys, and answers the totals once each", async () => {
    const answer = await world.usage.read(LOCAL, SESSION);
    assert.deepEqual(totalsOf(answer), SESSION_AND_AGENT);
    assert.deepEqual(world.calls, [
      ["subagents", ROOT, SESSION],
      ["usage", ROOT, SESSION, "0"],
      ["usage", ROOT, agentFile("a1"), "0", "m1:r1", "m2:r2"],
    ]);
  });

  it("keeps a checkpoint with the first answer, created as a new file", async () => {
    await world.usage.read(LOCAL, SESSION);
    assert.equal(world.writes.length, 1);
    assert.equal(world.writes[0]?.expected, null);
    assert.equal(world.appFiles.size, 1);
    assert.ok(world.writes[0]?.path.startsWith("/app/"));
  });
});

describe("the totals of a session read again", () => {
  let world: Harness;
  beforeEach(async () => {
    world = harness();
    world.files.set(agentFile("a1"), AGENT_TEXT);
    await world.usage.read(LOCAL, SESSION);
    world.calls.length = 0;
    world.writes.length = 0;
  });

  it("with no growth runs each file from where it ended with the keys it left, and answers the same totals", async () => {
    const answer = await world.usage.read(LOCAL, SESSION);
    assert.deepEqual(totalsOf(answer), SESSION_AND_AGENT);
    assert.deepEqual(usageCalls(world.calls), [
      ["usage", ROOT, SESSION, String(SESSION_TEXT.length), "m3:r3", "m1:r1", "m2:r2"],
      ["usage", ROOT, agentFile("a1"), String(AGENT_TEXT.length), "m1:r1", "m2:r2", "m3:r3"],
    ]);
  });

  it("with no growth writes nothing", async () => {
    await world.usage.read(LOCAL, SESSION);
    assert.deepEqual(world.writes, []);
  });

  it("after one file grew adds only what is new, and keeps the new checkpoint over the old one", async () => {
    const before = [...world.appFiles.values()][0];
    world.files.set(agentFile("a1"), AGENT_TEXT + M3 + M4);
    const answer = await world.usage.read(LOCAL, SESSION);
    assert.deepEqual(totalsOf(answer), { messages: 4, input: 100, output: 10, cacheRead: 600, cacheWrite: 18 });
    assert.equal(world.writes.length, 1);
    assert.equal(world.writes[0]?.expected, before);
    assert.notEqual([...world.appFiles.values()][0], before);
  });

  it("after the session repeated a message a sub-agent already counted, counts it once", async () => {
    world.files.set(SESSION, SESSION_TEXT + M3);
    assert.deepEqual(totalsOf(await world.usage.read(LOCAL, SESSION)), SESSION_AND_AGENT);
  });

  it("after a sub-agent appeared scans it from the start and adds it", async () => {
    world.files.set(agentFile("b2"), M4 + M1);
    const answer = await world.usage.read(LOCAL, SESSION);
    assert.deepEqual(totalsOf(answer), { messages: 4, input: 100, output: 10, cacheRead: 600, cacheWrite: 18 });
    const fresh = usageCalls(world.calls).find(([, , path]) => path === agentFile("b2"));
    assert.equal(fresh?.[3], "0");
  });

  it("gives the totals of a full scan of the same files", async () => {
    world.files.set(SESSION, SESSION_TEXT + M3 + M4);
    world.files.set(agentFile("a1"), AGENT_TEXT + M4 + M1);
    world.files.set(agentFile("b2"), M9 + M3);
    const resumed = await world.usage.read(LOCAL, SESSION);
    const other = harness();
    for (const [path, text] of world.files) other.files.set(path, text);
    const full = await other.usage.read(LOCAL, SESSION);
    assert.deepEqual(totalsOf(resumed), totalsOf(full));
    assert.deepEqual(totalsOf(full), { messages: 5, input: 101, output: 11, cacheRead: 601, cacheWrite: 19 });
  });
});

describe("a read that cannot be answered", () => {
  let world: Harness;
  beforeEach(async () => {
    world = harness();
    world.files.set(agentFile("a1"), AGENT_TEXT);
    await world.usage.read(LOCAL, SESSION);
    world.calls.length = 0;
    world.writes.length = 0;
  });

  const unchanged = (before: Map<string, string>): void => {
    assert.deepEqual(world.writes, []);
    assert.deepEqual(world.appFiles, before);
  };

  it("is a failure with the reason when the machine has no helper, and leaves the checkpoint as it was", async () => {
    const before = new Map(world.appFiles);
    world.files.set(SESSION, SESSION_TEXT + M4);
    world.override.answer = () => ({ kind: "unsupported", message: "no reader helper for this system" });
    assert.deepEqual(await world.usage.read(LOCAL, SESSION), {
      kind: "failed",
      message: "no reader helper for this system",
    });
    unchanged(before);
  });

  it("is a failure with the reason when the helper cannot be run, and leaves the checkpoint as it was", async () => {
    const before = new Map(world.appFiles);
    world.files.set(SESSION, SESSION_TEXT + M4);
    world.override.answer = () => ({ kind: "failed", message: "could not reach the machine" });
    assert.deepEqual(await world.usage.read(LOCAL, SESSION), {
      kind: "failed",
      message: "could not reach the machine",
    });
    unchanged(before);
  });

  it("is a failure when the helper stops with a status, and leaves the checkpoint as it was", async () => {
    const before = new Map(world.appFiles);
    world.files.set(SESSION, SESSION_TEXT + M4);
    world.override.answer = (args) =>
      args[0] === "usage" ? { kind: "ran", code: 4, stdout: "", stderr: "disk error\nmore\n" } : undefined;
    assert.deepEqual(await world.usage.read(LOCAL, SESSION), {
      kind: "failed",
      message: "the reader helper stopped with status 4: disk error",
    });
    unchanged(before);
  });

  it("is a failure, and leaves the checkpoint as it was, when a later file fails after an earlier one was counted", async () => {
    const before = new Map(world.appFiles);
    world.files.set(SESSION, SESSION_TEXT + M4);
    world.override.answer = (args) =>
      args[2] === agentFile("a1") ? { kind: "ran", code: 3, stdout: "", stderr: "no such file\n" } : undefined;
    assert.equal((await world.usage.read(LOCAL, SESSION)).kind, "failed");
    unchanged(before);
  });

  it("is a failure, never zero totals, when the helper's line cannot be read", async () => {
    const before = new Map(world.appFiles);
    world.override.answer = (args) =>
      args[0] === "usage" ? { kind: "ran", code: 0, stdout: "?\n", stderr: "" } : undefined;
    assert.equal((await world.usage.read(LOCAL, SESSION)).kind, "failed");
    unchanged(before);
  });

  it("is a failure when the sub-agents cannot be listed", async () => {
    const before = new Map(world.appFiles);
    world.override.answer = (args) =>
      args[0] === "subagents" ? { kind: "ran", code: 3, stdout: "", stderr: "x\n" } : undefined;
    assert.equal((await world.usage.read(LOCAL, SESSION)).kind, "failed");
    unchanged(before);
  });

  it("is a failure for a path that is not a session's transcript, and runs nothing", async () => {
    assert.equal((await world.usage.read(LOCAL, "/tmp/notes.jsonl")).kind, "failed");
    assert.deepEqual(world.calls, []);
  });
});

describe("a session whose files were replaced by shorter ones", () => {
  let world: Harness;
  beforeEach(async () => {
    world = harness();
    world.files.set(agentFile("a1"), AGENT_TEXT);
    await world.usage.read(LOCAL, SESSION);
    world.calls.length = 0;
    world.writes.length = 0;
  });

  it("is scanned again from the start when the helper says the saved offset is past the end of a file, with totals of the whole session as it is now", async () => {
    const before = [...world.appFiles.values()][0];
    world.files.set(SESSION, M9);
    const answer = await world.usage.read(LOCAL, SESSION);
    assert.deepEqual(totalsOf(answer), { messages: 3, input: 51, output: 6, cacheRead: 501, cacheWrite: 14 });
    assert.deepEqual(usageCalls(world.calls).slice(-2), [
      ["usage", ROOT, SESSION, "0"],
      ["usage", ROOT, agentFile("a1"), "0", "m9:r9"],
    ]);
    assert.equal(world.writes.length, 1);
    assert.equal(world.writes[0]?.expected, before);
  });

  it("is scanned again from the start when a file's next offset is smaller than the one saved", async () => {
    world.override.answer = (args) =>
      args[0] === "usage" && args[3] !== "0"
        ? {
            kind: "ran",
            code: 0,
            stdout: `${JSON.stringify({ messages: 0, input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, next: 3, recent: [] })}\n`,
            stderr: "",
          }
        : undefined;
    const answer = await world.usage.read(LOCAL, SESSION);
    assert.deepEqual(totalsOf(answer), SESSION_AND_AGENT);
    assert.deepEqual(usageCalls(world.calls).at(-2), ["usage", ROOT, SESSION, "0"]);
  });

  it("keeps the totals of a sub-agent the helper no longer lists, which is still on disk", async () => {
    world.files.set(SESSION, M9);
    world.override.answer = (args) => (args[0] === "subagents" ? ran("") : undefined);
    const answer = await world.usage.read(LOCAL, SESSION);
    assert.deepEqual(totalsOf(answer), { messages: 3, input: 51, output: 6, cacheRead: 501, cacheWrite: 14 });
    assert.deepEqual(usageCalls(world.calls).at(-1), ["usage", ROOT, agentFile("a1"), "0", "m9:r9"]);
  });

  it("leaves out the totals of an unlisted sub-agent whose file is gone, and still answers", async () => {
    world.files.set(SESSION, M9);
    world.files.delete(agentFile("a1"));
    world.override.answer = (args) => (args[0] === "subagents" ? ran("") : undefined);
    assert.deepEqual(totalsOf(await world.usage.read(LOCAL, SESSION)), {
      messages: 1,
      input: 1,
      output: 1,
      cacheRead: 1,
      cacheWrite: 1,
    });
  });

  it("keeps the totals of an unlisted sub-agent when nothing was replaced and the session only grew", async () => {
    world.files.set(SESSION, SESSION_TEXT + M4);
    world.override.answer = (args) => (args[0] === "subagents" ? ran("") : undefined);
    assert.deepEqual(totalsOf(await world.usage.read(LOCAL, SESSION)), {
      messages: 4,
      input: 100,
      output: 10,
      cacheRead: 600,
      cacheWrite: 18,
    });
  });

  it("does not loop when a scan from the start is refused for the same reason", async () => {
    world.override.answer = (args) =>
      args[0] === "usage" ? { kind: "ran", code: 2, stdout: "", stderr: PAST_END } : undefined;
    assert.equal((await world.usage.read(LOCAL, SESSION)).kind, "failed");
    assert.ok(usageCalls(world.calls).length <= 3);
  });
});

/** The totals of the files as they are now, read by an app that has no checkpoint. */
async function fullScan(files: Files): Promise<unknown> {
  const other = harness();
  for (const [path, text] of files) other.files.set(path, text);
  return totalsOf(await other.usage.read(LOCAL, SESSION));
}

describe("a message whose content blocks are written across two reads", () => {
  const COUNTS: Counts = { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 };
  /** `count` distinct messages, none of them the split one. */
  const numbered = (prefix: string, count: number): string =>
    Array.from({ length: count }, (_, at) => message(`${prefix}${at}`, `r${at}`, COUNTS)).join("");
  const BLOCK = message("msg_S1", "req_S1", COUNTS);

  for (const between of [70, 64, 63, 10]) {
    it(`counts it once when the second block is written after a read, with ${between} messages in a sub-agent scanned after the session`, async () => {
      const world = harness();
      world.files.set(SESSION, BLOCK);
      world.files.set(agentFile("a1"), numbered("a", between));
      await world.usage.read(LOCAL, SESSION);
      world.files.set(SESSION, BLOCK + BLOCK);
      const resumed = await world.usage.read(LOCAL, SESSION);
      assert.equal((totalsOf(resumed) as { messages: number }).messages, between + 1);
      assert.deepEqual(totalsOf(resumed), await fullScan(world.files));
    });
  }

  it("counts it once when the second block is written to a sub-agent's file, with 70 messages in a sub-agent scanned after it", async () => {
    const world = harness();
    world.files.set(agentFile("a1"), BLOCK);
    world.files.set(agentFile("a2"), numbered("b", 70));
    await world.usage.read(LOCAL, SESSION);
    world.files.set(agentFile("a1"), BLOCK + BLOCK);
    const resumed = await world.usage.read(LOCAL, SESSION);
    assert.equal((totalsOf(resumed) as { messages: number }).messages, 2 + 1 + 70);
    assert.deepEqual(totalsOf(resumed), await fullScan(world.files));
  });

  it("is given the helper never more than 64 keys, whatever the files held", async () => {
    const world = harness();
    world.files.set(SESSION, numbered("s", 70));
    world.files.set(agentFile("a1"), numbered("a", 70));
    world.files.set(agentFile("a2"), numbered("b", 70));
    await world.usage.read(LOCAL, SESSION);
    world.files.set(agentFile("a1"), numbered("a", 70) + BLOCK);
    const resumed = await world.usage.read(LOCAL, SESSION);
    assert.equal((totalsOf(resumed) as { messages: number }).messages, 211);
    assert.ok(usageCalls(world.calls).every((call) => call.length - 4 <= 64));
  });
});

describe("a transcript with lines the helper skips and text that is more bytes than characters", () => {
  const NOTE = `${JSON.stringify({ type: "user", text: "olá, não é uma mensagem" })}\n`;

  it("counts the messages around a line that is not JSON and one that carries no usage, and resumes at the byte after them", async () => {
    const world = harness();
    world.files.set(SESSION, `not json\n${M1}${NOTE}${M2}`);
    const first = await world.usage.read(LOCAL, SESSION);
    assert.deepEqual(totalsOf(first), { messages: 2, input: 30, output: 3, cacheRead: 300, cacheWrite: 11 });
    world.files.set(SESSION, `not json\n${M1}${NOTE}${M2}${NOTE}${M3}`);
    world.calls.length = 0;
    const second = await world.usage.read(LOCAL, SESSION);
    assert.deepEqual(totalsOf(second), { messages: 3, input: 60, output: 6, cacheRead: 600, cacheWrite: 18 });
    const resumedAt = Buffer.byteLength(`not json\n${M1}${NOTE}${M2}`);
    assert.equal(usageCalls(world.calls)[0]?.[3], String(resumedAt));
  });
});

describe("the checkpoint kept in the app home", () => {
  it("is read again after a refused write: the answer stands and the next read keeps the checkpoint", async () => {
    const world = harness();
    world.refuseWrites.count = 1;
    assert.deepEqual(totalsOf(await world.usage.read(LOCAL, SESSION)), {
      messages: 2,
      input: 30,
      output: 3,
      cacheRead: 300,
      cacheWrite: 11,
    });
    assert.equal(world.appFiles.size, 0);
    await world.usage.read(LOCAL, SESSION);
    assert.equal(world.writes.length, 2);
    assert.equal(world.writes[1]?.expected, null);
    assert.equal(world.appFiles.size, 1);
  });

  it("is replaced when what is kept is damaged, and the session is scanned from the start", async () => {
    const world = harness();
    await world.usage.read(LOCAL, SESSION);
    const [path] = [...world.appFiles.keys()];
    assert.ok(path !== undefined);
    world.appFiles.set(path, "{");
    world.calls.length = 0;
    world.writes.length = 0;
    assert.equal((await world.usage.read(LOCAL, SESSION)).kind, "totals");
    assert.deepEqual(usageCalls(world.calls), [["usage", ROOT, SESSION, "0"]]);
    assert.deepEqual(world.writes, [{ path, expected: "{" }]);
  });

  it("is kept apart for the same transcript on another machine, which reaches the helper's runner as it is", async () => {
    const world = harness();
    await world.usage.read(LOCAL, SESSION);
    world.calls.length = 0;
    const answer = await world.usage.read(REMOTE, SESSION);
    assert.deepEqual(totalsOf(answer), { messages: 2, input: 30, output: 3, cacheRead: 300, cacheWrite: 11 });
    assert.deepEqual(usageCalls(world.calls), [["usage", ROOT, SESSION, "0"]]);
    assert.equal(world.appFiles.size, 2);
    assert.ok(world.targets.length > 0);
    assert.deepEqual(new Set(world.targets), new Set([LOCAL, REMOTE]));
    assert.equal(world.targets.at(-1), REMOTE);
  });
});
