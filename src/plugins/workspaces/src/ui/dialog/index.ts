// The workspace dialog, and what it shares with the group dialog, as the sidebar's other files read them.
export { dialogProgram, nameEntrySubscriptions, type DialogProgram, type DialogReads } from "./program.ts";
export type {
  CoreChoice,
  Cores,
  DialogCommand,
  DialogModel,
  DialogMsg,
  ListCoresCommand,
  ReleaseActiveCommand,
} from "./model.ts";
export {
  followNameEntry,
  isNameEntryMsg,
  startingEntry,
  type FocusNameCommand,
  type NameEntry,
  type NameEntryCommand,
  type NameEntryMsg,
  type SubmitsReadMsg,
} from "./name-entry.ts";
export {
  applyStoreChange,
  type Applied,
  type ChangeStoreCommand,
  type StoreChange,
  type StoreRefusedMsg,
  type StoreWorld,
  type StoreWrittenMsg,
} from "./store-change.ts";
export { makeNameField, type FieldEvents, type NameField } from "./view/name-field.ts";
