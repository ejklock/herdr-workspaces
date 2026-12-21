/** A commit of the current branch's list: its full and short SHA, subject, author and when it was made (Unix seconds). */
export type BranchCommit = { sha: string; short: string; subject: string; author: string; time: number };

/** Commits per page of the branch's history. */
export const COMMITS_PAGE = 50;

/** The dim line under a group whose count (the branch's ahead or behind) is above the commits listed, naming how many are not shown; nothing when every commit is listed. */
export const moreNotShown = (count: number, shown: number): string | undefined =>
  count > shown ? `${count - shown} more not shown` : undefined;

const FIELD = "\x1f";
const FORMAT = ["%H", "%h", "%s", "%an", "%ct"].join("%x1f");
const log = (...range: string[]): string[] => ["log", "-z", `--format=${FORMAT}`, ...range];

/** The arguments that list the newest page of commits the current branch has and its upstream lacks. They end with `--`, so a file named like a revision cannot make it ambiguous. */
export const outgoingArgs = (): string[] => log("-n", String(COMMITS_PAGE), "@{upstream}..HEAD", "--");

/** The arguments that list the newest page of commits the upstream has and the current branch lacks. */
export const incomingArgs = (): string[] => log("-n", String(COMMITS_PAGE), "HEAD..@{upstream}", "--");

/** The arguments that read the first `pages` pages of the history of HEAD, newest first. */
export const historyArgs = (pages: number): string[] => log("-n", String(COMMITS_PAGE * pages), "HEAD", "--");

/** The commits of a `log -z` output in git's order; a record with fewer than five fields is skipped, and a subject keeps every character it holds. */
export function parseCommits(text: string): BranchCommit[] {
  return text.split("\0").flatMap((record) => {
    const fields = record.split(FIELD);
    const [sha, short, author, time] = [fields[0], fields[1], fields.at(-2), fields.at(-1)];
    if (
      fields.length < 5 ||
      sha === undefined ||
      short === undefined ||
      author === undefined ||
      time === undefined ||
      !/^\d+$/.test(time)
    )
      return [];
    return [{ sha, short, subject: fields.slice(2, -2).join(FIELD), author, time: Number(time) }];
  });
}
