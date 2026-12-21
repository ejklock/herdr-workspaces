import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ClaudeCodeConversation } from "../../src/adapters/claude-code/transcript.ts";
import type { FollowLine } from "../../src/follow/records.ts";
import type { ConversationSource, Turn } from "../../src/port/conversation.ts";

// The contract every agent's conversation adapter keeps, run against each adapter: a view drives the source with the
// follower's answers and draws what `turns()` says, whatever the agent.

/** What a contract run needs from one agent: a source, and the agent's own lines for a fixed small conversation. */
type Script = {
  name: string;
  make: () => ConversationSource;
  /** The first turn's lines: the person says "first", the agent answers "reply one". */
  first: FollowLine[];
  /** The second turn's lines, written after the first: "second" and "reply two". */
  second: FollowLine[];
  /** Lines that are not a conversation: not JSON, not an object, not a line of this agent at all. */
  noise: (from: number) => FollowLine[];
};

function lines(texts: string[], from = 0): FollowLine[] {
  const made: FollowLine[] = [];
  let start = from;
  for (const text of texts) {
    const end = start + Buffer.byteLength(text) + 1;
    made.push({ start, end, text });
    start = end;
  }
  return made;
}

function claudeScript(): Script {
  const record = (type: string, uuid: string, parent: string | null, second: number, message: object) =>
    JSON.stringify({
      type,
      uuid,
      parentUuid: parent,
      isSidechain: false,
      timestamp: `2026-12-17T10:00:0${second}.000Z`,
      message,
    });
  const say = (id: string, text: string) => ({
    id,
    role: "assistant",
    content: [{ type: "text", text }],
    stop_reason: "end_turn",
  });
  const first = lines([
    record("user", "u1", null, 0, { role: "user", content: "first" }),
    record("assistant", "a1", "u1", 1, say("m1", "reply one")),
  ]);
  const next = first.at(-1)?.end ?? 0;
  const second = lines(
    [
      record("user", "u2", "a1", 2, { role: "user", content: "second" }),
      record("assistant", "a2", "u2", 3, say("m2", "reply two")),
    ],
    next,
  );
  return {
    name: "Claude Code",
    make: () => new ClaudeCodeConversation(),
    first,
    second,
    noise: (from) => lines(["", "not json", "42", "null", "[]", '{"type":'], from),
  };
}

const SCRIPTS: Script[] = [claudeScript()];

/** The kind and the text of each item, so two lists of turns compare by what a view draws. */
const drawn = (turns: readonly Turn[]): string[][] =>
  turns.map((turn) =>
    turn.items.map((item) =>
      item.kind === "person" || item.kind === "agent-text"
        ? `${item.kind}: ${item.body.map((part) => (part.kind === "text" ? part.text : "")).join("")}`
        : item.kind,
    ),
  );

const FIRST = ["person: first", "agent-text: reply one"];
const SECOND = ["person: second", "agent-text: reply two"];

for (const script of SCRIPTS) {
  describe(`the conversation source of ${script.name}`, () => {
    it("has no turns before it is given a line", () => {
      assert.deepEqual(script.make().turns(), []);
    });

    it("has no permission label before it is given a line, and a non-empty prefix for a shell command", () => {
      const source = script.make();
      assert.equal(source.permissionLabel(), undefined);
      assert.ok(source.shellPrefix.length > 0);
    });

    it("draws what reset is given, and only that after a second reset", () => {
      const source = script.make();
      source.reset([...script.first, ...script.second]);
      assert.deepEqual(drawn(source.turns()), [FIRST, SECOND]);
      source.reset(script.second);
      assert.deepEqual(drawn(source.turns()).at(-1), SECOND);
      assert.equal(source.turns().length, 1);
    });

    it("adds an append after the turns it holds", () => {
      const source = script.make();
      source.reset(script.first);
      source.append(script.second);
      assert.deepEqual(drawn(source.turns()), [FIRST, SECOND]);
    });

    it("puts a prepend before the turns it holds", () => {
      const source = script.make();
      source.reset(script.second);
      source.prepend(script.first);
      assert.deepEqual(drawn(source.turns()), [FIRST, SECOND]);
    });

    it("gives each turn its person's message and a finished flag the agent's end sets", () => {
      const source = script.make();
      source.reset([...script.first, ...script.second]);
      for (const turn of source.turns()) {
        assert.equal(turn.items[0]?.kind, "person");
        assert.equal(turn.finished, true);
        assert.equal(typeof turn.startedAt, "number");
        assert.equal(typeof turn.endedAt, "number");
      }
    });

    it("leaves out lines it cannot read, keeps the rest and never throws", () => {
      const source = script.make();
      source.reset([...script.noise(10_000), ...script.first]);
      source.append(script.noise(20_000));
      source.prepend(script.noise(30_000));
      assert.deepEqual(drawn(source.turns()), [FIRST]);
    });
  });
}

describe("the conversation port", () => {
  it("names no agent", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const port = readFileSync(join(here, "../../src/port/conversation.ts"), "utf8").toLowerCase();
    for (const harness of ["claude", "anthropic", "codex", "opencode", "gemini", "pi agent"])
      assert.equal(port.includes(harness), false, harness);
  });
});
