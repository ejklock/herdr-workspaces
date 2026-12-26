// The frame around the chat's content, as functions of the model: the root, which tells of the chat's size, its keys and its
// clicks; what the chat says while it has no conversation to draw; the header over a conversation, with the way back to the
// terminal; and the Latest button over the rows.
import { div, svg } from "gpui-kit";
import type { Element } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { ENTER, ENTER_RISE, STATUS_PULSE, type Palette } from "@herdr-ade/look";
import type { SessionState } from "#chat-view/session.ts";
import type { ChatState, Status } from "#chat-view/state.ts";
import type { ColumnWidth } from "#kernel/options.ts";
import type { Model, Msg } from "#ui/conversation/model.ts";
import { drawProgramIcon, type ProgramIcon } from "#ui/program-icon.ts";

/** The space between the chat's sides and what it draws. */
export const SIDE_PADDING = 16;
/** The height of the header over a conversation. */
export const HEADER_HEIGHT = 44;

const DOT = 7;
const BODY_TEXT = 14;
const LABEL_TEXT = 12;
const BUTTON_HEIGHT = 28;
const JUMP_HEIGHT = 32;
const JUMP_BOTTOM = 16;
const ROBOT: ProgramIcon = { path: "mods/chat-view/bot.svg", tint: true };
const FINDING_HEADLINE = "Finding the conversation…";

type Unlinked = Extract<ChatState, { kind: "unlinked" }>;

/** What the frame is drawn with: the colors and the way to send the program a press. */
export type ChromeEnv = { readonly palette: Palette; readonly send: (msg: Msg) => void };

/** What the root tells: that the chat was given a size, a key pressed anywhere in it and a click anywhere in it. */
export type RootEvents = {
  readonly sized: () => void;
  readonly keyDown: (keystroke: string) => void;
  readonly clicked: () => void;
};

/**
 * The chat's root element, whose content rises into its place once the chat has entered.
 *
 * @param {Palette} palette - The theme's colors.
 * @param {Pick<Model, "entered">} model - Whether the content has entered.
 * @param {Element} content - What the chat shows.
 * @param {RootEvents} events - What is told of the root.
 * @returns {Element} The root.
 */
export function drawRoot(
  palette: Palette,
  { entered }: Pick<Model, "entered">,
  content: Element,
  events: RootEvents,
): Element {
  return v_flex()
    .id("chat-root")
    .size_full()
    .bg(palette.get("background"))
    .text_color(palette.get("foreground"))
    .on_size_change(() => events.sized())
    .on_key_down((event) => events.keyDown(event.keystroke))
    .on_mouse_down("left", () => events.clicked())
    .child(
      v_flex()
        .id("chat-content")
        .flex_1()
        .min_h(0)
        .relative()
        .opacity(entered ? 1 : 0)
        .top(entered ? 0 : ENTER_RISE)
        .transition("opacity", ENTER)
        .transition("top", ENTER)
        .child(content),
    );
}

/** A line in the small, muted type: a hint, or what stands where rows would be. */
export const quietLine = (palette: Palette, text: string): Element =>
  div().text_size(LABEL_TEXT).text_color(palette.get("muted")).child(text);

/** What the chat says in place of a conversation: the session's own words, else those of the terminal's state. */
function wording(view: SessionState, chat: ChatState): { headline: string; hint: string | undefined } {
  switch (view.kind) {
    case "cant-tell":
    case "unsupported":
    case "failed":
    case "stopped":
      return { headline: view.text, hint: view.hint };
    case "finding":
      return { headline: FINDING_HEADLINE, hint: undefined };
    case "no-conversation":
    case "conversation":
      return { headline: chat.headline, hint: chat.kind === "unlinked" ? chat.hint : undefined };
  }
}

/**
 * What the chat says when there is no conversation to draw: the agent, a headline, a hint and the way back to the terminal.
 *
 * @param {ChromeEnv} env - The colors and the way to send a press.
 * @param {ColumnWidth} width - The chat column's largest width.
 * @param {SessionState} view - The state that has no conversation to draw.
 * @param {ChatState} chat - The terminal's agent.
 * @returns {Element} The message, in the middle of the chat.
 */
