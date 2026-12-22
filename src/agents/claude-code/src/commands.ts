// Claude Code's own list of commands and skills, read the way its SDK does: the user's own `claude` is started in the
// agent's working folder with no prompt and no saved session, asked to `initialize`, and ends when its input does. It
// makes no model request and writes no transcript.
import type { AgentCommand, CommandsAnswer, Exec } from "@herdr-ade/agent-port";
import { answerTo, askClaudeCode, type AgentTarget } from "./ask.ts";

/** Where the agent runs and how to find it: its machine, its working folder, the program it runs and the transcript it writes. */
export type CommandsTarget = AgentTarget;

/** The most of a program's own words kept in a reason. */
const MAX_REASON_CHARS = 300;

const REQUEST_ID = "commands";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The text of a value, trimmed; undefined when it is not text or holds nothing. */
const textOf = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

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
  const asked = await askClaudeCode(exec, target, "claude-commands", [
    { id: REQUEST_ID, request: { subtype: "initialize" } },
  ]);
  if (asked.kind === "failed") return { kind: "unknown", reason: asked.message };
  const { result } = asked;
  const answer = answerTo(result.stdout, REQUEST_ID);
  if (answer !== undefined) return readAnswer(answer);
  const said = result.stderr.trim().slice(0, MAX_REASON_CHARS);
  return {
    kind: "unknown",
    reason: `Claude Code exited with ${result.code} and no answer${said === "" ? "" : `: ${said}`}`,
  };
}
