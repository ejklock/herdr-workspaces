// What the workspace dialog and the group dialog share: the name entry, the store change a dialog asks for and the
// subscriptions of the name field, as the two dialogs read them. What they draw alike is in `view/index.ts`.
export { nameEntrySubscriptions, type DialogReads } from "./program.ts";
export {
  followNameEntry,
  isNameEntryMsg,
  startingEntry,
  type FocusNameCommand,
  type NameEntry,
  type NameEntryCommand,
  type NameEntryMsg,
  type NameSubmittedMsg,
} from "./name-entry.ts";
export {
  applyDialogChange,
  type Applied,
  type ChangeStoreCommand,
  type StoreChange,
  type StoreRefusedMsg,
  type StoreWorld,
  type StoreWrittenMsg,
} from "./store-change.ts";
