// Draws the sub-agents of a conversation with gpui-kit. In the conversation, each sub-agent a turn started is a row of
// its own: a dot in its state's color, its type in the code font, its task, and at the right a spinner while it runs (a
// check or an x once it ended) with its tool uses and time; under it, the call it runs now, or the first line of what it
// reported. Under the input card, a line that unfolds into a list of the main agent and the sub-agents. Viewing one, the
// chat's header is "‹ main / <type>" with its task, its stats and Open in pane, the prompt the main agent gave it sits
// on a dashed card over its conversation, and a footer says it is working while it runs. A press on a row or on the list
// chooses a sub-agent; the sub-agent program's model keeps which one is shown. It holds no state of its own.
//
// The rows and the list follow the conversation's look: in the terminal's look they are flat lines, their stats and the
// call a sub-agent runs in the code font and the list's dots hollow; in the cards look each row is a bordered card and
// the list a bordered panel.
import { div, svg } from "gpui-kit";
import type { Element, Entity } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import type { ScrollHandle } from "gpui-base";
import { STATUS_PULSE, SUB_AGENT_STATE_THEME_KEYS, type Palette } from "@herdr-ade/look";
import type { ColumnWidth, ConversationLook } from "#kernel/options.ts";
import { MAIN_ENTRY } from "#chat-view/subagent-keys.ts";
import type { SubAgent, SubAgentState } from "@herdr-ade/agent-port";
import type { SubAgentRow } from "#chat-view/rows.ts";
import { callLabel, firstLine, statesLabel, statsOf } from "#chat-view/subagent-lines.ts";
import type { SubAgentLive } from "#chat-view/subagents.ts";
import { SMALL_TEXT } from "#ui/conversation/view/primitives.ts";

const LABEL_TEXT = 12;
const NAME_TEXT = 13;
const DOT = 7;
const ICON = 13;
const ROW_RADIUS = 10;
const LIST_RADIUS = 12;
const SPIN_MS = 900;
/** How far the line under a row's name sits in, under its type. */
const UNDER_INDENT = 15;
const FAILED_WORDS = "The sub-agent stopped with an error";
/** The height of the list's line and of each entry, and the space between two. */
const ENTRY_HEIGHT = 26;
const ENTRY_GAP = 2;
/** Six entries and half of the next, which says that there is more to scroll to. */
const ENTRIES_MAX_HEIGHT = 6.5 * (ENTRY_HEIGHT + ENTRY_GAP);
/** The room at the right of the entries, so that the scrollbar covers none of their times. */
const SCROLLBAR_ROOM = 10;
const FOLDED_HINT = "↓ choose";
const LIST_HINT = "↑↓ choose · Esc back to main";
const FOOT_NOTICE = "Sub-agents take no messages. ‹ main or Esc gives the agent's chat back.";

/** What the drawing of the sub-agents asks of the view. */
export type SubAgentEnv = {
  palette: Palette;
  /** The conversation column's width the person chose, which the list, the prompt card and the working footer keep. */
  width: ColumnWidth;
  /** The look the person chose for the conversation: flat lines in the terminal's, bordered cards in the cards look. */
  look: ConversationLook;
  /** The font for code; empty for the app's own. */
  mono: string;
  /** The local time the frame is drawn at, for the time of a running sub-agent. */
  now: number;
  /**
   * What a place mounts for a running sub-agent's moving words: a small view that keeps them moving, or the words now
   * (see `ui/clocks/slots.ts`). Absent, the words are drawn as they read at `now`.
   */
  ticking?(key: string, read: () => string): Entity | string;
  /** What a sub-agent did so far, from its own transcript; undefined while it is not read. */
  live(callId: string): SubAgentLive | undefined;
  /** Shows a sub-agent's conversation, or the main agent's for undefined. */
  choose(callId: string | undefined): void;
};

