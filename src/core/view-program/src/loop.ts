import type { AsyncContext, Task } from "gpui-kit";
import { ownContext } from "#view-program/own-context.ts";
import type {
  Adapters,
  CmdBase,
  CmdResult,
  Drawn,
  MountOptions,
  NoHandles,
  Program,
  ViewCtx,
} from "#view-program/program.ts";
import { SubscriptionSet } from "#view-program/subscriptions.ts";

/** How long a notify may go unanswered by a render before the loop sends it again, in milliseconds. */
export const RENOTIFY_MS = 100;

/** The longest the watchdog waits between two notifies, in milliseconds. */
const RENOTIFY_MAX_MS = 2000;

/**
 * How many notifies may go unanswered before the loop stops holding commands back: a copy in a hidden tab keeps its timers and
 * does not render until it is shown, so a command that waited for a render would wait for as long as the tab stays hidden.
 */
const NOTIFIES_BEFORE_COMMANDS_RUN = 3;

/**
 * How long the watchdog waits after a notify that has gone unanswered.
 *
 * After the first, second and third notify the wait is `RENOTIFY_MS` each (100, 100, 100), which covers a notify the host
 * dropped; once the commands have been let through, it doubles for each further notify (200, 400, 800, 1600) up to
 * `RENOTIFY_MAX_MS` (2000), since a copy that is not drawing needs no push.
 *
 * @param {number} unanswered - How many notifies have gone out since the last render, at least one.
 * @returns {number} The wait before the next notify, in milliseconds.
 */
function watchdogWait(unanswered: number): number {
  const doublings = Math.max(0, unanswered - NOTIFIES_BEFORE_COMMANDS_RUN);
  return Math.min(RENOTIFY_MS * 2 ** doublings, RENOTIFY_MAX_MS);
}

/** The most passes over the readings one render makes, for a model whose readings keep changing which readings it wants. */
const MAX_READING_PASSES = 8;

/**
 * The adapter that runs one command. The adapters are keyed by command type, so the one at `cmd.type` takes exactly this command.
 */
function adapterFor<Command extends CmdBase, Msg>(
  adapters: Adapters<Command, Msg>,
  cmd: Command,
): (cmd: Command) => CmdResult<Msg> {
  const adapter: unknown = adapters[cmd.type as Command["type"]];
  if (typeof adapter !== "function") throw new Error(`no adapter for the command "${cmd.type}"`);
  return adapter as (cmd: Command) => CmdResult<Msg>;
}

/** The handles of a program that declares none: it has `NoHandles`, and an empty object is that. */
function noHandles<Handles>(): Handles {
  return {} as NoHandles as Handles;
}

/**
 * Runs one program for one mod copy: it queues messages, runs `update` for each, asks for one redraw once the queue is
 * drained, and runs the commands and subscriptions the program wants through the mod's adapters.
 *
 * A command never runs inside a render: it waits for the draw that shows the model that asked for it, then runs from a
 * `cx.timer.after(0, ...)` callback. A notify is not trusted to give one render, so a mark that only a render clears is kept
 * and a watchdog notifies again while it stays set, waiting longer after each notify up to two seconds. After three notifies
 * with no render the commands run anyway: they wait only to stay out of a render, and a hidden copy may never draw. A program
 * that says it is off screen (see `Program.onScreen`) asks for no redraw, and its commands wait for none.
 *
 * Herdr stops a draw that takes too long from outside (between 50 and 60 ms in 0.1.21), which runs no `finally` of it. The
 * next draw or the timers find such a draw and end it (see `renderGoesOn`), so the loop goes on with the next message.
 *
 * A message whose `update` throws is a defect of the program, not a failed command: it surfaces to whoever sent it (for a
 * command's answer, as the failure of that command's task), after the rest of the queue was handled.
 */
export class ViewLoop<Model, Msg, Command extends CmdBase, Handles> {
  private model: Model;
  private readonly program: Program<Model, Msg, Command, Handles>;
  private readonly options: MountOptions<Command, Msg>;
  private readonly host: AsyncContext;
  /** The host's context bound to this view: a message may come in the call of another view, whose redraw it is not. */
  private readonly own: AsyncContext;
  private readonly ctx: ViewCtx<Msg, Handles>;
  private readonly subs = new SubscriptionSet<Msg>();
  private readonly queue: { readonly msg: Msg }[] = [];
  private readonly running = new Set<Task>();
  private pending: Command[] = [];
  private flushTask: Task | null = null;
  private watchdog: Task | null = null;
  private draining = false;
  private rendering = false;
  /** Whether a timer already found the draw of `rendering` going on, or that draw began over one that was stopped. */
  private foundRendering = false;
  private readingPass = false;
  private dirty = true;
  private closed = false;
  /** The notifies sent since the last render. */
  private unanswered = 0;
  /** The last warning of a refused notify since the last render, so one that keeps coming is warned of once. */
  private refusal: string | undefined;

