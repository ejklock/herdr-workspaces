// The context menu as the role reads it: the program, its messages and commands, and the change it asks of the store file.
export { menuProgram, type MenuReads } from "./program.ts";
export type {
  CheckoutAnswer,
  CloseThenCommand,
  LookAtCheckoutCommand,
  MenuCommand,
  MenuModel,
  MenuMsg,
  NotifyErrorCommand,
  Place,
  SettleStoreCommand,
  UnplaceTerminalCommand,
  WriteStoreCommand,
} from "./model.ts";
export type { MenuTerminal, Shortcut } from "./items.ts";
export { shortcutLabel } from "./shortcut-label.ts";
export { applyMenuChange, type StoreChange } from "./store-change.ts";
