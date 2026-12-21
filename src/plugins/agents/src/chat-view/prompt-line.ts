// The line in the input card's bottom row, in the look of a shell prompt: an arrow, the agent's folder, the git branch
// in `git:(` and `)`, and the account's email. Pure: it says which parts show for what is known and the name of the
// theme color each is drawn in; the card draws it. The colors are the theme's terminal colors, so the line follows any
// light or dark theme.
import { PROMPT_LINE_THEME_KEYS } from "@herdr-ade/look";

/** A piece of text and the name of the theme color it is drawn in. */
export type PromptRun = { text: string; color: string };

/** What the line is told: each part is left out of it when it is unknown. */
export type PromptKnown = {
  /** The agent's working folder, as a path. */
  folder: string | undefined;
  /** The git branch of that folder; null when it is in none. */
  branch: string | null | undefined;
  /** The signed-in account's email. */
  email: string | undefined;
};

const { arrow: ARROW, folder: FOLDER, git: GIT, branch: BRANCH, email: EMAIL } = PROMPT_LINE_THEME_KEYS;

/**
 * The last segment of a folder's path; a trailing slash is ignored and the root stays a slash.
 *
 * @param {string} path - The folder's path.
 * @returns {string | undefined} The segment; undefined when the path is empty.
 */
function lastSegment(path: string): string | undefined {
  if (path === "") return undefined;
  const trimmed = path.replace(/\/+$/, "");
  if (trimmed === "") return "/";
  return trimmed.slice(trimmed.lastIndexOf("/") + 1);
}

/**
 * The parts of the line that are known, in the order of the shell prompt. The arrow is always there. Each part is a
 * word: the runs of a word touch each other and the words are spaced apart.
 *
 * @param {PromptKnown} known - The folder, the branch and the email, each unknown when absent or empty.
 * @returns {PromptRun[][]} The words, each a list of colored runs.
 */
export function promptLine(known: PromptKnown): PromptRun[][] {
  const words: PromptRun[][] = [[{ text: "➜", color: ARROW }]];
  const folder = known.folder === undefined ? undefined : lastSegment(known.folder);
  if (folder !== undefined) words.push([{ text: folder, color: FOLDER }]);
  if (known.branch !== null && known.branch !== undefined && known.branch !== "") {
    words.push([
      { text: "git:(", color: GIT },
      { text: known.branch, color: BRANCH },
      { text: ")", color: GIT },
    ]);
  }
  if (known.email !== undefined && known.email !== "") words.push([{ text: known.email, color: EMAIL }]);
  return words;
}
