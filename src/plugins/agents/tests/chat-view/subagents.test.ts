import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ClaudeCodeConversation } from "@herdr-ade/agent-claude-code";
import { SubAgentWatch, type SubAgentSource } from "../../src/chat-view/subagents.ts";
import type { Clock, NextAnswer, OpenAnswer, TranscriptFollower } from "../../src/follow/follow.ts";
import type { FollowLine, SubAgent, SubAgentIds, Turn } from "@herdr-ade/agent-port";

// The watch over a conversation's sub-agents: it finds the id of a running one the parent has not named yet, follows
// each running one's own transcript (and the one the person opened), and says what each did so far. The helper and the
// follower are fakes; the sub-agent's lines are the ones Claude Code wrote in the Docker harness.

const HERE = dirname(fileURLToPath(import.meta.url));
const SESSION = "/home/me/.claude/projects/-work/11111111-2222-4333-8444-555555555555.jsonl";
const TARGET = { terminal: "t1", machine: null, local: true };

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

class FakeClock implements Clock {
  private time = 0;
  private sleepers: { at: number; wake: () => void }[] = [];
  now = (): number => this.time;
  sleep = (milliseconds: number): Promise<void> =>
    new Promise((wake) => this.sleepers.push({ at: this.time + milliseconds, wake }));
  async advance(milliseconds: number): Promise<void> {
    const target = this.time + milliseconds;
    await settle();
    for (;;) {
      const due = this.sleepers.filter((sleeper) => sleeper.at <= target).sort((a, b) => a.at - b.at)[0];
      if (due === undefined) break;
      this.sleepers = this.sleepers.filter((sleeper) => sleeper !== due);
      this.time = Math.max(this.time, due.at);
      due.wake();
      await settle();
    }
    this.time = target;
  }
}

/** The lines Claude Code wrote for one sub-agent, with their byte ranges. */
function subAgentLines(): FollowLine[] {
  const lines: FollowLine[] = [];
  let start = 0;
  for (const text of readFileSync(
    join(HERE, "../../../../agents/claude-code/tests/fixtures/harness-subagent.jsonl"),
    "utf8",
  )
    .split("\n")
    .slice(0, -1)) {
    lines.push({ start, end: start + Buffer.byteLength(text) + 1, text });
    start += Buffer.byteLength(text) + 1;
  }
  return lines;
}

/** A follower that opens on `opened` and then answers each `next` with what the test hands it. */
class FakeFollower implements TranscriptFollower {
  closed = false;
  private readonly opened: OpenAnswer;
  private waiting: ((answer: NextAnswer) => void) | undefined;
  constructor(opened: OpenAnswer) {
    this.opened = opened;
  }
  open = async (): Promise<OpenAnswer> => this.opened;
  next = (): Promise<NextAnswer> => new Promise((resolve) => (this.waiting = resolve));
  earlier = async () => ({ kind: "beginning" }) as const;
  close(): void {
    this.closed = true;
    this.waiting?.({ kind: "closed" });
  }
  answer(next: NextAnswer): void {
    this.waiting?.(next);
  }
}

/** A source of sub-agents whose listing answers what the test sets, and which records what it was asked. */
function source(listing: () => SubAgentIds, opened: OpenAnswer) {
  const asked = { lists: 0, follows: [] as string[], followers: [] as FakeFollower[] };
  const made: SubAgentSource = {
    list: async () => {
      asked.lists += 1;
      return listing();
    },
    path: (_transcript, agentId) =>
      `/home/me/.claude/projects/-work/11111111-2222-4333-8444-555555555555/subagents/agent-${agentId}.jsonl`,
    follow: (_target, path) => {
      asked.follows.push(path.slice(path.lastIndexOf("agent-") + "agent-".length, -".jsonl".length));
      const follower = new FakeFollower(opened);
      asked.followers.push(follower);
      return follower;
    },
    newConversation: () => new ClaudeCodeConversation({ subAgent: true }),
  };
  return { made, asked };
}

