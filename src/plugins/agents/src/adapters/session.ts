// The chat's session as the root program reaches it: a source of its changes and the one command that tells it what the
// chat sees. It imports nothing from Herdr or the kit, so a node test runs it against a session whose host calls are fakes.
import type { LogWriter } from "@herdr-ade/kernel";
import type { Adapters, MountOptions, SourceSub } from "@herdr-ade/view-program";
import { ChatSession, type SessionDeps, type SessionState } from "#chat-view/session.ts";
import type { Command, Msg, ObserveCommand } from "#ui/conversation/model.ts";

/** The key of the source that carries the session's changes. */
export const SESSION_SOURCE = "session";

/** The session and the one place its changes go. */
export type SessionLink = {
  readonly session: ChatSession;
  /**
   * Sets the one listener of the session's changes.
   *
   * @param {(state: SessionState) => void} heard - Called with the state the session has when something finished.
   * @returns {() => void} The function that stops listening; one that is stale leaves a newer listener alone.
   */
  readonly listen: (heard: (state: SessionState) => void) => () => void;
};

/**
 * Makes the session and the link its changes travel through. This is the only place the session's `changed` is set, so
 * every change reaches the program as the source's message and nowhere else.
 *
 * @param {Omit<SessionDeps, "changed">} deps - What the session reaches outside the process through.
 * @returns {SessionLink} The session and its listener slot.
 */
export function linkSession(deps: Omit<SessionDeps, "changed">): SessionLink {
  let heard: ((state: SessionState) => void) | undefined;
  const session = new ChatSession({ ...deps, changed: () => heard?.(session.state()) });
  return {
    session,
    listen: (listener) => {
      heard = listener;
      return () => {
        if (heard === listener) heard = undefined;
      };
    },
  };
}

/**
 * The source that sends each change of the session to the program.
 *
 * @param {SessionLink} link - The session and its listener slot.
 * @param {(state: SessionState) => void} beforeSend - Runs for each change, before its message is sent, with the state at that moment.
 * @returns {SourceSub<Msg>} The source, which stops listening when the loop stops it.
 */
export function sessionSource(link: SessionLink, beforeSend: (state: SessionState) => void): SourceSub<Msg> {
  return {
    key: SESSION_SOURCE,
    kind: "source",
    start: (send) =>
      link.listen((state) => {
        beforeSend(state);
        send({ type: "sessionChanged", state });
      }),
  };
}

/**
 * The adapters of the root program's commands.
 *
 * @param {SessionLink} link - The session the commands reach.
 * @returns {Adapters<ObserveCommand, Msg>} `observe` tells the session what the chat sees and answers with what the session then says.
 */
export function conversationAdapters(link: SessionLink): Adapters<ObserveCommand, Msg> {
  return {
    observe: (command) => {
      link.session.observe({ shown: command.shown, open: new Set(command.open) });
      return { type: "sessionRead", state: link.session.state() };
    },
  };
}

/**
 * What the root program's loop says when something goes wrong: a command that failed goes to the log, and the loop gets the
 * message the program takes for it; a warning of the loop goes to the log as it is. Nothing reaches the person: both are for
 * the developer.
 *
 * @param {LogWriter} log - The file the lines go to.
 * @param {string} who - The name that leads each line.
 * @returns {Pick<MountOptions<Command, Msg>, "commandFailed" | "warn">} The two functions the loop is mounted with.
 */
export function loopReports(log: LogWriter, who: string): Pick<MountOptions<Command, Msg>, "commandFailed" | "warn"> {
  return {
    commandFailed: (command, error): Msg => {
      log.write(who, `The command "${command.type}" failed: ${String(error)}`);
      return { type: "commandFailed", command: command.type, why: String(error) };
    },
    warn: (message) => log.write(who, message),
  };
}
