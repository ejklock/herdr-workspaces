// What the sidebar's cards say: an agent card's title, live line and footer, and a space card's badge and place.
// Pure: it imports no Herdr and no kit, so it runs under Node.

import { statusLook } from "@herdr-ade/look";
import { machineOf, runsOnThisComputer, type Agent, type MachineRow } from "#kernel/rows.ts";

/**
 * The time since `since` as "12s", "4m", "1h" or "1h 5m".
 *
 * @param {number | null | undefined} since - When it began, in milliseconds since the epoch.
 * @param {number} now - The time now, in the same unit.
 * @returns {string} The elapsed time; "" when `since` is missing or not before `now`.
 */
export function elapsedText(since: number | null | undefined, now: number): string {
  if (since === undefined || since === null || !(since > 0) || now < since) return "";
  const seconds = Math.floor((now - since) / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 === 0 ? `${hours}h` : `${hours}h ${minutes % 60}m`;
}

// One visible character: a flag (two regional indicators), or a character with its combining marks, variation selector and
// skin tone, and the characters joined to it by a zero-width joiner (a family emoji).
const MODIFIERS = "\\p{M}\\u{1F3FB}-\\u{1F3FF}";
const FIRST_CHARACTER = new RegExp(
  `^(?:\\p{Regional_Indicator}{2}|[\\s\\S][${MODIFIERS}]*(?:\\u200d[\\s\\S][${MODIFIERS}]*)*)`,
  "u",
);

/**
 * A name's badge letters: the first letters of its first two words (the first letter of one), each word taken after
 * its leading symbols or emoji, a word with no letter or digit not counting. A name with no word that counts shows its
 * first visible character, one whole character (an emoji with its joiners and modifiers stays whole); "?" for an empty
 * name or one of only spaces.
 *
 * @param {string | null | undefined} name - The space's name.
 * @returns {string} The badge text.
 */
export function monogram(name: string | null | undefined): string {
  const text = name ?? "";
  const words = text
    .split(/\s+/)
    .map((word) => word.replace(/^[^\p{L}\p{N}]+/u, ""))
    .filter(Boolean);
  if (words.length > 0)
    return words
      .slice(0, 2)
      .map((word) => (Array.from(word)[0] ?? "").toUpperCase())
      .join("");
  return FIRST_CHARACTER.exec(text.trim())?.[0] ?? "?";
}

const present = (text: string | null | undefined): string | null =>
  typeof text === "string" && text.trim() !== "" ? text.trim() : null;

const withoutLeadingSymbols = (text: string): string => text.replace(/^[^\p{L}\p{N}]+/u, "").trim();

/**
 * Whether a text only names the agent's program: its whole name or the name's first word ("Claude Code", "claude"), in
 * any case and with leading symbols aside. The card's logo already says that, so such a text is never shown as words.
 *
 * @param {string} text - A title or live line.
 * @param {string | null | undefined} programName - The program's name, as the app's program table gives it.
 * @returns {boolean} True when the text says nothing but the program's name.
 */
function namesProgram(text: string, programName: string | null | undefined): boolean {
  const name = (programName ?? "").trim().toLowerCase();
  if (name === "") return false;
  const said = withoutLeadingSymbols(text).toLowerCase();
  return said === name || said === name.split(/\s+/)[0];
}

/**
 * A card's task title: the tab's detail, else the agent's own title without leading symbols; a text that only names the
 * agent's program is skipped.
 *
 * @param {string | null | undefined} detail - The tab's detail.
 * @param {string | null | undefined} agentTitle - The title the agent's terminal carries.
 * @param {string | null | undefined} [programName] - The agent's program name.
 * @returns {string} The title, "" when none is left.
 */
export function cardTitle(
  detail: string | null | undefined,
  agentTitle: string | null | undefined,
  programName?: string | null,
): string {
  const candidates = [detail, withoutLeadingSymbols(agentTitle ?? "")];
  return (
    candidates.find(
      (text): text is string => typeof text === "string" && text !== "" && !namesProgram(text, programName),
    ) ?? ""
  );
}

/**
 * A title cut to fit two lines of about `perLine` characters: a title that fits stays whole; a longer one ends at the
 * last word that fits, with an ellipsis, or mid-word when one word is longer than both lines. The UI kit wraps text but
 * cannot end its second line with an ellipsis, so the cut happens before.
 *
 * @param {string} text - The card's title.
 * @param {number} perLine - About how many characters one line holds; 0 or less keeps the title whole.
 * @returns {string} The title as the card shows it.
 */
export function clampTitle(text: string, perLine: number): string {
  const max = perLine * 2;
  if (!(perLine > 0) || text.length <= max) return text;
  const cut = text.lastIndexOf(" ", max - 1);
  return `${(cut > 0 ? text.slice(0, cut) : text.slice(0, max - 1)).trimEnd()}…`;
}

const TASK_STYLE = { id: "task", label: "Task and live line" };

/** The two looks of an agent card, in the order Settings > Look lists them; the first is the default. */
export const CARD_STYLES: readonly { id: string; label: string }[] = [
  TASK_STYLE,
  { id: "activity", label: "Activity cards" },
];

/**
 * The card style a shared value names.
 *
 * @param {unknown} value - What the shared state holds for the card style.
 * @returns {string} "task" or "activity"; a missing, null or unknown value, the retired "orb" included, is "task".
 */
export const cardStyleOf = (value: unknown): string =>
  CARD_STYLES.find((style) => style.id === value)?.id ?? TASK_STYLE.id;

/**
 * The card style the Workspaces layout's "Agent cards" option (`agent_cards`) names in Settings > Look. A Herdr older
 * than 0.1.21 has no layout options, and one that fails to read them gives the default too.
 *
 * @param {(() => Record<string, unknown> | undefined) | undefined} readOptions - Herdr's `layoutOptions`, when it has one.
 * @returns {string} "task" or "activity".
 */
export function cardStyleFromLayout(readOptions: (() => Record<string, unknown> | undefined) | undefined): string {
  if (typeof readOptions !== "function") return cardStyleOf(undefined);
  try {
    return cardStyleOf(readOptions()?.["agent_cards"]);
  } catch {
    return cardStyleOf(undefined);
  }
}

/**
 * What the card's live line says: the agent's own title, else the tab's detail, else the status word. Text of only
 * spaces counts as missing, so the line is never empty; text equal to `shownTitle` (the card's title line, leading
 * symbols aside) is skipped too, so the card never says the same thing on two lines, and so is text that only names the
 * agent's program.
 *
 * @param {string | null | undefined} agentTitle - The title the agent's terminal carries.
 * @param {string | null | undefined} detail - The tab's detail.
 * @param {string} status - The agent's status.
 * @param {string} [shownTitle] - The card's title line.
 * @param {string | null | undefined} [programName] - The agent's program name.
 * @returns {string} The live line.
 */
export function liveLine(
  agentTitle: string | null | undefined,
  detail: string | null | undefined,
  status: string,
  shownTitle = "",
  programName: string | null | undefined = undefined,
): string {
  const shown = withoutLeadingSymbols(shownTitle);
  const fresh = [present(agentTitle), present(detail)].find(
    (text): text is string =>
      text !== null && (shown === "" || withoutLeadingSymbols(text) !== shown) && !namesProgram(text, programName),
  );
  return fresh ?? statusLook(status).label;
}

/**
 * The card footer's parts.
 *
 * @param {string} address - The agent's terminal address.
 * @param {string | null | undefined} branch - The git branch.
 * @returns {{ machine: { icon: string, name: string }, branch: string | null }} The machine with its icon (`monitor` and "default" for this computer, `server` and its name for another) and the git branch, null when there is none.
 */
export function cardFooter(
  address: string,
  branch: string | null | undefined,
): { machine: { icon: string; name: string }; branch: string | null } {
  const machine = machineOf(address);
  return {
    machine: machine === null ? { icon: "monitor", name: "default" } : { icon: "server", name: machine },
    branch: present(branch),
  };
}

/**
 * Whether a terminal under an agent is an agent itself: its program reports what it is (`report.app`, from the
 * terminal's status report). Such a terminal gets a card like its parent's; any other one keeps the slim row.
 *
 * @param {{ report?: { app?: string } }} terminal - The terminal from Herdr's list.
 * @returns {boolean} True when the terminal's program reported itself.
 */
export function isAgentTerminal(terminal: { report?: { app?: string } }): boolean {
  return Boolean(terminal.report?.app);
}

/**
 * What a click on an agent card reaches: the agent's pane when it has one, else its terminal, which a peek shows. Only
 * a card that reaches a pane offers the hover actions (Chat, Terminal, Pin), which all act on that pane.
 *
 * @param {{ address: string, pane: string | null }} agent - The agent the card shows.
 * @returns {{ kind: "pane", pane: string } | { kind: "peek", terminal: string }} The pane to focus, or the terminal to peek.
 */
export function cardTarget(agent: {
  address: string;
  pane: string | null;
}): { kind: "pane"; pane: string } | { kind: "peek"; terminal: string } {
  return agent.pane === null ? { kind: "peek", terminal: agent.address } : { kind: "pane", pane: agent.pane };
}

/**
 * A terminal started with `hc run` under an agent, read as an agent card of the parent's space and tab. It is a
 * terminal of its own, so its card bears its own name; it has no pane, so `pane` is null.
 *
 * @param {{ address: string, name?: string, template?: string, title?: string, program?: { name?: string }, report?: { app?: string } }} kid - The terminal from Herdr's list.
 * @param {{ space: string, tab: string }} parent - The agent it runs under.
 * @param {string} status - The kid's status as the sidebar shows it.
 * @param {string | undefined} focusedAddress - The terminal focused now.
 * @returns {Agent} The fields an agent card reads.
 */
export function kidAsAgent(
  kid: {
    address: string;
    name?: string;
    template?: string;
    title?: string;
    program?: { name?: string };
    report?: { app?: string };
  },
  parent: { space: string; tab: string },
  status: string,
  focusedAddress: string | undefined,
): Agent {
  return {
    address: kid.address,
    pane: null,
    space: parent.space,
    space_name: kid.name || kid.template || kid.program?.name || kid.address,
    tab: parent.tab,
    status,
    app: kid.report?.app ?? null,
    program: kid.program,
    title: kid.title ?? "",
    seq: 0,
    focused: kid.address === focusedAddress,
  };
}

/**
 * Where a space runs: this computer, a core run on it by `sh -c`, or another machine.
 *
 * @param {string | null | undefined} name - The machine's name, none for this computer.
 * @param {MachineRow[] | undefined} machines - The parsed `hc machine ls` list.
 * @returns {{ label: string, icon: "monitor" | "server", here: boolean }} The name to show, the icon beside it, and
 *   whether it is this computer itself (not a core on it).
 */
function spaceMachine(
  name: string | null | undefined,
  machines: readonly MachineRow[] | undefined,
): { label: string; icon: "monitor" | "server"; here: boolean } {
  if (!name) return { label: "This computer", icon: "monitor", here: true };
  return { label: name, icon: runsOnThisComputer(machines, name) ? "monitor" : "server", here: false };
}

/**
 * The words of a space's card in the Spaces list besides its name and status: its badge letters, its machine, and the
 * second line's folder, branch and commit counts.
 *
 * @param {{ name: string, machine?: string | null }} space - The space as `spaces()` lists it.
 * @param {{ git?: { branch: string | null, ahead: number, behind: number } | null, machines?: MachineRow[], folder?: string }} [where] -
 *   The git the list read for the space's place (null: not a repo, undefined: not read yet), the parsed `hc machine ls`
 *   list, and the space's place (its first terminal's folder, else where it was made).
 * @returns {{ badge: string, machine: { label: string, icon: "monitor" | "server", here: boolean }, folder: string | undefined, branch: string | undefined, ahead: number, behind: number, place: string }}
 *   The badge letters (the agent cards' `monogram`); the machine; the folder's base name, undefined with no folder or at
 *   the root; the branch, "detached" on a detached head, undefined outside a repo; the commits ahead of and behind its
 *   upstream, 0 outside a repo; and the folder and branch joined with " · " in one text, so a long pair cuts the branch first.
 */
export function spaceCardFooter(
  space: { name: string; machine?: string | null },
  {
    git,
    machines,
    folder,
  }: {
    git?: { branch: string | null; ahead: number; behind: number } | null;
    machines?: readonly MachineRow[];
    folder?: string;
  } = {},
): {
  badge: string;
  machine: { label: string; icon: "monitor" | "server"; here: boolean };
  folder: string | undefined;
  branch: string | undefined;
  ahead: number;
  behind: number;
  place: string;
} {
  const name = (folder ?? "").replace(/\/+$/, "").split("/").pop() || undefined;
  // `git status --porcelain=v2` writes "(detached)" for the head's branch.
  const branch = git ? (!git.branch || git.branch === "(detached)" ? "detached" : git.branch) : undefined;
  return {
    badge: monogram(space.name),
    machine: spaceMachine(space.machine, machines),
    folder: name,
    branch,
    ahead: git?.ahead ?? 0,
    behind: git?.behind ?? 0,
    place: [name, branch].filter(Boolean).join(" · "),
  };
}
