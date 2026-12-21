// A mod that asks, from inside Herdr, five things a shared view loop is built on. Plain JavaScript, no build. One JSON line per
// record, appended to LOG; every record has the copy's `copy` id, its `role` (the `role` prop), `at` (Date.now() when it was
// made) and `what`.
//
// Roles, by the `role` prop the layout or the harness gives a copy:
//   phases   asks whether a task resumes after a render resolves its promise, and where `set_props` is accepted
//   render-calls  calls `cx.timer.after(0, …)` and `cx.spawn(…)` once each from inside `render` and keeps what each did
//   hidden   draws like a reading copy and notifies itself from its own timer every HIDDEN_NOTIFY_MS, so a harness that hides its
//            tab can tell whether `render` ran while it was hidden
//   idle     draws one static line and does nothing else; it fills a tab so another tab is hidden
//   reading  draws one line and reads one thing in `render` (the `reading` prop: agents, panes, terminals, focused, spaces,
//            shared, or none), so the number of times it renders says whether a change in that reading re-renders a root
//
// Records:
//   init       a copy started: its role, reading and props
//   q1         a task awaits a promise that is resolved inside `render` (and, for comparison, one resolved in a timer callback):
//              for each trial whether the task resumed, the time from the resolve to the resume, the call phase `cx.phase()`
//              reports where it resumed, how many frames were drawn in between and how many callbacks of the timer that
//              invalidates the view every PULSE_MS ran in between (none means no other host entry came between the resolve and
//              the resume); one kind of trial has no timer and one `notify` only
//              `ok` holds only when a trial whose promise a render resolved did resolve it; the timer trials do not count
//   q2         `set_props` on a retained child tried from each place the typings name a phase for: the phase `cx.phase()` reported
//              there, whether the call threw (its message) and whether the child's `update(props)` ran with the props given
//   q4         the calls made from inside `render`: for `cx.timer.after(0, callback)` and `cx.spawn(task)` the phase `cx.phase()`
//              reported there, whether the call threw (its message) and whether the callback or task ran later, in which phase
//              and how long after; `ok` holds only when both calls were made in a render
//   renders    a reading copy's renders since its last record: when each began (`stamps`, Date.now()), their total, and a digest
//              of what the last render read, so a harness can tell which render saw which value; a hidden copy's record also
//              holds when each of its own timer's notifies was called (`notifies`)
//   notify-threw  a hidden copy's own timer called `notify` and it threw: the message; that call is not in `notifies`
//   state      the driver copy's panes() each time it changes: pane id, tab, mod, name and focus
//   setshared  the driver copy wrote the shared value after the harness changed the trigger file
//   close      the host closed the copy
import { View, div } from "gpui-kit";
import { agents, exec, focused, panes, props, readTextFile, setShared, shared, spaces, terminals } from "herdr";

const LOG = "/tmp/loop-probe.log";
// The file the harness writes to ask the driver copy for a `setShared` write.
const TRIGGER = "/tmp/loop-probe.trigger";
const SHARED_KEY = "loop-probe.value";
const TICK_MS = 250;
// How often a pulsed resume trial invalidates the view, so a frame is drawn about this often and a late resume shows as frames
// between. A pulse callback is itself a host entry, so the trials count them between the resolve and the resume.
const PULSE_MS = 8;
// The trials, by kind: resolved in `render` with the pulse, resolved in `render` after one `notify` and no pulse, and resolved in a
// timer callback with the pulse.
const TRIAL_COUNTS = { render: 5, "render-alone": 5, timer: 3 };
const TRIAL_LIMIT_MS = 2000;
// How long the `set_props` question waits for the harness's click, after every other place has been tried.
const CLICK_WAIT_MS = 15000;
// How long after the render that made them the render-phase calls get to run before the probe logs what they did.
const RENDER_CALL_WAIT_MS = 1500;
// How often a hidden copy notifies itself.
const HIDDEN_NOTIFY_MS = 100;
const READING_COLOR = "#00ffff";
const RENDER_CALLS_COLOR = "#ffff00";
const PHASES_COLOR = "#ff00ff";

