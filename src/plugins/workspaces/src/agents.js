// Agents in grouped or priority views; parents take their most urgent sub-agent's place.
// A viewed done agent stays in Done until left.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import {
  agents,
  terminals,
  panes,
  focused,
  spaces,
  run,
  theme,
  settings,
  shared,
  setShared,
  openOverlay,
  closeOverlay,
  props,
  window,
  layout,
} from "herdr";
// `layoutOptions` came in Herdr 0.1.21; a named import of it would stop the mod loading on an older Herdr.
import * as host from "herdr";
import { runHost } from "#adapters/host.ts";
import { CHAT_PANES_SHARED } from "@herdr-ade/kernel";
import { badgeFill, statusLook } from "@herdr-ade/look";
import {
  CARD_STYLES,
  cardFooter,
  cardStyleFromLayout,
  cardTarget,
  cardTitle,
  clampTitle,
  elapsedText,
  isAgentTerminal,
  kidAsAgent,
  liveLine,
  monogram,
} from "#kernel/card.ts";
import { visibleAgents, withChatAgents } from "#kernel/rows.ts";
import { followWorkspaceStore } from "./switcher.js";
import { find, narrow, toggleSidebar } from "./sidebar.js";

const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

function lead(tab, all = panes()) {
  const mine = all.filter((p) => p.tab === tab.id && p.terminal);
  return mine.find((p) => p.program?.agent) ?? mine.find((p) => p.focused) ?? mine[0];
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  const telling =
    live &&
    live !== prog &&
    !/^[~/]|^[A-Za-z]:\\/.test(live) &&
    !live.includes("@") &&
    live.toLowerCase() !== l?.program?.key;
  return tab.name === prog && telling ? live : tab.name;
}
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
const kidStatus = (k, listed) => {
  const s = listed.get(k.address) ?? k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
// The style is chosen in Settings > Look; the cards' 1 s tick draws a new choice within a second.
const cardStyle = () => cardStyleFromLayout(host.layoutOptions);
// The activity card's bar while the agent works: a segment of SWEEP_WIDTH px sweeps along the track, 1.6 s there and
// back. The track is the sidebar's width less the card's margins and padding (CARD_INSET), so it follows a resize.
const SWEEP_WIDTH = 56;
const CARD_INSET = 38;
const sweep = () => ({
  from: 0,
  to: Math.max(0, (shared("sidebar.width") ?? 268) - CARD_INSET - SWEEP_WIDTH),
  period: 1600,
  easing: "ease-in-out",
});
// The task card's padding, the gap between its lines and the space above and below it, in px: the cards breathe apart
// without a border between them.
const TASK_PAD_X = 12;
const TASK_PAD_Y = 9;
const TASK_LINE_GAP = 4;
const TASK_MARGIN_Y = 1;
// The task card's title wraps on up to two lines, cut before the kit wraps it: about TITLE_CHAR px per character of the
// 13.5 px semibold face, across the sidebar's width less the list's padding (LIST_INSET) and the card's own.
const TITLE_CHAR = 7.2;
const LIST_INSET = 16;
// A working agent's three dots pulse in turns: the outer two brighten while the middle one dims, 1.2 s there and back.
/** @type {{ period: number, easing: "ease-in-out" }} */
const DOT_PULSE = { period: 1200, easing: "ease-in-out" };
// The time's box on the task card, in px: three monospaced characters ("59s", "12m") right-aligned, so the logo before it
// stays put while the time grows each second.
const TIME_WIDTH = 24;
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };

// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

