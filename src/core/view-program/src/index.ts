export { mount, mountEachCopy, type MountedView, type Started } from "#view-program/mount.ts";
export { programDelegate, startProgram, type Delegate, type ProgramCopy } from "#view-program/program-copy.ts";
export { ownContext } from "#view-program/own-context.ts";
export { reading } from "#view-program/reading.ts";
export { RENOTIFY_MS } from "#view-program/loop.ts";
export type {
  Adapters,
  CmdBase,
  CmdResult,
  Drawn,
  MountOptions,
  NoHandles,
  Program,
  ReadingSub,
  RenderGuard,
  Sample,
  SourceHost,
  SourceSub,
  Sub,
  TickSub,
  ViewBase,
  ViewCtx,
} from "#view-program/program.ts";
