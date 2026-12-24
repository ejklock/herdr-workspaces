// A host context with real timers for what runs the chat view outside the scripted host, which has no key bindings or
// sleep, and whose focus handles move the bench's keyboard (`bench-events.ts`). A draw is never asked for by it: the caller draws by itself, and `notifies` counts the asks.
// A small view it makes has a context of its own, as Herdr's tasks belong to the view that starts them: its asks for a draw are
// counted apart, and letting go of it ends its timers.

import type { CmdBase, Program } from "@herdr-ade/view-program";
import { madeByHost } from "@herdr-ade/view-program/testing";
import { keyboard, takeKeyboard } from "./bench-events.ts";

type Handle = { cancel(): void; is_done(): boolean };
type Tick = (cx: unknown) => void;

/** The part of a view the context starts and a test draws. */
type SmallView = { init?(props: unknown, cx: unknown): void; render(cx: unknown): unknown };

/** What the chat holds of a small view it made, which a drawn tree shows as the text `toString` gives. */
type SmallEntity = { set_props(): void; release(): boolean; toString(): string };

/** A small view the context made: what the chat holds of it, the view, its own context and how many times it was released. */
export type BenchChild = {
  readonly entity: SmallEntity;
  readonly view: SmallView;
  /** The name its props give it, which says what it draws: "clock-1", "block-1". */
  readonly name: string;
  readonly cx: BenchContext;
  releases: number;
};

/** What the chat view is given as its context, and how many times it asked for a draw. */
export type BenchContext = {
  notifies: number;
  /** Asks for a draw of the view, or of a small view it made, which the small view counts. */
  notify(target?: SmallEntity): void;
  phase(): string;
  timer: { after(ms: number, handler: Tick): Handle; every(ms: number, handler: Tick): Handle };
  spawn(body: (cx: unknown) => unknown): Handle;
  sleep(ms: number): Promise<void>;
  focus_handle(): { release(): boolean; focus(): void; is_focused(): boolean };
  /** Every focus handle the context made, in order, with how many times each was released. */
  readonly focusHandles: { releases: number }[];
  bind_keys(bindings: readonly BoundKey[]): void;
  /** Every small view the context made, in order. */
  readonly children: BenchChild[];
  "new"(Class: new () => SmallView, props?: { readonly name: string }): SmallEntity;
};

/** A key binding a view asked the app for. */
export type BoundKey = { readonly keystroke: string; readonly action: string; readonly context: string };

/**
 * Every key binding asked for since the process started, in order. No reset clears it: a module asks once for as long as
 * it lives, so what it asked is kept that long too.
 */
export const boundKeys: BoundKey[] = [];

/** A message the program's view was given to send. */
export type SentMessage = { readonly type: string; readonly msg?: { readonly type: string } };

/** Who hears each message the drawing of a chat view sends to its program; none until a test sets one. */
export const drawingSends: { heard: ((message: SentMessage) => void) | undefined } = { heard: undefined };

/**
 * The program as given, with a view whose way to send a message is heard by `drawingSends`. Only what goes out through
 * the view is heard, also when a handler it drew sends later; what the loop sends itself, a reading's message included,
 * is not.
 *
 * @param {Program<Model, Msg, Command, Handles>} program - The program to run.
 * @returns {Program<Model, Msg, Command, Handles>} The same program, its view's sends heard.
 */
export function heardSends<Model, Msg extends SentMessage, Command extends CmdBase, Handles>(
  program: Program<Model, Msg, Command, Handles>,
): Program<Model, Msg, Command, Handles> {
  return {
    ...program,
    view: (model, ctx) => {
      const dispatch = (message: Msg): void => {
        drawingSends.heard?.(message);
        ctx.dispatch(message);
      };
      return program.view(model, { ...ctx, dispatch });
    },
  };
}

/**
 * @returns {BenchContext} A context whose timers are the process's own; the ones still armed are cancelled with `cancelAll`.
 */
export function makeContext(): BenchContext & { cancelAll(): void } {
  const handles = new Set<Handle>();
  const stops: (() => void)[] = [];
  const keep = (handle: Handle): Handle => {
    handles.add(handle);
    return handle;
  };
  const cx: BenchContext & { cancelAll(): void } = {
    notifies: 0,
    notify: (target) => {
      const asked = cx.children.find((child) => child.entity === target)?.cx ?? cx;
      asked.notifies += 1;
    },
    phase: () => "task",
    timer: {
      after: (ms, handler) => {
        const id = setTimeout(() => handler(cx), ms);
        return keep({ cancel: () => clearTimeout(id), is_done: () => false });
      },
      every: (ms, handler) => {
        const id = setInterval(() => handler(cx), ms);
        return keep({ cancel: () => clearInterval(id), is_done: () => false });
      },
    },
    spawn: (body) => {
      void Promise.resolve(body(cx)).catch(() => undefined);
      return { cancel: () => undefined, is_done: () => false };
    },
    // Unreferenced, so a wait that nothing cancels does not keep the process running after the tests.
    sleep: (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms).unref()),
    focusHandles: [],
    focus_handle: () => {
      const handle = {
        releases: 0,
        release: () => {
          handle.releases += 1;
          return true;
        },
        focus: () => takeKeyboard(handle),
        is_focused: () => keyboard.holder === handle,
      };
      cx.focusHandles.push(handle);
      return handle;
    },
    bind_keys: (bindings) => void boundKeys.push(...bindings),
    children: [],
    new: (Class, props) => {
      const own = makeContext();
      const name = `[small view ${cx.children.length + 1}]`;
      const entity: SmallEntity = {
        toString: () => name,
        set_props: () => undefined,
        release: () => {
          child.releases += 1;
          own.cancelAll();
          return true;
        },
      };
      const child: BenchChild = {
        entity,
        view: madeByHost(() => new Class()),
        name: props?.name ?? "",
        cx: own,
        releases: 0,
      };
      child.view.init?.(props, own);
      cx.children.push(child);
      stops.push(own.cancelAll);
      return entity;
    },
    cancelAll: () => {
      for (const handle of handles) handle.cancel();
      handles.clear();
      for (const stop of stops.splice(0)) stop();
    },
  };
  return cx;
}
