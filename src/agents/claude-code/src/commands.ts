// Claude Code's own list of commands and skills, read the way its SDK does: the user's own `claude` is started in the
// agent's working folder with no prompt and no saved session, asked to `initialize`, and ends when its input does. It
// makes no model request and writes no transcript.
import type { AgentCommand, CommandsAnswer } from "@herdr-ade/agent-port/conversation.ts";
import type { Exec } from "@herdr-ade/agent-port/exec.ts";
import { projectsRootOf } from "@herdr-ade/agent-port/transcript-path.ts";
import { isClaudeCode, type Foreground } from "./recognize.ts";

/** Where the agent runs and how to find it: its machine, its working folder, the program it runs and the transcript it writes. */
export type CommandsTarget = {
  /** The machine the agent runs on; null for this computer. */
  on: string | null;
  /** The agent's working folder, as an absolute path on its machine. */
  folder: string;
  /** The terminal's foreground process, which tells the program the agent runs; null or another program means `claude` on the PATH. */
  foreground: Foreground;
  /** The agent's bound transcript, `<config root>/projects/<folder>/<id>.jsonl`, which tells its config root; absent leaves the user's own. */
  transcript?: string;
};

/** How long Claude Code may take to answer on a slow or distant machine before it counts as failed. */
const ASK_TIMEOUT_MS = 20_000;

/** The most output read: an answer past it is a stream this reader does not know. A real answer is some tens of kilobytes. */
const MAX_OUTPUT_CHARS = 2 * 1024 * 1024;

/** The most of a program's own words kept in a reason. */
const MAX_REASON_CHARS = 300;

const REQUEST_ID = "commands";

const INITIALIZE_REQUEST = JSON.stringify({
  type: "control_request",
  request_id: REQUEST_ID,
  request: { subtype: "initialize" },
});

/**
 * Starts the agent's program in the folder `$1` with the config root `$2` (empty leaves the user's own), followed by the
 * program and what it needs to start (`$3` on), and gives it the initialize request as its whole input. Every value
 * comes in as an argument, never in the text. The shell becomes the program, so ending the shell ends it.
 *
 * The root is exported only when it is not the default folder, `$HOME/.claude`: Claude Code keeps its account and user
 * MCP servers in `~/.claude.json` while the variable is unset, and reads `~/.claude/.claude.json` when it is set, even
 * to that same folder. For the default folder the variable is unset, unless the environment already holds it as that
 * folder: an agent whose transcript lies there ran with it unset or set to that folder, never to another root.
 * Trailing slashes do not tell two paths apart. `--verbose` is what stream-json output requires;
 * hooks are off so the user's own cannot run; exit 3 when the folder cannot be entered.
 */
const ASK_SCRIPT = `cd -- "$1" || exit 3
root=\${2%/}
shift 2
default=\${HOME%/}/.claude
if [ -n "$root" ] && [ "$root" != "$default" ]; then CLAUDE_CONFIG_DIR=$root; export CLAUDE_CONFIG_DIR
elif [ -n "$root" ] && [ "\${CLAUDE_CONFIG_DIR%/}" != "$default" ]; then unset CLAUDE_CONFIG_DIR; fi
exec "$@" -p --input-format stream-json --output-format stream-json --verbose --no-session-persistence --settings '{"disableAllHooks":true}' <<'REQUEST'
${INITIALIZE_REQUEST}
REQUEST`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The text of a value, trimmed; undefined when it is not text or holds nothing. */
const textOf = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

/** The file name of a path: the text after its last slash. */
const baseName = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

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

/** One entry of the answer's command list: its name and what it says of itself; undefined when it is no object or has no name. */
function commandOf(entry: unknown): AgentCommand | undefined {
  if (!isRecord(entry)) return undefined;
  const name = textOf(entry["name"]);
  if (name === undefined) return undefined;
  const description = textOf(entry["description"]);
  const argumentHint = textOf(entry["argumentHint"]);
  return {
    name,
    ...(description === undefined ? {} : { description }),
    ...(argumentHint === undefined ? {} : { argumentHint }),
  };
}

/** The command with what the other, of the same name, adds: a description or a hint that it lacks. */
function filledFrom(command: AgentCommand, other: AgentCommand): AgentCommand {
  const description = command.description ?? other.description;
  const argumentHint = command.argumentHint ?? other.argumentHint;
  return {
    name: command.name,
    ...(description === undefined ? {} : { description }),
    ...(argumentHint === undefined ? {} : { argumentHint }),
  };
}

/** The commands of an `initialize` answer's payload in its order; a name given twice is listed once, with its first non-empty description and hint. */
function commandsOf(list: unknown): AgentCommand[] {
  const byName = new Map<string, AgentCommand>();
  for (const entry of Array.isArray(list) ? list : []) {
    const command = commandOf(entry);
    if (command === undefined) continue;
    const known = byName.get(command.name);
    byName.set(command.name, known === undefined ? command : filledFrom(known, command));
  }
  return [...byName.values()];
}

/** The answer to the initialize request among the lines of Claude Code's output; undefined when none of them is one. */
function answerTo(stdout: string): Record<string, unknown> | undefined {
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
      parsed["response"]["request_id"] === REQUEST_ID
    )
      return parsed["response"];
  }
  return undefined;
}

/** What an answer to the initialize request says: its commands and the account's email, or why it cannot be used. */
function readAnswer(answer: Record<string, unknown>): CommandsAnswer {
  if (answer["subtype"] === "error")
    return {
      kind: "unknown",
      reason: `Claude Code answered with an error: ${textOf(answer["error"]) ?? "no reason given"}`,
    };
  const payload = answer["response"];
  if (answer["subtype"] !== "success" || !isRecord(payload))
    return { kind: "unknown", reason: "Claude Code's answer is not one this reader knows" };
  const email = isRecord(payload["account"]) ? textOf(payload["account"]["email"]) : undefined;
  return { kind: "commands", commands: commandsOf(payload["commands"]), ...(email === undefined ? {} : { email }) };
}

/**
 * Asks a Claude Code agent for its commands and skills, and for the signed-in account's email when the answer carries
 * it, by starting the user's own `claude` on the agent's machine with hooks off and no saved session.
 *
 * @param {Exec} exec - Herdr's `exec`.
 * @param {CommandsTarget} target - The agent's machine, working folder, foreground process and transcript.
 * @returns {Promise<CommandsAnswer>} The commands in Claude Code's order, or the reason they could not be read: the
 *   folder cannot be entered, the program is missing or exits with no answer, the exec failed or timed out, the
 *   answer is an error or the output is past the size read. Never rejects.
 */
export async function readClaudeCodeCommands(exec: Exec, target: CommandsTarget): Promise<CommandsAnswer> {
  const args = [
    "-c",
    ASK_SCRIPT,
    "claude-commands",
    target.folder,
    configRootOf(target.transcript),
    ...agentProgram(target.foreground),
  ];
  let result;
  try {
    result = await exec("sh", args, { on: target.on, timeout: ASK_TIMEOUT_MS });
  } catch (error) {
    return { kind: "unknown", reason: `Claude Code could not be asked: ${reasonOf(error)}` };
  }
  if (result.stdout.length > MAX_OUTPUT_CHARS)
    return { kind: "unknown", reason: "Claude Code's output is larger than this reader takes" };
  const answer = answerTo(result.stdout);
  if (answer !== undefined) return readAnswer(answer);
  const said = result.stderr.trim().slice(0, MAX_REASON_CHARS);
  return {
    kind: "unknown",
    reason: `Claude Code exited with ${result.code} and no answer${said === "" ? "" : `: ${said}`}`,
  };
}
