// A host context with real timers for what runs the chat view outside the scripted host, which has no key bindings or
// sleep, and whose focus handles move the bench's keyboard (`bench-events.ts`). A draw is never asked for by it: the caller draws by itself, and `notifies` counts the asks.

import { keyboard, takeKeyboard } from "./bench-events.ts";

type Handle = { cancel(): void; is_done(): boolean };
type Tick = (cx: unknown) => void;

/** What the chat view is given as its context, and how many times it asked for a draw. */
export type BenchContext = {
  notifies: number;
  notify(): void;
  phase(): string;
  timer: { after(ms: number, handler: Tick): Handle; every(ms: number, handler: Tick): Handle };
  spawn(body: (cx: unknown) => unknown): Handle;
  sleep(ms: number): Promise<void>;
  focus_handle(): { release(): boolean; focus(): void; is_focused(): boolean };
  /** Every focus handle the context made, in order, with how many times each was released. */
  readonly focusHandles: { releases: number }[];
  bind_keys(): void;
  "new"(): { set_props(): void; release(): boolean };
};

/**
 * @returns {BenchContext} A context whose timers are the process's own; the ones still armed are cancelled with `cancelAll`.
 */
export function makeContext(): BenchContext & { cancelAll(): void } {
  const handles = new Set<Handle>();
  const keep = (handle: Handle): Handle => {
    handles.add(handle);
    return handle;
  };
  const cx: BenchContext & { cancelAll(): void } = {
    notifies: 0,
    notify: () => {
      cx.notifies += 1;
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
    bind_keys: () => undefined,
    new: () => ({ set_props: () => undefined, release: () => true }),
    cancelAll: () => {
      for (const handle of handles) handle.cancel();
      handles.clear();
    },
  };
  return cx;
}
