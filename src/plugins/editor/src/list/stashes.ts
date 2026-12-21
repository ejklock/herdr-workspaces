/** A stash of the repository: its position `ref` (which shifts when stashes are added or dropped), the commit `sha` that stays the same, the subject and how long ago it was made. */
export type Stash = { ref: string; sha: string; message: string; age: string };

/** What the view shows when a stash is no longer where the list read it. */
export const STASH_CHANGED = "The stashes changed; refresh and try again";

/** The stashes, one NUL-ended record each with the fields joined by the unit separator, so a subject with a colon, a space or any text stays whole. */
export const STASH_LIST_ARGS = ["stash", "list", "-z", "--format=%gd%x1f%H%x1f%s%x1f%cr"];

const FIELD = "\x1f",
  REF = /^stash@\{\d+\}$/,
  SHA = /^[0-9a-f]{40,64}$/;

function parseRecord(record: string): Stash | undefined {
  const fields = record.split(FIELD);
  const [ref, sha, age] = [fields[0], fields[1], fields.at(-1)];
  if (
    fields.length < 4 ||
    ref === undefined ||
    sha === undefined ||
    age === undefined ||
    !REF.test(ref) ||
    !SHA.test(sha)
  )
    return undefined;
  return { ref, sha, message: fields.slice(2, -1).join(FIELD), age };
}

/** The stashes of a `STASH_LIST_ARGS` output, newest first as git lists them; a malformed record is skipped. */
export function parseStashes(output: string): Stash[] {
  return output.split("\0").flatMap((record) => (record === "" ? [] : (parseRecord(record) ?? [])));
}

/** Applies by sha, so it names the stash that was shown even after the indexes shift; `--index` also restores what was staged. */
export const stashApplyArgs = (sha: string): string[] => ["stash", "apply", "--index", sha];

/** Pops by position; run it only after `sameStash` accepted the ref. */
export const stashPopArgs = (ref: string): string[] => ["stash", "pop", "--index", ref];

/** Applies by sha like `stashApplyArgs`, leaving what was staged unstaged. */
export const stashApplyNoIndexArgs = (sha: string): string[] => ["stash", "apply", sha];

/** Pops by position like `stashPopArgs`, leaving what was staged unstaged; run it only after `sameStash` accepted the ref. */
export const stashPopNoIndexArgs = (ref: string): string[] => ["stash", "pop", ref];

/** Whether git's message (in English, so run with `LC_ALL=C`) says the staged state cannot be restored, the case where retrying without `--index` can work. */
export const indexRefused = (message: string): boolean => message.includes("conflicts in index");

/** Drops by position; run it only after `sameStash` accepted the ref. */
export const stashDropArgs = (ref: string): string[] => ["stash", "drop", ref];

/** The arguments that list the files a stash holds, untracked ones included, to count what a drop loses. */
export const stashFilesArgs = (sha: string): string[] => ["stash", "show", "--name-only", "--include-untracked", sha];

/** The arguments that stash every pending change, untracked files too; a blank message leaves git's default, and a message that starts with a dash stays the value of `-m`. */
export function stashPushArgs(message: string): string[] {
  const text = message.trim();
  return ["stash", "push", "--include-untracked", ...(text === "" ? [] : ["-m", text])];
}

/** The arguments that read what a stash position names now. */
export const stashRevArgs = (ref: string): string[] => ["rev-parse", "--verify", ref];

/** Whether `rev-parse` output still names the sha the list read; empty output, which is what a missing stash gives, never does. */
export function sameStash(sha: string, revParseOutput: string): boolean {
  const now = revParseOutput.trim();
  return now !== "" && now === sha;
}
