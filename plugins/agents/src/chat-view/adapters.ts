// The one place the chat view chooses an agent: the program key Herdr detects in a terminal picks the adapter that
// binds the terminal, follows its transcript and turns the lines into the port's conversation. A new agent joins here
// with its own adapter; nothing else in the view names an agent.
import { CLAUDE_CODE_KEY } from "../adapters/claude-code/recognize.ts";
import { claudeCodeStart } from "../adapters/claude-code/start.ts";
import { ClaudeCodeConversation } from "../adapters/claude-code/transcript.ts";
import { TerminalBinder } from "../bind/bind.ts";
import { createTranscriptFollower, type Clock } from "../follow/follow.ts";
import type { HelperRunners } from "../helper/runner.ts";
import type { StartableAgent } from "../port/start.ts";
import type { SessionAdapter } from "./session.ts";

/** The agents the chat can start in a new tab, one entry for each adapter that knows how. */
export const startableAgents: readonly StartableAgent[] = [claudeCodeStart];

/**
 * @param {HelperRunners} runners - The helper runners of the mod, shared by every terminal.
 * @param {Clock} clock - The time and the pause the binder and the followers use.
 * @returns {(programKey: string) => SessionAdapter | undefined} The adapter for the program Herdr's program table names
 *   by that key; undefined for a program the chat cannot read. The binder of an adapter is one for every call.
 */
export function adapterChooser(runners: HelperRunners, clock: Clock): (programKey: string) => SessionAdapter | undefined {
  const binder = new TerminalBinder(runners, clock.now);
  const claudeCode: SessionAdapter = {
    newConversation: () => new ClaudeCodeConversation(),
    bind: terminal => binder.bindTerminal(terminal),
    forget: terminal => binder.forget(terminal),
    follow: (target, transcript) => createTranscriptFollower(runners, target, transcript, { clock }),
  };
  return programKey => (programKey === CLAUDE_CODE_KEY ? claudeCode : undefined);
}
