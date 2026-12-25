// A host a test scripts: a virtual clock with the host's timers, tasks that can be cancelled, a notify that invalidates the
// view (or, when told, draws nothing), and the call phases the real host reports. It runs a mod's mounted view with no Herdr.
//
// In a render it refuses what Herdr refuses there (`cx.notify`, `cx.new`, `cx.focus_handle`, `entity.set_props`, and the stand-in's
// `InputState.new`) and accepts what Herdr accepts (`cx.timer.after`, `cx.sleep`, `cx.spawn`); the first part of a task spawned in
// a render runs in the render, so it is refused the same. `cx.sleep(ms)` resolves once the virtual clock has moved `ms`.
//
// As in Herdr, the context `init` gets speaks for whichever view is running when it is used, and the one a task or a timer
// hands its body for the view that made it; `fromAnotherView` runs code in the call of another view of the mod.
import type { AsyncContext, Entity, FocusHandle, Task } from "gpui-kit";
import { mount } from "#view-program/mount.ts";
import type { CmdBase, MountOptions, Program, RenderGuard } from "#view-program/program.ts";
import { drawing } from "#view-program/testing/base-standin.ts";
import { elementTree } from "#view-program/testing/element-tree.ts";
import type { ElementNode } from "#view-program/testing/element-tree.ts";
import { inHostCall, madeByHost, View } from "#view-program/testing/kit-standin.ts";

/** A focus target the scripted host made, recording how often the keyboard was moved onto it. */
export type RecordedFocusHandle = FocusHandle & {
  /** How many times the handle was given the keyboard. */
  focusCalls: number;
};

/** How the scripted host orders what the real host leaves unordered. */
export type ScriptedHostOptions = {
  /** Run the due timers before the draw instead of after it, as a host may. */
  readonly timersFirst?: boolean;
};

type Phase = "render" | "event" | "task" | "none";

type Timer = {
  due: number;
  readonly every: number | null;
  readonly handler: (cx: AsyncContext) => void;
  cancelled: boolean;
  fired: boolean;
  /** The view whose call armed it, which owns it: closed, the timer never fires. */
  readonly owner: Runner;
};

/** The view a call belongs to: the one mounted, or another view of the mod. */
type Runner = "own" | "other";

/** The most frames one `settle` runs; a loop that never quiets is a test failure, not a hang. */
const SETTLE_LIMIT = 1000;

/** How many promise turns `idle` lets pass between two settles; an adapter's answer needs a few. */
const IDLE_TURNS = 20;

/** One view mounted on a scripted host. */
export class ScriptedHost {
  /** What the last render drew: text, or the element tree the stand-in kit recorded; `null` before the first render. */
  drawn: ElementNode | string | null = null;
  /** How many times the view was drawn. */
  renders = 0;
  /** How many times `notify` was called, whether or not it was answered with a draw. */
  notifies = 0;
  /** The warnings the loop logged, in order; the array fills as the loop warns. */
  readonly warnings: readonly string[];
  /** The focus handles the view asked its context for, in order; the array fills as the view asks. */
  get focusHandles(): readonly RecordedFocusHandle[] {
    return this.madeHandles;
  }

  private now = 0;
  private phase: Phase = "none";
  private invalidated = false;
  private dropped = 0;
  private refusal: string | undefined;
  private readonly failedTasks: unknown[] = [];
  private readonly timers: Timer[] = [];
  private readonly madeHandles: RecordedFocusHandle[] = [];
  private readonly tasks: { cancelled: boolean; done: boolean }[] = [];
  private readonly timersFirst: boolean;
  private running: Runner = "own";
  private otherClosed = false;
  private readonly cx: AsyncContext;
  private readonly boundTo: Readonly<Record<Runner, AsyncContext>>;
  private readonly view: { render: (cx: AsyncContext) => unknown; close: (cx: AsyncContext) => void | Promise<void> };

  constructor(
    mounted: new () => {
      init(props: unknown, cx: AsyncContext): void;
      render(cx: AsyncContext): unknown;
      close(cx: AsyncContext): void | Promise<void>;
    },
    props: unknown,
    options: ScriptedHostOptions,
    warnings: readonly string[],
  ) {
    this.warnings = warnings;
    this.timersFirst = options.timersFirst ?? false;
    this.cx = this.makeContext(() => this.running);
    this.boundTo = { own: this.makeContext(() => "own"), other: this.makeContext(() => "other") };
    const view = madeByHost(() => new mounted());
    this.view = view;
    this.within("event", () => view.init(props, this.cx));
    // The host draws a view once after it starts, with no notify.
    this.invalidated = true;
  }

  /** The timers that have not fired (or, for a repeating one, not been cancelled). */
  get activeTimers(): number {
    return this.timers.filter((timer) => !timer.cancelled && !timer.fired).length;
  }