/** What a sub-agent's drawing needs of it: a row in the conversation and an entry of the list hold the same. */
type Shown = Pick<SubAgent, "callId" | "agentType" | "task" | "state" | "toolUses" | "durationMs" | "summary">;

function text(env: SubAgentEnv, value: string | Entity, color: string, size = LABEL_TEXT): Element {
  return div().text_size(size).text_color(env.palette.get(color)).whitespace_nowrap().min_w(0).truncate().child(value);
}

function code(env: SubAgentEnv, value: string | Entity, color = "foreground", size = LABEL_TEXT): Element {
  const line = text(env, value, color, size);
  return env.mono === "" ? line : line.font_family(env.mono);
}

/** Whether the conversation is drawn as the terminal's flat lines rather than cards. */
const flat = (env: SubAgentEnv): boolean => env.look === "terminal";

/** The dot before a sub-agent's type: its state's color, pulsing while it runs; a ring when `hollow`. */
function dot(env: SubAgentEnv, id: string, state: SubAgentState, hollow = false): Element {
  const color = env.palette.get(SUB_AGENT_STATE_THEME_KEYS[state]);
  const mark = hollow
    ? svg("mods/chat-view/ring.svg").id(id).size(DOT).flex_shrink_0().text_color(color)
    : div().id(id).size(DOT).flex_shrink_0().rounded_full().bg(color);
  return state === "running" ? mark.loop("opacity", STATUS_PULSE) : mark;
}

/** A spinner while the sub-agent runs, a check once it is done, an x when it failed. */
function stateIcon(env: SubAgentEnv, id: string, state: SubAgentState): Element {
  if (state === "running")
    return svg("mods/chat-view/loader-circle.svg")
      .id(id)
      .size(ICON)
      .flex_shrink_0()
      .text_color(env.palette.get("working"))
      .spin(SPIN_MS);
  return svg(`mods/chat-view/${state === "done" ? "check" : "circle-x"}.svg`)
    .size(ICON)
    .flex_shrink_0()
    .text_color(env.palette.get(SUB_AGENT_STATE_THEME_KEYS[state]));
}

/**
 * A sub-agent's "N tool uses · time" as a place draws it: while it runs and its time is known, the place's small view,
 * which keeps the time moving without drawing the chat again; else the words now.
 *
 * @returns {string | Entity} Empty when neither its tool uses nor its time is known.
 */
function statWords(env: SubAgentEnv, key: string, agent: Shown, live: SubAgentLive | undefined): string | Entity {
  const { words, later } = statsOf(agent, live, env.now, () => env.live(agent.callId));
  if (env.ticking === undefined || later === undefined) return words;
  return env.ticking(key, () => later(Date.now()));
}

/** The state icon and "N tool uses · time" at the right of a sub-agent's line. */
function stats(env: SubAgentEnv, id: string, agent: Shown, live: SubAgentLive | undefined): Element {
  const words = statWords(env, `${id}-stats`, agent, live);
  return h_flex()
    .flex_shrink_0()
    .items_center()
    .gap(6)
    .child(stateIcon(env, `${id}-state`, agent.state))
    .children(
      words === "" ? [] : [flat(env) ? code(env, words, "muted", SMALL_TEXT) : text(env, words, "muted", SMALL_TEXT)],
    );
}

