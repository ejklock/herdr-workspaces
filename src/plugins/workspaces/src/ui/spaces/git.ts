// Looking at git for the places the spaces are in: which places are due, one look at a time, what a look found, and the
// watch on a repo's folder. Pure: the looks themselves are commands an adapter runs.

import { foldedAway } from "#kernel/rows.ts";
import { keep } from "#ui/spaces/data.ts";
import { placeKey } from "#ui/spaces/listing.ts";
import type { Command, GitAnswer, GitInfo, LiveFacts, Model, Step } from "#ui/spaces/model.ts";

/** How long a repo in view goes without a look before it is looked at again, in milliseconds. */
export const FALLBACK_MS = 60000;

/** The last folder of a path, a trailing slash ignored. */
const base = (path: string): string => path.replace(/\/+$/, "").split("/").pop() ?? "";

/**
 * The machine and folder a place key stands for.
 *
 * @param {string} key - A place key, `JSON.stringify([machine, folder])` as `placeKey` makes it.
 * @returns {{ on: string | null, cwd: string }} The machine (null for this computer) and the folder.
 */
export function parsePlace(key: string): { on: string | null; cwd: string } {
  // The key is built by `placeKey` from a machine name and a folder, so its parse has that shape.
  const [on, cwd] = JSON.parse(key) as [string | null, string];
  return { on, cwd };
}

const checkCommand = (key: string): Command => ({ type: "checkGit", key, ...parsePlace(key) });

/**
 * What git said about a place, read into the facts the card shows.
 *
 * @param {string | null} on - The machine the place is on; null for this computer.
 * @param {Extract<GitAnswer, { kind: "read" }>} answer - The text of `git status --porcelain=v2 --branch` and the two `rev-parse` answers.
 * @returns {GitInfo} The repo's name (its folder's, or the bare repo's without `.git`), the branch, the commits ahead and behind, and whether the place is a linked worktree.
 */
export function gitInfoFrom(on: string | null, answer: Extract<GitAnswer, { kind: "read" }>): GitInfo {
  const repo = answer.common.trim();
  let branch: string | null = null;
  let ahead = 0;
  let behind = 0;
  for (const line of answer.status.split("\n")) {
    if (line.startsWith("# branch.head ")) branch = line.slice(14);
    else if (line.startsWith("# branch.ab ")) {
      const [a, b] = line.slice(12).split(" ");
      ahead = Math.abs(Number.parseInt(a ?? "", 10)) || 0;
      behind = Math.abs(Number.parseInt(b ?? "", 10)) || 0;
    }
  }
  return {
    name: repo.endsWith("/.git") ? base(repo.slice(0, -5)) : base(repo).replace(/\.git$/, ""),
    branch,
    ahead,
    behind,
    repo: JSON.stringify([on, repo]),
    linked: repo !== `${answer.top.trim()}/.git`,
  };
}

/** The local repos' folders some place still uses. */
function reposInUse(git: Model["git"]): Set<string> {
  const used = new Set<string>();
  for (const info of Object.values(git)) {
    if (!info) continue;
    const [on, repo] = JSON.parse(info.repo) as [string | null, string];
    if (!on) used.add(repo);
  }
  return used;
}

/**
 * Takes the next place to look at: the rest of the batch in hand, else the places asked for meanwhile. With none left the
 * looking ends, and the watch on a repo no place uses is dropped.
 *
 * @param {Model} model - The model.
 * @returns {Step} The model and the command that looks at the next place, if any.
 */
export function advance(model: Model): Step {
  const queue =
    model.batch.length > 0 ? { batch: model.batch, pending: model.pending } : { batch: model.pending, pending: [] };
  const key = queue.batch[0];
  if (key !== undefined) return [{ ...model, ...queue }, [checkCommand(key)]];
  const used = reposInUse(model.git);
  const watching = new Set([...model.watching].filter((repo) => used.has(repo)));
  return [{ ...model, ...queue, watching, refreshing: false }, []];
}