export function drawMessage(env: ChromeEnv, width: ColumnWidth, view: SessionState, chat: ChatState): Element {
  const { palette } = env;
  const rows: Element[] = [];
  if (chat.kind === "unlinked") rows.push(agentRow(chat, palette));
  const { headline, hint } = wording(view, chat);
  rows.push(div().text_size(BODY_TEXT).child(headline));
  if (hint !== undefined) rows.push(quietLine(palette, hint));
  rows.push(terminalButton(env, chat, 6));
  return v_flex()
    .size_full()
    .items_center()
    .justify_center()
    .px(SIDE_PADDING)
    .child(v_flex().w_full().max_w(width).items_center().gap(10).children(rows));
}

/**
 * The header over the main conversation: the agent while no conversation is linked, and the way back to the terminal.
 *
 * @param {ChromeEnv} env - The colors and the way to send a press.
 * @param {ChatState} chat - The terminal's agent.
 * @returns {Element} The header.
 */
export function drawHeader(env: ChromeEnv, chat: ChatState): Element {
  const { palette } = env;
  return h_flex()
    .w_full()
    .h(HEADER_HEIGHT)
    .px(SIDE_PADDING)
    .flex_shrink_0()
    .items_center()
    .justify_between()
    .border_b(1)
    .border_color(palette.get("border"))
    .child(
      chat.kind === "unlinked"
        ? agentRow(chat, palette)
        : div().text_size(BODY_TEXT).font_medium().child("Conversation"),
    )
    .child(terminalButton(env, chat, 0));
}

/** The line under the header with what the session warns of. */
export const drawNotice = (palette: Palette, notice: string): Element =>
  div().w_full().px(SIDE_PADDING).py(6).text_size(LABEL_TEXT).text_color(palette.get("blocked")).child(notice);

/**
 * The button that fades in once the person scrolled up and takes them back to the newest row.
 *
 * @param {ChromeEnv} env - The colors and the way to send a press.
 * @param {Pick<Model, "scroll">} model - Whether the person scrolled up.
 * @returns {Element} The button, clear and deaf to a press while they did not.
 */
export function drawLatest({ palette, send }: ChromeEnv, { scroll }: Pick<Model, "scroll">): Element {
  const visible = scroll.jump;
  return h_flex()
    .absolute()
    .bottom(JUMP_BOTTOM)
    .left_0()
    .right_0()
    .justify_center()
    .child(
      h_flex()
        .id("chat-jump")
        .h(JUMP_HEIGHT)
        .px(14)
        .gap(6)
        .items_center()
        .rounded_full()
        .bg(palette.get("raised"))
        .border(1)
        .border_color(palette.get("border"))
        .opacity(visible ? 1 : 0)
        .transition("opacity", ENTER)
        .when(visible, (button) =>
          button
            .cursor_pointer()
            .hover((style) => style.bg(palette.get("hover")))
            .on_click(() => send({ type: "scroll", msg: { type: "latest" } })),
        )
        .child(svg("mods/chat-view/arrow-down.svg").size(14).text_color(palette.get("muted")))
        .child(div().text_size(LABEL_TEXT).font_medium().child("Latest")),
    );
}

/** The agent's icon and name, with its status when it reports one; a robot stands for a program Herdr has no icon for. */
function agentRow({ status, program, icon }: Unlinked, palette: Palette): Element {
  const row = h_flex()
    .items_center()
    .gap(8)
    .child(drawProgramIcon(icon ?? ROBOT, 16, palette.get("muted")));
  if (status !== undefined) row.child(statusDot(status, palette));
  row.child(div().text_size(BODY_TEXT).font_medium().child(program));
  if (status !== undefined) row.child(div().text_size(LABEL_TEXT).text_color(palette.get("dim")).child(status));
  return row;
}

/** A working agent's dot pulses; any other status holds still. */
function statusDot(status: Status, palette: Palette): Element {
  const dot = div().id(`chat-status-${status}`).size(DOT).rounded_full().bg(palette.get(status));
  return status === "working" ? dot.loop("opacity", STATUS_PULSE) : dot;
}

/** The button that turns this chat pane back into its terminal. */
const terminalButton = ({ palette, send }: ChromeEnv, chat: ChatState, top: number): Element =>
  h_flex()
    .id("chat-terminal")
    .h(BUTTON_HEIGHT)
    .px(12)
    .gap(6)
    .mt(top)
    .items_center()
    .rounded_full()
    .cursor_pointer()
    .bg(palette.get("raised"))
    .text_color(palette.get("foreground"))
    .hover((style) => style.bg(palette.get("hover")))
    .on_click(() => send({ type: "appEvent", msg: { type: "back" } }))
    .child(svg("mods/chat-view/square-terminal.svg").size(14).text_color(palette.get("muted")))
    .child(div().text_size(LABEL_TEXT).font_medium().child(chat.action));