/** The line under a sub-agent: the call it runs now while it runs, the first line of what it reported once it ended. */
function underLine(env: SubAgentEnv, id: string, agent: Shown, live: SubAgentLive | undefined): Element[] {
  if (agent.state === "running") {
    const current = live?.current;
    if (current === undefined) return [];
    return [
      h_flex()
        .id(`${id}-now`)
        .role("label")
        .accessibility_label(`Now ${callLabel(current)}`)
        .w_full()
        .pl(UNDER_INDENT)
        .gap(6)
        .items_center()
        .min_w(0)
        .child(code(env, "└", "dim"))
        .child(
          div()
            .id(`${id}-current`)
            .size(5)
            .flex_shrink_0()
            .rounded_full()
            .bg(env.palette.get("working"))
            .loop("opacity", STATUS_PULSE),
        )
        .child(code(env, callLabel(current), "muted")),
    ];
  }
  const words = firstLine(agent.summary) ?? (agent.state === "failed" ? FAILED_WORDS : undefined);
  if (words === undefined) return [];
  return [
    h_flex()
      .id(`${id}-said`)
      .role("label")
      .accessibility_label(words)
      .w_full()
      .pl(UNDER_INDENT)
      .gap(6)
      .items_center()
      .min_w(0)
      .child(code(env, "└", "dim"))
      .child(text(env, words, "muted")),
  ];
}

/**
 * A sub-agent the turn started, as a row of the conversation: its dot, type and task, its state and stats at the right,
 * and under it what it runs now or what it reported. A press shows its conversation.
 */
export function drawSubAgentRow(env: SubAgentEnv, row: SubAgentRow): Element {
  const id = `sub-agent-${row.id}`;
  const live = env.live(row.callId);
  const head = h_flex()
    .w_full()
    .gap(8)
    .items_center()
    .min_w(0)
    .child(dot(env, `${id}-dot`, row.state))
    .child(code(env, row.agentType, "foreground", NAME_TEXT).font_semibold().flex_shrink_0())
    .child(
      div()
        .flex_1()
        .min_w(0)
        .child(text(env, row.task, "muted", NAME_TEXT)),
    )
    .child(stats(env, id, row, live));
  const button = Button.new(id)
    .accessibility_label(`Open sub-agent ${row.agentType}: ${row.task}`)
    .w_full()
    .flex()
    .flex_col()
    .items_start()
    .justify_start()
    .cursor_pointer();
  const framed = flat(env)
    ? button.gap(2).px(4).py(2).rounded(6)
    : button
        .gap(4)
        .px(10)
        .py(8)
        .rounded(ROW_RADIUS)
        .border(1)
        .border_color(env.palette.get("border"))
        .bg(env.palette.get("background"));
  return framed
    .hover((style) => style.bg(env.palette.get("hover")))
    .on_click(() => env.choose(row.callId))
    .child(head)
    .children(underLine(env, id, row, live));
}

/** How an entry of the list stands: the one shown, the one ↑ and ↓ highlighted, and whether the shown one is filled. */
type EntryMarks = { chosen: boolean; highlighted: boolean; fillChosen: boolean };

/**
 * One entry of the list under the card: the main agent, or a sub-agent with what it runs now. The highlighted one has
 * an accent border and its name says so, for a screen reader and the harness.
 */
function listEntry(
  env: SubAgentEnv,
  id: string,
  label: string,
  marks: EntryMarks,
  parts: Element[],
  press: () => void,
): Element {
  const { chosen, highlighted, fillChosen } = marks;
  const named = highlighted ? `${label} (highlighted)` : label;
  const base = Button.new(id)
    .accessibility_label(named)
    .selected(chosen)
    .w_full()
    .h(ENTRY_HEIGHT)
    .flex_shrink_0()
    .px(8)
    .flex()
    .flex_row()
    .justify_start()
    .gap(8)
    .items_center()
    .rounded(flat(env) ? 6 : 8)
    .cursor_pointer()
    .min_w(0);
  const entry = highlighted ? base.border(1).border_color(env.palette.get("accent")) : base;
  const marked = highlighted || (chosen && fillChosen);
  const filled = marked || !flat(env) ? entry.bg(env.palette.get(marked ? "hover" : "raised")) : entry;
  return filled
    .hover((style) => style.bg(env.palette.get("hover")))
    .on_click(() => press())
    .children(parts);
}

