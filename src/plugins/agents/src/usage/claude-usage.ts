// A Claude Code session's token totals, counted by the reader helper on the agent's machine. A long session is not
// scanned again from its start on every read: what the scans came to is kept as a text file in the app home, and the
// next read runs each file of the session from where its last scan ended. It knows no gpui, and reaches the app home
// only through the host it is given.
import { projectsRootOf, type HelperRunner, type HelperRunners, type HelperTarget } from "@herdr-ade/agent-port";
import {
  addUsageTotals,
  EMPTY_USAGE_TOTALS,
  listSubAgentIds,
  parseUsageCheckpoint,
  parseUsageScan,
  serializeUsageCheckpoint,
  USAGE_CHECKPOINT_VERSION,
  usageKeysFor,
  usageRescanOrder,
  usageScanOrder,
  type FileUsage,
  type UsageCheckpoint,
  type UsageIdentity,
  type UsageScan,
  type UsageTotals,
} from "@herdr-ade/agent-claude-code";

/** What the totals reach outside the process through: the app's folder, where the checkpoint is kept as text. */
export type UsageHost = {
  /** The app's folder, an absolute path. */
  appHome(): string;
  /** Reads UTF-8 text of at most 1 MiB; null when the file is absent. */
  readTextFile(path: string): Promise<string | null>;
  /** Writes UTF-8 text of at most 1 MiB; a path that exists is refused unless `expected` is its text, and null creates it. */
  writeTextFile(path: string, text: string, expected: string | null): Promise<null>;
};

/** What a read came to: the session's totals, or why they could not be counted. */
export type ClaudeUsageRead = { kind: "totals"; totals: UsageTotals } | { kind: "failed"; message: string };

/** How long one scan of one file may run once the helper is installed. */
const SCAN_TIMEOUT_MS = 60_000;
const CHECKPOINT_FOLDER = "cache/claude-usage";

/** What the helper says of an offset that lies beyond its file. */
const PAST_END = "offset is past the end of the file";

/** The helper's exit status for a file that is not there. */
const MISSING_FILE = 3;

/**
 * What scanning a session's files came to: the checkpoint they make; that a file is shorter than the offset its last
 * scan ended at, so that the saved checkpoint cannot be resumed; or that a scan failed.
 */
type Scanned = { kind: "scanned"; checkpoint: UsageCheckpoint } | Refused;

/** What scanning one file came to: what it counted, that the file is not there, or why the scan stops. */
type FileScan = { kind: "counted"; scan: UsageScan } | { kind: "missing"; message: string } | Refused;

/** Why a scan stops: a file is shorter than the offset its last scan ended at, or a scan failed. */
type Refused = { kind: "rewind" | "failed"; message: string };

/**
 * A 64-bit hash of a text's UTF-16 code units, as sixteen hexadecimal digits: two FNV-1a runs from different seeds. It
 * only names a checkpoint's file; the checkpoint holds the machine and transcript it is of, so that a name two
 * sessions share costs a scan from the start and never a wrong total.
 */
function nameOf(text: string): string {
  let first = 0x811c9dc5;
  let second = 0x9747b28c;
  for (let at = 0; at < text.length; at += 1) {
    const unit = text.charCodeAt(at);
    first = Math.imul(first ^ unit, 0x01000193) >>> 0;
    second = Math.imul(second ^ unit, 0x85ebca6b) >>> 0;
  }
  return first.toString(16).padStart(8, "0") + second.toString(16).padStart(8, "0");
}

const failedRead = (message: string): ClaudeUsageRead => ({ kind: "failed", message });

/** The token totals of Claude Code sessions, over their transcripts and their sub-agents' transcripts. */
export class ClaudeUsage {
  private readonly runners: HelperRunners;
  private readonly host: UsageHost;

  /**
   * @param {HelperRunners} runners - The helper runners; the one of a session's terminal counts its transcripts.
   * @param {UsageHost} host - The app home, where the checkpoint of each session is kept.
   */
  constructor(runners: HelperRunners, host: UsageHost) {
    this.runners = runners;
    this.host = host;
  }

