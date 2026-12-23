// The one place the plugin chooses an agent: the program key Herdr detects in a terminal picks the agent's adapter object,
// which holds what the plugin has of the harness. A harness the chat has an adapter for (`chat-programs.ts` lists them)
// has a `chat` part: how its prompt is read off the screen, how its questions, plans and permissions are read and
// answered (either may be missing for a harness whose screen the chat cannot read yet), and the session adapter that binds the terminal, follows its transcript and turns the lines into the port's
// conversation. A harness that only reads a conversation has none, and the chat offers nothing for it. A harness whose
// usage is computed has a `usage` part: the watch of one terminal. A new harness joins the list below with its own
// adapter; nothing else in the plugin names an agent.
import {
  ClaudeCodeConversation,
  claudeCodeRequestKeys,
  listSubAgentIds,
  readClaudeCodeCommands,
  readClaudeCodeLimits,
  readClaudeCodePrompt,
  readClaudeCodeRequest,
  subAgentTranscript,
} from "@herdr-ade/agent-claude-code";
import { bindPiTerminal, PiConversation, piSessionRootOf, PiUsageTally } from "@herdr-ade/agent-pi";
import type {
  ConversationSource,
  Exec,
  HelperRunners,
  ReadPrompt,
  RequestAdapter,
  UsageSnapshot,
} from "@herdr-ade/agent-port";
import { CLAUDE_CODE_KEY, hasChatAdapter, PI_KEY, type ChatProgramKey } from "./chat-programs.ts";
import { TerminalBinder, type BindableTerminal, type Binding, type HcRun } from "#bind/bind.ts";
import type { SessionAdapter } from "#chat-view/session.ts";
import { createFollowerBelow, createTranscriptFollower, type Clock } from "#follow/follow.ts";
import type { StartWatch, UsageTarget, UsageWatch } from "#reader/read.ts";
import { ClaudeUsage, type UsageHost } from "#usage/claude-usage.ts";
import { ClaudeWatch } from "#usage/claude-watch.ts";
import { RecordedUsageWatch } from "#usage/recorded-watch.ts";
import { SharedLimits } from "#usage/shared-limits.ts";

/** What a harness's session adapter is built from: the mod's helper runners, the clock, Herdr's `exec` and the binder. */
export type SessionWiring = { runners: HelperRunners; clock: Clock; exec: Exec; binder: TerminalBinder };

/** What the chat has of a harness it can show. */
export type ChatSupport = {
  /** How the harness's prompt is read off its screen; undefined for a harness whose screen the chat cannot read yet. */
  prompt: ReadPrompt | undefined;
  /**
   * How the harness's questions, plans and permissions are read off its screen and answered with keys; undefined for a
   * harness whose requests the chat cannot read yet.
   */
  requests: RequestAdapter | undefined;
  /** The session adapter for a mod's wiring: it binds the terminal, follows its transcript and asks for its commands. */
  session(wiring: SessionWiring): SessionAdapter;
};

/** One agent harness: the key of its program in Herdr's program table, its conversation and what the chat has of it. */
export type HarnessAdapter = {
  programKey: string;
  newConversation(): ConversationSource;
  /** Absent for a harness whose conversation is read but which the chat cannot show yet. */
  chat: ChatSupport | undefined;
  /** Absent for a harness whose usage the plugin does not compute yet. */
  usage: UsageSupport | undefined;
};

/** What a harness's usage watch is built from: the helper runners, the clock, Herdr's `hc` and `exec`, and the app home. */
export type UsageWiring = { runners: HelperRunners; clock: Clock; hc: HcRun; exec: Exec; host: UsageHost };

/** The watch of one terminal of a harness: it publishes the terminal's usage snapshot each time it changes. */
export type TerminalWatcher = (target: UsageTarget, publish: (snapshot: UsageSnapshot) => void) => UsageWatch;