/** How the list stands and what its line does. */
export type SubAgentListView = {
  /** The call id of the sub-agent shown; undefined while the main agent is. */
  readonly chosen: string | undefined;
  /** The highlighted entry's key: `MAIN_ENTRY` or a sub-agent's call id; undefined while none is. */
  readonly highlighted: string | undefined;
  /** Whether the entries are drawn under the list's line. */
  readonly open: boolean;
  /** Where the entries are scrolled. */
  readonly scroll: ScrollHandle;
  /** Unfolds a folded list, and folds an unfolded one. */
  fold(): void;
};

/** The list's own line: a chevron, how many sub-agents are in each state, and the key that enters a folded list. */
function foldLine(env: SubAgentEnv, agents: readonly SubAgent[], { open, fold }: SubAgentListView): Element {
  return Button.new("sub-agent-list-fold")
    .accessibility_label(open ? "Hide sub-agents" : "Show sub-agents")
    .w_full()
    .h(ENTRY_HEIGHT)
    .flex_shrink_0()
    .px(6)
    .flex()
    .flex_row()
    .justify_start()
    .items_center()
    .gap(6)
    .min_w(0)
    .rounded(flat(env) ? 6 : 8)
    .cursor_pointer()
    .hover((style) => style.bg(env.palette.get("hover")))
    .on_click(() => fold())
    .child(
      svg(`mods/chat-view/chevron-${open ? "down" : "right"}.svg`)
        .size(ICON)
        .flex_shrink_0()
        .text_color(env.palette.get("muted")),
    )
    .child(text(env, "Sub-agents", "foreground").flex_shrink_0())
    .child(
      div()
        .flex_1()
        .min_w(0)
        .child(text(env, statesLabel(agents), "muted")),
    )
    .children(open ? [] : [text(env, FOLDED_HINT, "dim", SMALL_TEXT).flex_shrink_0()]);
}

/** The list's first entry, which shows the main agent's conversation. */
function mainEntry(env: SubAgentEnv, { chosen, highlighted }: SubAgentListView): Element {
  // In the terminal's look the main agent shown is marked by its dot alone, as the prototype draws it.
  return listEntry(
    env,
    "sub-agent-list-main",
    "Show main",
    { chosen: chosen === undefined, highlighted: highlighted === MAIN_ENTRY, fillChosen: !flat(env) },
    [
      div()
        .size(DOT)
        .flex_shrink_0()
        .rounded_full()
        .bg(env.palette.get(chosen === undefined ? "accent" : "dim")),
      code(env, "main", "foreground").font_semibold(),
    ],
    () => env.choose(undefined),
  );
}

/** A sub-agent's entry: its dot, type and task, the call it runs now and its stats. */
function agentEntry(env: SubAgentEnv, agent: SubAgent, { chosen, highlighted }: SubAgentListView): Element {
  const id = `sub-agent-list-${agent.callId}`;
  const live = env.live(agent.callId);
  const current = agent.state === "running" ? live?.current : undefined;
  return listEntry(
    env,
    id,
    `Show ${agent.agentType}: ${agent.task}`,
    { chosen: chosen === agent.callId, highlighted: highlighted === agent.callId, fillChosen: true },
    [
      dot(env, `${id}-dot`, agent.state, flat(env)),
      code(env, agent.agentType, "foreground").font_semibold().flex_shrink_0(),
      div()
        .flex_1()
        .min_w(0)
        .child(text(env, agent.task, "muted")),
      ...(current === undefined
        ? []
        : [
            div()
              .max_w(220)
              .min_w(0)
              .child(code(env, callLabel(current), "muted", SMALL_TEXT)),
          ]),
      stats(env, id, agent, live),
    ],
    () => env.choose(agent.callId),
  );
}

/**
 * The height of the area that holds so many entries. It is set, and not only limited: under `max_h` alone Herdr 0.1.21
 * measures the content as tall as the area, so neither the wheel nor `scroll_to_item` moves it.
 */