  /**
   * Counts a session's tokens over its transcript and its sub-agents' transcripts, each message once, resuming from the
   * session's checkpoint when the app home holds one that is still good. When a file turns out shorter than the saved
   * checkpoint says, the session is scanned again from its start, including the sub-agents the checkpoint holds that the
   * helper no longer lists.
   *
   * @param {HelperTarget} target - The terminal the agent runs in, and so the machine its transcripts are on.
   * @param {string} transcript - The session's transcript.
   * @returns {Promise<ClaudeUsageRead>} The totals of the whole session; or why they could not be counted, with the
   *   checkpoint left as it was. A checkpoint that cannot be kept does not fail the read: the next read tries again.
   *   Never rejects.
   */
  async read(target: HelperTarget, transcript: string): Promise<ClaudeUsageRead> {
    const root = projectsRootOf(transcript);
    if (root === undefined) return failedRead(`the path is not a session's transcript: ${transcript}`);
    const sources = await listSubAgentIds(this.runners, target, transcript);
    if (sources.kind !== "ids") return failedRead(sources.message);
    const files = usageScanOrder(transcript, sources.ids.values());
    const identity: UsageIdentity = { machine: target.machine, transcript };
    const path = `${this.host.appHome()}/${CHECKPOINT_FOLDER}/${nameOf(JSON.stringify([identity.machine, transcript]))}.json`;
    const kept = await this.host.readTextFile(path).catch(() => null);
    const saved = kept === null ? undefined : parseUsageCheckpoint(kept, identity);
    const listed = new Set(files);
    const first = await this.scan(target, root, files, listed, identity, saved);
    const scanned =
      first.kind === "rewind"
        ? await this.scan(target, root, usageRescanOrder(files, saved), listed, identity, undefined)
        : first;
    if (scanned.kind !== "scanned") return failedRead(scanned.message);
    const text = serializeUsageCheckpoint(scanned.checkpoint);
    if (text !== kept) await this.host.writeTextFile(path, text, kept).catch(() => null);
    return { kind: "totals", totals: scanned.checkpoint.totals };
  }

  /**
   * Runs the helper over each file in turn, and adds what it counts to the checkpoint's totals. A file the saved
   * checkpoint holds resumes from where it left off, given the keys it left (the ones kept when there are more than 64)
   * after those the other saved files ended with and those the file before it ended with; any other file is scanned
   * from its start, given the keys the other saved files and the file before it ended with. A file that is not listed
   * any more, which only a scan from the start covers, is left out of the checkpoint when it is no longer there.
   */
  private async scan(
    target: HelperTarget,
    root: string,
    files: readonly string[],
    listed: ReadonlySet<string>,
    identity: UsageIdentity,
    saved: UsageCheckpoint | undefined,
  ): Promise<Scanned> {
    const runner = this.runners.runnerFor(target);
    const kept = new Map<string, FileUsage>(saved?.files);
    let totals = saved?.totals ?? EMPTY_USAGE_TOTALS;
    // The keys every saved file ended with: a message that now sits earlier in the scan order than where it was
    // counted must not count again.
    const known = [...kept.values()].flatMap((file) => file.recent);
    let before: string[] = [];
    for (const file of files) {
      // One file after another: the keys a scan ends with are the next file's input.
      const own = saved?.files.get(file);
      const keys = usageKeysFor([...known, ...before], own?.recent);
      const counted = await scanFile(runner, root, file, own?.offset ?? 0, keys);
      if (counted.kind === "missing" && !listed.has(file)) continue;
      if (counted.kind === "missing") return { kind: "failed", message: counted.message };
      if (counted.kind !== "counted") return counted;
      totals = addUsageTotals(totals, counted.scan.totals);
      before = counted.scan.recent;
      // A file that did not grow keeps the keys it left, so that a read that finds nothing new changes nothing.
      const grew = counted.scan.next !== (own?.offset ?? 0);
      if (own === undefined || grew) kept.set(file, { offset: counted.scan.next, recent: counted.scan.recent });
    }
    return { kind: "scanned", checkpoint: { version: USAGE_CHECKPOINT_VERSION, ...identity, files: kept, totals } };
  }
}

/**
 * One file scanned from `from` on, given the keys of the messages already counted.
 *
 * Claude Code only appends to a transcript, and the helper refuses an offset past the end of a file, so a file
 * shorter than the offset its last scan ended at is the one case this notices: a file replaced by one of equal or
 * greater length is not detected, and its saved offset is resumed from.
 */
async function scanFile(
  runner: HelperRunner,
  root: string,
  file: string,
  from: number,
  keys: readonly string[],
): Promise<FileScan> {
  const run = await runner.run(["usage", root, file, String(from), ...keys], { timeout: SCAN_TIMEOUT_MS });
  if (run.kind !== "ran") return { kind: "failed", message: run.message };
  if (run.code !== 0) {
    if (from > 0 && run.stderr.includes(PAST_END)) return { kind: "rewind", message: run.stderr.trim() };
    const complaint = run.stderr.trim().split("\n")[0] ?? "";
    const reason = complaint === "" ? "" : `: ${complaint}`;
    const message = `the reader helper stopped with status ${run.code}${reason}`;
    return { kind: run.code === MISSING_FILE ? "missing" : "failed", message };
  }
  const parsed = parseUsageScan(run.stdout);
  if (parsed.kind === "failed") return parsed;
  // The helper never answers a `next` below the offset it was given; a reply that does cannot be resumed from.
  if (parsed.scan.next < from) return { kind: "rewind", message: `${file} is shorter than it was` };
  return { kind: "counted", scan: parsed.scan };
}
