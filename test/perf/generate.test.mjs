import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { claudeShape, keySetsByShape, piShape } from "./fixtures/extract-key-sets.mjs";
import { appendLines, writeScenario } from "./generate.mjs";

// The key sets of the transcripts Claude Code 2.1.351 and Pi 0.73.1 wrote in the agents harness, per line type, as
// fixtures/extract-key-sets.mjs reduced them; the tests read no transcript.
const REAL_KEY_SETS = JSON.parse(readFileSync(new URL("./fixtures/key-sets.json", import.meta.url), "utf8"));

// The first line of a sub-agent transcript and the .meta.json of a running sub-agent, as Claude Code 2.1.351 wrote
// them for a background `Agent` call.
const SUB_AGENT_FIRST_LINE_KEYS = [
  "parentUuid",
  "isSidechain",
  "promptId",
  "agentId",
  "type",
  "message",
  "rowSource",
  "uuid",
  "timestamp",
  "brief",
  "userType",
  "entrypoint",
  "cwd",
  "sessionId",
  "version",
  "gitBranch",
  "toolLimits",
];
const RUNNING_SUB_AGENT_META_KEYS = [
  "agentType",
  "isBuiltIn",
  "launchedWithDefaults",
  "description",
  "toolUseId",
  "spawnDepth",
  "requestShape",
  "requestNonInteractive",
  "model",
  "modelNotNamed",
  "pickedEffortModel",
];

function scratch() {
  return mkdtempSync(join(tmpdir(), "perf-generate-"));
}

function readLines(path) {
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

async function hashFiles(dir, manifest) {
  const hashes = {};
  for (const file of manifest.files) {
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(join(dir, file.path))) hash.update(chunk);
    hashes[file.path] = hash.digest("hex");
  }
  return hashes;
}

function assertSameKeySets(generated, real, shapeOf) {
  const got = keySetsByShape(generated, shapeOf);
  assert.deepEqual(Object.keys(got), Object.keys(real), "line types written");
  for (const [shape, keySets] of Object.entries(got)) {
    for (const keys of keySets) assert.ok(real[shape].includes(keys), `${shape} carries keys ${keys}`);
  }
}

function assertChained(lines, idOf, parentOf, root = null) {
  let previous = root;
  for (const line of lines.filter((candidate) => idOf(candidate))) {
    assert.equal(parentOf(line), previous, `${idOf(line)} follows ${previous}`);
    previous = idOf(line);
  }
}

