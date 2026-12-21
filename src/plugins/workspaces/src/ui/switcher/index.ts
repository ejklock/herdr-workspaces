// The workspace popup, and what the header chip and the popup share, as the sidebar's other files read them.
export { followSubscriptions, switcherProgram, type StoreSource, type SwitcherReads } from "./program.ts";
export type { SwitcherCommand, SwitcherModel, SwitcherMsg } from "./model.ts";
export { ACTIVE_KEY, OPEN_REQUEST_KEY, STORE_CACHE_KEY } from "./keys.ts";
export {
  ROW_HEIGHT,
  UNREAD_THEME,
  iconPath,
  switcherHeight,
  workspaceColor,
  workspaceDialogSpec,
  type Theme,
} from "./workspace-look.ts";
export {
  followStore,
  isStoreFollowMsg,
  NOT_FOLLOWING,
  type FollowReads,
  type Homes,
  type StoreFollow,
  type StoreFollowMsg,
} from "./store-follow.ts";
export type {
  CloseOverlayCommand,
  HostCommand,
  OpenOverlayCommand,
  OverlayRequest,
  RunCommand,
  SetSharedCommand,
} from "./host-commands.ts";