// What the retained child's `update(props)` was called with, in order; a module-level list because the child is another
// instance, made by the host, that reaches the probe only through the module.
const childUpdates = [];

// What each reading calls in `render`, as a list of short strings (or the value itself) the digest is taken of.
const READERS = {
  agents: () => agents().map((a) => `${a.address}:${a.status}:${a.focused}`),
  panes: () => panes().map((p) => `${p.pane}:${p.name}:${p.focused}`),
  terminals: () => terminals().map((t) => `${t.address}:${JSON.stringify(t.labels)}:${t.status}`),
  focused: () => focused(),
  spaces: () => spaces(),
  shared: () => shared(SHARED_KEY),
  none: () => null,
};

/** One line of the log, appended with a shell so it works wherever the app runs. */
function log(copy, role, what, data) {
  const line = JSON.stringify({ at: Date.now(), copy, role, what, ...data });
  return exec("sh", ["-c", 'printf "%s\\n" "$1" >> "$2"', "sh", line, LOG]);
}

/** The text of a thrown value: its message, or the value itself as text. */
function messageOf(error) {
  return String(error instanceof Error ? error.message : error);
}

/** The time in milliseconds with sub-millisecond precision when the runtime has `performance.now`, else Date.now(). */
function clockMs() {
  return hasPerformance() ? performance.now() : Date.now();
}

/** Whether the runtime has `performance.now`. */
function hasPerformance() {
  return typeof performance !== "undefined" && typeof performance.now === "function";
}

/** The name of the call scope `cx.phase()` reports, or the error it threw. */
function phaseOf(cx) {
  try {
    return String(cx.phase());
  } catch (error) {
    return `phase() threw: ${messageOf(error)}`;
  }
}

/** A short digest of a value's JSON: its length and a 32-bit hash, so two readings of the same data digest the same. */
function digest(value) {
  const text = JSON.stringify(value) ?? "undefined";
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0;
  return `${text.length}:${(hash >>> 0).toString(16)}`;
}

/** The median of a non-empty list of numbers. */
function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** How a kind of trial is described in the line: where the promise was resolved and whether the view was pulsed. */
const TRIAL_WORDS = {
  render: "resolved in `render`, the view pulsed every 8 ms",
  "render-alone": "resolved in `render`, armed by one notify and no pulse",
  timer: "resolved in a cx.timer.after callback, the view pulsed every 8 ms",
};

/** What the trials of one kind showed, as a sentence of values: how many resumed, how soon, in which phase, with what between. */
function resumeSentence(trials, kind) {
  const mine = trials.filter((trial) => trial.kind === kind);
  const resumed = mine.filter((trial) => trial.outcome === "resumed");
  const delays = resumed.map((trial) => trial.delayMs);
  const frames = resumed.map((trial) => trial.framesBetween);
  const pulses = resumed.map((trial) => trial.pulsesBetween);
  const phases = [...new Set(resumed.map((trial) => trial.phaseAtResume))].join(", ");
  const timing =
    resumed.length === 0
      ? "no values to give"
      : `delay from resolve to resume median ${median(delays).toFixed(2)} ms, smallest ${Math.min(...delays).toFixed(2)}, largest ${Math.max(...delays).toFixed(2)}; frames drawn between median ${median(frames)}, largest ${Math.max(...frames)}; pulse callbacks run between median ${median(pulses)}, largest ${Math.max(...pulses)}; cx.phase() where it resumed: ${phases}`;
  const notResumed =
    mine
      .filter((trial) => trial.outcome !== "resumed")
      .map((trial) => trial.outcome)
      .join(", ") || "none";
  return `${TRIAL_WORDS[kind]}: the awaiting task resumed in ${resumed.length} of ${mine.length} trials, with no frame drawn between in ${resumed.filter((trial) => trial.framesBetween === 0).length}; ${timing}; not resumed: ${notResumed}`;
}

