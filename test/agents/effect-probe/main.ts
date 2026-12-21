// A mod that runs a small Effect program inside Herdr's mod runtime and logs what worked there. It is bundled with Effect into
// one file (build.sh); gpui-kit, gpui-base and herdr stay external, as the runtime provides them. One JSON line per record,
// appended to LOG; every record of a question has `what` "q<n>", `ok` (true when the thing worked), `summary` (a sentence
// with the measured values or the error text verbatim) and the raw numbers.
//
// Records, in the order the questions are answered (each is logged even when the one before failed):
//   init   the copy started: when the bundle began to evaluate (`loadedAt`) and when `init` ran (`at`)
//   q3     `Effect.sleep("200 millis")` on Effect's own clock, then (only if that did not work) on a clock backed by cx.sleep
//   q4     `Effect.retry` with an exponential schedule on an effect that fails three times
//   q5     a fiber sleeping 5 s, interrupted after 100 ms, and its finalizer
//   q6     a one-permit semaphore around three tasks of 100 ms started together
//   q7     a Schema struct decoding a transcript-like line that fits and one that misses a field
//   q8     a line of text computed by an Effect, drawn into the view's element
//   job-done  the last record
// What the runtime offers (timers and the rest) is answered by the harness's own control mod, which holds no Effect: this one may not load at
// all. The bundle's size is measured by the harness from the file, and q2's load time from `init`'s `at`.
import { View, div } from "gpui-kit";
import type { AsyncContext } from "gpui-kit";
import { v_flex } from "gpui-base";
import { checking, exec } from "herdr";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

const LOADED_AT = Date.now();
const LOG = "/tmp/effect-probe.log";
// How long a step may take before the probe records that it gave no answer and goes on.
const STEP_LIMIT_MS = 8000;
const SLEEP_MS = 200;
const RETRY_BASE_MS = 50;
const RETRY_FAILURES = 3;
const INTERRUPT_AFTER_MS = 100;
const LONG_SLEEP_MS = 5000;
const TASK_MS = 100;
const TASKS = 3;
// What the drawn line sits on once the Effect result has arrived: a colour the harness counts in the shot.
const RESULT_BACKGROUND = "#ff00ff";
const RESULT_TEXT = "Effect computed 6 x 7 = 42";
const TRANSCRIPT_LINE = '{"type":"user","message":{"role":"user","content":"hi"}}';
const LINE_WITHOUT_MESSAGE = '{"type":"user"}';

const NO_ANSWER = Symbol("no answer");

type Answer = { ok: boolean; summary: string; [field: string]: unknown };

type Probed = { ok: true; value: unknown } | { ok: false; error: string };

/** The text of a thrown value: its message, or the value itself as text. */
function messageOf(error: unknown): string {
  return String(error instanceof Error ? error.message : error);
}

/** What a call that may reject answered: its value, or the text of the error it was rejected with. */
async function attempt(call: () => Promise<unknown>): Promise<Probed> {
  try {
    return { ok: true, value: await call() };
  } catch (error) {
    return { ok: false, error: messageOf(error) };
  }
}

/** One line of the log, appended with a shell so it works wherever the app runs. */
function log(copy: string, what: string, data: object): Promise<unknown> {
  const line = JSON.stringify({ at: Date.now(), copy, what, ...data });
  return exec("sh", ["-c", 'printf "%s\\n" "$1" >> "$2"', "sh", line, LOG]);
}

export default class EffectProbe extends View {
  copy = Math.random().toString(36).slice(2, 6);
  line: string | null = null;

  init(_viewProps: unknown, cx: AsyncContext): void {
    void log(this.copy, "init", { loadedAt: LOADED_AT, bundleToInitMs: Date.now() - LOADED_AT });
    if (checking()) return;
    // The task's own context is the one that redraws this view from inside the task.
    cx.spawn(async (task) => {
      await this.answerAll(task);
    });
  }

  /** Answers the questions in order; a step that throws or never finishes is recorded and the next one runs. */
  async answerAll(cx: AsyncContext): Promise<void> {
    const answer = async (what: string, step: () => Promise<Answer>): Promise<void> => {
      await log(this.copy, what, await this.settle(cx, step));
    };
    const sleeping = await this.sleepAnswer(cx);
    await log(this.copy, "q3", sleeping.record);
    // The retry, interruption and semaphore steps sleep, so they run on the clock that worked; with none, on the mod's.
    const clock = sleeping.clock === "default" ? undefined : this.modClock(cx);
    await answer("q4", () => this.retryAnswer(clock));
    await answer("q5", () => this.interruptAnswer(clock));
    await answer("q6", () => this.semaphoreAnswer(clock));
    await answer("q7", () => this.schemaAnswer());
    await answer("q8", () => this.drawAnswer(cx));
    await log(this.copy, "job-done", { clock: sleeping.clock });
  }

