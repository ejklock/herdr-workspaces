import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FollowLine } from "@herdr-ade/agent-port";
import { PiUsageTally } from "#pi/usage.ts";

// The usage Pi records in its session file, summed on the Herdr side: each assistant message carries its tokens and its
// cost in dollars, so nothing is priced here. The fixtures are the session files Pi 0.73.1 wrote in the Docker harness
// (fixtures/README.md says how) against a fake model that costs nothing; the hand-written lines carry costs.

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

/** A file's lines with the byte range each holds, as the reader helper reports them. */
function linesOfText(text: string, from = 0): FollowLine[] {
  const lines: FollowLine[] = [];
  let start = from;
  for (const part of text.split("\n").slice(0, -1)) {
    const end = start + Buffer.byteLength(part) + 1;
    lines.push({ start, end, text: part });
    start = end;
  }
  return lines;
}

const fixtureLines = (name: string): FollowLine[] => linesOfText(readFileSync(join(FIXTURES, name), "utf8"));

const linesOf = (records: readonly (object | string)[], from = 0): FollowLine[] =>
  linesOfText(
    records.map((record) => (typeof record === "string" ? record : JSON.stringify(record))).join("\n") + "\n",
    from,
  );

/** An assistant message as Pi writes it, with its usage and cost. */
const reply = (model: string, input: number, output: number, cacheRead: number, cacheWrite: number, cost?: number) => ({
  type: "message",
  id: `m-${model}-${input}`,
  message: {
    role: "assistant",
    content: [{ type: "text", text: "ok" }],
    provider: "anthropic",
    model,
    usage: {
      input,
      output,
      cacheRead,
      cacheWrite,
      totalTokens: input + output + cacheRead + cacheWrite,
      ...(cost === undefined ? {} : { cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost } }),
    },
    stopReason: "stop",
  },
});

const modelChange = (modelId: string) => ({ type: "model_change", id: `c-${modelId}`, provider: "anthropic", modelId });

const tallied = (lines: readonly FollowLine[]) => {
  const tally = new PiUsageTally();
  tally.add(lines);
  return tally.usage();
};

describe("the usage Pi records in its session file", () => {
  it("sums the tokens and the cost of every assistant message of a real session", () => {
    assert.deepEqual(tallied(fixtureLines("edit.jsonl")), {
      model: "fake-model",
      tokens: { input: 7053, output: 79, cacheRead: 0, cacheWrite: 0 },
      costUsd: 0,
    });
    assert.deepEqual(tallied(fixtureLines("bash-resumed.jsonl")).tokens, {
      input: 7107,
      output: 80,
      cacheRead: 0,
      cacheWrite: 0,
    });
  });

  it("sums the dollars each message recorded", () => {
    const usage = tallied(
      linesOf([reply("claude-sonnet-4-5", 10, 2, 100, 5, 0.25), reply("claude-sonnet-4-5", 20, 3, 200, 0, 0.5)]),
    );
    assert.deepEqual(usage, {
      model: "claude-sonnet-4-5",
      tokens: { input: 30, output: 5, cacheRead: 300, cacheWrite: 5 },
      costUsd: 0.75,
    });
  });

  it("gives no cost when no message recorded one, and the cost of those that did otherwise", () => {
    assert.equal(tallied(linesOf([reply("m", 1, 1, 0, 0)])).costUsd, null);
    assert.equal(tallied(linesOf([reply("m", 1, 1, 0, 0), reply("m", 2, 1, 0, 0, 0.5)])).costUsd, 0.5);
  });

  it("names the model of the line written last, a reply or a model change, whatever order the lines came in", () => {
    const older = linesOf([reply("first", 1, 1, 0, 0)]);
    const newer = linesOf([modelChange("second")], older.at(-1)?.end ?? 0);
    const tally = new PiUsageTally();
    tally.add(newer);
    tally.add(older);
    assert.equal(tally.usage().model, "second");
    const later = linesOf([reply("third", 1, 1, 0, 0)], newer.at(-1)?.end ?? 0);
    tally.add(later);
    assert.equal(tally.usage().model, "third");
  });

  it("knows nothing of a session with no reply and no model, and only the model of one with a model change", () => {
    assert.deepEqual(
      tallied(
        linesOf([
          { type: "session", id: "s" },
          { type: "message", message: { role: "user" } },
        ]),
      ),
      {
        model: null,
        tokens: null,
        costUsd: null,
      },
    );
    assert.deepEqual(tallied(linesOf([modelChange("fake-model")])), {
      model: "fake-model",
      tokens: null,
      costUsd: null,
    });
  });

  it("leaves out a line that is not JSON, a message that is not the agent's, and usage that breaks its shape", () => {
    const usage = tallied(
      linesOf([
        "{not json",
        "[1,2]",
        { type: "message", message: { role: "user", usage: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 } } },
        {
          type: "message",
          message: { role: "toolResult", usage: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 } },
        },
        {
          type: "message",
          message: { role: "assistant", model: "m", usage: { input: -1, output: 1, cacheRead: 0, cacheWrite: 0 } },
        },
        {
          type: "message",
          message: { role: "assistant", model: "m", usage: { input: "1", output: 1, cacheRead: 0, cacheWrite: 0 } },
        },
        { type: "message", message: { role: "assistant", model: "m", usage: { input: 1, output: 1, cacheRead: 0 } } },
        { type: "message", message: { role: "assistant", model: "m", usage: null } },
        reply("m", 4, 2, 0, 0, 0.25),
        {
          ...reply("m", 4, 2, 0, 0),
          message: {
            ...reply("m", 4, 2, 0, 0).message,
            usage: { input: 4, output: 2, cacheRead: 0, cacheWrite: 0, cost: { total: -3 } },
          },
        },
      ]),
    );
    assert.deepEqual(usage, {
      model: "m",
      tokens: { input: 8, output: 4, cacheRead: 0, cacheWrite: 0 },
      costUsd: 0.25,
    });
  });

  it("starts over when cleared, as for a file that was replaced", () => {
    const tally = new PiUsageTally();
    tally.add(linesOf([reply("m", 4, 2, 0, 0, 0.25)]));
    tally.clear();
    assert.deepEqual(tally.usage(), { model: null, tokens: null, costUsd: null });
  });
});