const entriesHeight = (count: number): number =>
  Math.min(ENTRIES_MAX_HEIGHT, count * (ENTRY_HEIGHT + ENTRY_GAP) - ENTRY_GAP);

/**
 * The entries of an unfolded list, in an area that scrolls once they are more than it holds, and the keys' hint. Each
 * entry is a direct child of the area, whose place among them is what the area is scrolled to.
 */
function unfolded(env: SubAgentEnv, agents: readonly SubAgent[], list: SubAgentListView): Element[] {
  return [
    v_flex()
      .id("sub-agent-list-entries")
      .w_full()
      .h(entriesHeight(agents.length + 1))
      .flex_shrink_0()
      .pr(SCROLLBAR_ROOM)
      .gap(ENTRY_GAP)
      .overflow_y_scrollbar()
      .track_scroll(list.scroll)
      .child(mainEntry(env, list))
      .children(agents.map((agent) => agentEntry(env, agent, list))),
    div()
      .px(8)
      .pt(2)
      .pb(2)
      .child(text(env, LIST_HINT, "dim", SMALL_TEXT)),
  ];
}

/**
 * The list under the input card, folded to one line that counts the sub-agents by state, since the conversation already
 * draws a row for each. Unfolded it holds the main agent, then each sub-agent with its task, the call it runs now and its
 * stats, the one shown marked and the one ↑ and ↓ highlighted outlined; a press shows its conversation. Nothing when the
 * conversation started no sub-agent.
 *
 * @param {SubAgentEnv} env - What the drawing asks of the view.
 * @param {readonly SubAgent[]} agents - The sub-agents to list, in the order they were started.
 * @param {SubAgentListView} list - How the list stands and what its line does.
 * @returns {Element[]} The list, or nothing.
 */
export function drawSubAgentList(env: SubAgentEnv, agents: readonly SubAgent[], list: SubAgentListView): Element[] {
  if (agents.length === 0) return [];
  const panel = v_flex().w_full().max_w(env.width).gap(ENTRY_GAP);
  const framed = flat(env)
    ? panel.px(4)
    : panel.p(4).rounded(LIST_RADIUS).border(1).border_color(env.palette.get("border")).bg(env.palette.get("raised"));
  return [
    h_flex()
      .id("sub-agent-list")
      .w_full()
      .flex_shrink_0()
      .justify_center()
      .px(16)
      .pb(12)
      .child(framed.child(foldLine(env, agents, list)).children(list.open ? unfolded(env, agents, list) : [])),
  ];
}

/** What the header of a sub-agent's view does: go back to the main agent, and open the sub-agent in a pane beside. */
export type SubAgentHeaderEnv = {
  /** Undefined in a pane that shows only the sub-agent, which has no main agent to go back to. */
  back: (() => void) | undefined;
  /** Undefined in a pane that shows only the sub-agent. */
  openInPane: (() => void) | undefined;
};

/**
 * The foot of a sub-agent's view in place of the pane, which has no input card: a line under a rule saying a sub-agent
 * takes no messages and how to go back, then the list.
 *
 * @param {SubAgentEnv} env - What the drawing asks of the view.
 * @param {readonly SubAgent[]} agents - The sub-agents the main conversation names, in order.
 * @param {SubAgentListView} list - How the list stands and what its line does.
 * @returns {Element[]} The foot, or nothing while the conversation names no sub-agent.
 */
export function drawSubAgentFoot(env: SubAgentEnv, agents: readonly SubAgent[], list: SubAgentListView): Element[] {
  if (agents.length === 0) return [];
  const notice = h_flex()
    .w_full()
    .justify_center()
    .px(16)
    .pt(12)
    .pb(8)
    .child(
      div()
        .w_full()
        .max_w(env.width)
        .px(12)
        .child(text(env, FOOT_NOTICE, "muted")),
    );
  return [
    v_flex()
      .id("sub-agent-foot")
      .w_full()
      .flex_shrink_0()
      .border_t(1)
      .border_color(env.palette.get("border"))
      .child(notice)
      .children(drawSubAgentList(env, agents, list)),
  ];
}

