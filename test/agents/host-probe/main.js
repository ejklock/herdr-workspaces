// A mod that asks, from inside Herdr, two things about copies of one mod: whether they share module state while they are
// alive together, and whether a copy that a layout block starts (with a prop and no size) draws its view and runs its own
// timer with no pane of the mod open. Plain JavaScript, no build. One JSON line per record, appended to LOG; each copy tags
// its lines with its own `copy`, its `n` (the module counter's value when it started) and its `role` (the `role` prop: the
// layout block's is "host", a pane's is "pane").
//
// The module keeps state on purpose, because whether copies share it is the question: a counter, an object made at load and
// the list of live copies. Whether Herdr loads the file once or once per copy decides what each copy sees of them.
//   counter     bumped by every copy's `init`; a copy whose `n` is greater than 1 saw an earlier copy bump it
//   loadObject  made when the file loads; `token` is its random value
//   copies      one entry per live copy: {copy, role, loadObject}, added by `init` and removed by `close`
//
// Records:
//   load    the file was evaluated: the module's token
//   init    a copy started: its `n`, role, props() and the props its constructor was given, the module's token, the other
//           copies in the list (`seen`) and whether their entries hold this module's loadObject (`sameObject`)
//   tick    the view-owned `cx.timer.every(TICK_MS)` fired: the copy's tick count, the copies in the list, whether every
//           entry holds this module's loadObject, and how many times the copy's `render` ran
//   storage the keys of `localStorage` that start with PREFIX and the value of the shared key, at init and every
//           STORAGE_EVERY ticks; each copy writes a key of its own and the shared key at init
//   state   panes() (pane id, tab, mod, terminal) each time it changes, so a harness can name the panes to close
//   size    the copy's own width and height in logical px, each time they change
//   close   the host closed the copy
import { View, div } from "gpui-kit";
import { exec, panes, props } from "herdr";

const LOG = "/tmp/host-probe.log";
const TICK_MS = 250;
const STORAGE_EVERY = 20;
const PREFIX = "host-probe.";
const SHARED_KEY = `${PREFIX}last-writer`;
// What each role's view is painted with, so a shot shows whether a block takes space: the layout block's is magenta, a pane's cyan.
const HOST_COLOR = "#ff00ff";
const PANE_COLOR = "#00ffff";

let counter = 0;
const loadObject = { token: Math.random().toString(36).slice(2, 10) };
const copies = [];

/** One line of the log, appended with a shell so it works wherever the app runs. */
function log(copy, what, data) {
  const line = JSON.stringify({ at: Date.now(), copy, what, ...data });
  return exec("sh", ["-c", 'printf "%s\\n" "$1" >> "$2"', "sh", line, LOG]);
}

/** The ids of the copies in the module's list. */
function liveCopies() {
  return copies.map((entry) => entry.copy);
}

/** The keys of `localStorage` that start with PREFIX, sorted. */
function probeKeys() {
  const keys = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const key = localStorage.key(i);
    if (key !== null && key.startsWith(PREFIX)) keys.push(key);
  }
  return keys.sort();
}

void log("module", "load", { token: loadObject.token });

export default class HostProbe extends View {
  copy = Math.random().toString(36).slice(2, 6);
  n = 0;
  role = "pane";
  ticks = 0;
  renders = 0;
  size = "";
  lastState = "";

  init(viewProps, cx) {
    counter += 1;
    this.n = counter;
    const own = props() ?? null;
    this.role = (own && own.role) || (viewProps && viewProps.role) || "pane";
    const others = copies.slice();
    copies.push({ copy: this.copy, role: this.role, loadObject });
    void log(this.copy, "init", {
      n: this.n,
      role: this.role,
      props: own,
      viewProps: viewProps ?? null,
      token: loadObject.token,
      seen: others.map((entry) => entry.copy),
      sameObject: others.every((entry) => entry.loadObject === loadObject),
    });
    localStorage.setItem(`${PREFIX}${this.copy}`, this.role);
    localStorage.setItem(SHARED_KEY, this.copy);
    this.logStorage("init");
    cx.timer.every(TICK_MS, () => this.tick());
  }

  tick() {
    this.ticks += 1;
    void log(this.copy, "tick", {
      n: this.n,
      role: this.role,
      k: this.ticks,
      live: liveCopies(),
      sameObject: copies.every((entry) => entry.loadObject === loadObject),
      renders: this.renders,
    });
    if (this.ticks % STORAGE_EVERY === 0) this.logStorage("tick");
    this.watchState();
  }

  logStorage(when) {
    void log(this.copy, "storage", { when, keys: probeKeys(), lastWriter: localStorage.getItem(SHARED_KEY) });
  }

  watchState() {
    const rows = panes().map((p) => ({ pane: p.pane, tab: p.tab, mod: p.mod ?? null, terminal: p.terminal ?? null }));
    const text = JSON.stringify(rows);
    if (text === this.lastState) return;
    this.lastState = text;
    void log(this.copy, "state", { panes: rows });
  }

  close() {
    const at = copies.findIndex((entry) => entry.copy === this.copy);
    if (at >= 0) copies.splice(at, 1);
    return log(this.copy, "close", { live: liveCopies() });
  }

  render() {
    this.renders += 1;
    const color = this.role === "host" ? HOST_COLOR : PANE_COLOR;
    return div()
      .id("host-probe")
      .size_full()
      .bg(color)
      .on_size_change((size) => {
        const text = `${Math.round(size.width)}x${Math.round(size.height)}`;
        if (text === this.size) return;
        this.size = text;
        void log(this.copy, "size", { size: text });
      })
      .child(`probe ${this.copy} ${this.role}`);
  }
}