/** One resume trial as a record: the values at the resolve (null when it never happened) and at the resume, and their differences. */
function trialRecord(kind, outcome, resolved, resumed) {
  const timed = resolved !== null && outcome === "resumed";
  return {
    kind,
    outcome,
    phaseAtResume: resumed.phase,
    resolvedAt: resolved ? resolved.at : null,
    resumedAt: timed ? resumed.at : null,
    delayMs: timed ? resumed.at - resolved.at : null,
    framesBetween: timed ? resumed.renders - resolved.renders : null,
    pulsesBetween: timed ? resumed.pulses - resolved.pulses : null,
  };
}

/** One attempt of `set_props`, as a clause: the phase reported there and whether the call was accepted or threw. */
function attemptClause(row) {
  if (row.outcome !== "ok") return `${row.label}: cx.phase() ${row.phase}, threw "${row.outcome}"`;
  return `${row.label}: cx.phase() ${row.phase}, accepted, the child's update ${row.updateRan ? "ran with those props" : "did not run with those props"}`;
}

/** One call made from inside `render`, as a clause: the phase reported there, whether it threw, and whether it ran later. */
function renderCallClause(call) {
  const head = `${call.label}: cx.phase() ${call.phase} when called`;
  if (call.outcome !== "accepted") return `${head}, threw "${call.outcome}", so no ${call.noun} was started`;
  if (call.ran === null) return `${head}, accepted, its ${call.noun} did not run within ${RENDER_CALL_WAIT_MS} ms`;
  const resumed = call.ran.continuedIn
    ? `resumed after an await in cx.phase() ${call.ran.continuedIn}`
    : "did not resume after an await";
  const ran = `its ${call.noun} ran in cx.phase() ${call.ran.phase} ${call.ran.afterMs} ms later`;
  return `${head}, accepted, ${ran}${call.noun === "task" ? `, and ${resumed}` : ""}`;
}

/** The retained child `set_props` is called on. It remembers each props bag its `update` received. */
class Child extends View {
  tag = "created";

  update(childProps) {
    this.tag = childProps && childProps.tag ? childProps.tag : "no tag";
    childUpdates.push(this.tag);
  }

  render() {
    return div().id("loop-probe-child").text_size(11).child(`child ${this.tag}`);
  }
}

export default class LoopProbe extends View {
  copy = Math.random().toString(36).slice(2, 6);
  role = "reading";
  reading = "none";
  driver = false;
  renders = 0;
  stamps = [];
  lastDigest = "none";
  lastTrigger = null;
  lastState = "";
  // The resume question's state: the release function of the promise a render resolves, and what the render saw when it did.
  armed = null;
  resolved = null;
  pulses = 0;
  // The `set_props` question's state.
  child = null;
  attempts = [];
  renderTried = false;
  layoutTried = false;
  clickTried = false;
  ready = false;
  // The render-phase calls' state: whether `render` tried them, when, and what each call did.
  callsTried = false;
  callsAt = 0;
  callsLogged = false;
  calls = [];
  // When each of a hidden copy's own timer's notifies was called.
  notifies = [];

  init(viewProps, cx) {
    const own = props() ?? viewProps ?? {};
    this.role = own.role ?? "reading";
    this.reading = own.reading ?? "none";
    this.driver = own.driver === true;
    void this.log("init", { reading: this.reading, driver: this.driver, props: own });
    if (this.role === "phases") this.startPhases(cx);
    else if (this.role !== "idle") this.startTicking(cx);
  }

  /** A copy's timers: the record flush every TICK_MS, and a hidden copy's notify of itself. */
  startTicking(cx) {
    cx.timer.every(TICK_MS, () => this.tick());
    if (this.role !== "hidden") return;
    cx.timer.every(HIDDEN_NOTIFY_MS, (timer) => {
      try {
        timer.notify();
        this.notifies.push(Date.now());
      } catch (error) {
        void this.log("notify-threw", { message: messageOf(error) });
      }
    });
  }

