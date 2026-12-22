// The signed-in account's rate limits (the five-hour and weekly windows), read the way Claude Code's own `/usage` reads
// them: the user's own `claude` is started with no prompt, no saved session, hooks off and none of the user's MCP
// servers, sent `initialize` and then a `get_usage` control request, and ends when its input does: Claude Code 2.1.354
// answers both before it exits (the owner's capture, `tests/fixtures/get-usage-2.1.354-team.json`). Herdr never touches
// the sign-in: the program asks the service with its own.
import type { Exec, LimitWindow } from "@herdr-ade/agent-port";
import { answerTo, askClaudeCode, cutReason, type AgentTarget } from "./ask.ts";

/** Where the agent runs: its machine, its working folder, its program and its transcript, which tells its config root. */
export type LimitsTarget = AgentTarget;

/**
 * What a read of the limits came to: the windows the account has, why it has none to show (an account with no plan
 * limits, a program too old to answer, no program to ask), or why the read failed.
 */
export type LimitsReading =
  | { kind: "windows"; windows: LimitWindow[] }
  | { kind: "unavailable"; reason: "no-plan-limits" | "program-too-old" | "program-missing" }
  | { kind: "failed"; message: string };

const INITIALIZE_ID = "initialize";
const USAGE_ID = "usage";

/** The exit status of a shell that could not find or run the program it was given. */
const PROGRAM_NOT_FOUND = 127;
const PROGRAM_NOT_RUNNABLE = 126;

/** What a program that does not know `get_usage` answers it with, at the start of its error. */
const UNKNOWN_REQUEST = "Unsupported control request subtype";

/** The windows Claude Code names itself, by the key the service sends: their short label and length in minutes. */
const NAMED_WINDOWS: Readonly<Record<string, { label: string; minutes: number }>> = {
  five_hour: { label: "5h", minutes: 300 },
  seven_day: { label: "7d", minutes: 10_080 },
  seven_day_opus: { label: "7d Opus", minutes: 10_080 },
  seven_day_sonnet: { label: "7d Sonnet", minutes: 10_080 },
};

/** The entries of the service's limits that are no rate-limit window of their own. */
const NOT_WINDOWS = new Set(["model_scoped", "extra_usage", "spend"]);

type Fields = Record<string, unknown>;

const isFields = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const textOf = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;

/** A reset time as ISO text: the service sends ISO text or seconds since the epoch; undefined for anything else. */
function resetOf(value: unknown): string | null | undefined {
  if (value === null) return null;
  const milliseconds =
    typeof value === "string" ? Date.parse(value) : typeof value === "number" ? value * 1000 : Number.NaN;
  return Number.isFinite(milliseconds) && Number.isFinite(new Date(milliseconds).getTime())
    ? new Date(milliseconds).toISOString()
    : undefined;
}

/**
 * One window of the service's answer as the port's; undefined for a window with no use yet, a use that is negative or
 * not a number, or a reset that is not a time, so a bad window is left out and the rest kept.
 */
function windowOf(id: string, label: string, minutes: number | null, window: unknown): LimitWindow | undefined {
  if (!isFields(window)) return undefined;
  const used = window["utilization"];
  if (typeof used !== "number" || !Number.isFinite(used) || used < 0) return undefined;
  const resetsAt = resetOf(window["resets_at"] ?? null);
  return resetsAt === undefined ? undefined : { id, label, usedPercent: used, resetsAt, minutes };
}

/** The windows of the service's limits, in its order: the named ones, those it labels, then each model's own. */
function windowsOf(limits: Fields): LimitWindow[] {
  const windows: (LimitWindow | undefined)[] = [];
  for (const [key, window] of Object.entries(limits)) {
    if (NOT_WINDOWS.has(key)) continue;
    const named = Object.hasOwn(NAMED_WINDOWS, key) ? NAMED_WINDOWS[key] : undefined;
    // A window Claude Code has no name for is shown only by the label the service gives it, as Claude Code does.
    const label = named?.label ?? (isFields(window) ? textOf(window["label"]) : undefined);
    if (label !== undefined) windows.push(windowOf(key, label, named?.minutes ?? null, window));
  }
  const scoped = limits["model_scoped"];
  for (const window of Array.isArray(scoped) ? scoped : []) {
    const name = isFields(window) ? textOf(window["display_name"]) : undefined;
    if (name !== undefined) windows.push(windowOf(`model:${name}`, name, null, window));
  }
  return windows.filter((window) => window !== undefined);
}

