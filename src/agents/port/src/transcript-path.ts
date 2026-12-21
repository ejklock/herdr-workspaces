const CONTROL_CHARACTER = /\p{Cc}/u;

/**
 * The projects folder a transcript sits in, which is the root the helper reads below: a session's transcript is
 * `<root>/<folder>/<file>.jsonl`, a sub-agent's `<root>/<folder>/<session>/subagents/agent-<id>.jsonl`, and the
 * root's own name is `projects`.
 *
 * @param {string} transcript - The transcript's absolute path.
 * @returns {string | undefined} The root; undefined for a relative path, one with a `..` or `.` segment, an empty
 *   segment or a control character, or one that is in neither layout under a `projects` folder. A `..` inside a
 *   folder name (`a..b`) is no segment of its own and is kept.
 */
export function projectsRootOf(transcript: string): string | undefined {
  if (!isPlainJsonlPath(transcript)) return undefined;
  const parts = transcript.split("/").slice(1);
  if (parts.some((part) => part === "" || part === "." || part === "..")) return undefined;
  return sessionRootOf(parts) ?? subAgentRootOf(parts);
}

/** The projects root of `<projects>/<folder>/<session>.jsonl`, from the path's segments. */
function sessionRootOf(parts: readonly string[]): string | undefined {
  const [projects, , file] = parts.slice(-3);
  return projects === "projects" && file !== undefined && file !== ".jsonl"
    ? `/${parts.slice(0, -2).join("/")}`
    : undefined;
}

/** The projects root of `<projects>/<folder>/<session>/subagents/agent-<id>.jsonl`, from the path's segments. */
function subAgentRootOf(parts: readonly string[]): string | undefined {
  const [projects, , , subagents, file] = parts.slice(-5);
  return projects === "projects" && subagents === "subagents" && file?.startsWith("agent-") === true
    ? `/${parts.slice(0, -4).join("/")}`
    : undefined;
}

/** Whether a path is absolute, names a `.jsonl` file and holds no control character. */
const isPlainJsonlPath = (path: string): boolean =>
  path.startsWith("/") && path.endsWith(".jsonl") && !CONTROL_CHARACTER.test(path);
