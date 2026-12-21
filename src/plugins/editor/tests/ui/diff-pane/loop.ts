// The loop's testing entry as these tests use it. The entry's sources import the kit, whose types are a very large file that also
// redeclares Node's `process`, so the tests' typecheck does not follow the import: the specifier is a variable and the few
// shapes the tests use are declared here.
const TESTING = "@herdr-ade/view-program/testing";

/** One element the stand-in kit recorded: its tag, the arguments it was built with, the calls made on it and its children. */
export type ElementNode = {
  readonly tag: string;
  readonly args?: readonly unknown[];
  readonly calls: readonly { readonly name: string; readonly args: readonly unknown[] }[];
  readonly children: readonly (ElementNode | string)[];
};

/** A view mounted on the scripted host, as far as the tests drive it. */
export type Host = {
  readonly drawn: ElementNode | string | null;
  readonly renders: number;
  readonly warnings: readonly string[];
  /** The focus handles the view asked its context for, each with how many times it was given the keyboard. */
  readonly focusHandles: readonly { readonly focusCalls: number }[];
  /** The tasks the host started that have neither finished nor been cancelled. */
  readonly activeTasks: number;
  settle(): void;
  advance(ms: number): void;
  idle(): Promise<void>;
  invalidate(): void;
  close(): void;
};

/** The type of a mounted view, under the name the loop's own entry gives it. */
export type ScriptedHost = Host;

/** The scrolls a view asked of one scroll handle the stand-in made, in order. */
export type RecordedScrollHandle = { readonly scrolls: readonly { readonly index: number; readonly align: string }[] };

type Update<Model, Msg, Command> = (model: Model, msg: Msg) => readonly [Model, readonly Command[]];

type Testing = {
  ScriptedHost: new (mounted: new () => unknown, props: unknown, options: object, warnings: readonly string[]) => Host;
  mountOnScriptedHost: (program: any, options: { adapters: any; commandFailed: any }) => Host;
  driveUpdate: <Model, Msg, Command>(
    update: Update<Model, Msg, Command>,
    model: Model,
    msgs: readonly Msg[],
  ) => { model: Model; models: readonly Model[]; commands: readonly Command[] };
  elementTree: (drawn: unknown) => ElementNode | string;
  findNode: (tree: ElementNode | string, accepts: (node: ElementNode) => boolean) => ElementNode | undefined;
  scrollHandles: () => readonly RecordedScrollHandle[];
  forgetScrollHandles: () => void;
};

export const {
  ScriptedHost,
  mountOnScriptedHost,
  driveUpdate,
  elementTree,
  findNode,
  scrollHandles,
  forgetScrollHandles,
} = (await import(TESTING)) as Testing;
