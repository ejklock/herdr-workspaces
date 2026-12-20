// Where Claude Code keeps a session's sub-agents on the agent's machine: each one's transcript is
// `<session>/subagents/agent-<id>.jsonl` beside the session's own, and the meta file beside it names the parent's call
// that started it. The parent's transcript gives a waited-for sub-agent's id only once it has ended, so a running one
// is found through the helper's `subagents` command, which reads those meta files.
import { projectsRootOf } from "../../follow/follow.ts";
import type { HelperRunners, HelperTarget } from "../../helper/runner.ts";
import type { SubAgentIds } from "../../port/conversation.ts";

/** The agent id of each sub-agent by the id of the call that started it, or why they could not be listed. */

/** How long one listing may run once the helper is installed; it reads a few small files. */
const LIST_TIMEOUT_MS = 10_000;

/** A plain id, as Claude Code names a sub-agent's files and its tool calls. */
const PLAIN_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** Whether a path is a session's own transcript, `<projects>/<folder>/<session>.jsonl`, and not a sub-agent's. */
const isSessionTranscript = (transcript: string): boolean => {
  const root = projectsRootOf(transcript);
  return root !== undefined && transcript.slice(root.length + 1).split("/").length === 2;
};

/**
 * The path of a sub-agent's own transcript.
 *
 * @param {string} transcript - The session's transcript, `<projects>/<folder>/<session>.jsonl`.
 * @param {string} agentId - The sub-agent's id.
 * @returns {string | undefined} `<projects>/<folder>/<session>/subagents/agent-<id>.jsonl`; undefined for an id that is
 *   not plain or a path that is not a session's transcript.
 */
export function subAgentTranscript(transcript: string, agentId: string): string | undefined {
  if (!PLAIN_ID.test(agentId) || !isSessionTranscript(transcript)) return undefined;
  return `${transcript.slice(0, -".jsonl".length)}/subagents/agent-${agentId}.jsonl`;
}

/** The call id and agent id of one line the helper printed; undefined for a line of another shape. */
function listedPair(line: string): [string, string] | undefined {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  const { agentId, toolUseId } = value as Record<string, unknown>;
  return typeof agentId === "string" && typeof toolUseId === "string" && PLAIN_ID.test(agentId) && PLAIN_ID.test(toolUseId) ? [toolUseId, agentId] : undefined;
}

/**
 * Lists a session's sub-agents on the agent's machine, through the helper's `subagents` command: one short exec.
 *
 * @param {HelperRunners} runners - The helper runners; the one of `target` runs it.
 * @param {HelperTarget} target - The terminal the agent runs in.
 * @param {string} transcript - The session's transcript.
 * @returns {Promise<SubAgentIds>} The agent id of each sub-agent by its call id; or why none could be listed. Never rejects.
 */
export async function listSubAgentIds(runners: HelperRunners, target: HelperTarget, transcript: string): Promise<SubAgentIds> {
  const root = projectsRootOf(transcript);
  if (root === undefined || !isSessionTranscript(transcript)) return { kind: "failed", message: `the path is not a session's transcript: ${transcript}` };
  const run = await runners.runnerFor(target).run(["subagents", root, transcript], { timeout: LIST_TIMEOUT_MS });
  if (run.kind !== "ran") return { kind: "failed", message: run.message };
  if (run.code !== 0) {
    const complaint = run.stderr.trim().split("\n")[0] ?? "";
    return { kind: "failed", message: `the reader helper stopped with status ${run.code}${complaint === "" ? "" : `: ${complaint}`}` };
  }
  const pairs = run.stdout.split("\n").flatMap(line => {
    const pair = listedPair(line);
    return pair === undefined ? [] : [pair];
  });
  return { kind: "ids", ids: new Map(pairs) };
}