/** The header of a sub-agent's view: "‹ main / <type>", its task, its state and stats, and Open in pane. */
export function drawSubAgentHeader(
  env: SubAgentEnv,
  actions: SubAgentHeaderEnv,
  agent: SubAgent,
  height: number,
): Element {
  const live = env.live(agent.callId);
  const crumb = h_flex().flex_shrink_0().gap(4).items_center();
  if (actions.back !== undefined) {
    const back = actions.back;
    crumb
      .child(
        Button.new("sub-agent-back")
          .accessibility_label("Back to main")
          .flex()
          .flex_row()
          .gap(2)
          .items_center()
          .px(6)
          .h(24)
          .rounded(6)
          .cursor_pointer()
          .bg(env.palette.get("background"))
          .hover((style) => style.bg(env.palette.get("hover")))
          .on_click(() => back())
          .child(svg("mods/chat-view/chevron-left.svg").size(ICON).text_color(env.palette.get("muted")))
          .child(code(env, "main", "muted")),
      )
      .child(text(env, "/", "dim"));
  }
  crumb
    .child(dot(env, "sub-agent-header-dot", agent.state))
    .child(code(env, agent.agentType, "foreground", NAME_TEXT).font_semibold());
  const row = h_flex()
    .id("sub-agent-header")
    .w_full()
    .h(height)
    .px(16)
    .flex_shrink_0()
    .gap(10)
    .items_center()
    .border_b(1)
    .border_color(env.palette.get("border"))
    .child(crumb)
    .child(
      div()
        .flex_1()
        .min_w(0)
        .child(text(env, agent.task, "muted", NAME_TEXT)),
    )
    .child(stats(env, "sub-agent-header", agent, live));
  if (actions.openInPane !== undefined) {
    const open = actions.openInPane;
    row.child(
      Button.new("sub-agent-open-pane")
        .accessibility_label("Open in pane")
        .h(28)
        .px(12)
        .flex()
        .flex_row()
        .gap(6)
        .items_center()
        .rounded_full()
        .cursor_pointer()
        .flex_shrink_0()
        .bg(env.palette.get("raised"))
        .hover((style) => style.bg(env.palette.get("hover")))
        .on_click(() => open())
        .child(svg("mods/chat-view/panel-right.svg").size(14).text_color(env.palette.get("muted")))
        .child(div().text_size(LABEL_TEXT).font_medium().child("Open in pane")),
    );
  }
  return row;
}

/** The prompt the main agent gave the sub-agent, on a dashed card over its conversation. */
export function drawPromptCard(env: SubAgentEnv, prompt: string): Element {
  return v_flex()
    .id("sub-agent-prompt")
    .w_full()
    .max_w(env.width)
    .gap(6)
    .px(14)
    .py(10)
    .rounded(LIST_RADIUS)
    .border(1)
    .border_dashed()
    .border_color(env.palette.get("border"))
    .child(text(env, "Prompt from main", "dim", SMALL_TEXT))
    .child(div().text_size(14).text_color(env.palette.get("foreground")).child(prompt));
}

/** The footer of a running sub-agent's conversation: a spinner, "Working" and its stats. */
export function drawWorkingFooter(env: SubAgentEnv, agent: SubAgent): Element[] {
  if (agent.state !== "running") return [];
  const words = statWords(env, "sub-agent-working-stats", agent, env.live(agent.callId));
  return [
    h_flex()
      .id("sub-agent-working")
      .w_full()
      .max_w(env.width)
      .gap(8)
      .items_center()
      .child(stateIcon(env, "sub-agent-working-state", "running"))
      .child(text(env, "Working", "foreground"))
      .children(words === "" ? [] : [text(env, words, "muted", SMALL_TEXT)]),
  ];
}
