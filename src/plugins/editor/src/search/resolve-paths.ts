import { Buffer } from "buffer";
import type { Exec } from "@herdr-ade/kernel";

/** One `sh -c` run over some paths: the paths it answers for as listed and its arguments, the paths last (each relative one behind `./`). */
export type ResolveBatch = { paths: string[]; args: string[] };

/** How many bytes of paths one batch carries, well under the total argument limit (arguments, environment and pointers) of Linux (about 2 MiB) and macOS (1 MiB). */
export const RESOLVE_BUDGET_BYTES = 100_000;

/**
 * Answers one record per path, in order. `realpath` with every path is one process; it is trusted only when it
 * succeeds and prints one line per path. Otherwise (a path failed, so its lines no longer line up, or an answer
 * holds a line break) each path runs alone and a failing one, or one whose answer holds a line break, answers an
 * empty record. A marker after each answer keeps the line breaks that end it, which `$(…)` would strip. No `--`
 * ends the options, since busybox's `realpath` reads it as a path: every relative path arrives behind `./` and
 * no path can be read as an option.
 */
const RESOLVE_SCRIPT = `if out=$(realpath "$@" 2>/dev/null && printf x); then
  out=\${out%x}
  lines=$(printf '%s' "$out" | wc -l)
  if [ "$((lines))" -eq "$#" ]; then
    printf '%s' "$out"
    exit 0
  fi
fi
for p do
  if r=$(realpath "$p" 2>/dev/null && printf x); then
    r=\${r%x}
    r=\${r%?}
    case $r in *'
'*) r= ;; esac
  else
    r=
  fi
  printf '%s\\n' "$r"
done`;

const asArgument = (path: string): string => (path.startsWith("/") ? path : `./${path}`);

const bytesOf = (path: string): number => Buffer.from(path, "utf8").length + 1;

/**
 * Splits paths into batches of at most `budgetBytes` (each path counts its bytes and one separator); a path over the
 * budget gets a batch of its own. A repeated path is listed once; a path holding a line break is left out, since
 * the shell prints one line per path and a line break in a name would shift its neighbours' answers; an empty path
 * is left out, since `./` would make it the working folder. A relative path goes to the shell behind `./`, so a
 * name starting with a dash is never read as an option, while `paths` keeps it as listed.
 *
 * @param {readonly string[]} paths - Paths to resolve.
 * @param {number} [budgetBytes] - Bytes of paths one batch may carry.
 * @returns {ResolveBatch[]} The batches, in the order of the paths; none for no paths.
 */
export function buildBatches(paths: readonly string[], budgetBytes: number = RESOLVE_BUDGET_BYTES): ResolveBatch[] {
  const batches: string[][] = [];
  let current: string[] = [];
  let used = 0;
  for (const path of new Set(paths)) {
    if (path === "" || path.includes("\n")) continue;
    const cost = bytesOf(path);
    if (current.length > 0 && used + cost > budgetBytes) {
      batches.push(current);
      current = [];
      used = 0;
    }
    current.push(path);
    used += cost;
  }
  if (current.length > 0) batches.push(current);
  return batches.map((batch) => ({ paths: batch, args: ["-c", RESOLVE_SCRIPT, "sh", ...batch.map(asArgument)] }));
}

/**
 * Pairs each path with the record at its position. A path whose record is empty has no answer, and no path has one
 * when the number of records differs from the number of paths.
 *
 * @param {readonly string[]} paths - The paths of one batch, in the order they were sent.
 * @param {string} stdout - What the batch printed.
 * @returns {Map<string, string>} Each answered path and its answer.
 */
export function parseResolved(paths: readonly string[], stdout: string): Map<string, string> {
  const records = stdout.endsWith("\n") ? stdout.slice(0, -1).split("\n") : stdout.split("\n");
  const answers = new Map<string, string>();
  if (records.length !== paths.length) return answers;
  paths.forEach((path, i) => {
    const record = records[i];
    if (record) answers.set(path, record);
  });
  return answers;
}

/**
 * Resolves the real path of every path in a few `sh -c` runs, one per batch, through the injected `exec`.
 * A path that fails to resolve, a batch whose run fails or answers unevenly, a path holding a line break and an
 * empty path (neither is sent to the shell) have no entry, so the caller keeps their own name.
 *
 * @param {Exec} exec - Runs a command on the machine that holds the paths.
 * @param {readonly string[]} paths - Paths to resolve.
 * @param {number} [budgetBytes] - Bytes of paths one batch may carry.
 * @returns {Promise<Map<string, string>>} Each path that got an answer and its real path.
 */
export async function resolvePathsThroughExec(
  exec: Exec,
  paths: readonly string[],
  budgetBytes: number = RESOLVE_BUDGET_BYTES,
): Promise<Map<string, string>> {
  const resolved = new Map<string, string>();
  for (const batch of buildBatches(paths, budgetBytes)) {
    try {
      const result = await exec("sh", batch.args);
      if (result.code === 0)
        for (const [path, answer] of parseResolved(batch.paths, result.stdout)) resolved.set(path, answer);
    } catch {
      // The batch answers for none of its paths.
    }
  }
  return resolved;
}
