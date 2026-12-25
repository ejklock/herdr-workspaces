// The contract between a mod's view and the loop that runs it: a program is plain data and pure functions, and every effect
// it wants is a command, a value the mod's adapters run after the screen is drawn. Only types live here.
import type { AsyncContext, Element, Entity, Task, View } from "gpui-kit";

/** What every command has: a name that picks the adapter that runs it. A command is plain data, never a function. */
export type CmdBase = { readonly type: string };

/** The host's own view class, handed to `mount` so the loop imports no kit value. */
export type ViewBase = abstract new (props?: Record<string, unknown>) => View;

/** What a program's `view` may return: one element, one retained child, or text. */
export type Drawn = Element | Entity | string;

/**
 * A recurring tick: `toMsg` is asked every `ms` milliseconds, from the host's timer, and what it gives is sent to `update`;
 * undefined, from a tick that finds nothing to tell, runs no `update`.
 * A running tick is kept while its key stays in the wanted set; a changed `ms` under the same key does not restart it.
 */
export type TickSub<Msg> = {
  readonly key: string;
  readonly kind: "tick";
  readonly ms: number;
  readonly toMsg: () => Msg | undefined;
};

/** What one look at a reading gives: a digest that is equal for equal values, and the message that carries the value. */
export type Sample<Msg> = {
  readonly digest: string;
  readonly toMsg: () => Msg;
};

/**
 * A reading of a value Herdr holds (the agents list, a shared key, the focus), built with `reading`. The loop takes a sample at
 * the root's render and compares its digest with the last one; only a sample that differs is sent to `update`, and it is sent
 * before `view`. The first sample is sent too, so the model learns what the host holds.
 */
export type ReadingSub<Msg> = {
  readonly key: string;
  readonly kind: "reading";
  readonly sample: () => Sample<Msg>;
};

/** What the host lends a source: a way to run a task that belongs to the view, so it ends with the source or the view. */
export type SourceHost = {
  /**
   * Starts a host task owned by the source: it is cancelled when the source's key leaves the wanted set or the view closes,
   * and a rejection fails that task. Called once the source has stopped, it starts nothing and returns a finished task.
   */
  readonly spawn: (body: (cx: AsyncContext) => unknown) => Task;
};

/**
 * A long-lived source of messages with a key (a folder watch, a stream). `start` is called when the key appears and returns
 * the function that stops the source, called when the key leaves the wanted set or the loop closes. The `send` it receives
 * ignores a message once the source has stopped; the tasks it spawns with `host.spawn` are cancelled at that stop.
 *
 * A source whose `start` threw has no stop function and is not kept, but the tasks it spawned before throwing are cancelled
 * at once, and its `send` stays live: a message it sends later, from a callback it registered before throwing, still
 * reaches the program until the view closes.
 */
export type SourceSub<Msg> = {
  readonly key: string;
  readonly kind: "source";
  readonly start: (send: (msg: Msg) => void, host: SourceHost) => () => void;
};

/** One subscription a program wants: the loop starts it when its key appears and stops it when its key leaves. */
export type Sub<Msg> = TickSub<Msg> | ReadingSub<Msg> | SourceSub<Msg>;

/** What `view` receives beside the model: how to send a message and the retained handles made once at the start. */
export type ViewCtx<Msg, Handles> = {
  readonly dispatch: (msg: Msg) => void;
  readonly handles: Handles;
};

/** The handles of a program that keeps none. */
export type NoHandles = Record<never, never>;

/**
 * One view as data: the model, the messages that change it, and what it wants from the host.
 *
 * `update` and `view` are pure. A command in the list `update` returns is run by the loop after the render that draws the new
 * model; a retained child is updated only from `init`, events and tasks, so a program reaches one through a command.
 */
export type Program<Model, Msg, Command extends CmdBase = CmdBase, Handles = NoHandles> = {
  /** The model before any message and the commands to run first; `props` is what the host gave the view. */
  readonly init: (props: unknown) => readonly [Model, readonly Command[]];
  /** The model after one message and the commands it asks for. Returning the same model object asks for no redraw. */
  readonly update: (model: Model, msg: Msg) => readonly [Model, readonly Command[]];
  /** Builds the elements of the model; calls nothing of the host. */
  readonly view: (model: Model, ctx: ViewCtx<Msg, Handles>) => Drawn;
  /** The subscriptions wanted while the model is this one, by key. */
  readonly subscriptions: (model: Model) => readonly Sub<Msg>[];
  /**
   * Whether the view is on screen, as far as the model knows; left out, it always counts as on screen. While it is not, a
   * changed model asks for no redraw, which would draw nothing: the host draws the view when it shows it again, and the model
   * that learns that it is back asks for one too.
   */
  readonly onScreen?: (model: Model) => boolean;
  /** Makes the retained host objects (focus and scroll handles, field state) once, when the view starts. */
  readonly handles?: (cx: AsyncContext) => Handles;
};

/** What an adapter answers: a message for `update`, or nothing; either at once or later. */
export type CmdResult<Msg> = Msg | void | Promise<Msg | void>;

/** The adapters of a mod: one function per command type, each running that command against the host. */
export type Adapters<Command extends CmdBase, Msg> = {
  readonly [Type in Command["type"]]: (cmd: Extract<Command, { readonly type: Type }>) => CmdResult<Msg>;
};

/** How `mount` treats a command that reaches the host while the view is being drawn. */
export type RenderGuard = "throw" | "defer";

/** The mod's side of a mount: the adapters that run commands, and what the loop needs to keep going when one fails. */
export type MountOptions<Command extends CmdBase, Msg> = {
  readonly adapters: Adapters<Command, Msg>;
  /** The message `update` receives when a command's adapter throws or rejects; the loop itself never throws for it. */
  readonly commandFailed: (cmd: Command, error: unknown) => Msg;
  /** `defer` (the default, for a mod) runs the command after the render with one warning; `throw` fails the call. */
  readonly renderGuard?: RenderGuard;
  /** Where the warnings of a deferred command and of a redraw the host refused go: the mod's own log. */
  readonly warn: (message: string) => void;
  /**
   * Called once with the view's root context when the view starts, before the loop is built and so before it starts its
   * sources or runs its first command. It must not throw: a throw fails the view's start.
   */
  readonly started?: (cx: AsyncContext) => void;
};
