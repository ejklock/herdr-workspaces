// Which repository each space of the window is at, looked up while a project is in focus and shared with the lists that show
// only the project's own. Pure: no Herdr, no kit.
//
// The header does it because it is always on screen; the spaces list, which knows the same, is hidden in focus.
import { SPACE_REPOS_KEY, type Place, type Spot } from "#kernel/project-spaces.ts";
import type { SetSharedCommand } from "#ui/switcher/host-commands.ts";

/** Asks git which repository a folder is in, on a machine; the folder of a terminal is asked for first. */
export type LookAtRepoCommand = Spot & {
  readonly type: "lookAtRepo";
  /** What the answer is kept under. */
  readonly key: string;
  readonly on: string | null;
};

/** What git answered: the repository, null for a folder in none, undefined when it could not be asked. */
export type RepoLooked = {
  readonly type: "repoLooked";
  readonly key: string;
  readonly repo: string | null | undefined;
};

/** The time came to make again the looks that failed. */
export type LooksDue = { readonly type: "looksDue" };

/** How long a look that failed waits to be made again, in milliseconds: a machine that is away comes back without telling. */
export const LOOK_AGAIN_MS = 60_000;

/** What the header knows of the repositories. */
export type RepoLooks = {
  /** Where the spaces are now; none while no project is in focus. */
  readonly places: readonly Place[];
  /** The answers so far, by machine and folder or by terminal; null for a folder in no repository. */
  readonly known: Readonly<Record<string, string | null>>;
  /** The looks that have no answer yet. */
  readonly asked: ReadonlySet<string>;
  /** The folders and terminals that could not be asked about. */
  readonly failed: ReadonlySet<string>;
};

/** Nothing looked at. */
export const NO_LOOKS: RepoLooks = { places: [], known: {}, asked: new Set(), failed: new Set() };

type Step = readonly [RepoLooks, readonly (LookAtRepoCommand | SetSharedCommand)[]];

/** What the key of a terminal starts with; its address says its machine. The one of a folder is a list in JSON. */
const TERMINAL_KEY = "terminal ";

/** What the answer for a place is kept under; undefined for one that says no spot. */
function keyOf({ on, folder, terminal }: Place): string | undefined {
  if (terminal !== undefined) return `${TERMINAL_KEY}${terminal}`;
  return folder === undefined ? undefined : JSON.stringify([on, folder]);
}

/** The keys to keep: those of folders, and those of the terminals the places are at. */
function keepsFor(places: readonly Place[]): (key: string) => boolean {
  const here = new Set(places.map(keyOf));
  return (key) => here.has(key) || !key.startsWith(TERMINAL_KEY);
}

/** The look at a place; none for one that says no spot. */
function lookAt(place: Place): LookAtRepoCommand | undefined {
  const key = keyOf(place);
  if (key === undefined) return undefined;
  const { on, folder, terminal } = place;
  if (terminal !== undefined) return { type: "lookAtRepo", key, on, terminal };
  return folder === undefined ? undefined : { type: "lookAtRepo", key, on, folder };
}

/** The look at each place whose key the test takes, one for each folder or terminal. */
function looksAt(places: readonly Place[], takes: (key: string) => boolean): LookAtRepoCommand[] {
  const byKey = new Map<string, LookAtRepoCommand>();
  for (const place of places) {
    const look = lookAt(place);
    if (look !== undefined && takes(look.key)) byKey.set(look.key, look);
  }
  return [...byKey.values()];
}

/**
 * Shares the repository of each space when git's answers changed one. A space keeps the last one shared for it, by an earlier
 * run of the window too, until git answers for the folder it is in now: a terminal that moves, or a machine that is slow or away,
 * takes no space out of its project meanwhile.
 */
function shares({ places, known }: RepoLooks): readonly SetSharedCommand[] {
  const now = places.map((place) => {
    const key = keyOf(place);
    const answer = key === undefined ? undefined : known[key];
    return { place, repo: answer === undefined ? place.repo : (answer ?? undefined) };
  });
  if (now.every(({ place, repo }) => repo === place.repo)) return [];
  const value = Object.fromEntries(
    now.flatMap(({ place, repo }) => (repo === undefined ? [] : [[place.space, repo] as const])),
  );
  return [{ type: "setShared", key: SPACE_REPOS_KEY, value }];
}

/**
 * Takes in where the spaces are: asks once for each folder not looked at yet, and once for each terminal that is behind a chat,
 * for as long as it is: back in its pane it may move, so all about it is forgotten.
 *
 * @param {RepoLooks} looks - What is known.
 * @param {readonly Place[]} places - Where the spaces are now.
 * @returns {Step} What is known, the looks to make, and what to share when it changed.
 */
export function takePlaces(looks: RepoLooks, places: readonly Place[]): Step {
  const keeps = keepsFor(places);
  const known = Object.fromEntries(Object.entries(looks.known).filter(([key]) => keeps(key)));
  const asked = new Set([...looks.asked].filter(keeps));
  const failed = new Set([...looks.failed].filter(keeps));
  const asks = looksAt(places, (key) => !Object.hasOwn(known, key) && !asked.has(key) && !failed.has(key));
  const next = { places, known, failed, asked: new Set([...asked, ...asks.map(({ key }) => key)]) };
  return [next, [...asks, ...shares(next)]];
}

/**
 * Takes in what git answered; nothing for a terminal that is no longer behind a chat.
 *
 * @param {RepoLooks} looks - What is known.
 * @param {RepoLooked} answer - The answer.
 * @returns {Step} What is known, and what to share when it changed.
 */
export function takeRepo(looks: RepoLooks, { key, repo }: RepoLooked): Step {
  if (!keepsFor(looks.places)(key)) return [looks, []];
  const asked = new Set(looks.asked);
  asked.delete(key);
  if (repo === undefined) return [{ ...looks, asked, failed: new Set([...looks.failed, key]) }, []];
  const next = { ...looks, asked, known: { ...looks.known, [key]: repo } };
  return [next, shares(next)];
}

/**
 * Whether a look at a folder a space is in now failed, and waits to be made again.
 *
 * @param {RepoLooks} looks - What is known.
 * @returns {boolean} True while one waits; false out of focus.
 */
export const looksWait = ({ places, failed }: RepoLooks): boolean =>
  failed.size > 0 && looksAt(places, (key) => failed.has(key)).length > 0;

/**
 * Makes the looks that failed again, at the folders the spaces are in now.
 *
 * @param {RepoLooks} looks - What is known.
 * @returns {Step} What is known, and the looks to make.
 */
export function lookAgain(looks: RepoLooks): Step {
  const asks = looksAt(looks.places, (key) => looks.failed.has(key));
  return [{ ...looks, failed: new Set(), asked: new Set([...looks.asked, ...asks.map(({ key }) => key)]) }, asks];
}