  /** The phases copy's start: makes the child, tries `set_props` from the places that run on their own, and starts the task. */
  startPhases(cx) {
    this.child = cx.new(Child, { tag: "created" });
    this.attemptFrom("init, called straight after cx.new", cx);
    void Promise.resolve().then(() => this.attemptFrom("init, in a promise continuation", cx));
    cx.timer.after(50, (timer) => this.attemptFrom("a cx.timer.after callback", timer));
    this.attemptFromSetTimeout(cx);
    cx.spawn(async (task) => {
      this.attemptFrom("a cx.spawn task, before its first await", task);
      await task.sleep(100);
      this.attemptFrom("a cx.spawn task, after an await", task);
      await this.answerResume(task);
      // The attempts that run in `render` and in a click handler wait until the resume trials are over: a failure inside a
      // host entry cannot be caught, and must not be taken for an answer about a trial's render.
      this.ready = true;
      task.notify();
      await this.answerSetProps(task);
    });
  }

  /** Tries `set_props` from a `setTimeout` callback, or keeps why that could not be tried. */
  attemptFromSetTimeout(cx) {
    const label = "a setTimeout callback";
    if (typeof setTimeout !== "function") {
      this.attempts.push({ label, phase: "not run", outcome: "setTimeout does not exist" });
      return;
    }
    try {
      setTimeout(() => this.attemptFrom(label, cx), 80);
    } catch (error) {
      this.attempts.push({ label, phase: "not run", outcome: `setTimeout threw: ${messageOf(error)}` });
    }
  }

  /** This copy's own record in the log. */
  log(what, data) {
    return log(this.copy, this.role, what, data);
  }

  /** Calls `set_props` on the child from here, and keeps the phase `cx.phase()` reported and what the call did. */
  attemptFrom(label, cx) {
    const phase = phaseOf(cx);
    let outcome = "ok";
    try {
      this.child.set_props({ tag: label });
    } catch (error) {
      outcome = messageOf(error);
    }
    this.attempts.push({ label, phase, outcome });
  }

  /**
   * A task awaits a promise that a render resolves: where does it resume, and what came in between? The line gives the values
   * (the phase where it resumed, the frames and the pulse callbacks between, the delay) for each kind of trial; it gives no
   * verdict, since a timer that pulses the view would show the same frame counts whenever the task resumed.
   */
  async answerResume(task) {
    const trials = [];
    for (const [kind, count] of Object.entries(TRIAL_COUNTS)) {
      for (let n = 0; n < count; n += 1) trials.push(await this.resumeTrial(task, kind));
    }
    const summary = `${Object.keys(TRIAL_COUNTS)
      .map((kind) => resumeSentence(trials, kind))
      .join("; ")}; clock ${hasPerformance() ? "performance.now" : "Date.now"}`;
    await this.log("q1", {
      ok: trials.some((trial) => trial.kind !== "timer" && trial.resolvedAt !== null),
      summary,
      trials,
    });
  }

  /**
   * Arms one trial of `kind` and returns the promise the task awaits and the pulse timer, when the kind has one. Kind "render"
   * and "render-alone" have the next render resolve the promise ("render-alone" asks for that render with one `notify` and no
   * pulse); kind "timer" resolves it in a timer callback.
   */
  armTrial(task, kind) {
    let release = () => {};
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    this.resolved = null;
    if (kind !== "timer") this.armed = release;
    const pulse =
      kind === "render-alone"
        ? null
        : task.timer.every(PULSE_MS, (timer) => {
            this.pulses += 1;
            timer.notify();
          });
    if (kind === "render-alone") task.notify();
    if (kind === "timer") {
      task.timer.after(40, () => {
        this.resolved = { at: clockMs(), renders: this.renders, pulses: this.pulses };
        release();
      });
    }
    return { gate, pulse };
  }

