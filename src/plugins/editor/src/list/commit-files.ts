// The files a commit changed, read with git's plumbing: pure argument builders and parsers, and one reader that takes `exec` as its port.
import type { Exec } from "../kernel/exec.ts";
import { isCommitId } from "../kernel/view-targets.ts";
import { shortSha } from "./branches.ts";

export { isCommitId };

/** How many changed files a commit lists; the rest are counted, not listed, as the Changes list does. */
const MAX_COMMIT_FILES = 1000;

/** One file a commit changed: its status letter, its path after the change and, for a rename or copy, the path before. */
export type CommitFile = { status: "A" | "M" | "D" | "R" | "C" | "T"; path: string; oldPath?: string };

/** What `git log` says of a commit: its full id, its parents' ids in order and its subject. */
export type CommitInfo = { id: string; parents: string[]; subject: string };

/** A commit's changed files, compared with its first parent (or with nothing for the root commit), or why they could not be read. */
export type CommitFiles = {
  kind: "files";
  commit: string;
  subject: string;
  parent?: string;
  merge: boolean;
  files: CommitFile[];
  total: number;
};
export type CommitRead = CommitFiles | { kind: "failed"; reason: string };

/** The `git log` arguments that print a commit's full id, its parents and its subject, one per line; none for text that is not a commit id. */
export function commitInfoArgs(sha: string): string[] | undefined {
  return isCommitId(sha) ? ["log", "-n", "1", "--no-show-signature", "--format=%H%n%P%n%s", sha] : undefined;
}

/** The info in the output of {@link commitInfoArgs}, or undefined when its first two lines are not ids. */
export function parseCommitInfo(stdout: string): CommitInfo | undefined {
  const [id, parents = "", ...subject] = stdout.replace(/\n$/, "").split("\n");
  if (!isCommitId(id)) return undefined;
  const list = parents.split(" ").filter((p) => p !== "");
  return list.every((p) => isCommitId(p)) ? { id, parents: list, subject: subject.join("\n") } : undefined;
}

/** The `git diff-tree` arguments that list what `commit` changed against `parent` (a merge's first), or against nothing when `parent` is absent (the root commit), with renames, NUL-separated. */
export function diffTreeArgs(commit: string, parent: string | undefined): string[] {
  const base = ["diff-tree", "-r", "-z", "--name-status", "-M", "--no-commit-id"];
  return parent === undefined ? [...base, "--root", commit] : [...base, parent, commit];
}

const STATUSES = new Set(["A", "M", "D", "R", "C", "T"]);

/**
 * The files in `git diff-tree -r -z --name-status` output: a status code then a path, with a second path for a rename or copy.
 * A status git has no letter for here (such as an unmerged file) reads as modified; a last record cut short is dropped.
 *
 * @param stdout - The NUL-separated output.
 * @returns The first 1,000 files and the count of all of them.
 */
export function parseCommitFiles(stdout: string): { files: CommitFile[]; total: number } {
  const tokens = stdout.split("\0");
  if (tokens.at(-1) === "") tokens.pop();
  const files: CommitFile[] = [];
  let total = 0;
  for (let at = 0; at < tokens.length;) {
    const record = recordAt(tokens, at);
    if (record === undefined) break;
    total += 1;
    if (files.length < MAX_COMMIT_FILES) files.push(record.file);
    at = record.next;
  }
  return { files, total };
}

/** The file whose record starts at `at` and where the next record starts, or undefined for a record cut short. */
function recordAt(tokens: readonly string[], at: number): { file: CommitFile; next: number } | undefined {
  const letter = (tokens[at] ?? "").slice(0, 1);
  const status = (STATUSES.has(letter) ? letter : "M") as CommitFile["status"];
  const moved = status === "R" || status === "C";
  const first = tokens[at + 1],
    second = moved ? tokens[at + 2] : undefined;
  if (first === undefined || (moved && second === undefined)) return undefined;
  return {
    file: second === undefined ? { status, path: first } : { status, path: second, oldPath: first },
    next: at + (moved ? 3 : 2),
  };
}

/** The heading of the commit mode: "Commit <short id> · <subject>" (the id alone while the subject is not known), and for a merge a note that it is compared with its first parent. */
export function commitHeading({ id, subject, merge }: { id: string; subject: string; merge: boolean }): {
  title: string;
  note?: string;
} {
  const title = subject === "" ? `Commit ${shortSha(id)}` : `Commit ${shortSha(id)} · ${subject}`;
  return merge ? { title, note: "Merge: compared with its first parent" } : { title };
}

/**
 * Reads a commit's changed files in `root` on machine `on`: its info, then its files against its first parent.
 * Nothing runs for text that is not a commit id; every failure becomes a reason.
 *
 * @param exec - Runs git.
 * @param root - The repository folder.
 * @param on - The machine the repository is on, or null for this one.
 * @param sha - The commit, full or abbreviated.
 * @returns The files, or why they could not be read.
 */
export async function readCommitFiles(exec: Exec, root: string, on: string | null, sha: string): Promise<CommitRead> {
  const infoArgs = commitInfoArgs(sha);
  if (infoArgs === undefined) return { kind: "failed", reason: "Not a commit id" };
  try {
    const log = await exec("git", infoArgs, { cwd: root, on });
    if (log.code !== 0) return { kind: "failed", reason: log.stderr.trim() || "git log failed" };
    const info = parseCommitInfo(log.stdout);
    if (info === undefined) return { kind: "failed", reason: "Unexpected output from git log" };
    const parent = info.parents[0];
    const tree = await exec("git", diffTreeArgs(info.id, parent), { cwd: root, on });
    if (tree.code !== 0) return { kind: "failed", reason: tree.stderr.trim() || "git diff-tree failed" };
    const { files, total } = parseCommitFiles(tree.stdout);
    return {
      kind: "files",
      commit: info.id,
      subject: info.subject,
      ...(parent === undefined ? {} : { parent }),
      merge: info.parents.length > 1,
      files,
      total,
    };
  } catch (e) {
    return { kind: "failed", reason: String(e) };
  }
}