const agentOf = (callId: string, more: Partial<SubAgent> = {}): SubAgent => ({
  kind: "agent",
  callId,
  agentType: "Explore",
  task: "Wait for a while",
  background: false,
  agentId: null,
  state: "running",
  toolUses: null,
  durationMs: null,
  summary: null,
  ...more,
});

function watchWith(
  listing: () => SubAgentIds,
  opened: OpenAnswer = { kind: "lines", lines: subAgentLines().slice(0, 10) },
) {
  const clock = new FakeClock();
  const { made, asked } = source(listing, opened);
  let changes = 0;
  const watch = new SubAgentWatch({
    source: made,
    target: TARGET,
    transcript: SESSION,
    clock,
    changed: () => void (changes += 1),
  });
  return { watch, source: made, asked, clock, changes: () => changes };
}

describe("the watch over a conversation's sub-agents", () => {
  it("lists the session's sub-agents for a running one the parent has not named, then follows its own transcript", async () => {
    const h = watchWith(() => ({ kind: "ids", ids: new Map([["toolu_2", "ac76b39b71e01fa72"]]) }));
    h.watch.update([agentOf("toolu_2")]);
    await settle();
    assert.equal(h.asked.lists, 1);
    assert.deepEqual(h.asked.follows, ["ac76b39b71e01fa72"]);
    const live = h.watch.live("toolu_2");
    assert.equal(live?.loaded, true);
    assert.equal(live?.toolUses, 1);
    assert.equal(live?.current?.name, "Bash");
    assert.equal(live?.startedAt, Date.parse("2026-12-20T01:36:25.399Z"));
    assert.deepEqual(live?.source, {
      target: TARGET,
      transcript:
        "/home/me/.claude/projects/-work/11111111-2222-4333-8444-555555555555/subagents/agent-ac76b39b71e01fa72.jsonl",
    });
    assert.ok(h.changes() > 0);
  });

  it("follows a sub-agent the parent named by its id without listing", async () => {
    const h = watchWith(() => assert.fail("nothing is listed"));
    h.watch.update([agentOf("toolu_3", { agentId: "ae9e21d4d65dacae9", background: true })]);
    await settle();
    assert.equal(h.asked.lists, 0);
    assert.deepEqual(h.asked.follows, ["ae9e21d4d65dacae9"]);
  });

  it("lists again only after a second when the listing failed or did not name the sub-agent yet", async () => {
    let answers = 0;
    const h = watchWith(() =>
      answers++ === 0 ? { kind: "failed", message: "no binary" } : { kind: "ids", ids: new Map([["toolu_2", "a1"]]) },
    );
    h.watch.update([agentOf("toolu_2")]);
    await settle();
    h.watch.update([agentOf("toolu_2")]);
    await h.clock.advance(999);
    assert.equal(h.asked.lists, 1);
    await h.clock.advance(1);
    assert.equal(h.asked.lists, 2);
    assert.deepEqual(h.asked.follows, ["a1"]);
  });

  it("waits twice as long after each failed listing in a row, up to ten seconds", async () => {
    const h = watchWith(() => ({ kind: "failed", message: "unknown command: subagents" }));
    h.watch.update([agentOf("toolu_2")]);
    await settle();
    await h.clock.advance(1_000);
    assert.equal(h.asked.lists, 2);
    await h.clock.advance(1_999);
    assert.equal(h.asked.lists, 2);
    await h.clock.advance(1);
    assert.equal(h.asked.lists, 3);
    await h.clock.advance(60_000);
    assert.equal(h.asked.lists, 9);
  });

  it("stops listing after ten listings in a row that leave a running sub-agent unnamed", async () => {
    const h = watchWith(() => ({ kind: "ids", ids: new Map([["toolu_9", "a9"]]) }));
    h.watch.update([agentOf("toolu_2")]);
    await settle();
    await h.clock.advance(60_000);
    assert.equal(h.asked.lists, 10);
    await h.clock.advance(3_600_000);
    assert.equal(h.asked.lists, 10);
  });

  it("lists again once the parent's conversation changes after the listing stopped, and names the sub-agent then", async () => {
    let named = false;
    const h = watchWith(() => ({ kind: "ids", ids: named ? new Map([["toolu_2", "a2"]]) : new Map() }));
    h.watch.update([agentOf("toolu_2")]);
    await settle();
    await h.clock.advance(60_000);
    assert.equal(h.asked.lists, 10);
    named = true;
    h.watch.update([agentOf("toolu_2")]);
    await h.clock.advance(0);
    assert.equal(h.asked.lists, 11);
    assert.deepEqual(h.asked.follows, ["a2"]);
  });

  it("counts a failed listing as one that did not name the sub-agent", async () => {
    const h = watchWith(() => ({ kind: "failed", message: "unknown command: subagents" }));
    h.watch.update([agentOf("toolu_2")]);
    await settle();
    await h.clock.advance(3_600_000);
    assert.equal(h.asked.lists, 10);
  });

  it("follows a sub-agent that ended only while the person has it open, and stops when they leave it", async () => {
    const h = watchWith(() => assert.fail("nothing is listed"));
    const ended = agentOf("toolu_1", { agentId: "a796e7e0ec19a7c9c", state: "done", toolUses: 1 });
    h.watch.update([ended]);
    await settle();
    assert.deepEqual(h.asked.follows, []);
    h.watch.open("toolu_1");
    await settle();
    assert.deepEqual(h.asked.follows, ["a796e7e0ec19a7c9c"]);
    h.watch.open(undefined);
    assert.equal(h.asked.followers[0]?.closed, true);
  });

  it("stops following a sub-agent once the parent says it ended, and keeps what it read", async () => {
    const h = watchWith(() => assert.fail("nothing is listed"));
    h.watch.update([agentOf("toolu_3", { agentId: "b1" })]);
    await settle();
    h.watch.update([agentOf("toolu_3", { agentId: "b1", state: "done" })]);
    assert.equal(h.asked.followers[0]?.closed, true);
    assert.equal(h.watch.live("toolu_3")?.toolUses, 1);
  });

  it("adds the lines its follower brings after the first window", async () => {
    const all = subAgentLines();
    const h = watchWith(() => assert.fail("nothing is listed"), { kind: "lines", lines: all.slice(0, 1) });
    h.watch.update([agentOf("toolu_3", { agentId: "b1" })]);
    await settle();
    assert.equal(h.watch.live("toolu_3")?.toolUses, 0);
    h.asked.followers[0]?.answer({ kind: "lines", lines: all.slice(1), reset: false });
    await settle();
    assert.equal(h.watch.live("toolu_3")?.toolUses, 1);
    assert.equal(h.watch.live("toolu_3")?.current, undefined);
  });

  // Herdr stops a draw that takes about 50 ms, and reading a page of a transcript can take longer.
  it("reads what a sub-agent did as its lines arrive, so that a draw finds it read", async () => {
    let reads = 0;
    class CountedConversation extends ClaudeCodeConversation {
      override turns(): readonly Turn[] {
        reads += 1;
        return super.turns();
      }
    }
    const h = watchWith(() => assert.fail("nothing is listed"));
    h.source.newConversation = () => new CountedConversation({ subAgent: true });
    h.watch.update([agentOf("toolu_3", { agentId: "b1" })]);
    await settle();
    assert.equal(h.changes(), 1);
    const arrived = reads;
    assert.equal(h.watch.live("toolu_3")?.loaded, true);
    assert.equal(reads, arrived);
  });

  it("closes every follower and lists no more once closed", async () => {
    const h = watchWith(() => ({ kind: "ids", ids: new Map() }));
    h.watch.update([agentOf("toolu_2"), agentOf("toolu_3", { agentId: "b1" })]);
    await settle();
    h.watch.close();
    await h.clock.advance(5_000);
    assert.equal(h.asked.lists, 1);
    assert.equal(h.asked.followers[0]?.closed, true);
  });
});
