export {
  ENTER,
  ENTER_DELAY_MS,
  ENTER_RISE,
  FOLD,
  HIGHLIGHT,
  SPINNER_PERIOD_MS,
  STATUS_PULSE,
  SWEEP_WIDTH,
  WORKING_DOT_BRIGHTENS,
  WORKING_DOT_DIMS,
  sweepLoop,
  type Easing,
  type LoopPolicy,
  type TransitionPolicy,
} from "./motion.ts";
export { DIAGRAM_COLOR_NAMES, GREY, Palette, diagramColors, themeHex, themeHexColors, type Color } from "./palette.ts";
export { diffTints, type ChangeTint, type DiffTints } from "./diff-tints.ts";
export {
  CHANGE_RULER_THEME_KEYS,
  COMMIT_FILE_STATUS_THEME_KEYS,
  FILE_MARK_THEME_KEYS,
  PROMPT_LINE_THEME_KEYS,
  SHELL_BLACK,
  SHELL_DIM_BASE,
  SHELL_DRAFT_THEME_KEY,
  SHELL_TEXT,
  SHELL_TOKEN_THEME_KEYS,
  SUB_AGENT_STATE_THEME_KEYS,
  SYNTAX_THEME_KEYS,
  TOOL_RAN_THEME_KEY,
  UNKNOWN_CHANGE_THEME_KEY,
  syntaxColors,
  syntaxHexColors,
  type SyntaxName,
} from "./theme-roles.ts";
export { TYPE_SCALE } from "./type-scale.ts";
export {
  BLOCKED_MARK,
  COMPACT_BLOCKED_MARK,
  STATUS_DOT,
  STATUS_LOOKS,
  STATUS_PILL_TINT,
  WORKING_DOTS,
  statusLook,
  withAlpha,
  type StatusLook,
} from "./status.ts";
export {
  DEFAULT_SIDEBAR_WIDTH,
  DEFAULT_WORKSPACE_COLOR,
  TASK_CARD,
  WORKSPACE_COLORS,
  badgeFill,
  titleCharactersPerLine,
} from "./sidebar-card.ts";
