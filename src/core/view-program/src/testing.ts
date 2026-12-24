// The testing entry: what a test of a view or of the loop needs, with no Herdr.
//
// Importing this file registers a resolve hook that answers `gpui-kit`, `gpui` and `gpui-base` with a recording stand-in for
// the kit. ESM resolves a file's static imports before it runs, so a test that loads a view imports this entry first and then
// loads the view with `await import(...)`.
// oxlint-disable-next-line import/no-unassigned-import -- the import is for its effect: it registers the hook
import "#view-program/testing/register-kit.ts";

export { driveUpdate, type UpdateRun } from "#view-program/testing/update-driver.ts";
export { inHostCall, madeByHost } from "#view-program/testing/kit-standin.ts";
export {
  elementTree,
  findNode,
  redrawingLoops,
  type ElementNode,
  type RecordedCall,
} from "#view-program/testing/element-tree.ts";
export {
  forgetScrollHandles,
  inputStateOf,
  scrollHandles,
  type FieldEvent,
  type InputState,
  type RecordedScroll,
  type RecordedScrollHandle,
  type SelectedRange,
} from "#view-program/testing/base-standin.ts";
export {
  mountOnScriptedHost,
  ScriptedHost,
  type RecordedFocusHandle,
  type ScriptedHostOptions,
} from "#view-program/testing/scripted-host.ts";
