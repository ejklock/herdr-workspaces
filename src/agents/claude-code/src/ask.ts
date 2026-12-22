// Asking the user's own Claude Code something the way its SDK does: `claude` is started in the agent's working folder,
// with the agent's config root, no prompt and no saved session, given a few control requests as its whole input, and it
// ends when its input does. It makes no model request and writes no transcript. The commands and the limits readers ask
// through it.
import { projectsRootOf, type Exec, type ExecResult } from "@herdr-ade/agent-port";
import { isClaudeCode, type Foreground } from "./recognize.ts";

/** Where the agent runs and how to find it: its machine, its working folder, the program it runs and the transcript it writes. */
export type AgentTarget = {
  /** The machine the agent runs on; null for this computer. */
  on: string | null;
  /** The agent's working folder, as an absolute path on its machine. */
  folder: string;
  /** The terminal's foreground process, which tells the program the agent runs; null or another program means `claude` on the PATH. */
  foreground: Foreground;
  /** The agent's bound transcript, `<config root>/projects/<folder>/<id>.jsonl`, which tells its config root; absent leaves the user's own. */
  transcript?: string;
};

/** One control request: the id its answer carries and the request itself. */
export type ControlRequest = { id: string; request: Record<string, unknown> };

/** What asking came to: the program's output, or why it could not be asked. */
export type Asked = { kind: "ran"; result: ExecResult } | { kind: "failed"; message: string };

/** How the program is started: `strictMcpConfig` keeps it from starting the MCP servers the user configured. */
export type AskOptions = { strictMcpConfig?: boolean };

/** How long Claude Code may take to answer on a slow or distant machine before it counts as failed. */
const ASK_TIMEOUT_MS = 20_000;

/** The most output read: an answer past it is a stream this reader does not know. A real answer is some tens of kilobytes. */
const MAX_OUTPUT_CHARS = 2 * 1024 * 1024;

/**
 * The script that starts the agent's program in the folder `$1` with the config root `$2` (empty leaves the user's own),
 * followed by the program and what it needs to start (`$3` on), and gives it the requests as its whole input. Every value
 * comes in as an argument, never in the text; the requests are this reader's own constant JSON. The shell becomes the
 * program, so ending the shell ends it.
 *
 * The root is exported only when it is not the default folder, `$HOME/.claude`: Claude Code keeps its account and user
 * MCP servers in `~/.claude.json` while the variable is unset, and reads `~/.claude/.claude.json` when it is set, even
 * to that same folder. For the default folder the variable is unset, unless the environment already holds it as that
 * folder: an agent whose transcript lies there ran with it unset or set to that folder, never to another root.
 * Trailing slashes do not tell two paths apart. `--verbose` is what stream-json output requires;
 * hooks are off so the user's own cannot run; exit 3 when the folder cannot be entered.
 */
const askScript = (requests: readonly ControlRequest[], options: AskOptions): string => `cd -- "$1" || exit 3
root=\${2%/}
shift 2
default=\${HOME%/}/.claude
if [ -n "$root" ] && [ "$root" != "$default" ]; then CLAUDE_CONFIG_DIR=$root; export CLAUDE_CONFIG_DIR
elif [ -n "$root" ] && [ "\${CLAUDE_CONFIG_DIR%/}" != "$default" ]; then unset CLAUDE_CONFIG_DIR; fi
exec "$@" -p --input-format stream-json --output-format stream-json --verbose --no-session-persistence${
  options.strictMcpConfig === true ? " --strict-mcp-config" : ""
} --settings '{"disableAllHooks":true}' <<'REQUEST'
${requests.map(({ id, request }) => JSON.stringify({ type: "control_request", request_id: id, request })).join("\n")}
REQUEST`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The file name of a path: the text after its last slash. */
const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** The most of a reason this reader did not write itself (an exec error, the agent's error text) that a failure keeps. */
const MAX_REASON_CHARS = 300;

/** A reason this reader did not write itself, cut to the length a failure keeps. */
export const cutReason = (reason: string): string => reason.slice(0, MAX_REASON_CHARS);

const reasonOf = (error: unknown): string => cutReason(error instanceof Error ? error.message : String(error));

const PROJECTS_FOLDER = "/projects";

/** The config root a transcript lies under: the folder that holds its `projects` folder; empty when the path says none. */
function configRootOf(transcript: string | undefined): string {
  const projects = transcript === undefined ? undefined : projectsRootOf(transcript);
  return projects === undefined ? "" : projects.slice(0, -PROJECTS_FOLDER.length);
}

/**
 * The program that runs the agent and what it needs to start: the foreground's own program, up to Claude Code's entry
 * and never its flags.
 *
 * @param {Foreground} foreground - The terminal's foreground process.
 * @returns {string[]} The program alone for `claude` by name or path; Node and the package's entry file for Node
 *   running Claude Code; `claude` for anything else, to be found on the PATH.
 */
function agentProgram(foreground: Foreground): string[] {
  if (foreground === null || !isClaudeCode(foreground)) return ["claude"];
  const [program = "claude", entry] = foreground.argv;
  return baseName(program) === "claude" || entry === undefined ? [program] : [program, entry];
}

/**
 * Starts the agent's own program on its machine and gives it the requests, in their order.
 *
 * @param {Exec} exec - Herdr's `exec`.
 * @param {AgentTarget} target - The agent's machine, working folder, foreground process and transcript.
 * @param {string} name - The name the script runs under, which a process list shows.
 * @param {readonly ControlRequest[]} requests - The requests, all given as the program's input.
 * @param {AskOptions} options - How the program is started; by default with the MCP servers the user configured.
 * @returns {Promise<Asked>} What the program printed and its exit status; a failure when the exec failed or timed out,
 *   or the output is past the size read. Never rejects.
 */
export async function askClaudeCode(
  exec: Exec,
  target: AgentTarget,
  name: string,
  requests: readonly ControlRequest[],
  options: AskOptions = {},
): Promise<Asked> {
  const args = [
    "-c",
    askScript(requests, options),
    name,
    target.folder,
    configRootOf(target.transcript),
    ...agentProgram(target.foreground),
  ];
  let result;
  try {
    result = await exec("sh", args, { on: target.on, timeout: ASK_TIMEOUT_MS });
  } catch (error) {
    return { kind: "failed", message: `Claude Code could not be asked: ${reasonOf(error)}` };
  }
  if (result.stdout.length > MAX_OUTPUT_CHARS)
    return { kind: "failed", message: "Claude Code's output is larger than this reader takes" };
  return { kind: "ran", result };
}

/**
 * The answer to one request among the lines of Claude Code's output.
 *
 * @param {string} stdout - The program's output, one JSON message per line; a line that is not JSON is skipped.
 * @param {string} id - The request's id.
 * @returns {Record<string, unknown> | undefined} The answer's `response` object; undefined when no line answers it.
 */
export function answerTo(stdout: string, id: string): Record<string, unknown> | undefined {
  for (const line of stdout.split("\n")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (
      isRecord(parsed) &&
      parsed["type"] === "control_response" &&
      isRecord(parsed["response"]) &&
      parsed["response"]["request_id"] === id
    )
      return parsed["response"];
  }
  return undefined;
}
