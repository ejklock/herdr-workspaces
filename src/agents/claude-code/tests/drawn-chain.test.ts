// Test design: a conversation that grows line by line against the same lines read at once.
//
// | what                 | case                                                                | expected                          |
// | same turns           | every fixture, one line at a time                                   | what reading them at once gives   |
// |                      | seeded random transcripts: branches, parallel calls, notices of     | the same                          |
// |                      | sub-agents, compactions, lines taken back                           |                                   |
// |                      | a line continues the one a search took for the end of the history   | the same: that history goes       |
// | same objects         | a line arrives in the last turn                                     | the earlier turns are the same    |
// |                      | the turns given before                                              | never change                      |
// | no walk of the lines | the lines of a plain and of a parallel turn                         | each joins the chain              |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import type { FollowLine, Turn } from "@herdr-ade/agent-port";
import { ClaudeCodeConversation } from "#claude-code/transcript.ts";

const FIXTURES = new URL("./fixtures/", import.meta.url);

const linesOf = (texts: readonly string[]): FollowLine[] =>
  texts.map((text, index) => ({ start: index * 10, end: index * 10 + 9, text }));

const fixture = (name: string): FollowLine[] =>
  linesOf(readFileSync(new URL(name, FIXTURES), "utf8").split("\n").slice(0, -1));

const readAtOnce = (lines: readonly FollowLine[]): readonly Turn[] => {
  const conversation = new ClaudeCodeConversation();
  conversation.reset(lines);
  return conversation.turns();
};

/** Opens on the first lines and checks the turns after each later one. */
function assertGrows(lines: readonly FollowLine[], opened: number, what: string): void {
  const conversation = new ClaudeCodeConversation();
  conversation.reset(lines.slice(0, opened));
  let before = conversation.turns();
  let written = JSON.stringify(before);
  for (let held = opened + 1; held <= lines.length; held += 1) {
    conversation.append(lines.slice(held - 1, held));
    const turns = conversation.turns();
    assert.deepEqual(turns, readAtOnce(lines.slice(0, held)), `${what}, after line ${held}`);
    assert.equal(JSON.stringify(before), written, `${what}: turns given before line ${held} changed`);
    before = turns;
    written = JSON.stringify(turns);
  }
}

/** Numbers from 0 to 1, the same for the same seed. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

type Line = Record<string, unknown>;

/** A transcript whose lines name earlier and later ones at random, as no agent would write it. */
class RandomTranscript {
  private readonly next: () => number;
  private readonly size: number;
  private readonly calls: { id: string; name: string; uuid: string }[] = [];
  private readonly agents: string[] = [];
  private message = 0;
  private block = 0;
  private last: string | null = null;
  readonly lines: Line[] = [];

  constructor(seed: number) {
    this.next = seeded(seed);
    this.size = 10 + Math.floor(this.next() * 30);
    while (this.lines.length < this.size) this.write();
  }

  private chance(share: number): boolean {
    return this.next() < share;
  }

  private pick<T>(from: readonly T[], fallback: T): T {
    return from[Math.floor(this.next() * from.length)] ?? fallback;
  }

  /** Mostly one of the last lines, at times any line, even one still to be written. */
  private someLine(): string {
    const index = this.chance(0.15) ? this.next() * this.size : this.lines.length - 1 - this.next() * 5;
    return `u${Math.max(0, Math.floor(index))}`;
  }

  private write(): void {
    const index = this.lines.length;
    const line = this.pick(
      [
        this.assistant,
        this.assistant,
        this.assistant,
        this.result,
        this.result,
        this.person,
        this.notice,
        this.bookkeeping,
      ],
      this.person,
    ).call(this, index);
    const uuid = `u${index}`;
    const parentUuid = this.chance(0.15) ? this.someLine() : this.last;
    this.lines.push({ uuid, parentUuid, timestamp: new Date(1e12 + index * 1000).toISOString(), ...line });
    if (this.chance(0.97)) this.last = uuid;
  }

  private assistant(index: number): Line {
    if (this.chance(0.5)) {
      this.message += 1;
      this.block = 0;
    } else this.block += 1;
    const content = this.chance(0.3) ? { type: "text", text: `said ${index}` } : this.call(index);
    return {
      type: "assistant",
      apiBlockIndex: this.chance(0.05) ? 0 : this.block,
      message: { id: `m${this.message}`, content: [content], stop_reason: this.chance(0.3) ? "end_turn" : "tool_use" },
    };
  }

  private call(index: number): Line {
    const name = this.pick(["Bash", "Agent", "SendMessage"], "Bash");
    const id = `c${this.chance(0.04) ? Math.floor(this.next() * this.size) : index}`;
    this.calls.push({ id, name, uuid: `u${index}` });
    const inputs: Record<string, Line> = {
      Agent: { description: "look", prompt: "look", run_in_background: true },
      SendMessage: { to: this.someAgent() },
    };
    return { type: "tool_use", id, name, input: inputs[name] ?? { command: "ls" } };
  }

  private someAgent(): string {
    return this.chance(0.2) ? `g${Math.floor(this.next() * this.size)}` : this.pick(this.agents, "g0");
  }

