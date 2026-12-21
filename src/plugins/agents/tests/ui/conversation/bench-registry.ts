// A stand-in for the adapter registry for the frame-time bench: the chosen adapter binds at once and follows a transcript
// that holds the bench's lines and then stays idle, so the chat shows a long conversation with no helper behind it.
import { ClaudeCodeConversation } from "@herdr-ade/agent-claude-code";
import type { FollowLine, ReadPrompt, RequestAdapter } from "@herdr-ade/agent-port";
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

const next = async () => {
  if (arriving.lines.length === 0) return idle();
  return { kind: "lines" as const, lines: arriving.lines.splice(0), reset: false };
};

const follower = () => ({
  open: async () => ({ kind: "lines" as const, lines: transcript.lines }),
  next,
  earlier: async () => ({ kind: "beginning" as const }),
  close: () => undefined,
});

const adapter: SessionAdapter = {
  newConversation: () => new ClaudeCodeConversation(),
  bind: async () => ({
    kind: "bound",
    agent: "claude-code",
    sessionId: "bench",
    transcript: "/work/bench.jsonl",
  }),
  forget: () => undefined,
  follow: follower,
  commands: async () => ({ kind: "unknown", reason: "the bench lists none" }),
  /** No sub-agent has a transcript here: the watch is made, and follows nothing. */
  subAgents: {
    list: async () => ({ kind: "ids", ids: new Map() }),
    path: () => undefined,
    follow: follower,
    newConversation: () => new ClaudeCodeConversation(),
  },
};

export const adapterChooser = () => (): SessionAdapter => adapter;
/** The reading of the terminal's prompt the bench gives the chat; none until a test sets one, as for a program that has no reading. */
export const prompt: { reader: ReadPrompt | undefined } = { reader: undefined };
export const promptReaderFor = (): ReadPrompt | undefined => prompt.reader;
/** How the shown agent's requests are read and answered; none until a test sets one, as for a program with no request adapter. */
export const requests: { adapter: RequestAdapter | undefined } = { adapter: undefined };
export const requestAdapterFor = (): RequestAdapter | undefined => requests.adapter;
