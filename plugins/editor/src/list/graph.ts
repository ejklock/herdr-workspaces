import { getHistoryItemIndex, historyItemRefColor, toISCMHistoryItemViewModelArray, type ISCMHistoryItem } from "../vendor/vscode-scm-history.ts";

/** How a ref name is shown: the branch HEAD is on, another local branch, a remote-tracking branch or a tag. */
export type LabelKind = "head" | "local" | "remote" | "tag";
export type Label = { kind: LabelKind; name: string };

/** A commit of the history: its parents, the refs that point at it, its subject, author and how long ago it was made. */
export type Commit = { sha: string; parents: string[]; labels: Label[]; subject: string; author: string; age: string };

/** A vertical bar of one lane, in the half of the row above or below the node. */
export type Bar = { column: number; color: string };

/** A horizontal connector at the middle of a row, from the column a lane leaves to the column it joins. */
export type Join = { from: number; to: number; color: string };

/** What one row draws: the node's column and color, the bars of the lanes entering from above and leaving below, and the joins between columns. */
export type Row = { commit: Commit; head: boolean; node: number; nodeColor: string; width: number; top: Bar[]; bottom: Bar[]; joins: Join[] };

/** Commits per page of the log. */
export const PAGE = 200;

const FIELD = "\x1f", SHA = /^[0-9a-f]{40,64}$/;
const FORMAT = ["%H", "%P", "%D", "%s", "%an", "%cr"].join("%x1f");

/** The arguments that read `pages` pages of the history starting at page `page`: only the branches, remotes, tags and HEAD (stashes, notes and other hidden refs would show as stray lines), newest first with no commit before its children. `head` is false for a repository whose HEAD has no commit yet, where git rejects `HEAD`. */
export function graphArgs(page: number, pages = 1, head = true): string[] {
  return ["log", "--branches", "--remotes", "--tags", ...(head ? ["HEAD"] : []), "--topo-order", "-z", "--decorate=full", `--format=${FORMAT}`, "-n", String(PAGE * pages), "--skip", String(PAGE * page)];
}

/** Whether another page may exist: the pages read so far came back full. */
export const hasMore = (count: number, pages: number): boolean => count > 0 && count >= PAGE * pages;

function label(ref: string): Label | undefined {
  const name = ref.trim();
  if (name.startsWith("HEAD -> refs/heads/")) return { kind: "head", name: name.slice("HEAD -> refs/heads/".length) };
  if (name === "HEAD") return { kind: "head", name };
  if (name.startsWith("tag: refs/tags/")) return { kind: "tag", name: name.slice("tag: refs/tags/".length) };
  if (name.startsWith("refs/heads/")) return { kind: "local", name: name.slice("refs/heads/".length) };
  if (name.startsWith("refs/remotes/") && !name.endsWith("/HEAD")) return { kind: "remote", name: name.slice("refs/remotes/".length) };
  return undefined;
}

function parseRecord(record: string): Commit | undefined {
  const fields = record.split(FIELD);
  const [sha, parents, refs, author, age] = [fields[0], fields[1], fields[2], fields.at(-2), fields.at(-1)];
  if (fields.length < 6 || sha === undefined || parents === undefined || refs === undefined || author === undefined || age === undefined || !SHA.test(sha)) return undefined;
  const ids = parents === "" ? [] : parents.split(" ");
  if (!ids.every(id => SHA.test(id))) return undefined;
  const labels = refs === "" ? [] : refs.split(", ").flatMap(ref => label(ref) ?? []);
  return { sha, parents: ids, labels, subject: fields.slice(3, -2).join(FIELD), author, age };
}

/** The commits of a `graphArgs` output in git's order; a malformed record is skipped, and a ref that is not a branch, remote branch or tag (a remote's HEAD, a note) gets no label. */
export function parseGraph(output: string): Commit[] {
  return output.split("\0").flatMap(record => (record === "" ? [] : parseRecord(record) ?? []));
}

/** Rows for the commits, with each lane's column and color from VS Code's swimlane computation; the whole list is laid out in one call, so a later page extends the rows of the earlier ones. */
export function layoutGraph(commits: Commit[]): Row[] {
  const head = commits.find(c => c.labels.some(l => l.kind === "head"))?.sha;
  const items = commits.map((c): ISCMHistoryItem => ({ id: c.sha, parentIds: c.parents, subject: c.subject, message: c.subject }));
  const models = toISCMHistoryItemViewModelArray(items, new Map(), head === undefined ? undefined : { id: "HEAD", revision: head });
  return models.map((model, i) => {
    const commit = commits[i]!, { inputSwimlanes: input, outputSwimlanes: output } = model;
    const node = getHistoryItemIndex(model);
    const joins: Join[] = [];
    let next = 0;
    input.forEach((lane, column) => {
      if (lane.id === commit.sha) {
        if (column !== node) joins.push({ from: column, to: node, color: lane.color });
        else next++;
      } else if (next < output.length && lane.id === output[next]!.id) {
        if (column !== next) joins.push({ from: column, to: next, color: lane.color });
        next++;
      }
    });
    commit.parents.slice(1).forEach(parent => {
      const column = output.map(lane => lane.id).lastIndexOf(parent);
      if (column !== -1) joins.push({ from: node, to: column, color: output[column]!.color });
    });
    const bars = (lanes: typeof input): Bar[] => lanes.map((lane, column) => ({ column, color: lane.color }));
    return {
      commit, head: model.kind === "HEAD", node, joins, top: bars(input), bottom: bars(output),
      nodeColor: output[node]?.color ?? input[node]?.color ?? historyItemRefColor,
      width: Math.max(input.length, output.length, node + 1),
    };
  });
}

const foldedMap = (stored: unknown): Record<string, boolean> =>
  typeof stored === "object" && stored !== null && !Array.isArray(stored) ? Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, boolean] => typeof entry[1] === "boolean")) : {};

/** Whether the Graph section is folded: unlike the other sections it starts folded, and a stored choice wins. */
export const graphFolded = (stored: unknown): boolean => foldedMap(stored)["graph"] ?? true;

/** The stored fold map with the Graph section flipped. */
export const toggleGraph = (stored: unknown): Record<string, boolean> => ({ ...foldedMap(stored), graph: !graphFolded(stored) });