  /** A step's answer: its own, the error it threw as text, or that it gave none within STEP_LIMIT_MS (a late result is dropped). */
  async settle(cx: AsyncContext, step: () => Promise<Answer>): Promise<Answer> {
    const result = await attempt(() => Promise.race([step(), cx.sleep(STEP_LIMIT_MS).then(() => NO_ANSWER)]));
    if (!result.ok) return { ok: false, summary: `error: ${result.error}` };
    return result.value === NO_ANSWER
      ? { ok: false, summary: `no answer in ${STEP_LIMIT_MS} ms` }
      : (result.value as Answer);
  }

  /** Runs an effect to its value, on Effect's own clock or on the given one. */
  run<A, E>(effect: Effect.Effect<A, E>, clock: Clock.Clock | undefined): Promise<A> {
    return Effect.runPromise(clock ? Effect.provideService(effect, Clock.Clock, clock) : effect);
  }

  /** The same, as an Exit that holds a failure instead of throwing it. */
  runExit<A, E>(effect: Effect.Effect<A, E>, clock: Clock.Clock | undefined): Promise<Exit.Exit<A, E>> {
    return Effect.runPromiseExit(clock ? Effect.provideService(effect, Clock.Clock, clock) : effect);
  }

  /** A clock whose sleep waits with the context's own `sleep`, the one the mods use where a runtime has no setTimeout. */
  modClock(cx: AsyncContext): Clock.Clock {
    const nanos = (): bigint => BigInt(Date.now()) * 1_000_000n;
    return {
      currentTimeMillisUnsafe: () => Date.now(),
      currentTimeMillis: Effect.sync(() => Date.now()),
      currentTimeNanosUnsafe: nanos,
      currentTimeNanos: Effect.sync(nanos),
      monotonicTimeNanosUnsafe: nanos,
      monotonicTimeNanos: Effect.sync(nanos),
      sleep: (duration) => {
        const ms = Duration.toMillis(duration);
        if (ms <= 0) return Effect.void;
        return Effect.callback<void>((resume) => {
          void cx.sleep(ms).then(() => resume(Effect.void));
        });
      },
    };
  }

  /** Sleeps on Effect's own clock; if that did not work, once on a clock backed by cx.sleep. Says which clock worked. */
  async sleepAnswer(cx: AsyncContext): Promise<{ record: Answer; clock: "default" | "mod" | "none" }> {
    const timed = async (clock: Clock.Clock | undefined): Promise<Answer> => {
      const started = Date.now();
      await this.run(Effect.sleep(`${SLEEP_MS} millis`), clock);
      const measured = Date.now() - started;
      return { ok: true, summary: `completed after ${measured} ms`, measuredMs: measured };
    };
    const own = await this.settle(cx, () => timed(undefined));
    if (own.ok)
      return { record: { ...own, summary: `Effect's own clock: ${own.summary}`, clock: "default" }, clock: "default" };
    const viaMod = await this.settle(cx, () => timed(this.modClock(cx)));
    const clock = viaMod.ok ? "mod" : "none";
    const summary = `Effect's own clock: ${own.summary}; a clock backed by cx.sleep: ${viaMod.summary}`;
    return { record: { ok: viaMod.ok, summary, clock, ownClock: own, modClock: viaMod }, clock };
  }

  async retryAnswer(clock: Clock.Clock | undefined): Promise<Answer> {
    const attempts: number[] = [];
    const flaky = Effect.suspend(() => {
      attempts.push(Date.now());
      return attempts.length <= RETRY_FAILURES
        ? Effect.fail(`failure ${attempts.length}`)
        : Effect.succeed(attempts.length);
    });
    const program = Effect.retry(flaky, {
      schedule: Schedule.exponential(`${RETRY_BASE_MS} millis`),
      times: RETRY_FAILURES,
    });
    const outcome = await this.runExit(program, clock);
    const gaps = attempts.slice(1).map((at, index) => at - (attempts[index] ?? at));
    const ok = Exit.isSuccess(outcome) && attempts.length === RETRY_FAILURES + 1;
    return {
      ok,
      summary: `${attempts.length} tries, gaps ${gaps.join(", ")} ms (schedule exponential ${RETRY_BASE_MS} ms), ${Exit.isSuccess(outcome) ? "succeeded" : `failed: ${Cause.pretty(outcome.cause)}`}`,
      tries: attempts.length,
      gaps,
    };
  }

