#!/bin/bash
# Sourced inside the container by herdr.sh and chat-remote-proof.sh, which both read the window through one probe mod: a mod
# that logs what a mod sees of the window to PROBE_LOG each time it changes and every five seconds. The caller sets H (the
# app's command) and PROBE_LOG.
#   install_pane_probe <app home>   writes the probe mod into the app home; the mod runs in a tab opened with
#                                   `tab.new {"mod":"pane-probe"}` and keeps its timer whichever tab is shown
#   probe_now <js>                  a JavaScript expression over the newest record of the window (`d`), printed
#   probe_holds <js>                true when that expression holds
#   probe_settled <js>              probe_now once the probe has had time to log the window as it is now
#   pane_of, chat_panes_in, chat_in_place_of, terminal_back_in, focus_now, panes_log   the questions the toggle's checks ask
# A record holds focused(), panes(), agents() (address, pane, space, tab, status), terminals() (address as written, status,
# state, labels, name, title, program, report), spaces() with their tabs, machines(), the active workspace's id (null for
# Default) and the toggle's shared chat.panes and chat.pane-buttons.

# install_pane_probe <app home>: the probe mod, written into the app home before the plugin's install.
install_pane_probe() {
  mkdir -p "$1/mods/pane-probe"
  printf '{ "place": "none" }\n' > "$1/mods/pane-probe/mod.json"
  cat > "$1/mods/pane-probe/main.js" <<'PROBE'
import { View, div } from "gpui-kit";
import { agents, exec, focused, machines, panes, shared, spaces, terminals } from "herdr";

const LOG = "/tmp/pane-probe.log";

function log(what, data) {
  const line = JSON.stringify({ at: Date.now(), what, ...data });
  return exec("sh", ["-c", 'printf "%s\\n" "$1" >> "$2"', "sh", line, LOG]);
}

export default class PaneProbe extends View {
  last = "";
  loggedAt = 0;

  init(_props, cx) {
    void log("init", {});
    cx.timer.every(300, () => this.watch());
  }

  watch() {
    const focus = focused();
    const state = {
      focused: focus ? { tab: focus.tab, pane: focus.pane, terminal: focus.terminal } : null,
      panes: panes().map(p => ({ pane: p.pane, tab: p.tab, terminal: p.terminal, mod: p.mod ?? null, focused: p.focused, status: p.status ?? null })),
      agents: agents().map(a => ({ address: a.address, pane: a.pane ?? null, space: a.space ?? null, tab: a.tab ?? null, status: a.status })),
      terminals: terminals().map(t => ({ address: String(t.address), status: t.status ?? null, state: t.state ?? null, labels: t.labels ?? null, name: t.name ?? null, title: t.title ?? null, program: t.program ?? null, report: t.report ?? null })),
      spaces: spaces().map(s => ({ id: s.id, name: s.name, machine: s.machine ?? null, tabs: s.tabs.map(t => ({ id: t.id, index: t.index, name: t.name })) })),
      machines: machines().map(m => ({ name: m.name, layout: m.layout })),
      active: shared("workspaces.active") ?? null,
      chatPanes: shared("chat.panes") ?? null,
      paneButtons: shared("chat.pane-buttons") ?? null,
    };
    const text = JSON.stringify(state);
    // The same state is logged again every five seconds, so a quiet log still shows the probe was looking.
    if (text === this.last && Date.now() - this.loggedAt < 5000) return;
    this.last = text;
    this.loggedAt = Date.now();
    void log("state", state);
  }

  render() {
    return div().id("pane-probe").size_full().child("probe");
  }
}
PROBE
}

# probe_now <js>: a JavaScript expression over the probe's newest record of the window (`d`), printed.
probe_now() {
  grep '"what":"state"' "$PROBE_LOG" | tail -1 | node -e 'const d = JSON.parse(require("fs").readFileSync(0, "utf8")); console.log(eval(process.argv[1]))' "$1"
}

# probe_holds <js>: true when the expression holds for the probe's newest record.
probe_holds() {
  [ "$(probe_now "Boolean($1)")" = true ]
}

# probe_settled <js>: probe_now once the probe has had time to log the window as it is now (it looks every 300 ms).
probe_settled() {
  sleep 1.2
  probe_now "$1"
}

# pane_of <terminal>: the pane that shows the terminal; empty when none does.
pane_of() {
  probe_now "(d.panes.find(p => p.terminal === \"$1\") || {}).pane || \"\""
}

# chat_panes_in <tab>: the chat panes of the tab, separated by spaces.
chat_panes_in() {
  probe_now "d.panes.filter(p => p.tab === \"$1\" && p.mod === \"chat-view\").map(p => p.pane).join(\" \")"
}

# chat_in_place_of <terminal> <tab>: true once the tab holds a chat pane and no pane shows the terminal.
chat_in_place_of() {
  probe_holds "d.panes.some(p => p.tab === \"$2\" && p.mod === \"chat-view\") && !d.panes.some(p => p.terminal === \"$1\")"
}

# terminal_back_in <terminal> <tab>: true once a pane of the tab shows the terminal and the tab holds no chat pane.
terminal_back_in() {
  probe_holds "d.panes.some(p => p.tab === \"$2\" && p.terminal === \"$1\") && !d.panes.some(p => p.tab === \"$2\" && p.mod === \"chat-view\")"
}

# focus_now: the pane focused() names with what it shows, and the pane the app's status names.
focus_now() {
  local described status_pane
  described=$(probe_now '!d.focused ? "nothing" : d.focused.pane + " (" + (d.focused.terminal !== null ? "terminal " + d.focused.terminal : ((d.panes.find(p => p.pane === d.focused.pane) || {}).mod || "no terminal") + " pane") + ")"')
  status_pane=$($H status | node -e 'console.log(JSON.parse(require("fs").readFileSync(0, "utf8")).focused_pane)')
  echo "focused() names $described; the app's status names pane $status_pane"
}

# panes_log <label> <tab>: the panes() rows of the tab and the focus, as the probe sees them now.
panes_log() {
  echo "panes() of tab $2 $1:"
  probe_settled "d.panes.filter(p => p.tab === \"$2\").map(p => \"    \" + p.pane + \" terminal=\" + p.terminal + \" mod=\" + p.mod + \" focused=\" + p.focused).join(\"\\n\")"
  echo "  $(focus_now)"
}
