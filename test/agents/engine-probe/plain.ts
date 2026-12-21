// The view on the smallest loop that can draw it: a model, the pure `update`, the view, and one redraw each time the queue
// of messages has been drained. A command is a function the loop runs; the timer is the view's own `cx.timer.every`. It is
// written for the measurement only.
import { View } from "gpui-kit";
import type { AsyncContext, Context, Element } from "gpui-kit";
import { initialModel, PINS_KEY, update } from "./program.ts";
import type { Cmd, Model, Msg } from "./program.ts";
import { memoryPorts } from "./ports.ts";
import { RunLog } from "./run-log.ts";
import { agentsView } from "./view.ts";

const LOADED_AT = Date.now();
const TICK_MS = 1000;
const STORED_PINS = '["agent-2"]';

/** The ids in a stored list of pins; none when the text is not a list of strings. */
function parsePins(text: string | null): readonly string[] {
  if (text === null) return [];
  const parsed: unknown = JSON.parse(text);
  return Array.isArray(parsed) && parsed.every((item) => typeof item === "string") ? parsed : [];
}

export default class PlainLoopView extends View {
  private readonly log = new RunLog("plain", LOADED_AT);
  private readonly ports = memoryPorts({ [PINS_KEY]: STORED_PINS });
  private model: Model = initialModel(parsePins(this.ports.readStore(PINS_KEY)));
  private readonly queue: Msg[] = [];
  private draining = false;
  private renders = 0;
  private root: AsyncContext | null = null;

  override init(_props: unknown, cx: AsyncContext): void {
    this.root = cx;
    this.log.record("init", { bundleToInitMs: Date.now() - this.log.loaded });
    this.log.flushEvery(cx);
    cx.timer.every(TICK_MS, (tick) => this.dispatch({ type: "tick" }, tick));
  }

  /** Queues a message; the outermost call drains the queue through `update` and asks for one redraw. */
  private dispatch(msg: Msg, cx: Context): void {
    this.queue.push(msg);
    if (this.draining) return;
    this.draining = true;
    for (let next = this.queue.shift(); next !== undefined; next = this.queue.shift()) {
      const [model, commands] = update(this.model, next);
      this.model = model;
      for (const command of commands) this.run(command);
    }
    this.draining = false;
    this.log.ticked(this.model.seconds, this.renders);
    cx.notify();
  }

  /** Runs one command: a store write now, a focus request in a task that sends its answer back. */
  private run(command: Cmd): void {
    if (command.type === "store-pins") {
      this.ports.writeStore(PINS_KEY, JSON.stringify(command.pinned));
      return;
    }
    this.root?.spawn(async (task) => {
      await this.ports.focus(command.id);
      this.dispatch({ type: "focused", id: command.id }, task);
    });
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
