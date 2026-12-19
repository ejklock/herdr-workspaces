// The start port: what the chat needs to know of an agent to start it in a new tab with a session id of its own choosing.
// Each agent's adapter describes itself in one of these, so the chat names no agent and a new agent needs only a new entry.

/** An agent the chat can start. */
export type StartableAgent = {
  /** The agent's key in Herdr's program table, which matches it to Herdr's known agents. */
  key: string;
  /** The agent's name, as the button and the reasons call it. */
  name: string;
  /** The name of the key command that starts it, as the chat view's mod receives it. */
  command: string;
  /** The arguments that make the agent run the session with this id. */
  sessionArgs(sessionId: string): readonly string[];
  /** Whether the agent's own start command already chooses the session it runs, so the chat cannot give it one. */
  choosesSession(run: readonly string[]): boolean;
  /** The flags `choosesSession` looks for, as a person reads them in a reason. */
  sessionFlags: string;
};