  /**
   * Hands over what the tasks that rejected threw, in order, and forgets it: a test that expects a rejection takes it, and
   * `idle` no longer fails for it.
   *
   * @returns {readonly unknown[]} The errors the tasks rejected with since the last call.
   */
  takeTaskErrors(): readonly unknown[] {
    return this.failedTasks.splice(0);
  }

  /** The tasks that have neither finished nor been cancelled. */
  get activeTasks(): number {
    return this.tasks.filter((task) => !task.cancelled && !task.done).length;
  }

  /** Makes the next `count` notifies draw nothing, as the real host does now and then. */
  dropNotifies(count: number): void {
    this.dropped = count;
  }

  /**
   * Makes every notify throw from now on, as a host that takes no redraw of the view.
   *
   * @param {string | undefined} why - The message it throws; undefined takes them again.
   */
  refuseNotifies(why: string | undefined): void {
    this.refusal = why;
  }

  /** Invalidates the view as a change of a shared value does, with no notify from the view. */
  invalidate(): void {
    this.invalidated = true;
  }

  /**
   * Runs code in a task of another view of the mod, as when a wait the two share resolves on the other's timer.
   *
   * @param {() => void} body - What runs there.
   */
  fromAnotherView(body: () => void): void {
    this.as("other", () => this.within("task", body));
  }

  /** Closes that other view: a timer armed in its calls never fires. */
  closeOtherView(): void {
    this.otherClosed = true;
  }

  /** Draws the view once, now, in the host's render phase. */
  render(): void {
    this.invalidated = false;
    const result = this.within("render", () => this.view.render(this.cx));
    this.renders += 1;
    this.drawn = elementTree(result);
  }

  /** Runs the timers that are due now, once each; a timer a handler arms for now waits for the next call. */
  runDueTimers(): boolean {
    const due = this.timers.filter((timer) => !timer.cancelled && !timer.fired && timer.due <= this.now);
    due.sort((a, b) => a.due - b.due);
    for (const timer of due) {
      if (timer.cancelled) continue;
      if (timer.every === null) timer.fired = true;
      else timer.due = this.now + timer.every;
      if (timer.owner === "other" && this.otherClosed) continue;
      this.as(timer.owner, () => this.within("task", () => timer.handler(this.boundTo[timer.owner])));
    }
    return due.length > 0;
  }

  /** Lets the host work until nothing is invalidated and no timer is due at the current time. */
  settle(): void {
    for (let frame = 0; frame < SETTLE_LIMIT; frame += 1) {
      if (!this.frame()) return;
    }
    throw new Error(`the host was still busy after ${SETTLE_LIMIT} frames`);
  }

  /** Moves the clock forward, settling at every instant a timer falls due. */
  advance(ms: number): void {
    const target = this.now + ms;
    for (;;) {
      const next = this.earliestDue();
      if (next === null || next > target) break;
      this.now = Math.max(this.now, next);
      this.settle();
    }
    this.now = target;
    this.settle();
  }

  /**
   * Lets answers of commands that are still running arrive, drawing what they change. A real host reports a task that
   * rejected and a test would see it only here, so once the turns are over this fails with the first task error the test has not
   * taken with `takeTaskErrors`.
   *
   * @throws {unknown} What the first untaken rejected task threw.
   */
  async idle(): Promise<void> {
    for (let turn = 0; turn < IDLE_TURNS; turn += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each turn must finish before the host settles
      await Promise.resolve();
      this.settle();
    }
    if (this.failedTasks.length > 0) throw this.failedTasks[0];
  }

  /** Closes the view, as the host does when a copy ends. */
  close(): void {
    this.within("event", () => {
      void this.view.close(this.cx);
    });
  }

  private frame(): boolean {
    let worked = false;
    if (!this.timersFirst) worked = this.drawIfInvalidated();
    if (this.runDueTimers()) worked = true;
    if (this.timersFirst && this.drawIfInvalidated()) worked = true;
    return worked;
  }

  private drawIfInvalidated(): boolean {
    if (!this.invalidated) return false;
    this.render();
    return true;
  }

  private earliestDue(): number | null {
    const dues = this.timers.filter((timer) => !timer.cancelled && !timer.fired).map((timer) => timer.due);
    return dues.length === 0 ? null : Math.min(...dues);
  }

  /** Runs `body` in a call of the view given. */
  private as(runner: Runner, body: () => void): void {
    const before = this.running;
    this.running = runner;
    try {
      body();
    } finally {
      this.running = before;
    }
  }

  /** Runs `body` with the call phase `cx.phase()` reports set to `phase`, and puts the earlier phase back. */
  private within<Result>(phase: Phase, body: () => Result): Result {
    const before = this.phase;
    this.phase = phase;
    drawing(phase === "render");
    try {
      return inHostCall(this.cx, body);
    } finally {
      this.phase = before;
      drawing(before === "render");
    }
  }

