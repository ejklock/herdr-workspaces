// The one place the chat view chooses an agent: the program key Herdr detects in a terminal picks the adapter that
// binds the terminal, follows its transcript and turns the lines into the port's conversation, and the reading of the
// terminal's prompt. A new agent joins the list in `adapters/chat-programs.ts`, and the type checker then asks for its
// entry in each table here; nothing else in the view names an agent.
import { CLAUDE_CODE_KEY, hasChatAdapter, type ChatProgramKey } from "../adapters/chat-programs.ts";
import { readClaudeCodeCommands } from "../adapters/claude-code/commands.ts";
import { readClaudeCodePrompt } from "../adapters/claude-code/prompt.ts";
import { claudeCodeRequestKeys, readClaudeCodeRequest } from "../adapters/claude-code/request.ts";
import { listSubAgentIds, subAgentTranscript } from "../adapters/claude-code/subagents.ts";
import { ClaudeCodeConversation } from "../adapters/claude-code/transcript.ts";
import { TerminalBinder } from "../bind/bind.ts";
import { createTranscriptFollower, type Clock } from "../follow/follow.ts";
import type { HelperRunners } from "../helper/runner.ts";
import type { ReadPrompt } from "../port/prompt.ts";
import type { RequestAdapter } from "../port/request.ts";
import type { Exec } from "../reader/read.ts";
import type { SessionAdapter } from "./session.ts";

/**
 * @param {string} programKey - The key of the program in Herdr's program table.
 * @returns {ReadPrompt | undefined} The reading of the program's prompt off its screen; undefined for a program whose
 *   prompt the chat cannot read.
 */
export function promptReaderFor(programKey: string): ReadPrompt | undefined {
  return hasChatAdapter(programKey) ? PROMPT_READERS[programKey] : undefined;
}

/** How each program's prompt is read off its screen. */
const PROMPT_READERS: Record<ChatProgramKey, ReadPrompt> = { [CLAUDE_CODE_KEY]: readClaudeCodePrompt };

/** How Claude Code's questions, plans and permissions are read and answered. */
const CLAUDE_CODE_REQUESTS: RequestAdapter = { read: readClaudeCodeRequest, keys: claudeCodeRequestKeys };

/** How each program's questions, plans and permissions are read and answered. */
const REQUEST_ADAPTERS: Record<ChatProgramKey, RequestAdapter> = { [CLAUDE_CODE_KEY]: CLAUDE_CODE_REQUESTS };

/**
 * @param {string} programKey - The key of the program in Herdr's program table.
 * @returns {RequestAdapter | undefined} How the program's questions, plans and permissions are read off its screen and
 *   answered with keys; undefined for a program whose requests the chat cannot read.
 */
export function requestAdapterFor(programKey: string): RequestAdapter | undefined {
  return hasChatAdapter(programKey) ? REQUEST_ADAPTERS[programKey] : undefined;
}

/**
 * @param {HelperRunners} runners - The helper runners of the mod, shared by every terminal.
 * @param {Clock} clock - The time and the pause the binder and the followers use.
 * @param {Exec} exec - Herdr's `exec`, which an adapter asks its agent for its commands through.
 * @returns {(programKey: string) => SessionAdapter | undefined} The adapter for the program Herdr's program table names
 *   by that key; undefined for a program the chat cannot read. The binder of an adapter is one for every call.
 */
export function adapterChooser(
  runners: HelperRunners,
  clock: Clock,
  exec: Exec,
): (programKey: string) => SessionAdapter | undefined {
  const binder = new TerminalBinder(runners, clock.now);
  const claudeCode: SessionAdapter = {
    newConversation: () => new ClaudeCodeConversation(),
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
  };
  const adapters: Record<ChatProgramKey, SessionAdapter> = { [CLAUDE_CODE_KEY]: claudeCode };
  return (programKey) => (hasChatAdapter(programKey) ? adapters[programKey] : undefined);
}
