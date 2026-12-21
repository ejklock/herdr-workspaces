// The same view on a loop whose engine is Effect: each command is an `Effect` run in a fiber, the timer is a `Stream`, the
// stored pins are decoded with a `Schema`, and the ports reach the commands through a `Layer`. Effect waits with the mod's own
// `cx.sleep`, never a timer function, and its fibers yield through microtasks, as the agents plugin runs it. The loop around
// `update` is the plain loop's, so the difference between the two bundles is the engine.
import { View } from "gpui-kit";
import type { AsyncContext, Context, Element } from "gpui-kit";
import * as Clock from "effect/Clock";
import * as EffectContext from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { MixedScheduler } from "effect/Scheduler";
import * as Stream from "effect/Stream";
import { initialModel, PINS_KEY, update } from "./program.ts";
import type { Cmd, Model, Msg } from "./program.ts";
import { memoryPorts } from "./ports.ts";
import type { Ports } from "./ports.ts";
import { RunLog } from "./run-log.ts";
import { agentsView } from "./view.ts";

const LOADED_AT = Date.now();
const TICK = "1 second";
const STORED_PINS = '["agent-2"]';

/** The ports as an Effect service, so a command asks for them instead of closing over them. */
class PortsService extends EffectContext.Service<PortsService, Ports>()("engine-probe/Ports") {}

/** The text a store holds for the pins: a JSON list of ids. */
const StoredPins = Schema.fromJsonString(Schema.Array(Schema.String));

/** The ids in a stored list of pins; none when the text does not decode. */
function decodePins(text: string | null): readonly string[] {
  if (text === null) return [];
  try {
    return Schema.decodeUnknownSync(StoredPins)(text);
  } catch {
    return [];
  }
}

/** An Effect clock that reads the time from `Date.now` and waits with the context's own `sleep`. */
function clockOn(cx: AsyncContext): Clock.Clock {
  const nanos = (): bigint => BigInt(Date.now()) * 1_000_000n;
  return {
    currentTimeMillisUnsafe: () => Date.now(),
    currentTimeMillis: Effect.sync(() => Date.now()),
    currentTimeNanosUnsafe: nanos,
    currentTimeNanos: Effect.sync(nanos),
    monotonicTimeNanosUnsafe: nanos,
    monotonicTimeNanos: Effect.sync(nanos),
    sleep: (duration) => {
      const milliseconds = Duration.toMillis(duration);
      if (milliseconds <= 0) return Effect.void;
      return Effect.callback<void>((resume) => {
        void cx.sleep(milliseconds).then(() => resume(Effect.void));
      });
    },
  };
}

export default class EffectLoopView extends View {
  private readonly log = new RunLog("effect", LOADED_AT);
  private readonly ports = memoryPorts({ [PINS_KEY]: STORED_PINS });
  private readonly layer = Layer.succeed(PortsService, this.ports);
  private readonly scheduler = new MixedScheduler("sync");
  private model: Model = initialModel(decodePins(this.ports.readStore(PINS_KEY)));
  private readonly queue: Msg[] = [];
  private draining = false;
  private renders = 0;
  private root: AsyncContext | null = null;
  private clock: Clock.Clock | null = null;

  override init(_props: unknown, cx: AsyncContext): void {
    this.root = cx;
    this.clock = clockOn(cx);
    this.log.record("init", { bundleToInitMs: Date.now() - this.log.loaded });
    this.log.flushEvery(cx);
    // The stream's first element comes at once; the plain loop's timer first fires after a period, so that one is dropped.
    this.start(
      Stream.tick(TICK).pipe(
        Stream.drop(1),
        Stream.runForEach(() => Effect.sync(() => this.dispatch({ type: "tick" }, cx))),
      ),
    );
  }

  /** Runs an Effect in a fiber of its own, on the mod's clock, with the ports provided. */
  private start(effect: Effect.Effect<void, never, PortsService>): void {
    const provided = Effect.provide(effect, this.layer);
    const timed = this.clock === null ? provided : Effect.provideService(provided, Clock.Clock, this.clock);
    Effect.runFork(timed, { scheduler: this.scheduler });
  }

  /** Queues a message; the outermost call drains the queue through `update` and asks for one redraw. */
  private dispatch(msg: Msg, cx: Context): void {
    this.queue.push(msg);
    if (this.draining) return;
    this.draining = true;
    for (let next = this.queue.shift(); next !== undefined; next = this.queue.shift()) {
      const [model, commands] = update(this.model, next);
      this.model = model;
      for (const command of commands) this.start(this.commandEffect(command));
    }
    this.draining = false;
    this.log.ticked(this.model.seconds, this.renders);
    cx.notify();
  }

  /** One command as an Effect: a store write, or a focus request followed by its answer as a message. */
  private commandEffect(command: Cmd): Effect.Effect<void, never, PortsService> {
    if (command.type === "store-pins") {
      return PortsService.useSync((ports) => ports.writeStore(PINS_KEY, JSON.stringify(command.pinned)));
    }
    return PortsService.use((ports) => Effect.promise(() => ports.focus(command.id))).pipe(
      Effect.flatMap(() => Effect.sync(() => this.answer({ type: "focused", id: command.id }))),
    );
  }

  /** Sends a message that a fiber produced, through the context kept from `init`. */
  private answer(msg: Msg): void {
    if (this.root !== null) this.dispatch(msg, this.root);
  }

  render(_cx: Context): Element {
    this.renders += 1;
    this.log.once("first-render");
    return agentsView(this.model, {
      send: (msg, cx) => this.dispatch(msg, cx),
      laidOut: () => this.log.once("first-layout"),
    });
  }
}