export default class Agents extends View {
  init(_props, cx) {
    if (props()?.sortMenu) return;
    followWorkspaceStore(this, cx);
    this.folded = new Set();
    // Each agent's last state and when it changed (ms), kept across restarts.
    this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}");
    this.pins = JSON.parse(localStorage.getItem("pins") ?? "[]");
    // The cards' times tick each second, but only while the window is in front and the cards (not the rail) are drawn.
    cx.timer.every(1000, (cx) => {
      if (window()?.visible !== false && !narrow()) cx.notify();
    });
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed))
      if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  setPins(pins) {
    this.pins = pins;
    localStorage.setItem("pins", JSON.stringify(pins));
  }

  // Drops pins of agents that ended. Only for machines the list has heard from:
  // right after a start, or while a machine connects, its agents aren't listed yet.
  prunePins(all) {
    const machine = (addr) => (addr.includes("/") ? addr.split("/")[0] : "");
    const heard = new Set(all.map((k) => machine(k.address)));
    const live = new Set(all.filter((k) => k.state === "live").map((k) => k.address));
    const kept = this.pins.filter((p) => !heard.has(machine(p)) || live.has(p));
    if (kept.length !== this.pins.length) this.setPins(kept);
  }

  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  // Looking at a done agent makes it idle; it stays with Done until you leave
  // it rather than drop away under you. Any other change moves it at once.
  hold(list) {
    const cur = list.find((a) => a.focused);
    const same = cur && cur.address === this.held?.address;
    // Arriving, or any change but done turning idle, sets what it was.
    if (!same || cur.status !== "idle") this.held = cur ? { address: cur.address, rank: RANK[cur.status] ?? 0 } : null;
  }

  rank(a) {
    const sawDone = a.address === this.held?.address && this.held.rank === RANK.done && a.status === "idle";
    return sawDone ? RANK.done : (RANK[a.status] ?? 0);
  }

  // The Agents section's menu: how the list is sorted, and the cards' style, whose row opens Settings > Look where it is
  // chosen (a mod reads the layout's options but cannot write them).
  optionsMenu(t) {
    const pick = (key, value) => () => {
      setShared(key, value);
      closeOverlay(props().overlay);
    };
    const openLook = () => {
      closeOverlay(props().overlay);
      run("app.settings", { section: "look" });
    };
    const style = CARD_STYLES.find((s) => s.id === cardStyle());
    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(this.menuHeading(t, "Sort agents"))
      .children(
        SORTS.map((s) =>
          this.menuRow(t, `sort-${s.id}`, s.label, s.icon, s.id === sortOf().id, pick("agents.sort", s.id)),
        ),
      )
      .child(div().h(1).mx(8).my(4).bg(t.border))
      .child(this.menuHeading(t, "Card style"))
      .child(this.menuRow(t, "style-settings", `${style.label} · Settings`, null, false, openLook));
  }

  menuHeading(t, text) {
    return div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child(text);
  }

  // One choice of the menu: its icon when it has one, its label, and a check when it is the current one.
  menuRow(t, id, label, iconName, on, choose) {
    return h_flex()
      .id(id)
      .h(31)
      .px(8)
      .gap(9)
      .rounded(7)
      .items_center()
      .text_color(t.foreground)
      .hover((el) => el.bg(t.hover))
      .on_click(choose)
      .when(Boolean(iconName), (el) =>
        el.child(svg(`mods/workspace-chrome/${iconName}.svg`).size(14).flex_none().text_color(t.muted)),
      )
      .child(div().flex_1().child(label))
      .when(on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)));
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  tree(all, addr, lead = []) {
    const kids = all.filter((k) => k.parent === addr && k.state === "live");
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      return [{ t: k, lines: [...lead, last ? "└" : "├"] }, ...this.tree(all, k.address, [...lead, last ? "" : "│"])];
    });
  }

  // The live terminals under agents that are agents themselves and have no pane, with the status their cards show, so their
  // time in that status is kept as a listed agent's is.
  kidAgents(all) {
    return all
      .filter((k) => k.parent && k.state === "live" && isAgentTerminal(k) && !this.listed.has(k.address))
      .map((k) => ({ address: k.address, status: kidStatus(k, this.listed) }));
  }

  // A sub-agent that is an agent itself (it reports what it is) as a card like its parent's, indented by its depth in the tree.
  kidCard(t, s, parent, row, shown) {
    const kid = kidAsAgent(s.t, parent, kidStatus(s.t, this.listed), shown);
    return h_flex()
      .id(`kid-${kid.address}`)
      .flex_none()
      .pl(14 * s.lines.length)
      .child(div().w(2).flex_none().self_stretch().my(8).mr(4).rounded_full().bg(t.input))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .child(row(kid, 0, [])),
      );
  }

  subRow(t, s, shown, compact) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(39)
      .pr(8)
      .rounded(8)
      .h(26)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => this.peek(k.address))
      .children(
        s.lines.map((l) =>
          div()
            .self_start()
            .mt(-4)
            .w(9)
            .h(17)
            .mr(4)
            .flex_none()
            .when(Boolean(l), (el) => el.border_l(1.5).border_color(t.input))
            .when(l === "└" || l === "├", (el) => el.border_b(1.5).rounded_bl(6)),
        ),
      )
      .when(Boolean(pic), (el) => el.child(div().mr(8).child(pic)))
      .child(
        div()
          .flex_1()
          .truncate()
          .text_color(on ? t.foreground : t.muted)
          .child(k.name || k.template || k.program?.name || k.address),
      )
      .child(this.status(t, { status: st }, compact, `row-${k.address}`));
  }

  // compact: a ! for blocked where a header already says "Needs you". key names the spinner, so the redraw each second
  // and a row that moves keep its turn going instead of starting it again.
  status(t, a, compact, key) {
    const color = t[a.status] ?? t.dim;
    if (a.status === "working")
      return svg("mods/workspace-chrome/spinner.svg")
        .id(`status-spin-${key}`)
        .size(12)
        .mx(1)
        .flex_none()
        .text_color(t.working)
        .spin(900);
    if (a.status === "blocked" && compact)
      return div()
        .size(14)
        .flex_none()
        .rounded(4)
        .bg(t.blocked + "26")
        .text_size(10.5)
        .font_bold()
        .text_color(t.blocked)
        .flex()
        .items_center()
        .justify_center()
        .child("!");
    if (a.status === "blocked")
      return div()
        .flex_none()
        .px(6)
        .h(18)
        .rounded(5)
        .bg(t.blocked + "26")
        .text_size(10.5)
        .font_semibold()
        .text_color(t.blocked)
        .flex()
        .items_center()
        .child("Needs you");
    // Idle: a ring; done: a dot.
    if (a.status === "idle")
      return div()
        .size(7)
        .mx(3)
        .flex_none()
        .rounded(4)
        .border(1.5)
        .border_color(t.idle ?? t.dim);
    return div()
      .size(7)
      .mx(3)
      .flex_none()
      .rounded(4)
      .bg(a.status === "done" ? color : t.dim + "00");
  }

  render(_cx) {
    const t = theme();
    if (props()?.sortMenu) return this.optionsMenu(t);
    const collapsed = narrow();
    const sort = sortOf();
    const all = terminals();
    // An agent whose pane turned into its chat is parked behind the chat pane, which agents() leaves out.
    const every = withChatAgents(agents(), all, panes(), spaces(), shared(CHAT_PANES_SHARED));
    let list = visibleAgents(this.store, shared("workspaces.active"), every, spaces());
    this.listed = new Map(every.map((a) => [a.address, a.status]));
    const shown = focused()?.agent;
    const now = Date.now();
    this.track([...every, ...this.kidAgents(all)], now);
    this.hold(every);
    const byPriority = sort.id === "priority";
    const urgency = new Map(
      list.map((a) => [
        a.address,
        Math.max(this.rank(a), ...this.tree(all, a.address).map((s) => RANK[kidStatus(s.t, this.listed)] ?? 0)),
      ]),
    );
    const rankOf = (a) => urgency.get(a.address);
    if (byPriority)
      list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    this.prunePins(all);
    const pinned = this.pins.map((p) => list.find((a) => a.address === p)).filter(Boolean);
    const rest = list.filter((a) => !this.pins.includes(a.address));
    list = [...pinned, ...rest];
    runHost({ verb: "setAgentOrder", addresses: list.map((a) => a.address) });

    const branches = new Map(panes().map((p) => [p.pane, p.branch]));

    // The chat toggle's block is in the layout only where the agents plugin is installed.
    const chat = Boolean(find(layout(), "chat-toggle"));

    return this.frame({
      t,
      collapsed,
      sort,
      byPriority,
      shown,
      all,
      now,
      list,
      pinned,
      rest,
      rankOf,
      branches,
      style: cardStyle(),
      chat,
    });
  }

  // The list's rows under the panel's header and footer.
  frame(c) {
    const { t, collapsed, sort, list } = c;
    const rows = this.agentRows(c);
    return this.panel(t, collapsed, sort, list, rows);
  }

  // The rows of the list: each group's header (none for a space's group), then its agents with their sub-agents.
  agentRows(c) {
    const { t, collapsed, byPriority, shown, all, list } = c;
    const { label, detail } = this.labels(list);
    const row = this.rowOf({ ...c, label, detail });
    const withKids = (a, i) => {
      const subs = collapsed ? [] : this.tree(all, a.address);
      const r = row(a, i, subs);
      if (this.folded.has(a.address)) return [r];
      return [
        r,
        ...subs.map((s) =>
          isAgentTerminal(s.t) ? this.kidCard(t, s, a, row, shown) : this.subRow(t, s, shown, byPriority),
        ),
      ];
    };
    return this.groupRows(c, withKids);
  }

  // The fold chevron; folded, the count too, colored by the most urgent one.
  foldOf(t) {
    return (a, subs) => {
      const sts = subs.map((s) => kidStatus(s.t, this.listed));
      const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      const open = !this.folded.has(a.address);
      return div()
        .id(`fold-${a.address}`)
        .h(18)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(11)
        .text_color(open ? t.dim : (t[top] ?? t.dim))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          if (open) this.folded.add(a.address);
          else this.folded.delete(a.address);
          cx.notify();
        })
        .child(
          svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`)
            .size(11)
            .flex_none(),
        )
        .when(!open, (el) => el.child(String(subs.length)));
    };
  }

  labels(list) {
    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    const tabs = spaces().flatMap((s) => s.tabs);
    const label = (a) => {
      const tab = tabs.find((tab) => tab.id === a.tab);
      return tab ? title(tab, lead(tab)) : a.title || a.program?.name || "";
    };
    const detail = new Map(list.map((a) => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    const seen = {};
    for (const a of list) {
      const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`;
      seen[k] = (seen[k] ?? 0) + 1;
    }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }
    return { label, detail };
  }

  collapsedRow(t, a, i) {
    return h_flex()
      .id(`ag-${a.address}`)
      .h(26)
      .px(8)
      .flex_none()
      .items_center()
      .gap(4)
      .hover((s) => s.bg(t.hover))
      .on_click(() => run("pane.focus", { pane: a.pane }))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .whitespace_nowrap()
          .text_right()
          .text_color(t.muted)
          .child(String(i + 1)),
      )
      .child(
        h_flex()
          .w(14)
          .flex_none()
          .items_center()
          .justify_center()
          .child(this.status(t, a, true, `rail-${a.address}`)),
      );
  }

  // A small icon button on a card; its click does not reach the card's own click.
  actionButton(t, id, tip, iconPath, act) {
    return div()
      .id(id)
      .flex_none()
      .p(3)
      .rounded(5)
      .text_color(t.dim)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(tip)
      .on_click((_e, cx) => {
        cx.stop_propagation();
        act(cx);
      })
      .child(svg(iconPath).size(13));
  }

  // The card stops showing its hover actions: after an action or a click the card may move, hide or change under the pointer, and no hover-out comes.
  endHover(cx) {
    this.hovered = null;
    cx.notify();
  }

  pinButton(t, a, isPinned) {
    return this.actionButton(
      t,
      `pin-${a.address}`,
      isPinned ? "Unpin" : "Pin to the top",
      `mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`,
      (cx) => {
        this.setPins(isPinned ? this.pins.filter((p) => p !== a.address) : [...this.pins, a.address]);
        this.endHover(cx);
      },
    );
  }

  // Focuses the agent's pane, which a click on its card and the Terminal action both do.
  focusAgent(a, cx) {
    run("pane.focus", { pane: a.pane });
    this.endHover(cx);
  }

  // The task card's hover actions: Chat (only where the agents plugin is installed), Terminal and Pin. An agent shown in
  // its chat (a.chat) has the chat pane as its pane: Chat focuses it, and Terminal turns it back into the terminal.
  cardActions(t, a, { chat, isPinned }) {
    return h_flex()
      .flex_none()
      .gap(1)
      .items_center()
      .when(chat, (el) =>
        el.child(
          this.actionButton(t, `chat-${a.address}`, "Chat", "mods/workspaces/message-square.svg", (cx) => {
            // The chat toggle acts on the focused pane, so the agent's pane takes the focus first and the toggle parks the terminal.
            this.focusAgent(a, cx);
            if (!a.chat) run("chat.toggle");
          }),
        ),
      )
      .child(
        this.actionButton(t, `terminal-${a.address}`, "Terminal", "mods/workspaces/terminal.svg", (cx) => {
          this.focusAgent(a, cx);
          if (a.chat) run("chat.toggle");
        }),
      )
      .child(this.pinButton(t, a, isPinned));
  }

  // The program's icon; with sub-agents, clicking it folds them.
  iconCell(a, pic, subs) {
    return div()
      .id(`agent-fold-${a.address}`)
      .flex_none()
      .when(subs.length > 0, (el) =>
        el.on_click((_e, cx) => {
          cx.stop_propagation();
          if (this.folded.has(a.address)) this.folded.delete(a.address);
          else this.folded.add(a.address);
          cx.notify();
        }),
      )
      .child(pic);
  }

  // What both card styles share: the focus highlight over the card's resting background, hover tracking (for the actions) and the click that focuses the agent.
  cardFrame(t, a, base, resting) {
    return base
      .id(`ag-${a.address}`)
      .flex_none()
      .when(a.focused || Boolean(resting), (el) => el.bg(a.focused ? t.selected : resting))
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_hover((on, cx) => {
        if (on) this.hovered = a.address;
        else if (this.hovered === a.address) this.hovered = null;
        cx.notify();
      })
      .on_click((_e, cx) => (cardTarget(a).kind === "peek" ? this.peek(a.address) : this.focusAgent(a, cx)));
  }

  // The mark that leads a task card's live line and says the agent's status: three dots pulsing in turns while it works,
  // a question mark on a tinted square while it waits for the person, a check once it is done, a hollow dot while idle.
  // The dots are named by the agent, so the sidebar's redraw each second keeps them pulsing.
  liveMark(t, a, color) {
    if (a.status === "working") {
      return h_flex()
        .flex_none()
        .gap(2)
        .items_center()
        .children(
          [0, 1, 2].map((i) =>
            div()
              .id(`ag-dot-${a.address}-${i}`)
              .size(4)
              .rounded_full()
              .bg(color)
              .loop("opacity", i === 1 ? { from: 1, to: 0.25, ...DOT_PULSE } : { from: 0.25, to: 1, ...DOT_PULSE }),
          ),
        );
    }
    if (a.status === "blocked") {
      return div()
        .size(14)
        .flex_none()
        .rounded(4)
        .bg(color + "29")
        .flex()
        .items_center()
        .justify_center()
        .text_size(10)
        .font_bold()
        .text_color(color)
        .child("?");
    }
    if (a.status === "done") return svg("mods/workspaces/check.svg").size(12).flex_none().text_color(color);
    return div().size(6).mx(1).flex_none().rounded_full().border(1).border_color(t.dim);
  }

  // The terminal's monospaced face for an element, when the app names one; else the element as it is.
  inMono(el) {
    const mono = String(settings()?.font_family ?? "");
    return mono === "" ? el : el.font_family(mono);
  }

  // The task card's live line: the status mark, the live text (in the status color while the agent waits for the
  // person), the agent's logo (its monogram when the program has no icon; a click folds the sub-agents), the fold, the
  // pin and the time in its fixed box, which the actions replace while the pointer is over the card.
  taskLiveRow(t, a, card, color) {
    const { live, elapsed, subs, fold, isPinned } = card;
    const hovered = this.hovered === a.address && cardTarget(a).kind === "pane";
    const pic =
      icon(a.program, 12, t.dim) ?? div().text_size(9).font_bold().text_color(t.dim).child(monogram(a.program?.name));
    return h_flex()
      .h(16)
      .gap(6)
      .items_center()
      .min_w(0)
      .child(this.liveMark(t, a, color))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(11.5)
          .text_color(a.status === "blocked" ? color : t.muted)
          .child(live),
      )
      .child(this.iconCell(a, pic, subs))
      .when(subs.length > 0, (el) => el.child(fold(a, subs)))
      .when(!hovered && isPinned, (el) =>
        el.child(svg("mods/workspace-chrome/pin.svg").size(12).flex_none().text_color(t.dim)),
      )
      .when(!hovered && Boolean(elapsed), (el) =>
        el.child(
          this.inMono(div().w(TIME_WIDTH).flex_none().text_right().text_size(11).text_color(color).child(elapsed)),
        ),
      )
      .when(hovered, (el) => el.child(this.cardActions(t, a, card)));
  }

  // The task card's last line, in the terminal's monospaced face: the space's badge and name, the machine and the branch.
  taskWhereRow(t, a, card) {
    const foot = cardFooter(a.address, card.branch);
    const tag = (iconName, text) =>
      h_flex()
        .flex_none()
        .max_w(72)
        .gap(3)
        .items_center()
        .child(svg(`mods/workspace-chrome/${iconName}.svg`).size(11).flex_none())
        .child(div().min_w(0).truncate().child(text));
    return this.inMono(h_flex().h(16).gap(6).items_center().min_w(0).text_size(11).text_color(t.muted))
      .child(
        h_flex()
          .size(14)
          .flex_none()
          .rounded(4)
          .bg(card.fill)
          .items_center()
          .justify_center()
          .text_size(8)
          .font_bold()
          .text_color("#ffffff")
          .child(monogram(a.space_name)),
      )
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .child(a.space_name || ""),
      )
      .child(tag(foot.machine.icon, foot.machine.name))
      .when(Boolean(foot.branch), (el) => el.child(tag("git-branch", foot.branch)));
  }

  // The task style: three lines with no status icon. The task's title leads, on up to two lines across the whole card
  // (the program's name once when no title is left); then the live line (`taskLiveRow`) and the space, machine and branch
  // (`taskWhereRow`). It shows what the activity card shows, laid out otherwise.
  taskCard(t, a, card) {
    const color = t[statusLook(a.status).color] ?? t.muted;
    const perLine = Math.floor(((shared("sidebar.width") ?? 268) - LIST_INSET - 2 * TASK_PAD_X) / TITLE_CHAR);
    const heading = div()
      .w_full()
      .max_h(36)
      .overflow_hidden()
      .text_size(13.5)
      .line_height("18px")
      .font_semibold()
      .text_color(a.status === "idle" && !a.focused ? t.muted : t.foreground)
      .child(clampTitle(card.title || a.program?.name || "", perLine));
    return this.cardFrame(t, a, v_flex().px(TASK_PAD_X).py(TASK_PAD_Y).my(TASK_MARGIN_Y).gap(TASK_LINE_GAP).rounded(8))
      .child(heading)
      .child(this.taskLiveRow(t, a, card, color))
      .child(this.taskWhereRow(t, a, card));
  }

  // The activity style: a card in soft relief. Header: logo, title, status in a pill. A monospace well with the live line.
  // Footer: the space's badge and name, the time, the machine and the branch (the pin while the pointer is over the card).
  // A thin bar at the bottom runs while the agent works.
  activityCard(t, a, card) {
    const { title, live, branch, elapsed, fill, subs, fold, isPinned } = card;
    const look = statusLook(a.status);
    const color = t[look.color] ?? t.muted;
    const foot = cardFooter(a.address, branch);
    const pic = icon(a.program, 16, t.foreground);
    const mono = String(settings()?.font_family ?? "");
    const pill = h_flex()
      .flex_none()
      .h(18)
      .px(7)
      .gap(5)
      .rounded_full()
      .items_center()
      .bg(color + "26")
      .text_size(10.5)
      .font_semibold()
      .text_color(color)
      .child(div().size(6).flex_none().rounded_full().bg(color))
      .child(look.label);
    const well = h_flex()
      .w_full()
      .h(26)
      .px(8)
      .flex_none()
      .items_center()
      .rounded(6)
      .bg(t.chrome)
      .text_size(11.5)
      .text_color(t.muted)
      .when(mono !== "", (el) => el.font_family(mono))
      .child(div().min_w(0).truncate().child(live));
    const bar = div()
      .relative()
      .w_full()
      .h(2)
      .flex_none()
      .rounded_full()
      .overflow_hidden()
      .bg(t.border)
      .when(a.status === "working", (el) =>
        el.child(
          div()
            .absolute()
            .top(0)
            .left(0)
            .w(SWEEP_WIDTH)
            .h(2)
            .rounded_full()
            .bg(color)
            .id(`ag-sweep-${a.address}`)
            .loop("left", sweep()),
        ),
      );
    return this.cardFrame(
      t,
      a,
      v_flex().mt(3).mb(3).h(110).p(10).gap(8).rounded(10).border(1).border_color(t.border),
      t.raised,
    )
      .child(
        h_flex()
          .h(20)
          .gap(8)
          .items_center()
          .flex_none()
          .when(Boolean(pic), (el) => el.child(this.iconCell(a, pic, subs)))
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_size(13)
              .font_medium()
              .text_color(a.status === "idle" && !a.focused ? t.muted : t.foreground)
              .child(title),
          )
          .when(subs.length > 0, (el) => el.child(fold(a, subs)))
          .child(pill),
      )
      .child(well)
      .child(
        h_flex()
          .h(16)
          .gap(8)
          .items_center()
          .flex_none()
          .text_size(11)
          .text_color(t.dim)
          .child(
            h_flex()
              .flex_1()
              .min_w(0)
              .gap(5)
              .items_center()
              .child(
                h_flex()
                  .size(14)
                  .flex_none()
                  .rounded(4)
                  .bg(fill)
                  .items_center()
                  .justify_center()
                  .text_size(8)
                  .font_bold()
                  .text_color("#ffffff")
                  .child(monogram(a.space_name)),
              )
              .child(
                div()
                  .min_w(0)
                  .truncate()
                  .child(a.space_name || a.program?.name || ""),
              ),
          )
          .when(Boolean(elapsed), (el) => el.child(div().flex_none().text_color(color).child(elapsed)))
          .child(
            h_flex()
              .flex_none()
              .max_w(72)
              .gap(4)
              .items_center()
              .child(svg(`mods/workspace-chrome/${foot.machine.icon}.svg`).size(12).flex_none())
              .child(div().min_w(0).truncate().child(foot.machine.name)),
          )
          .when(Boolean(foot.branch), (el) =>
            el.child(
              h_flex()
                .flex_none()
                .max_w(84)
                .gap(4)
                .items_center()
                .child(svg("mods/workspace-chrome/git-branch.svg").size(12).flex_none())
                .child(div().min_w(0).truncate().child(foot.branch)),
            ),
          )
          .when(this.hovered === a.address && cardTarget(a).kind === "pane", (el) =>
            el.child(this.pinButton(t, a, isPinned)),
          )
          .when(this.hovered !== a.address && isPinned, (el) =>
            el.child(svg("mods/workspace-chrome/pin.svg").size(12).flex_none().text_color(t.dim)),
          ),
      )
      .child(bar);
  }

  // The agent as a card in the chosen style, grouped under its status header.
  rowOf(c) {
    const { t, collapsed, now, detail, branches, style, chat } = c;
    const fold = this.foldOf(t);
    const colors = shared("space.colors") ?? {};
    return (a, i, subs = []) => {
      if (collapsed) return this.collapsedRow(t, a, i);
      const title = cardTitle(detail.get(a.address), a.title, a.program?.name);
      const card = {
        title,
        live: liveLine(a.title, detail.get(a.address), a.status, title, a.program?.name),
        branch: branches.get(a.pane),
        elapsed: elapsedText(this.since(a), now),
        fill: badgeFill(colors[a.space], t),
        subs,
        fold,
        chat,
        isPinned: this.pins.includes(a.address),
      };
      return style === "activity" ? this.activityCard(t, a, card) : this.taskCard(t, a, card);
    };
  }

  groupRows(c, withKids) {
    const { byPriority, pinned, rest, rankOf } = c;
    // Groups in list order: spaces (grouped) or priority sections. Agents of a
    // space are next to each other in agents(), so neighbours make a group.
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinned }] : [];
    for (const a of rest) {
      const r = rankOf(a) || RANK.idle;
      const id = byPriority ? `sec-${r}` : `sp-${a.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
      else
        groups.push({
          id,
          label: byPriority ? SECTION[r] : a.space_name || "",
          status: byPriority ? SECTION_STATUS[r] : null,
          members: [a],
        });
    }
    return this.groupsOf(c, groups, withKids);
  }

  // A group's header; it folds the group. Folded, it says how many and the most urgent state.
  headerOf(c) {
    const { t, byPriority } = c;
    return (g) => {
      const open = !this.folded.has(g.id);
      const top = g.members.reduce((m, a) => ((RANK[a.status] ?? 0) > (RANK[m] ?? 0) ? a.status : m), null);
      return h_flex()
        .id(g.id)
        .px(8)
        .pt(8)
        .h(30)
        .flex_none()
        .gap(6)
        .items_center()
        .text_size(11)
        .font_medium()
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          if (open) this.folded.add(g.id);
          else this.folded.delete(g.id);
          cx.notify();
        })
        .child(
          div()
            .truncate()
            .text_color(t[g.status] ?? t.dim)
            .child(g.label),
        )
        .when(byPriority || !open, (el) => el.child(div().text_color(t.dim).child(String(g.members.length))))
        .child(div().flex_1())
        .when(!open, (el) =>
          el
            .when(!byPriority && top && top !== "idle", (el) =>
              el.child(this.status(t, { status: top }, true, `group-${g.id}`)),
            )
            .child(svg("mods/workspace-chrome/chevron-right.svg").size(11).flex_none().text_color(t.dim)),
        );
    };
  }

  // A space's group has no header: each card already names its space on its last line.
  groupsOf(c, groups, withKids) {
    const { collapsed, list } = c;
    const header = this.headerOf(c);
    return collapsed
      ? list.flatMap(withKids)
      : groups.flatMap((g) =>
          g.id.startsWith("sp-")
            ? g.members.flatMap(withKids)
            : [header(g), ...(this.folded.has(g.id) ? [] : g.members.flatMap(withKids))],
        );
  }

  panel(t, collapsed, sort, list, rows) {
    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13)
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
            .px(16)
            .h(41)
            .pt(14)
            .pb(5)
            .flex_none()
            .items_center()
            .justify_between()
            .child(div().text_size(11.5).font_medium().text_color(t.dim).child("Agents"))
            .child(
              div()
                .id("ag-sort")
                .text_size(11)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(() =>
                  openOverlay({
                    mod: "workspaces",
                    kind: "popup",
                    width: 200,
                    height: 220,
                    props: { role: "agents", sortMenu: true },
                  }),
                )
                .tooltip(
                  `Sort agents: ${sort.label}. Card style: ${CARD_STYLES.find((s) => s.id === cardStyle()).label}`,
                )
                .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)),
            ),
        ),
      )
      .when(list.length === 0 && !collapsed, (el) =>
        el.child(
          div()
            .px(12)
            .text_size(12)
            .text_color(t.dim)
            .child(
              "No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.",
            ),
        ),
      )
      .child(
        v_flex()
          .id("ag-list")
          .flex_1()
          .min_h(0)
          .px(collapsed ? 0 : 8)
          .overflow_y_scrollbar()
          .mode("always")
          .children(rows),
      )
      .child(
        h_flex()
          .h(28)
          .px(12)
          .items_center()
          .justify_end()
          .when(collapsed, (el) => el.justify_center().px(0))
          .child(
            div()
              .id("collapse")
              .text_size(13)
              .text_color(t.dim)
              .hover((s) => s.text_color(t.foreground))
              .on_click(toggleSidebar)
              .child(collapsed ? "»" : ""),
          ),
      );
  }
}