/** The places counted as looked at, and as sure, from the moment their look is asked for: a look that is still running is not asked for again. */
function markLooked(model: Model, keys: readonly string[], now: number): Pick<Model, "checked" | "unsure"> {
  const unsure = new Set(model.unsure);
  for (const key of keys) unsure.delete(key);
  return { checked: { ...model.checked, ...Object.fromEntries(keys.map((key) => [key, now])) }, unsure };
}

/**
 * Asks for a look at places. Each place is looked at once however often it is asked for meanwhile; one look runs at a time.
 *
 * @param {Model} model - The model.
 * @param {readonly string[]} keys - The places to look at.
 * @param {number} [now] - When the look is asked for, in milliseconds; the places count as looked at from then, not from when git answers.
 * @returns {Step} The model, and the command for the first look when none was running.
 */
export function requestChecks(model: Model, keys: readonly string[], now?: number): Step {
  const queued = {
    ...model,
    ...(now === undefined ? {} : markLooked(model, keys, now)),
    pending: [...new Set([...model.pending, ...keys])],
  };
  return model.refreshing ? [queued, []] : advance({ ...queued, refreshing: true });
}

/**
 * Takes in what a look found for a place.
 *
 * @param {Model} model - The model.
 * @param {string} key - The place.
 * @param {number} startedAt - When the look began, in milliseconds.
 * @param {GitAnswer} answer - What git answered.
 * @returns {Step} The model with the place's git, and the command that watches the repo's folder when it is a local repo not watched yet.
 */
function readAnswer(model: Model, key: string, startedAt: number, answer: GitAnswer): Step {
  const unsure = new Set(model.unsure);
  unsure.delete(key);
  const checked = { ...model.checked, [key]: startedAt };
  if (answer.kind === "unreachable") {
    unsure.add(key);
    return [{ ...model, checked, unsure, git: { ...model.git, [key]: model.git[key] ?? null } }, []];
  }
  if (answer.kind === "refused") {
    // Only git's own "no" is remembered as no repo; anything else is asked again.
    if (!/not a git repository/i.test(answer.stderr)) unsure.add(key);
    return [{ ...model, checked, unsure, git: { ...model.git, [key]: null } }, []];
  }
  const { on } = parsePlace(key);
  const known = { ...model, checked, unsure, git: { ...model.git, [key]: gitInfoFrom(on, answer) } };
  const repo = answer.common.trim();
  if (on || model.watching.has(repo)) return [known, []];
  return [{ ...known, watching: new Set([...model.watching, repo]) }, [{ type: "watchRepo", repo }]];
}

/**
 * Takes in a finished look and starts the next one.
 *
 * @param {Model} model - The model.
 * @param {string} key - The place that was looked at.
 * @param {number} startedAt - When the look began, in milliseconds.
 * @param {GitAnswer} answer - What git answered.
 * @returns {Step} The model and the commands: a watch to start, and the next look.
 */
export function finishCheck(model: Model, key: string, startedAt: number, answer: GitAnswer): Step {
  const [read, watch] = readAnswer(model, key, startedAt, answer);
  const rest = read.batch[0] === key ? read.batch.slice(1) : read.batch;
  const [next, look] = advance({ ...read, batch: rest });
  return [next, [...watch, ...look]];
}

/** The place and the places of its repo (a commit there moves their ahead and behind). */
function sameRepo(git: Model["git"], key: string | undefined, keys: ReadonlySet<string>): string[] {
  if (key === undefined) return [];
  const repo = git[key]?.repo;
  return [key, ...(repo ? [...keys].filter((k) => git[k]?.repo === repo) : [])];
}

/** What a look at the host's values found: the places due and the state the next look compares against. */
export type Due = Pick<Model, "spacePlace" | "busy" | "machineReady"> & { readonly keys: readonly string[] };

/**
 * Places whose git could have changed: new ones (a new space, a cd), where a command or an agent's turn just ended (a
 * checkout, a commit, edits), those on a machine that is back, and repos in view whose fallback look is due.
 *
 * @param {Model} model - The model, with what the last look saw.
 * @param {LiveFacts} live - The host's values now.
 * @param {number} [now] - The time now, in milliseconds; without it no fallback look counts as due.
 * @returns {Due} The places to look at, and what this look saw.
 */
