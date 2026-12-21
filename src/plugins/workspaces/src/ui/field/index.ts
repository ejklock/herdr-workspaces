// The text field port, as the programs that have a field read it. The kit side is `view/handles.ts`, which a role or a program
// imports for its value `makeFieldHandles`; only its types come through here.
export { fieldSource, type FieldMessages, type FieldSource } from "./source.ts";
export type { FieldEvents, TextField } from "./field.ts";
export type { FieldHandles } from "./view/handles.ts";