/** What the plugin has of a harness's usage. */
export type UsageSupport = {
  /** The watcher for a wiring; what the watches of its terminals share (the binder, the token totals, the limits read) is made once. */
  watcher(wiring: UsageWiring): TerminalWatcher;
};

const newClaudeCodeConversation = (): ConversationSource => new ClaudeCodeConversation();

const newPiConversation = (): ConversationSource => new PiConversation();

/** The binding of a terminal's Pi, from the argv herdr-core started Pi with; nothing runs for it. */
const piBinding = (terminal: BindableTerminal): Binding => {
  const told = bindPiTerminal({ foreground: terminal.foreground, launch: terminal.launch ?? null });
  return told.kind === "bound" ? { ...told, agent: "pi" } : told;
};

const CLAUDE_USAGE: UsageSupport = {
  watcher: ({ runners, clock, hc, exec, host }) => {
    const binder = new TerminalBinder(runners, clock.now);
    const usage = new ClaudeUsage(runners, host);
    const limits = new SharedLimits((target) => readClaudeCodeLimits(exec, target), clock.now);
    return (target, publish) =>
      new ClaudeWatch(
        {
          hc,
          bind: (terminal) => binder.bindTerminal(terminal),
          follow: (followed, transcript, options) =>
            createTranscriptFollower(runners, followed, transcript, { ...options, clock }),
          totals: (counted, transcript) => usage.read(counted, transcript),
          limits: (target) => limits.read(target),
          clock,
        },
        target,
        publish,
      );
  },
};

/** Pi's usage: the tokens and the cost its session file records, summed over the whole file. */
const PI_USAGE: UsageSupport = {
  watcher: ({ runners, clock, hc }) => {
    return (target, publish) =>
      new RecordedUsageWatch(
        {
          agent: "pi",
          hc,
          bind: async (terminal) => piBinding(terminal),
          follow: (followed, transcript) =>
            createFollowerBelow(runners, followed, piSessionRootOf(transcript), transcript, { clock }),
          newTally: () => new PiUsageTally(),
          clock,
        },
        target,
        publish,
      );
  },
};

/** What the chat has of each harness it has an adapter for; the type checker asks for an entry per program key listed. */
const CHAT_SUPPORT: Record<ChatProgramKey, ChatSupport> = {
  [CLAUDE_CODE_KEY]: {
    prompt: readClaudeCodePrompt,
    requests: { read: readClaudeCodeRequest, keys: claudeCodeRequestKeys },
    session: ({ runners, clock, exec, binder }) => ({
      newConversation: newClaudeCodeConversation,
      bind: (terminal) => binder.bindTerminal(terminal),
      forget: (terminal) => binder.forget(terminal),
      follow: (target, transcript) => createTranscriptFollower(runners, target, transcript, { clock }),
      commands: (target) => readClaudeCodeCommands(exec, target),
      subAgents: {
        list: (target, transcript) => listSubAgentIds(runners, target, transcript),
        path: subAgentTranscript,
        follow: (target, path) => createTranscriptFollower(runners, target, path, { clock }),
        newConversation: () => new ClaudeCodeConversation({ subAgent: true }),
      },
    }),
  },
};

/**
 * Pi's chat: wired, but its button waits in `chat-programs.ts` until a Pi can be bound however it was started (a Pi
 * typed into a shell, or one that moved to another conversation, cannot be told yet).
 */
const PI_CHAT: ChatSupport = {
  prompt: undefined,
  requests: undefined,
  session: ({ runners, clock }) => ({
    newConversation: newPiConversation,
    bind: async (terminal) => piBinding(terminal),
    forget: () => undefined,
    follow: (target, transcript) =>
      createFollowerBelow(runners, target, piSessionRootOf(transcript), transcript, { clock }),
    commands: async () => ({ kind: "unknown", reason: "Pi's commands are not listed to the chat" }),
  }),
};