test("a seed writes the same bytes twice and another seed writes other bytes", async () => {
  for (const [scenario, agent] of [
    ["short", "claude"],
    ["subagents", "claude"],
    ["short", "pi"],
  ]) {
    const [a, b, c] = [scratch(), scratch(), scratch()];
    try {
      const first = await writeScenario({ scenario, agent, seed: 7, dir: a });
      const again = await writeScenario({ scenario, agent, seed: 7, dir: b });
      const other = await writeScenario({ scenario, agent, seed: 8, dir: c });
      assert.ok(first.files.length > 0, `${agent} ${scenario} writes files`);
      assert.deepEqual(await hashFiles(b, again), await hashFiles(a, first), `${agent} ${scenario} seed 7 twice`);
      assert.notDeepEqual(await hashFiles(c, other), await hashFiles(a, first), `${agent} ${scenario} seeds 7 and 8`);
    } finally {
      for (const dir of [a, b, c]) rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("Claude Code lines carry the key sets of a real transcript, line type by line type", async () => {
  const dir = scratch();
  try {
    const manifest = await writeScenario({ scenario: "short", agent: "claude", seed: 1, dir });
    assert.equal(manifest.files.length, 1);
    const lines = readLines(join(dir, manifest.files[0].path));
    assertSameKeySets(lines, REAL_KEY_SETS.claude, claudeShape);
    assertChained(
      lines,
      (line) => line.uuid,
      (line) => line.parentUuid,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Pi lines carry the key sets of a real session file, line type by line type", async () => {
  const dir = scratch();
  try {
    const manifest = await writeScenario({ scenario: "short", agent: "pi", seed: 1, dir });
    assert.equal(manifest.files.length, 1);
    const lines = readLines(join(dir, manifest.files[0].path));
    assertSameKeySets(lines, REAL_KEY_SETS.pi, piShape);
    assertChained(
      lines.filter((line) => line.type !== "session"),
      (line) => line.id,
      (line) => line.parentId,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the sub-agents scenario writes ten sub-agent transcripts, each with its .meta.json", async () => {
  const dir = scratch();
  try {
    const manifest = await writeScenario({ scenario: "subagents", agent: "claude", seed: 1, dir });
    assert.equal(manifest.files.length, 11);
    const main = manifest.files.find((file) => !file.agentId);
    const mainLines = readLines(join(dir, main.path));
    const sessionId = mainLines.find((line) => line.sessionId).sessionId;
    const folder = join(dir, main.path.replace(/\.jsonl$/, ""), "subagents");
    const transcripts = readdirSync(folder).filter((name) => /^agent-[0-9a-f]+\.jsonl$/.test(name));
    assert.equal(transcripts.length, 10);
    const launched = mainLines.flatMap((line) => (line.toolUseResult?.agentId ? [line.toolUseResult.agentId] : []));
    for (const name of transcripts) {
      const agentId = name.slice("agent-".length, -".jsonl".length);
      const meta = JSON.parse(readFileSync(join(folder, `agent-${agentId}.meta.json`), "utf8"));
      assert.deepEqual(Object.keys(meta).toSorted(), RUNNING_SUB_AGENT_META_KEYS.toSorted());
      const lines = readLines(join(folder, name));
      assert.deepEqual(Object.keys(lines[0]).toSorted(), SUB_AGENT_FIRST_LINE_KEYS.toSorted());
      for (const line of lines.filter((candidate) => candidate.uuid)) {
        assert.equal(line.agentId, agentId);
        assert.equal(line.isSidechain, true);
        assert.equal(line.sessionId, sessionId);
      }
      assertChained(
        lines,
        (line) => line.uuid,
        (line) => line.parentUuid,
      );
      assert.ok(launched.includes(agentId), `the main transcript launches ${agentId}`);
    }
    const byMessage = Map.groupBy(
      mainLines.filter((line) => line.type === "assistant"),
      (line) => line.message.id,
    );
    const split = [...byMessage.values()].filter((group) => group.length > 1);
    assert.ok(split.length > 0, "an assistant message spans several lines");
    for (const group of split) {
      for (const line of group) assert.deepEqual(line.message.usage, group[0].message.usage);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the long session is about 50,000 lines and 180 to 220 MB, with pasted PNGs and multi-MB tool outputs", async () => {
  const dir = scratch();
  try {
    const manifest = await writeScenario({ scenario: "long", agent: "claude", seed: 1, dir });
    assert.equal(manifest.files.length, 1);
    const path = join(dir, manifest.files[0].path);
    const size = statSync(path).size;
    assert.ok(size >= 180e6 && size <= 220e6, `size ${size}`);
    const first = await hashFiles(dir, manifest);
    let lines = 0;
    let pngs = 0;
    let bigOutputs = 0;
    for await (const text of createInterface({ input: createReadStream(path), crlfDelay: Infinity })) {
      lines += 1;
      if (text.length > 2e6 && text.includes('"tool_result"')) bigOutputs += 1;
      if (!text.includes('"media_type":"image/png"')) continue;
      for (const block of JSON.parse(text).message.content) {
        if (block.type !== "image") continue;
        const png = Buffer.from(block.source.data, "base64");
        assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
        pngs += 1;
      }
    }
    assert.ok(lines >= 49_000 && lines <= 51_000, `lines ${lines}`);
    assert.ok(pngs >= 10, `pasted PNGs ${pngs}`);
    assert.ok(bigOutputs >= 10, `tool outputs over 2 MB ${bigOutputs}`);
    rmSync(dir, { recursive: true, force: true });
    const again = await writeScenario({ scenario: "long", agent: "claude", seed: 1, dir });
    assert.deepEqual(await hashFiles(dir, again), first);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("appending continues each transcript's chain at the chosen rate", async () => {
  const dir = scratch();
  try {
    const manifest = await writeScenario({ scenario: "subagents", agent: "claude", seed: 1, dir });
    const writes = await appendLines({ dir, manifest, seconds: 1, rate: 10, seed: 3 });
    assert.equal(manifest.files.length, 11);
    assert.ok(writes.length > 0, "appending writes conversation lines");
    for (const file of manifest.files) {
      const lines = readLines(join(dir, file.path));
      const added = lines.slice(file.lines);
      assert.ok(added.length >= 8 && added.length <= 12, `${file.path} gained ${added.length} lines`);
      assertChained(
        added,
        (line) => line.uuid,
        (line) => line.parentUuid,
        file.leafId,
      );
      const written = writes.filter((write) => write.file === file.path).map((write) => write.id);
      const conversation = added.filter((line) => line.type === "user" || line.type === "assistant");
      assert.deepEqual(
        written,
        conversation.map((line) => line.uuid),
      );
    }
    const times = writes.map((write) => write.t);
    assert.deepEqual(
      times,
      times.toSorted((a, b) => a - b),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
