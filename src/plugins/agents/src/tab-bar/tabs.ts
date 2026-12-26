// What the tab bar says of each tab: the name, the icon and the status of what leads it, an agent shown as a chat included.
// Pure: it imports nothing of Herdr or the kit.
import type { Status } from "#chat-view/state.ts";
import { statusInFront, type ChatTerminal } from "#chat/chat-terminals.ts";
import type { ProgramIcon } from "#ui/program-icon.ts";

/** A tab as Herdr lists it, as far as the bar reads it. */
export type TabRow = {
  readonly id: string;
  readonly name: string;
  readonly named: boolean;
  readonly active: boolean;
  readonly zoomed: boolean;
  readonly status: Status | null;
};

/** A pane as Herdr lists it, as far as the bar reads it. */
export type TabPane = {
  readonly pane: string;
  readonly tab: string;
  readonly terminal: string | null;
  readonly title: string;
  readonly zoomed: boolean;
  readonly program?: {
    readonly key: string;
    readonly name: string;
    readonly agent: boolean;
    readonly icon: string | null;
    readonly tint: boolean;
  } | null;
};

/** A tab as the bar draws it. */
export type ShownTab = {
  readonly id: string;
  readonly label: string;
  readonly icon: ProgramIcon | undefined;
  /** Whether an agent in the tab works, waits for the person or is done; undefined for none of them. */
  readonly mark: "working" | "blocked" | "done" | undefined;
  readonly active: boolean;
};

/** What leads a tab: the first pane that runs an agent, else its first pane. */
type Lead = {
  readonly terminal: string | null;
  readonly title: string;
  readonly program: { key: string; name: string; agent: boolean; icon: ProgramIcon | undefined } | undefined;
};

/** The marks, the one that asks most of the person first, as Herdr orders them. */
const MARKS = ["blocked", "done", "working"] as const;

function leadOf(pane: TabPane, chat: ChatTerminal | undefined): Lead {
  if (chat !== undefined) return { terminal: chat.address, title: chat.title, program: chat.program };
  const { terminal, title, program } = pane;
  if (!program) return { terminal, title, program: undefined };
  const { key, name, agent, icon, tint } = program;
  return { terminal, title, program: { key, name, agent, icon: icon ? { path: icon, tint } : undefined } };
}

/** Drops the status glyph an agent puts before its title, and keeps a leading bracket or quote. */
const clean = (title: string): string =>
  title
    .replace(/^[^\p{L}\p{N}\p{Ps}\p{Pi}]+/u, "")
    .replace(/^\[ [!.] \] /, "")
    .trim();

/** Whether a title is a path; `clean` would take its leading ~ or / away, so only the status glyph goes first. */
const isPath = (title: string): boolean => /^[~/]|^[A-Za-z]:\\/.test(title.replace(/^[^\p{L}\p{N}~/]+/u, ""));

/** The live title of an agent, when it tells more than the names the tab has without it: the program's or the terminal's. */
function liveTitleOf({ terminal, title, program }: Lead): string | undefined {
  if (!program?.agent) return undefined;
  const live = clean(title);
  const names = ["", terminal, program.name];
  const same = names.includes(live) || live.toLowerCase() === program.key;
  return same || isPath(title) || live.includes("@") ? undefined : live;
}

/**
 * A tab's name: the one a person gave it, else its agent's live title when the title tells more than the program's name does,
 * else the program's name.
 */
function labelOf(tab: TabRow, lead: Lead | undefined): string {
  const program = lead?.program?.name;
  if (tab.named && tab.name !== program) return tab.name;
  return (lead && liveTitleOf(lead)) ?? program ?? "Terminal";
}

/**
 * The tabs of a space as the bar draws them. O(tabs + panes).
 *
 * @param {readonly TabRow[]} tabs - The tabs of the space, in order.
 * @param {readonly TabPane[]} panes - The panes Herdr lists, of any tab.
 * @param {ReadonlyMap<string, ChatTerminal>} chats - The terminal behind each chat pane.
 * @param {boolean} inFront - Whether the window is the active one, so that the person looks at the active tab.
 * @returns {ShownTab[]} The tabs, in order.
 */
export function shownTabs(
  tabs: readonly TabRow[],
  panes: readonly TabPane[],
  chats: ReadonlyMap<string, ChatTerminal>,
  inFront: boolean,
): ShownTab[] {
  const leads = new Map<string, Lead>();
  const front = inFront ? tabs.find((tab) => tab.active) : undefined;
  // A zoomed pane covers the others of its tab.
  const looksAt = (pane: TabPane): boolean => pane.tab === front?.id && (!front.zoomed || pane.zoomed);
  const statuses = new Map<string, (Status | null | undefined)[]>(tabs.map((tab) => [tab.id, [tab.status]]));
  for (const pane of panes) {
    const chat = chats.get(pane.pane);
    if (chat !== undefined) statuses.get(pane.tab)?.push(statusInFront(chat.status, looksAt(pane)));
    const lead = leadOf(pane, chat);
    const held = leads.get(pane.tab);
    if (held === undefined || (!held.program?.agent && lead.program?.agent)) leads.set(pane.tab, lead);
  }
  return tabs.map((tab) => {
    const lead = leads.get(tab.id);
    const label = labelOf(tab, lead);
    return {
      id: tab.id,
      label: tab.zoomed ? `${label} Z` : label,
      icon: lead?.program?.icon,
      mark: MARKS.find((mark) => statuses.get(tab.id)?.includes(mark)),
      active: tab.active,
    };
  });
}