  /** One trial: what the task saw when it resumed (or why it did not), against what the resolve saw. */
  async resumeTrial(task, kind) {
    const { gate, pulse } = this.armTrial(task, kind);
    const limit = task
      .sleep(TRIAL_LIMIT_MS)
      .then(
        () =>
          `no resume within ${TRIAL_LIMIT_MS} ms${this.resolved === null ? " (the promise was never resolved)" : ""}`,
      );
    const outcome = await Promise.race([gate.then(() => "resumed"), limit]);
    const resumed = { at: clockMs(), phase: phaseOf(task), renders: this.renders, pulses: this.pulses };
    if (pulse !== null) pulse.cancel();
    this.armed = null;
    return trialRecord(kind, outcome, this.resolved, resumed);
  }

  /** The places `set_props` could not be tried from because nothing reached them, as phrases. */
  unreached() {
    const places = [
      [this.clickTried, "an on_click handler (the harness's click never arrived)"],
      [this.layoutTried, "an on_size_change callback (it never fired)"],
      [this.renderTried, "`render` (it was never reached)"],
    ];
    return places.filter(([tried]) => !tried).map(([, phrase]) => phrase);
  }

  /** Waits for the click, then logs every place `set_props` was tried from and what came of it. */
  async answerSetProps(task) {
    const waitedFrom = Date.now();
    while (!this.clickTried && Date.now() - waitedFrom < CLICK_WAIT_MS) await task.sleep(100);
    await task.sleep(300);
    const rows = this.attempts.map((attempt) => ({
      ...attempt,
      updateRan: attempt.outcome === "ok" ? childUpdates.includes(attempt.label) : null,
    }));
    const accepted = rows.filter((row) => row.outcome === "ok").map((row) => row.label);
    const refused = rows.filter((row) => row.outcome !== "ok").map((row) => row.label);
    const missing = this.unreached();
    const summary = `set_props on a retained child: ${rows.map(attemptClause).join("; ")}; accepted from: ${accepted.join(", ") || "nowhere"}; refused from: ${refused.join(", ") || "nowhere"}${missing.length ? `; not exercised: ${missing.join(", ")}` : ""}`;
    await this.log("q2", { ok: missing.length === 0, summary, attempts: rows });
  }

  /** A reading copy's timer: flushes the renders made since the last record, and the driver's duties. */
  tick() {
    this.flushRenders();
    this.logRenderCalls();
    if (!this.driver) return;
    this.watchState();
    void this.watchTrigger();
  }

  /** Logs the renders (and, for a hidden copy, the notifies) made since the last record. */
  flushRenders() {
    if (this.stamps.length === 0 && this.notifies.length === 0) return;
    const { stamps, notifies } = this;
    this.stamps = [];
    this.notifies = [];
    const own = this.role === "hidden" ? { notifies } : {};
    void this.log("renders", { reading: this.reading, stamps, total: this.renders, digest: this.lastDigest, ...own });
  }

  /** Logs what the render-phase calls did, once RENDER_CALL_WAIT_MS have passed since the render that made them. */
  logRenderCalls() {
    if (this.role !== "render-calls" || !this.callsTried || this.callsLogged) return;
    if (Date.now() - this.callsAt < RENDER_CALL_WAIT_MS) return;
    this.callsLogged = true;
    const ok = this.calls.every((call) => call.phase === "render");
    const caveat = ok ? "" : "; a call was not made in a render, so this does not answer the question";
    const summary = `called once each from inside render: ${this.calls.map(renderCallClause).join("; ")}${caveat}`;
    void this.log("q4", { ok, summary, calls: this.calls });
  }

  /** The driver logs panes() when it changes, so a harness can name the panes it opened. */
  watchState() {
    const rows = panes().map((p) => ({
      pane: p.pane,
      tab: p.tab,
      mod: p.mod ?? null,
      name: p.name ?? null,
      focused: p.focused,
    }));
    const text = JSON.stringify(rows);
    if (text === this.lastState) return;
    this.lastState = text;
    void this.log("state", { panes: rows });
  }

