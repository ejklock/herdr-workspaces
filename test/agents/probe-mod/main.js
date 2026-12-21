// A mod that draws its own name and size and writes what a mod can see to a log file, so a harness can read it back: the
// props the copy was given, the focused pane, every pane, every terminal, and what `run("tab.new")` resolves to. One JSON
// line per record, appended to LOG; each copy of the mod tags its lines with its own `copy`.
//
// Records:
//   init                props() and the props the view was constructed with, once per copy
//   state               focused(), the tabs' ids, panes() and the terminals' addresses, each time they change (a timer checks; a copy
//                       in a tab that is not shown keeps its timer, so the log follows the window whatever tab is shown)
//   size                the copy's own width and height in logical px, each time they change
//   tab-new             what run("tab.new", ...) returned, and whether it was null
//   tab-new-terminals   terminals() once the new terminal is in the list: each row's keys and its `argv`
// Command (`<app> do probe-view.tab-new`, delivered to the copy that is shown): runs
// run("tab.new", { argv: ["sleep", "infinity"], name: "probe-tab", focus: true }) and logs the two records above.
import { View, div } from "gpui-kit";
import { exec, focused, nextCommand, panes, props, run, spaces, terminals } from "herdr";

const LOG = "/tmp/pane-probe.log";
const WATCH_MS = 300;
const TAB_SETTLE_MS = 1500;

/** One line of the log, appended with a shell so it works wherever the app runs. */
function log(copy, what, data) {
  const line = JSON.stringify({ at: Date.now(), copy, what, ...data });
  return exec("sh", ["-c", 'printf "%s\\n" "$1" >> "$2"', "sh", line, LOG]);
}

/** The pane fields a layout question needs, in the order Herdr lists the panes. */
function paneRows() {
  return panes().map((p) => ({
    pane: p.pane,
    tab: p.tab,
    terminal: p.terminal,
    mod: p.mod ?? null,
    title: p.title,
    focused: p.focused,
  }));
}

/** Each terminal's address, the keys its row carries and its `argv`, which the typings promise. */
function terminalRows() {
  return terminals().map((t) => ({ address: t.address, keys: Object.keys(t).sort(), argv: t.argv ?? null }));
}

export default class PaneProbe extends View {
  copy = Math.random().toString(36).slice(2, 6);
  size = "";
  lastState = "";

  init(viewProps, cx) {
    void log(this.copy, "init", { viewProps: viewProps ?? null, props: props() ?? null });
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await nextCommand();
        if (command === "tab-new") await this.tabNew(cx);
        else await log(this.copy, "command", { command });
      }
    });
    cx.timer.every(WATCH_MS, () => this.watchState());
  }

  watchState() {
    const tabs = spaces().flatMap((space) => space.tabs.map((tab) => tab.id));
    const state = { focused: focused(), tabs, panes: paneRows(), terminals: terminals().map((t) => t.address) };
    const text = JSON.stringify(state);
    if (text === this.lastState) return;
    this.lastState = text;
    void log(this.copy, "state", state);
  }

  async tabNew(cx) {
    const result = run("tab.new", { argv: ["sleep", "infinity"], name: "probe-tab", focus: true });
    await log(this.copy, "tab-new", { result, type: typeof result, isNull: result === null });
    await cx.sleep(TAB_SETTLE_MS);
    await log(this.copy, "tab-new-terminals", { terminals: terminalRows() });
  }

  render() {
    return div()
      .id("pane-probe")
      .size_full()
      .on_size_change((size) => {
        const text = `${Math.round(size.width)}x${Math.round(size.height)}`;
        if (text === this.size) return;
        this.size = text;
        void log(this.copy, "size", { size: text });
      })
      .child(`probe ${this.copy}`);
  }
}