  /**
   * Starts the program: runs its `init`, makes its handles, starts its subscriptions and queues its first commands.
   *
   * @param {Program<Model, Msg, Command, Handles>} program - The program to run.
   * @param {MountOptions<Command, Msg>} options - The adapters, the failure message and the render guard.
   * @param {AsyncContext} host - The root context the host gave the view's `init`.
   * @param {unknown} props - What the host gave the view.
   */
  constructor(
    program: Program<Model, Msg, Command, Handles>,
    options: MountOptions<Command, Msg>,
    host: AsyncContext,
    props: unknown,
  ) {
    this.program = program;
    this.options = options;
    this.host = host;
    this.own = ownContext(host);
    const [model, commands] = program.init(props);
    this.model = model;
    this.pending.push(...commands);
    this.ctx = {
      dispatch: (msg) => this.dispatch(msg),
      handles: program.handles === undefined ? noHandles<Handles>() : program.handles(host),
    };
    this.subs.want(program.subscriptions(model));
    this.subs.settle(this.startHost());
    this.armWatchdog();
    this.scheduleFlush();
  }

  /**
   * Draws the program's view. The readings are taken first; one that changed runs `update`, so the view draws the new model.
   *
   * @returns {Drawn} What the view built.
   */
  render(): Drawn {
    // The host draws one at a time, so a draw still marked as going on here was stopped. Draws stopped one after the other
    // count as one for the timers, or the commands would wait as long as they keep coming.
    this.foundRendering = this.rendering;
    if (this.rendering) this.draining = false;
    this.rendering = true;
    this.dirty = false;
    this.unanswered = 0;
    this.refusal = undefined;
    // Armed before the draw and not after it, so the commands that wait also run after a draw that Herdr stops. One armed in
    // the call of another view went with that view if it closed, so the draw, which is this view's own call, arms it again.
    this.flushTask?.cancel();
    this.flushTask = null;
    this.scheduleFlush();
    try {
      this.pollReadings();
      return this.program.view(this.model, this.ctx);
    } finally {
      this.rendering = false;
      if (!this.dirty) this.stopWatchdog();
    }
  }

  /** Stops every subscription, timer and command that has not run, and ignores any answer that arrives later. */
  close(): void {
    this.closed = true;
    this.queue.length = 0;
    this.pending = [];
    this.stopWatchdog();
    this.flushTask?.cancel();
    this.flushTask = null;
    for (const task of this.running) task.cancel();
    this.running.clear();
    this.subs.stopAll();
  }

  /**
   * Queues a message. The outermost call drains the queue through `update` in order; when the model is no longer the object it
   * was before the drain, one redraw is asked for.
   *
   * A message whose `update` throws is dropped and the drain goes on with the rest of the queue, so no message is left
   * waiting for a later dispatch; the first error is thrown once the drain is over and the loop is ready for the next message.
   *
   * @throws {unknown} What the first throwing `update` of the drain threw.
   */
  private dispatch(msg: Msg): void {
    if (this.closed) return;
    this.queue.push({ msg });
    if (!this.draining) this.drain();
    // The `update` that holds the queue may belong to a draw that was stopped, with no timer left to find it.
    else if (this.rendering) this.armWatchdog();
  }

  /** Runs the queued messages through `update`, in order, as `dispatch` says. */
  private drain(): void {
    this.draining = true;
    const before = this.model;
    let failure: { readonly error: unknown } | undefined;
    try {
      for (let next = this.queue.shift(); next !== undefined; next = this.queue.shift()) {
        try {
          const [model, commands] = this.program.update(this.model, next.msg);
          this.model = model;
          this.pending.push(...commands);
        } catch (error) {
          failure ??= { error };
        }
      }
    } finally {
      this.draining = false;
      this.afterDrain(before);
    }
    if (failure !== undefined) throw failure.error;
  }

  private afterDrain(before: Model): void {
    // First, so the commands also run when `subscriptions` throws or the draw is stopped in it.
    this.scheduleFlush();
    if (this.model !== before) {
      this.subs.want(this.program.subscriptions(this.model));
      if (!this.readingPass) this.requestRender();
    }
    this.scheduleFlush();
  }

  /** Whether the program says that nothing draws it now, so that no redraw is owed: the host draws it when it is shown again. */
  private isOffScreen(): boolean {
    return this.program.onScreen?.(this.model) === false;
  }

  /**
   * Marks the view dirty and notifies, once per mark; a render clears the mark, and the watchdog covers a notify that draws
   * nothing. A program off screen is not marked.
   */
  private requestRender(): void {
    if (this.isOffScreen()) return;
    const alreadyAsked = this.dirty;
    this.dirty = true;
    if (!alreadyAsked && !this.rendering) this.notifyHost();
    this.armWatchdog();
  }

  /**
   * Asks the host for a render. A host that refuses with a throw is asked again by the watchdog, as after a notify that drew
   * nothing: the throw would otherwise reach the sender of a message that was handled.
   */
  private notifyHost(): void {
    this.unanswered += 1;
    try {
      this.own.notify();
    } catch (error) {
      const line = `the host refused a redraw: ${error instanceof Error ? error.message : String(error)}`;
      if (line !== this.refusal) this.options.warn(line);
      this.refusal = line;
    }
  }