  /** Throws for a host call that the real host refuses while it draws. */
  private refuseInRender(call: string): void {
    if (this.phase === "render") throw new Error(`${call} is refused during render`);
  }

  private notify(runner: Runner): void {
    this.refuseInRender("cx.notify()");
    this.notifies += 1;
    if (runner === "other") return;
    if (this.refusal !== undefined) throw new Error(this.refusal);
    if (this.dropped > 0) this.dropped -= 1;
    else this.invalidated = true;
  }

  private arm(ms: number, every: number | null, handler: (cx: AsyncContext) => void): Task {
    const timer: Timer = { due: this.now + ms, every, handler, cancelled: false, fired: false, owner: this.running };
    this.timers.push(timer);
    return {
      cancel: () => {
        timer.cancelled = true;
      },
      is_done: () => timer.cancelled || timer.fired,
    };
  }

  /** A wait that resolves once the host's clock has moved `ms` on, as `cx.sleep` does. */
  private sleep(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      this.arm(ms, null, () => resolve());
    });
  }

  /** A child view with no content: the host only checks the phase, so `set_props` takes the props and does nothing else. */
  private makeEntity(): Entity {
    return {
      set_props: () => this.refuseInRender("entity.set_props()"),
      release: () => true,
    };
  }

  /**
   * Starts a task. As in the real host, the first part of its body (up to the first `await`) runs at once, and inside the
   * draw when the spawn was made in one, so a host call refused in a render is refused there too. A throw in that part comes
   * out of `spawn` only for a body that is not `async`; an `async` body (every real one) turns it into a rejection, which
   * `render` does not see. What a body rejects with is kept until `takeTaskErrors` hands it over, and `idle` fails with it
   * meanwhile.
   */
  private spawn(body: (cx: AsyncContext) => unknown): Task {
    const task = { cancelled: false, done: false };
    this.tasks.push(task);
    const finish = () => {
      task.done = true;
    };
    const fail = (error: unknown) => {
      this.failedTasks.push(error);
      finish();
    };
    let result: unknown;
    try {
      result = this.within(this.phase === "render" ? "render" : "task", () => body(this.boundTo[this.running]));
    } catch (error) {
      finish();
      throw error;
    }
    if (result instanceof Promise) result.then(finish, fail);
    else finish();
    return {
      cancel: () => {
        task.cancelled = true;
      },
      is_done: () => task.cancelled || task.done,
    };
  }

  /** A focus target with no element: the host refuses it while a view draws, and the handle records each focus it is given. */
  private makeFocusHandle(): RecordedFocusHandle {
    this.refuseInRender("cx.focus_handle()");
    const handle: RecordedFocusHandle = {
      focusCalls: 0,
      focus: () => {
        handle.focusCalls += 1;
      },
      is_focused: () => handle.focusCalls > 0,
      release: () => true,
    };
    this.madeHandles.push(handle);
    return handle;
  }

  /**
   * A context: what the loop and a view's handles use, so a call outside that fails loudly.
   *
   * @param {() => Runner} view - The view its `notify` redraws, asked at each call.
   */
  private makeContext(view: () => Runner): AsyncContext {
    const parts = {
      notify: () => this.notify(view()),
      phase: () => this.phase,
      new: () => {
        this.refuseInRender("cx.new()");
        return this.makeEntity();
      },
      timer: {
        after: (ms: number, handler: (cx: AsyncContext) => void) => this.arm(ms, null, handler),
        every: (ms: number, handler: (cx: AsyncContext) => void) => this.arm(ms, ms, handler),
      },
      spawn: (body: (cx: AsyncContext) => unknown) => this.spawn(body),
      focus_handle: () => this.makeFocusHandle(),
      sleep: (ms?: number) => this.sleep(ms ?? 0),
    };
    return parts as unknown as AsyncContext;
  }
}

/**
 * Mounts a program on a scripted host, with the render guard set to throw, and runs its `init`.
 *
 * @param {Program<Model, Msg, Command, Handles>} program - The program to run.
 * @param {MountOptions<Command, Msg>} options - The mod's adapters and failure message; `renderGuard` defaults to `throw`.
 * @param {ScriptedHostOptions} host - How the scripted host orders its draws and timers.
 * @param {unknown} props - What the host gives the view when it starts.
 * @returns {ScriptedHost} The host, started and not yet drawn.
 */
export function mountOnScriptedHost<Model, Msg, Command extends CmdBase, Handles>(
  program: Program<Model, Msg, Command, Handles>,
  options: Omit<MountOptions<Command, Msg>, "warn" | "renderGuard"> & { readonly renderGuard?: RenderGuard },
  host: ScriptedHostOptions = {},
  props?: unknown,
): ScriptedHost {
  const warnings: string[] = [];
  const Mounted = mount(View, program, {
    renderGuard: "throw",
    ...options,
    warn: (message) => warnings.push(message),
  });
  return new ScriptedHost(Mounted, props, host, warnings);
}
