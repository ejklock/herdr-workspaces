// The sub-agent's commands as the root program reaches the host: the session's watch of a sub-agent and its earlier
// pages, and the split that opens a sub-agent in a pane beside this one. Each command ends in a message whether it worked
// or threw. It imports nothing from Herdr or the kit, so a node test runs it against a session, an app and a screen that
// are fakes.
import type { Adapters } from "@herdr-ade/view-program";
import type { ChatSession } from "#chat-view/session.ts";
import type { Msg } from "#ui/conversation/model.ts";
import type { SubAgentCommand, SubAgentMsg } from "#ui/sub-agent/model.ts";

/** What the sub-agent's commands ask of the screen. */
export type SubAgentScreen = {
  /** The terminal the pane's props name; undefined for a pane that names none. */
  readonly terminal: () => string | undefined;
};

/** What the sub-agent's commands need of the host. */
export type SubAgentDeps = {
  readonly session: Pick<ChatSession, "openSubAgent" | "loadEarlier">;
  /** Runs a command of the app, which throws when the app refuses it. */
  readonly run: (name: string, args: Record<string, unknown>) => unknown;
  readonly screen: SubAgentScreen;
  /** Where the line about a command that threw is written. */
  readonly report: (message: string) => void;
};

type Outcome = Extract<SubAgentMsg, { type: "answered" }>["outcome"];

const answered = (command: SubAgentCommand["type"], outcome: Outcome): Msg => ({
  type: "subAgent",
  msg: { type: "answered", command, outcome },
});

/**
 * The adapters of the sub-agent's commands. A split for a pane that names no terminal is left out. A failure is written
 * only when its reason is not the one written last for that command.
 *
 * @param {SubAgentDeps} deps - The session, the app, the screen and where a failure is written.
 * @returns {Adapters<SubAgentCommand, Msg>} One adapter for each command of the sub-agent.
 */
export function subAgentAdapters(deps: SubAgentDeps): Adapters<SubAgentCommand, Msg> {
  const { session, run, screen, report } = deps;
  const failures = new Map<SubAgentCommand["type"], string>();
  const attempt = (command: SubAgentCommand["type"], act: () => void): Msg => {
    try {
      act();
      return answered(command, "done");
    } catch (error) {
      const reason = String(error);
      if (failures.get(command) !== reason) report(`The command "${command}" failed: ${reason}`);
      failures.set(command, reason);
      return answered(command, "failed");
    }
  };
  return {
    "subAgent.open": ({ type, callId }) => attempt(type, () => session.openSubAgent(callId)),
    "subAgent.loadEarlier": ({ type }) => attempt(type, () => session.loadEarlier()),
    "subAgent.openInPane": ({ type, callId }) => {
      const terminal = screen.terminal();
      if (terminal === undefined) return answered(type, "skipped");
      const split = { direction: "right", mod: "chat-view", props: { terminal, subAgent: callId } };
      return attempt(type, () => run("pane.split", split));
    },
  };
}