  /** The driver writes the shared value when the trigger file changes, in this timer callback. */
  async watchTrigger() {
    const text = await readTextFile(TRIGGER);
    if (text === null || text === this.lastTrigger) return;
    const first = this.lastTrigger === null;
    this.lastTrigger = text;
    // The file's first content is what the harness wrote before the window began; only a later change writes.
    if (first) return;
    const before = Date.now();
    setShared(SHARED_KEY, text.trim());
    void this.log("setshared", { value: text.trim(), before });
  }

  close() {
    return this.log("close", {});
  }

  render(cx) {
    this.renders += 1;
    if (this.role === "phases") return this.renderPhases(cx);
    if (this.role === "render-calls") return this.renderCalls(cx);
    if (this.role === "idle") return div().id("loop-probe-idle").size_full().text_size(11).child("idle");
    this.stamps.push(Date.now());
    this.lastDigest = digest((READERS[this.reading] ?? READERS.none)());
    return div()
      .id("loop-probe-reading")
      .size_full()
      .bg(READING_COLOR)
      .text_size(11)
      .child(`${this.reading} ${this.renders}`);
  }

  /** The render-calls copy's view: the first render tries the two calls, and the later ones only draw. */
  renderCalls(cx) {
    if (!this.callsTried) this.tryRenderCalls(cx);
    return div()
      .id("loop-probe-render-calls")
      .size_full()
      .bg(RENDER_CALLS_COLOR)
      .text_size(11)
      .child(`render calls ${this.copy} renders ${this.renders}`);
  }

  /** One call to try from `render`: its label, the phase reported where it is made, and what it did (set as the call goes). */
  newCall(label, noun, cx) {
    const call = { label, noun, phase: phaseOf(cx), outcome: "accepted", ran: null };
    this.calls.push(call);
    return call;
  }

  /** Calls `cx.timer.after(0, …)` and `cx.spawn(…)` once each from here. Nothing is logged here, only kept for the timer. */
  tryRenderCalls(cx) {
    this.callsTried = true;
    this.callsAt = Date.now();
    const started = this.callsAt;
    const timerCall = this.newCall("cx.timer.after(0, callback)", "callback", cx);
    const spawnCall = this.newCall("cx.spawn(async task)", "task", cx);
    try {
      cx.timer.after(0, (timer) => {
        timerCall.ran = { phase: phaseOf(timer), afterMs: Date.now() - started };
      });
    } catch (error) {
      timerCall.outcome = messageOf(error);
    }
    try {
      cx.spawn(async (task) => {
        spawnCall.ran = { phase: phaseOf(task), afterMs: Date.now() - started };
        await task.sleep(50);
        spawnCall.ran.continuedIn = phaseOf(task);
      });
    } catch (error) {
      spawnCall.outcome = messageOf(error);
    }
  }

  /** Resolves the promise a trial armed, from inside this render, and keeps what it saw. */
  resolveArmed() {
    if (this.armed === null) return;
    const release = this.armed;
    this.armed = null;
    this.resolved = { at: clockMs(), renders: this.renders, pulses: this.pulses };
    release();
  }

  /** The phases copy's view: the child, and the places `set_props` is tried from that only a render, a click or a layout reaches. */
  renderPhases(cx) {
    this.resolveArmed();
    if (this.ready && !this.renderTried) {
      this.renderTried = true;
      this.attemptFrom("`render`", cx);
    }
    return div()
      .id("loop-probe-phases")
      .size_full()
      .bg(PHASES_COLOR)
      .on_click((_event, click) => {
        if (this.clickTried || !this.ready) return;
        this.clickTried = true;
        this.attemptFrom("an on_click handler", click);
      })
      .on_size_change((_size, layout) => {
        if (this.layoutTried) return;
        this.layoutTried = true;
        this.attemptFrom("an on_size_change callback", layout);
      })
      .child(this.child)
      .child(`phases ${this.copy} renders ${this.renders}`);
  }
}
