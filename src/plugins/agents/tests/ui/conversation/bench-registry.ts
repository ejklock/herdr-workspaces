// A stand-in for the adapter registry for the frame-time bench: the chosen adapter binds at once and follows a transcript
// that holds the bench's lines and then stays idle, so the chat shows a long conversation with no helper behind it.
import { ClaudeCodeConversation } from "@herdr-ade/agent-claude-code";
import type { FollowLine, ReadPrompt, RequestAdapter } from "@herdr-ade/agent-port";
import type { Binding } from "#bind/bind.ts";
import type { SessionAdapter } from "#chat-view/session.ts";

/** What the followers of this stand-in read; the bench sets it before the chat is shown. */
export const transcript: { lines: FollowLine[] } = { lines: [] };

const IDLE_MS = 1000;
const idle = () =>
  new Promise<{ kind: "idle" }>((resolve) => {
    // Unreferenced, so a test whose session is still followed at its end does not keep the process waiting.
    setTimeout(() => resolve({ kind: "idle" }), IDLE_MS).unref();
  });

/** Lines the next follower asked for more gives, once; a test sets them to grow the conversation shown. */
export const arriving: { lines: FollowLine[] } = { lines: [] };

/** The pages before the first window, the newest first, and how many times one was asked for; after the last, the start. */
export const earlier: { pages: FollowLine[][]; asks: number } = { pages: [], asks: 0 };

/**
 * The transcript every sub-agent has, and what arrives in it later, once; with no lines, as at the start, no sub-agent is
 * listed and none has a transcript.
 */
export const subAgentTranscript: { lines: FollowLine[]; arriving: FollowLine[] } = { lines: [], arriving: [] };

const nextOf = (waiting: () => FollowLine[]) => async () => {
  const lines = waiting().splice(0);
  return lines.length === 0 ? idle() : { kind: "lines" as const, lines, reset: false };
};

const earlierPage = async () => {
  earlier.asks += 1;
  const lines = earlier.pages.shift();
  return lines === undefined ? { kind: "beginning" as const } : { kind: "lines" as const, lines };
};

/** What the main transcript waits for before it opens, so that a test holds the chat at finding a conversation. */
export const opening: { until: Promise<void> | undefined } = { until: undefined };

const follower = () => ({
  open: async () => {
    await opening.until;
    return { kind: "lines" as const, lines: transcript.lines };
  },
  next: nextOf(() => arriving.lines),
  earlier: earlierPage,
  close: () => undefined,
});

const subAgentFollower = () => ({
  ...follower(),
  open: async () => ({ kind: "lines" as const, lines: subAgentTranscript.lines }),
  next: nextOf(() => subAgentTranscript.arriving),
});

/** The agent id of each call the transcripts of `sub-agent-transcript.ts` start a sub-agent with. */
const agentIds = (): ReadonlyMap<string, string> =>
  subAgentTranscript.lines.length === 0
    ? new Map()
    : new Map([
        ["toolu_agent_1", "reviewer-1"],
        ["toolu_agent_2", "writer-1"],
      ]);

/** The session the terminal is bound to; a test names another, as when the terminal's agent starts a new conversation. */
export const bound: { sessionId: string } = { sessionId: "bench" };

const bindingNow = (): Binding => ({
  kind: "bound",
  agent: "claude-code",
  sessionId: bound.sessionId,
  transcript: `/work/projects/-work/${bound.sessionId}.jsonl`,
  askedAt: Date.now(),
});

/**
 * One for each copy of the chat, in the order they started. A test holds a copy to go on answering the binding it last
 * gave, as a copy that has not asked its helper again since.
 */
export const copies: { held: boolean }[] = [];

const adapter: Omit<SessionAdapter, "bind"> = {
  newConversation: () => new ClaudeCodeConversation(),
  forget: () => undefined,
  follow: follower,
  commands: async () => ({ kind: "unknown", reason: "the bench lists none" }),
  subAgents: {
    list: async () => ({ kind: "ids", ids: agentIds() }),
    path: (transcript, agentId) =>
      subAgentTranscript.lines.length === 0
        ? undefined
        : `${transcript.slice(0, -".jsonl".length)}/subagents/agent-${agentId}.jsonl`,
    follow: subAgentFollower,
    newConversation: () => new ClaudeCodeConversation(),
  },
};

export const adapterChooser = () => {
  const copy = { held: false };
  copies.push(copy);
  let last: Binding | undefined;
  const own: SessionAdapter = {
    ...adapter,
    bind: async () => {
      if (last === undefined || !copy.held) last = bindingNow();
      return last;
    },
  };
  return (): SessionAdapter => own;
};
/** The reading of the terminal's prompt the bench gives the chat; none until a test sets one, as for a program that has no reading. */
export const prompt: { reader: ReadPrompt | undefined } = { reader: undefined };
export const promptReaderFor = (): ReadPrompt | undefined => prompt.reader;
/** How the shown agent's requests are read and answered; none until a test sets one, as for a program with no request adapter. */
export const requests: { adapter: RequestAdapter | undefined } = { adapter: undefined };
export const requestAdapterFor = (): RequestAdapter | undefined => requests.adapter;