/**
 * @param {string} programKey - The key of the harness's program in Herdr's program table.
 * @param {() => ConversationSource} newConversation - Makes the harness's conversation source.
 * @param {{ usage?: UsageSupport; chat?: ChatSupport }} parts - What the plugin has of the harness's usage, absent when it
 *   computes none; and its chat when its button waits, absent for a program whose chat the toggle offers.
 * @returns {HarnessAdapter} The harness's adapter, with a chat part when the program is one the chat has an adapter for.
 */
function harness(
  programKey: string,
  newConversation: () => ConversationSource,
  parts: { usage?: UsageSupport; chat?: ChatSupport } = {},
): HarnessAdapter {
  return {
    programKey,
    newConversation,
    chat: parts.chat ?? (hasChatAdapter(programKey) ? CHAT_SUPPORT[programKey] : undefined),
    usage: parts.usage,
  };
}

const claudeCode = harness(CLAUDE_CODE_KEY, newClaudeCodeConversation, { usage: CLAUDE_USAGE });
const pi = harness(PI_KEY, newPiConversation, { usage: PI_USAGE, chat: PI_CHAT });

/** Every harness the plugin knows, by the key of its program in Herdr's program table. */
const HARNESSES: ReadonlyMap<string, HarnessAdapter> = new Map(
  [claudeCode, pi].map((adapter) => [adapter.programKey, adapter]),
);

/**
 * @param {string} programKey - The key of the program in Herdr's program table.
 * @returns {HarnessAdapter | undefined} The harness's adapter; undefined for a program the plugin knows no harness of.
 */
export function harnessFor(programKey: string): HarnessAdapter | undefined {
  return HARNESSES.get(programKey);
}

/**
 * @param {string} programKey - The key of the program in Herdr's program table.
 * @returns {ReadPrompt | undefined} The reading of the program's prompt off its screen; undefined for a program whose
 *   prompt the chat cannot read.
 */
export function promptReaderFor(programKey: string): ReadPrompt | undefined {
  return harnessFor(programKey)?.chat?.prompt;
}

/**
 * @param {string} programKey - The key of the program in Herdr's program table.
 * @returns {RequestAdapter | undefined} How the program's questions, plans and permissions are read off its screen and
 *   answered with keys; undefined for a program whose requests the chat cannot read.
 */
export function requestAdapterFor(programKey: string): RequestAdapter | undefined {
  return harnessFor(programKey)?.chat?.requests;
}

/**
 * @param {HelperRunners} runners - The helper runners of the mod, shared by every terminal.
 * @param {Clock} clock - The time and the pause the binder and the followers use.
 * @param {Exec} exec - Herdr's `exec`, which an adapter asks its agent for its commands through.
 * @returns {(programKey: string) => SessionAdapter | undefined} The session adapter for the program Herdr's program
 *   table names by that key; undefined for a program the chat cannot read. The binder of an adapter is one for every call.
 */
export function adapterChooser(
  runners: HelperRunners,
  clock: Clock,
  exec: Exec,
): (programKey: string) => SessionAdapter | undefined {
  const wiring: SessionWiring = { runners, clock, exec, binder: new TerminalBinder(runners, clock.now) };
  const sessions = new Map<string, SessionAdapter>();
  for (const [key, adapter] of HARNESSES) {
    if (adapter.chat !== undefined) sessions.set(key, adapter.chat.session(wiring));
  }
  return (programKey) => sessions.get(programKey);
}

/**
 * @param {UsageWiring} wiring - The helper runners, the clock, Herdr's `hc` and `exec`, and the app home the watches are built from.
 * @returns {StartWatch} Starts the watch of a wanted terminal for the harness its program key names; starts nothing,
 *   and gives undefined, for a program with no harness or a harness with no usage part. The watches share one binder
 *   and one token count for each harness.
 */
export function usageWatcherOf(wiring: UsageWiring): StartWatch {
  const watchers = new Map<string, TerminalWatcher>();
  for (const [key, adapter] of HARNESSES) {
    if (adapter.usage !== undefined) watchers.set(key, adapter.usage.watcher(wiring));
  }
  return (target, publish) => watchers.get(target.program)?.(target, publish);
}
