// How the chat starts Claude Code: its program key, its name, the key command, and the arguments that give it a session id.
import type { StartableAgent } from "../../port/start.ts";
import { CLAUDE_CODE_KEY } from "./recognize.ts";

const SESSION_FLAG = "--session-id";

/** The flags that already choose which session Claude Code runs; `-r` and `-c` are the short forms of `--resume` and `--continue`. */
const SESSION_CHOOSERS = [SESSION_FLAG, "--resume", "-r", "--continue", "-c", "--fork-session"];

/** Claude Code, started with a session id the chat chooses. */
export const claudeCodeStart: StartableAgent = {
  key: CLAUDE_CODE_KEY,
  name: "Claude Code",
  command: "start-claude-code",
  sessionArgs: sessionId => [SESSION_FLAG, sessionId],
  choosesSession: run => run.some(word => SESSION_CHOOSERS.some(flag => word === flag || word.startsWith(`${flag}=`))),
  sessionFlags: "--session-id, --resume, --continue or --fork-session",
};