/** The failure of a request the agent answered with an error, with the agent's own text cut to the length kept. */
const answeredWithError = (error: string | undefined): LimitsReading => ({
  kind: "failed",
  message: `Claude Code answered with an error: ${error === undefined ? "no reason given" : cutReason(error)}`,
});

const UNKNOWN_ANSWER: LimitsReading = {
  kind: "failed",
  message: "Claude Code's usage answer is not one this reader knows",
};

/**
 * Reads the body of a successful usage answer.
 *
 * @param {unknown} body - The answer's `response`.
 * @returns {LimitsReading} No plan limits when the service says the account has none; no window when it says the
 *   account has limits and sends none; the windows it sends; a failure for a body of another shape.
 */
function limitsOfBody(body: unknown): LimitsReading {
  if (!isFields(body)) return UNKNOWN_ANSWER;
  const available = body["rate_limits_available"];
  const limits = body["rate_limits"];
  if (available === false) return { kind: "unavailable", reason: "no-plan-limits" };
  if (available !== true) return UNKNOWN_ANSWER;
  // Claude Code 2.1.354 on a team subscription says limits are available and sends none, however long after
  // `initialize` it is asked: no window to show now, which is no failure.
  if (limits === null) return { kind: "windows", windows: [] };
  return isFields(limits) ? { kind: "windows", windows: windowsOf(limits) } : UNKNOWN_ANSWER;
}

/**
 * Reads Claude Code's output after it was sent `initialize` and `get_usage`.
 *
 * @param {string} stdout - The program's output, one JSON message per line; a line that is not JSON is skipped.
 * @returns {LimitsReading} What `limitsOfBody` reads of a successful answer; a program too old for an error naming
 *   the request as unknown; a failure for another error, an answer of another shape or no answer to the request.
 */
export function readLimitsAnswer(stdout: string): LimitsReading {
  const answer = answerTo(stdout, USAGE_ID);
  if (answer === undefined) return { kind: "failed", message: "Claude Code gave no answer to the usage request" };
  if (answer["subtype"] === "error") {
    const error = textOf(answer["error"]);
    if (error?.startsWith(UNKNOWN_REQUEST)) return { kind: "unavailable", reason: "program-too-old" };
    return answeredWithError(error);
  }
  return answer["subtype"] === "success" ? limitsOfBody(answer["response"]) : UNKNOWN_ANSWER;
}

/**
 * Asks a Claude Code agent's own program for the signed-in account's rate limits, on the agent's machine, with the
 * agent's config root, so the account read is the one the agent runs under.
 *
 * @param {Exec} exec - Herdr's `exec`.
 * @param {LimitsTarget} target - The agent's machine, working folder, foreground process and transcript.
 * @returns {Promise<LimitsReading>} What `readLimitsAnswer` reads. With no answer to the usage request: the program
 *   missing when the shell could not find or run it; the agent's reason when it answered `initialize` with an error;
 *   else a failure with the exit status and what the program wrote on standard error. A failure when the exec failed
 *   or timed out or the output is past the size read. Never rejects.
 */
export async function readClaudeCodeLimits(exec: Exec, target: LimitsTarget): Promise<LimitsReading> {
  // `skip_behaviors` keeps the answer to the limits: without it, it carries an analysis of the user's own use.
  const asked = await askClaudeCode(
    exec,
    target,
    "claude-limits",
    [
      { id: INITIALIZE_ID, request: { subtype: "initialize" } },
      { id: USAGE_ID, request: { subtype: "get_usage", skip_behaviors: true } },
    ],
    { strictMcpConfig: true },
  );
  if (asked.kind === "failed") return asked;
  const { code, stdout, stderr } = asked.result;
  if (answerTo(stdout, USAGE_ID) !== undefined) return readLimitsAnswer(stdout);
  if ([PROGRAM_NOT_FOUND, PROGRAM_NOT_RUNNABLE].includes(code))
    return { kind: "unavailable", reason: "program-missing" };
  const initialized = answerTo(stdout, INITIALIZE_ID);
  if (initialized?.["subtype"] === "error") return answeredWithError(textOf(initialized["error"]));
  const said = cutReason(stderr.trim());
  return {
    kind: "failed",
    message: `Claude Code exited with ${code} and no answer to the usage request${said === "" ? "" : `: ${said}`}`,
  };
}
