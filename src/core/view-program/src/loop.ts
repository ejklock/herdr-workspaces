import type { AsyncContext, Task } from "gpui-kit";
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
 * and a watchdog notifies again while it stays set.
 */
export class ViewLoop<Model, Msg, Command extends CmdBase, Handles> {
  private model: Model;
  private readonly program: Program<Model, Msg, Command, Handles>;
  private readonly options: MountOptions<Command, Msg>;
  private readonly host: AsyncContext;
  private readonly ctx: ViewCtx<Msg, Handles>;
  private readonly subs = new SubscriptionSet<Msg>();
  private readonly queue: { readonly msg: Msg }[] = [];
  private readonly running = new Set<Task>();
  private pending: Command[] = [];
  private flushTask: Task | null = null;
  private watchdog: Task | null = null;
  private draining = false;
  private rendering = false;
  private readingPass = false;
  private dirty = true;
  private closed = false;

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
    this.rendering = true;
    this.dirty = false;
    try {
      this.pollReadings();
      return this.program.view(this.model, this.ctx);
    } finally {
      this.rendering = false;
      if (!this.dirty) this.stopWatchdog();
      this.scheduleFlush();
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
   */
  private dispatch(msg: Msg): void {
    if (this.closed) return;
    this.queue.push({ msg });
    if (this.draining) return;
    this.draining = true;
    const before = this.model;
    try {
      for (let next = this.queue.shift(); next !== undefined; next = this.queue.shift()) {
        const [model, commands] = this.program.update(this.model, next.msg);
        this.model = model;
        this.pending.push(...commands);
      }
    } finally {
      this.draining = false;
      this.afterDrain(before);
    }
  }

  private afterDrain(before: Model): void {
    if (this.model !== before) {
      this.subs.want(this.program.subscriptions(this.model));
      if (!this.readingPass) this.requestRender();
    }
    this.scheduleFlush();
  }

  /** Marks the view dirty and notifies, once per mark; a render clears the mark, and the watchdog covers a notify that draws nothing. */
  private requestRender(): void {
    const alreadyAsked = this.dirty;
    this.dirty = true;
    if (!alreadyAsked && !this.rendering) this.host.notify();
    this.armWatchdog();
  }

  private armWatchdog(): void {
    if (this.closed || this.watchdog !== null) return;
    this.watchdog = this.host.timer.after(RENOTIFY_MS, () => this.renotify());
  }

  private stopWatchdog(): void {
    this.watchdog?.cancel();
    this.watchdog = null;
  }

  private renotify(): void {
    this.watchdog = null;
    if (this.closed) return;
    if (!this.dirty) {
      this.scheduleFlush();
      return;
    }
    if (!this.rendering) this.host.notify();
    this.armWatchdog();
  }

  /** Takes each reading and sends the ones that changed, until the set of readings stops moving or the passes run out. */
  private pollReadings(): void {
    this.readingPass = true;
    try {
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
    return { timer: this.host.timer, send: (msg: Msg) => this.dispatch(msg) };
  }

  /** Arms the callback that starts and stops subscriptions and runs commands, when there is something for it to do. */
  private scheduleFlush(): void {
    if (this.closed || this.flushTask !== null) return;
    if (this.pending.length === 0 && !this.subs.hasUnsettled()) return;
    this.flushTask = this.host.timer.after(0, () => this.flush());
  }

  /** Runs once the host is past the render that asked: settles subscriptions, then runs the commands that wait. */
  private flush(): void {
    this.flushTask = null;
    if (this.closed) return;
    if (this.rendering) {
      this.refuseDuringRender();
      return;
    }
    this.subs.settle(this.startHost());
    if (this.dirty) return;
    const batch = this.pending;
    this.pending = [];
    for (const cmd of batch) this.run(cmd);
  }

  /** A command reached the host during a render: fail under the scripted host, or wait for the render's end with one warning. */
  private refuseDuringRender(): void {
    const message = `${this.pending.length} command(s) reached the host during a render`;
    if (this.options.renderGuard === "throw") throw new Error(message);
    this.options.warn(`${message}; they run after it`);
    this.scheduleFlush();
  }

  /** Runs one command in a task of the host: its answer goes to `update`, and its failure goes to `update` as a message. */
  private run(cmd: Command): void {
    for (const task of this.running) if (task.is_done()) this.running.delete(task);
    const task = this.host.spawn(async () => {
      try {
        const answer = await adapterFor(this.options.adapters, cmd)(cmd);
        if (answer !== undefined && !this.closed) this.dispatch(answer);
      } catch (error) {
        if (!this.closed) this.dispatch(this.options.commandFailed(cmd, error));
      }
    });
    this.running.add(task);
  }
}