  /** Arms the watchdog's next notify, after the wait the unanswered notifies so far call for. */
  private armWatchdog(): void {
    if (this.closed || this.watchdog !== null) return;
    this.watchdog = this.host.timer.after(watchdogWait(this.unanswered), () => this.renotify());
  }

  private stopWatchdog(): void {
    this.watchdog?.cancel();
    this.watchdog = null;
  }

  private renotify(): void {
    this.watchdog = null;
    if (this.closed) return;
    let rendering = false;
    try {
      rendering = this.renderGoesOn();
    } finally {
      this.askAgain(rendering);
    }
  }

  /** Notifies again while a redraw is owed and no draw goes on, and arms the next watchdog. One asked before the program left the screen is owed no more. */
  private askAgain(rendering: boolean): void {
    if (this.isOffScreen()) this.dirty = false;
    if (!this.dirty && !rendering) {
      this.scheduleFlush();
      return;
    }
    if (!rendering) this.notifyHost();
    this.armWatchdog();
    if (this.rendersAreOverdue()) this.scheduleFlush();
  }

  /**
   * Whether a draw goes on while a timer of the host fires. A draw is one call of the host, so one that two timers in a row
   * find going on was stopped: what it left set is cleared, and the messages that came meanwhile are handled. The message
   * whose `update` was stopped with it is lost, as one whose `update` throws.
   */
  private renderGoesOn(): boolean {
    if (!this.rendering) return false;
    if (!this.foundRendering) {
      this.foundRendering = true;
      return true;
    }
    this.rendering = false;
    this.readingPass = false;
    this.draining = false;
    if (this.queue.length > 0) this.drain();
    return false;
  }

  /** Whether enough notifies went unanswered that the commands no longer wait for a render. */
  private rendersAreOverdue(): boolean {
    return this.unanswered >= NOTIFIES_BEFORE_COMMANDS_RUN;
  }

  /** Takes each reading and sends the ones that changed, until the set of readings stops moving or the passes run out. */
  private pollReadings(): void {
    this.readingPass = true;
    try {
      if (this.queue.length > 0) this.drain();
      for (let pass = 0; pass < MAX_READING_PASSES; pass += 1) {
        const version = this.subs.readingsVersion;
        for (const key of this.subs.readingKeys()) {
          const changed = this.subs.sampleReading(key);
          if (changed !== undefined) this.dispatch(changed.msg);
        }
        if (this.subs.readingsVersion === version) return;
      }
    } finally {
      this.readingPass = false;
    }
  }

  private startHost() {
    return {
      timer: this.host.timer,
      send: (msg: Msg) => this.dispatch(msg),
      spawn: (body: (cx: AsyncContext) => unknown) => this.host.spawn(body),
    };
  }

  /** Arms the callback that starts and stops subscriptions and runs commands, when there is something for it to do. */
  private scheduleFlush(): void {
    if (this.closed || this.flushTask !== null) return;
    if (this.pending.length === 0 && !this.subs.hasUnsettled()) return;
    this.flushTask = this.host.timer.after(0, () => this.flush());
  }

  /**
   * Runs once the host is past the render that asked: settles subscriptions, then runs the commands that wait. While a draw
   * is still owed they wait for it, unless the notifies for it have gone unanswered long enough that none is coming.
   */
  private flush(): void {
    this.flushTask = null;
    if (this.closed) return;
    if (this.renderGoesOn()) {
      this.refuseDuringRender();
      return;
    }
    this.subs.settle(this.startHost());
    if (this.dirty && !this.rendersAreOverdue()) return;
    const batch = this.pending;
    this.pending = [];
    for (const cmd of batch) {
      if (this.closed) return;
      this.run(cmd);
    }
  }

  /** A command reached the host during a render: fail under the scripted host, or wait for the render's end with one warning. */
  private refuseDuringRender(): void {
    const message = `${this.pending.length} command(s) reached the host during a render`;
    if (this.options.renderGuard === "throw") throw new Error(message);
    this.options.warn(`${message}; they run after it`);
    this.scheduleFlush();
  }

  /**
   * Runs one command in a task of the host: its answer goes to `update`, and a throw or rejection of its adapter goes to
   * `update` as the mod's failure message. Only the adapter's call is covered by that: an `update` that throws on the answer
   * is the program's defect and fails the task, never the command.
   */
  private run(cmd: Command): void {
    for (const task of this.running) if (task.is_done()) this.running.delete(task);
    const task = this.host.spawn(async () => {
      let msg: Msg | void;
      try {
        msg = await adapterFor(this.options.adapters, cmd)(cmd);
      } catch (error) {
        if (this.closed) return;
        msg = this.options.commandFailed(cmd, error);
      }
      if (msg !== undefined && !this.closed) this.dispatch(msg);
    });
    this.running.add(task);
  }
}
