// The measures and icon folders only the agents list draws with, in pixels. What the other lists share (the card's padding, the
// status marks, the text sizes, the motion) comes from the look.

/** The folder of the sidebar's own icons, and the folder of the chrome's icons that the list also draws. */
const OWN_ICONS = "mods/workspaces";
const CHROME_ICONS = "mods/workspace-chrome";

export const ownIcon = (name: string): string => `${OWN_ICONS}/${name}.svg`;
export const chromeIcon = (name: string): string => `${CHROME_ICONS}/${name}.svg`;

/** The stroke of a border and the height of a rule, in pixels. */
export const HAIRLINE = 1;

/** The corner radius of the task card. */
export const TASK_CARD_RADIUS = 8;

/** How far each level of sub-agents is indented under its parent's card. */
export const KID_INDENT = 14;

/** The slim row of a sub-agent that is not an agent itself. */
export const SUB_ROW = {
  height: 26,
  padLeft: 39,
  padRight: 8,
  radius: 8,
  iconSize: 14,
  iconGap: 8,
  lineWidth: 9,
  lineHeight: 17,
  lineGap: 4,
  lineRaise: -4,
  lineStroke: 1.5,
  lineCorner: 6,
} as const;

/** The strip that marks a sub-agent's card as part of its parent's tree. */
export const KID_STRIP = { width: 2, marginY: 8, marginRight: 4 } as const;

/** The row of an agent in the rail: its number and its status mark. */
export const RAIL_ROW = { height: 26, padX: 8, gap: 4, markWidth: 14 } as const;

/** The small icon buttons on a card, and the hover actions' gap. */
export const ACTION = { pad: 3, radius: 5, iconSize: 13, gap: 1 } as const;

/** The fold chevron on a card with sub-agents. */
export const FOLD_BUTTON = { height: 18, padX: 3, gap: 3, radius: 4, iconSize: 11 } as const;

/** The task card's title: up to two lines, cut before the kit wraps it. */
export const TASK_TITLE = { maxHeight: 36, lineHeight: "18px" } as const;

/** The task card's live line and last line. */
export const TASK_LINE = {
  height: 16,
  gap: 6,
  iconSize: 12,
  tagMaxWidth: 72,
  tagGap: 3,
  tagIcon: 11,
} as const;

/** The badge that carries a space's initials on a card. */
export const BADGE = { size: 14, radius: 4, textColor: "#ffffff" } as const;

/** The activity card: a card in soft relief with a header, a well for the live line, a footer and a bar. */
export const ACTIVITY_CARD = {
  marginY: 3,
  height: 110,
  pad: 10,
  gap: 8,
  radius: 10,
  headerHeight: 20,
  headerGap: 8,
  pillHeight: 18,
  pillPadX: 7,
  pillGap: 5,
  wellHeight: 26,
  wellPadX: 8,
  wellRadius: 6,
  footerHeight: 16,
  footerGap: 8,
  footerLeftGap: 5,
  footerTagGap: 4,
  machineMaxWidth: 72,
  branchMaxWidth: 84,
  footerIcon: 12,
  barHeight: 2,
  logoSize: 16,
} as const;

/** The header of a group, which folds the group. */
export const GROUP_HEADER = { padX: 8, padTop: 8, height: 30, gap: 6, chevron: 11 } as const;

/** The section's frame: its title row, the list's padding and the foot with the collapse control. */
export const PANEL = {
  titleHeight: 41,
  titlePadX: 16,
  titleGap: 7,
  titleButtonGap: 10,
  titlePadTop: 14,
  titlePadBottom: 5,
  listPadX: 8,
  emptyPadX: 12,
  footHeight: 28,
  footPadX: 12,
  sortIcon: 14,
} as const;

/** The terminals of the project in focus, under its agents. */
export const TERMINALS = {
  headerHeight: 34,
  rowHeight: 28,
  rowPadX: 8,
  rowGap: 8,
  rowRadius: 6,
  icon: 13,
  shownRows: 4,
  padBottom: 6,
} as const;

/** The popup of the sort and the card style. */
export const MENU = {
  pad: 5,
  headingPadX: 8,
  headingPadTop: 4,
  headingPadBottom: 6,
  ruleMarginX: 8,
  ruleMarginY: 4,
  rowHeight: 31,
  rowPadX: 8,
  rowGap: 9,
  rowRadius: 7,
  iconSize: 14,
} as const;

/** What the list of the project in focus says when the project has no agent. */
export const NO_PROJECT_AGENTS = "No agents in this project.";

/** What the list says while Herdr lists no agent. */
export const EMPTY_TEXT =
  "No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.";