  async interruptAnswer(clock: Clock.Clock | undefined): Promise<Answer> {
    let finalizedAt: number | null = null;
    let interruptedAt = 0;
    const program = Effect.gen(function* () {
      const sleeper = Effect.sleep(`${LONG_SLEEP_MS} millis`).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            finalizedAt = Date.now();
          }),
        ),
      );
      const fiber = yield* Effect.forkChild(sleeper);
      yield* Effect.sleep(`${INTERRUPT_AFTER_MS} millis`);
      interruptedAt = Date.now();
      yield* Fiber.interrupt(fiber);
      return yield* Fiber.await(fiber);
    });
    const outcome = await this.run(program, clock);
    const tookMs = Date.now() - interruptedAt;
    const stopped = Exit.isFailure(outcome) && Exit.hasInterrupts(outcome);
    const finalized = finalizedAt !== null;
    return {
      ok: stopped && finalized && tookMs < LONG_SLEEP_MS,
      summary: `the fiber ${stopped ? "stopped, interrupted" : "did not end as interrupted"}, its finalizer ${finalized ? "ran" : "did not run"}, ${tookMs} ms from the interrupt to its end`,
      stopped,
      finalized,
      tookMs,
    };
  }

  async semaphoreAnswer(clock: Clock.Clock | undefined): Promise<Answer> {
    const spans: { start: number; end: number }[] = [];
    const program = Effect.gen(function* () {
      const semaphore = yield* Semaphore.make(1);
      const task = semaphore.withPermits(1)(
        Effect.gen(function* () {
          const start = Date.now();
          yield* Effect.sleep(`${TASK_MS} millis`);
          spans.push({ start, end: Date.now() });
        }),
      );
      yield* Effect.all(
        Array.from({ length: TASKS }, () => task),
        { concurrency: "unbounded" },
      );
    });
    const begun = Date.now();
    await this.run(program, clock);
    const ordered = [...spans].sort((a, b) => a.start - b.start);
    const overlap = ordered.some((span, index) => index > 0 && span.start < (ordered[index - 1]?.end ?? 0));
    const times = ordered.map((span) => `${span.start - begun}-${span.end - begun}`).join(", ");
    return {
      ok: !overlap && spans.length === TASKS,
      summary: `${spans.length} tasks ${overlap ? "overlapped" : "never overlapped"}; start-end ms after the first start: ${times}`,
      spans: ordered.map((span) => ({ startMs: span.start - begun, endMs: span.end - begun })),
    };
  }

  async schemaAnswer(): Promise<Answer> {
    const Line = Schema.Struct({
      type: Schema.String,
      message: Schema.Struct({ role: Schema.String, content: Schema.String }),
    });
    const decode = Schema.decodeUnknownEffect(Line);
    const attemptLine = async (text: string) => {
      const exit = await Effect.runPromiseExit(decode(JSON.parse(text)));
      return Exit.isSuccess(exit)
        ? { decoded: true as const, value: exit.value }
        : { decoded: false as const, error: Cause.pretty(exit.cause) };
    };
    const good = await attemptLine(TRANSCRIPT_LINE);
    const bad = await attemptLine(LINE_WITHOUT_MESSAGE);
    const keyed = this.keysAnswer();
    const ok = good.decoded && !bad.decoded && keyed.every((each) => each.decoded);
    const keyedText = keyed
      .map((each) => `${each.what} ${each.decoded ? "decoded" : `failed: ${each.error}`}`)
      .join("; ");
    return {
      ok,
      summary: `a full line ${good.decoded ? `decoded to ${JSON.stringify(good.value)}` : `failed: ${good.error}`}; a line missing message ${bad.decoded ? "decoded (it should not)" : `failed with: ${bad.error}`}; keys that built-in prototypes hold: ${keyedText}`,
      good,
      bad,
      keyed,
    };
  }

  /** Decodes objects whose own keys are names a built-in prototype holds (a tool's input may carry any key). */
  keysAnswer(): { what: string; decoded: boolean; error?: string }[] {
    const cases: { what: string; schema: Schema.Decoder<unknown>; input: unknown }[] = [
      {
        what: "a record of strings on {constructor}",
        schema: Schema.Record(Schema.String, Schema.String),
        input: JSON.parse('{"constructor":"x"}'),
      },
      {
        what: "a record of strings on {toString}",
        schema: Schema.Record(Schema.String, Schema.String),
        input: JSON.parse('{"toString":"x"}'),
      },
      {
        what: "a struct with a valueOf field on {valueOf}",
        schema: Schema.Struct({ valueOf: Schema.String }),
        input: JSON.parse('{"valueOf":"x"}'),
      },
    ];
    return cases.map(({ what, schema, input }) => {
      try {
        const value = Schema.decodeUnknownSync(schema)(input);
        return JSON.stringify(value) === JSON.stringify(input)
          ? { what, decoded: true }
          : { what, decoded: false, error: `decoded to ${JSON.stringify(value)}` };
      } catch (error) {
        return { what, decoded: false, error: messageOf(error) };
      }
    });
  }

  async drawAnswer(cx: AsyncContext): Promise<Answer> {
    const product = await Effect.runPromise(Effect.map(Effect.succeed(6), (n) => n * 7));
    this.line = `Effect computed 6 x 7 = ${product}`;
    cx.notify();
    return {
      ok: this.line === RESULT_TEXT,
      summary: `the element was given "${this.line}" on a ${RESULT_BACKGROUND} background and asked to redraw; the shot shows it`,
      text: this.line,
      background: RESULT_BACKGROUND,
    };
  }

  render() {
    const shown =
      this.line === null
        ? div().text_size(14).child("effect result: pending")
        : div().id("effect-result").text_size(14).p(8).bg(RESULT_BACKGROUND).child(this.line);
    return v_flex()
      .id("effect-probe")
      .size_full()
      .p(8)
      .gap(8)
      .child(div().text_size(11).child(`effect probe ${this.copy}`))
      .child(shown);
  }
}