export function findDue(model: Model, live: LiveFacts, now?: number): Due {
  const at = new Map(live.spaces.map((s) => [s.id, placeKey(s, live.panes)]));
  const keys = new Set([...at.values()].filter((k) => parsePlace(k).cwd));
  const finished = finishedPlaces(model, live, at, keys);
  const returned = returnedPlaces(model, live, keys);
  const due = new Set([
    ...[...keys].filter((k) => !(k in model.git)),
    ...movedPlaces(model, at, keys),
    ...finished.due,
    ...returned.due,
    ...(live.inFront && now !== undefined ? staleFallback(model, live, at, keys, now) : []),
  ]);
  // A place whose look is in flight or waits in the batch is not asked for again.
  const inFlight = new Set(model.batch);
  return {
    keys: [...due].filter((key) => !inFlight.has(key)),
    spacePlace: keep(model.spacePlace, Object.fromEntries(at)),
    busy: keep(model.busy, finished.busy),
    machineReady: keep(model.machineReady, returned.machineReady),
  };
}

/** The places a space moved to since the last look that git already knew. */
function movedPlaces(model: Model, at: ReadonlyMap<string, string>, keys: ReadonlySet<string>): string[] {
  return [...at].flatMap(([id, key]) => {
    const before = model.spacePlace[id];
    return before && before !== key && keys.has(key) ? [key] : [];
  });
}

/** The places where a command or an agent's turn just ended, and which panes are busy now. */
function finishedPlaces(
  model: Model,
  live: LiveFacts,
  at: ReadonlyMap<string, string>,
  keys: ReadonlySet<string>,
): { due: string[]; busy: Record<string, boolean> } {
  const spaceOfTab = new Map(live.spaces.flatMap((s) => s.tabs.map((tab) => [tab.id, s.id] as const)));
  const busy: Record<string, boolean> = {};
  const due: string[] = [];
  for (const pane of live.panes) {
    const spaceId = spaceOfTab.get(pane.tab);
    if (!pane.terminal || spaceId === undefined) continue;
    busy[pane.pane] = pane.status === "working" || !(pane.shell || pane.agent);
    if (model.busy[pane.pane] && !busy[pane.pane]) due.push(...sameRepo(model.git, at.get(spaceId), keys));
  }
  return { due, busy };
}

/** The places of a machine whose layout became readable again, and which layouts are readable now. */
function returnedPlaces(
  model: Model,
  live: LiveFacts,
  keys: ReadonlySet<string>,
): { due: string[]; machineReady: Record<string, boolean> } {
  const machineReady = { ...model.machineReady };
  const due: string[] = [];
  for (const machine of live.layouts) {
    const name = String(machine.name);
    const ready = machine.layout === "ready";
    if (ready && machineReady[name] === false) due.push(...[...keys].filter((k) => parsePlace(k).on === machine.name));
    machineReady[name] = ready;
  }
  return { due, machineReady };
}

/** The repos in view that went longer than the fallback without a look, while the window is in front. */
function staleFallback(
  model: Model,
  live: LiveFacts,
  at: ReadonlyMap<string, string>,
  keys: ReadonlySet<string>,
  now: number,
): string[] {
  return [...keys].filter((k) => {
    const asks = model.git[k] || model.unsure.has(k);
    const hidden = live.spaces
      .filter((s) => at.get(s.id) === k)
      .every((s) => foldedAway(model.store, live.active, model.folded, s));
    return asks && !hidden && now - (model.checked[k] ?? 0) > FALLBACK_MS;
  });
}

/**
 * Looks at the places of a repo again because its folder changed, and keeps watching it; once no place uses the repo the watch ends.
 *
 * @param {Model} model - The model.
 * @param {string} repo - The repo's folder.
 * @returns {Step} The model, the looks to run and the next watch.
 */
export function repoChanged(model: Model, repo: string): Step {
  if (!model.watching.has(repo)) return [model, []];
  const mine = JSON.stringify([null, repo]);
  const keys = Object.keys(model.git).filter((k) => model.git[k]?.repo === mine);
  const [next, looks] = keys.length > 0 ? requestChecks(model, keys) : [model, []];
  return [next, [...looks, { type: "watchRepo", repo }]];
}