  private result(index: number): Line {
    const call = this.pick(this.calls.slice(-4), { id: "c0", name: "Bash", uuid: "u0" });
    const agentId = `g${this.chance(0.1) ? 0 : index}`;
    if (call.name === "Agent") this.agents.push(agentId);
    const content = [
      { type: "tool_result", tool_use_id: call.id, content: `got ${index}`, is_error: this.chance(0.1) },
    ];
    return {
      type: "user",
      ...(this.chance(0.7) ? { parentUuid: call.uuid } : {}),
      message: { content },
      toolUseResult: call.name === "Agent" ? { isAsync: true, status: "async_launched", agentId } : { stdout: "x" },
    };
  }

  private person(index: number): Line {
    return {
      type: "user",
      message: { content: this.chance(0.1) ? "[Request interrupted by user]" : `asked ${index}` },
    };
  }

  private notice(index: number): Line {
    const named = this.chance(0.5)
      ? `<tool-use-id>${this.pick(this.calls, { id: "c0", name: "", uuid: "" }).id}</tool-use-id>`
      : "";
    const prompt = `<task-notification><task-id>${this.someAgent()}</task-id>${named}<status>completed</status><result>end ${index}</result></task-notification>`;
    const origin = { kind: "task-notification" };
    if (this.chance(0.5)) return { type: "user", origin, message: { content: prompt } };
    return {
      type: "attachment",
      attachment: { type: "queued_command", commandMode: "task-notification", origin, prompt },
    };
  }

  private bookkeeping(index: number): Line {
    if (this.chance(0.4))
      return {
        type: "attachment",
        attachment: { type: "queued_command", commandMode: "prompt", prompt: `queued ${index}` },
      };
    if (this.chance(0.4)) return { type: "system", subtype: "note" };
    if (this.chance(0.4)) return { type: "system", subtype: "fallback", retractedMessageUuids: [this.someLine()] };
    return this.boundary(index);
  }

  private boundary(index: number): Line {
    const messages = { anchorUuid: `u${index + 1}`, uuids: [this.someLine(), this.someLine()] };
    const segment = { headUuid: this.someLine(), anchorUuid: `u${index + 1}`, tailUuid: this.someLine() };
    return {
      type: "system",
      subtype: "compact_boundary",
      parentUuid: null,
      ...(this.chance(0.6) ? { logicalParentUuid: this.last ?? "u0" } : {}),
      compactMetadata: {
        ...(this.chance(0.4) ? { preservedMessages: messages } : {}),
        ...(this.chance(0.4) ? { preservedSegment: segment } : {}),
      },
    };
  }
}

const written = (records: readonly Line[]): FollowLine[] => linesOf(records.map((record) => JSON.stringify(record)));

const ask = (uuid: string, parentUuid: string | null, content: string): Line => ({
  type: "user",
  uuid,
  parentUuid,
  message: { content },
});
const say = (uuid: string, parentUuid: string, text: string): Line => ({
  type: "assistant",
  uuid,
  parentUuid,
  message: { id: `message-${uuid}`, content: [{ type: "text", text }], stop_reason: "end_turn" },
});

describe("a conversation that grows line by line", () => {
  for (const name of readdirSync(FIXTURES).filter((file) => file.endsWith(".jsonl")))
    it(`has the turns that reading ${name} at once gives, after each line`, () => {
      assertGrows(fixture(name), 0, name);
    });

  it("has the turns that reading at once gives, in transcripts whose lines name each other at random", () => {
    for (let seed = 0; seed < 250; seed += 1)
      assertGrows(written(new RandomTranscript(seed).lines), seed % 5, `seed ${seed}`);
  });

  describe("after a boundary that does not say what it follows", () => {
    const boundary: Line = { type: "system", subtype: "compact_boundary", uuid: "boundary", parentUuid: null };
    const opened = [ask("old", null, "before"), boundary, ask("new", "boundary", "after")];

    it("reads the history again when a line that shows nothing continues the end of it", () => {
      const lines = written([
        ...opened,
        {
          type: "attachment",
          uuid: "late",
          parentUuid: "old",
          attachment: { type: "queued_command", commandMode: "prompt", prompt: "late" },
        },
      ]);
      assert.deepEqual([readAtOnce(lines.slice(0, 3))[0]?.id, readAtOnce(lines)[0]?.id], ["old", "boundary"]);
      assertGrows(lines, 3, "a late line on the old history");
    });

    it("goes on after its newest line with the history as it was", () => {
      assertGrows(
        written([...opened, say("reply", "new", "done"), ask("next", "reply", "more")]),
        3,
        "the turn after it",
      );
    });
  });

  it("keeps the object of each turn no line changed", () => {
    const records = [ask("a", null, "one"), say("b", "a", "first"), ask("c", "b", "two"), say("d", "c", "second")];
    const lines = written([...records, say("e", "d", "third")]);
    const conversation = new ClaudeCodeConversation();
    conversation.reset(lines.slice(0, 4));
    const [first, second] = conversation.turns();
    conversation.append(lines.slice(4));
    const [firstAfter, secondAfter] = conversation.turns();
    assert.equal(firstAfter, first);
    assert.notEqual(secondAfter, second);
    assert.equal(secondAfter?.items.length, 3);
  });
});
