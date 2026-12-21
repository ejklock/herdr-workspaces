// Draws the rows of a conversation with gpui-kit, in the layout docs/research/0002 maps on the theme's own
// colors: the person's bubble, the agent's Markdown, a group of tool calls and a finished turn's "Worked for" row, which
// open and close by height, and a change to a file, drawn open. A group's header is the terminal's: a chevron that
// turns when the group opens, its label and the names of its tools in the code font, the names cut with "…", and its
// state at the right. draw-tools.ts draws the calls and the changes in the terminal's look, draw-cards.ts in the cards
// look the person chose in Settings > Look (env.look), which also gives the person's bubble the accent color and puts a
// group in a rounded card; the images of a message
// and of a tool's result are drawn here as thumbnails that open larger in place, and so are the rows of messages that
// wait for the agent's turn to end, with their Edit, Remove and Send now. It holds no state of its own: the view passes
// in what is open and what was measured.
import { div, image, svg } from "gpui-kit";
import type { Context, Element } from "gpui-kit";
import { Button, TextView, h_flex, v_flex } from "gpui-base";
import { queuedActions, type QueuedRow } from "./composer.ts";
import { ENTER, ENTER_RISE, FOLD, PULSE } from "../look/motion.ts";
import type { Palette } from "../look/palette.ts";
import type { ImageReference } from "@herdr-ade/agent-port/conversation.ts";
import { openBox, openRoom, thumbnailBox, type ImageSize } from "./image-size.ts";
import { imageKey, type ImageState } from "./images.ts";
import type { PendingMessage } from "./pending.ts";
import {
  imageLabel,
  type Disclosure,
  type FoldedRow,
  type NoticeRow,
  type PersonRow,
  type ChatRow,
  type ToolCallRow,
  type ToolGroupRow,
  type TurnRows,
  type WorkedRow,
  type AgentTextRow,
} from "./rows.ts";
import { INDENT as RESULT_IMAGE_INDENT, RAN, TOOL_TEXT, drawEdit, drawToolCall } from "./draw-tools.ts";
import { drawSubAgentRow, type SubAgentEnv } from "./draw-subagents.ts";
import { drawRequestRow } from "./draw-request-row.ts";
import { accentBubble, drawCardsEdit, drawCardsToolCall, groupCard } from "./draw-cards.ts";
import { fenceBlock } from "./draw-shell.ts";
import { shellFences } from "./shell-syntax.ts";
import type { ConversationLook } from "./conversation-look.ts";
import type { ColumnWidth } from "./chat-width.ts";

/** The spacing scale every gap and padding takes from. */
export const SPACE = { hair: 2, tight: 4, small: 8, medium: 12, large: 16, section: 24 } as const;

/** Type sizes: the reading text, tool titles, labels and code, and the smallest metadata. */
const BODY_TEXT = 14;
const LABEL_TEXT = 12;
const SMALL_TEXT = 11;
const BUBBLE_RADIUS = 18;
const BUBBLE_FREE_SIDE = 48;
const PENDING_LABEL = "Sending…";
const PENDING_OPACITY = 0.7;
const TOOL_ROW_HEIGHT = 32;
const CARD_ROW_HEIGHT = 38;
const WORKED_ROW_HEIGHT = 28;
const ICON = 14;
const TOOL_INDENT = 22;
const DOT = 7;

/**
 * What sits beside a picture, which an opened picture leaves room for: a message's bubble (the free side and the
 * padding on both) and a tool result (the call's indent and the result's own).
 */
const BUBBLE_INSET = BUBBLE_FREE_SIDE + 2 * (SPACE.large - SPACE.hair);
const RESULT_INSET = TOOL_INDENT + RESULT_IMAGE_INDENT;
const PICTURE_RADIUS = 10;
const PLACEHOLDER_ICON = 24;

/** What the view gives the drawing: the colors, the state of the rows it keeps, and what to do when one is pressed or measured. */
export type DrawEnv = {
  palette: Palette;
  /** The look the person chose for the conversation: the terminal's, or rounded cards. */
  look: ConversationLook;
  /** The font for code and tool output; empty for the app's own. */
  mono: string;
  disclosure: Disclosure;
  /** Rows opened at least once: their content stays drawn, so closing can ease by height. */
  mounted: Set<string>;
  /** The measured height of each row's content, in the pixels a script writes. */
  heights: ReadonlyMap<string, number>;
  /** The turns that arrived and are drawn at their start until their entrance begins. */
  entering: ReadonlySet<string>;
  toggle(row: { id: string; defaultOpen: boolean }, cx: Context): void;
  measured(id: string, height: number, cx: Context): void;
  /** The column's largest width, from the chat width the person chose in Settings > Look: pixels, or the pane's whole width. */
  width: ColumnWidth;
  /** The width the conversation's column was measured at; the column's own largest width until it is. */
  column: number;
  columnMeasured(width: number, cx: Context): void;
  images: ImageEnv;
  /** What a sub-agent's row asks of the view; a row drawn without it shows only what the parent's transcript says. */
  subAgents?: SubAgentEnv;
};

/** What the drawing asks of the view about the conversation's images. */
export type ImageEnv = {
  /** Where an image is; called for each image drawn. */
  stateOf(reference: ImageReference): ImageState;
  /** Starts bringing an image; called each time a row that holds it is drawn, and does nothing after the first. */
  request(reference: ImageReference): void;
  /** Tries an image that failed once more. */
  retry(reference: ImageReference): void;
  /** Whether the person opened the image larger. */
  isOpen(reference: ImageReference): boolean;
  /** Opens a thumbnail larger, or closes it back. */
  toggle(reference: ImageReference, cx: Context): void;
  /** Whether the image has faded in: false from its first frame until the view has drawn it once at its start. */
  appeared(reference: ImageReference): boolean;
};

/** A line of muted text, as under a heading. */
const muted = (env: DrawEnv, text: string, size = LABEL_TEXT): Element =>
  div().text_size(size).text_color(env.palette.get("muted")).child(text);

const icon = (env: DrawEnv, name: string, color = "muted", size = ICON): Element =>
  svg(`mods/chat-view/${name}.svg`).size(size).flex_shrink_0().text_color(env.palette.get(color));

/** A small pill with the image icon, as a picture that is not shown appears: it says why, and a press tries again. */
function chip(env: DrawEnv, label: string, id: string, press: () => void): Element {
  return h_flex()
    .id(id)
    .items_center()
    .gap(SPACE.tight)
    .px(SPACE.small)
    .py(SPACE.hair)
    .rounded_full()
    .bg(env.palette.get("hover"))
    .cursor_pointer()
    .on_click(() => press())
    .child(icon(env, "image", "muted", 12))
    .child(div().text_size(SMALL_TEXT).text_color(env.palette.get("muted")).child(label));
}

/** The place a picture takes while its bytes come: the box of a picture whose size is not known, with the image icon. */
function placeholder(env: DrawEnv, id: string): Element {
  const { width, height } = thumbnailBox(undefined);
  return h_flex()
    .id(id)
    .w(width)
    .h(height)
    .flex_shrink_0()
    .items_center()
    .justify_center()
    .rounded(PICTURE_RADIUS)
    .bg(env.palette.get("hover"))
    .child(icon(env, "image", "dim", PLACEHOLDER_ICON));
}

/** A picture that is ready: a thumbnail that a press opens larger in place and a second press closes. */
function picture(
  env: DrawEnv,
  reference: ImageReference,
  id: string,
  path: string,
  size: ImageSize | undefined,
  inset: number,
): Element {
  const open = env.images.isOpen(reference);
  const { width, height } = open ? openBox(size, openRoom(env.column, inset)) : thumbnailBox(size);
  const drawn = image(path)
    .id(`${id}-picture`)
    .w(width)
    .h(height)
    .opacity(env.images.appeared(reference) ? 1 : 0)
    .transition("opacity", ENTER);
  return div()
    .id(id)
    .w(width)
    .h(height)
    .flex_shrink_0()
    .rounded(PICTURE_RADIUS)
    .overflow_hidden()
    .bg(env.palette.get("hover"))
    .border(1)
    .border_color(env.palette.get("border"))
    .cursor_pointer()
    .on_click((_event, cx) => env.images.toggle(reference, cx))
    .child(drawn);
}

/** One image of a message or a tool result: a placeholder while it loads, the picture once it is ready, a chip when it is not shown. */
function imageOf(env: DrawEnv, reference: ImageReference, inset: number): Element {
  env.images.request(reference);
  const id = `image-${imageKey(reference)}`;
  const state = env.images.stateOf(reference);
  switch (state.kind) {
    case "loading":
      return placeholder(env, id);
    case "ready":
      return picture(env, reference, id, state.path, state.size, inset);
    case "failed":
      return chip(env, `${imageLabel(reference)}: ${state.reason}`, id, () => env.images.retry(reference));
  }
}

/** The images of a message or a tool result in a row that wraps; nothing for none. `inset` is what sits beside them. */
function images(env: DrawEnv, references: readonly ImageReference[], inset: number): Element[] {
  return references.length === 0
    ? []
    : [
        h_flex()
          .flex_wrap()
          .gap(SPACE.small)
          .children(references.map((reference) => imageOf(env, reference, inset))),
      ];
}

/** The box of a person's message in the env's look: on the raised color in the terminal's, on the accent in the cards look. */
function bubbleBox(env: DrawEnv): Element {
  const box = v_flex()
    .max_w("100%")
    .gap(SPACE.small - SPACE.hair)
    .px(SPACE.large - SPACE.hair)
    .py(SPACE.small + SPACE.hair)
    .rounded(BUBBLE_RADIUS);
  return env.look === "cards" ? accentBubble(env.palette, box) : box.bg(env.palette.get("raised"));
}

function person(env: DrawEnv, row: PersonRow): Element {
  const bubble = bubbleBox(env)
    .id(`person-${row.id}`)
    .child(div().text_size(BODY_TEXT).child(row.text))
    .children(images(env, row.images, BUBBLE_INSET));
  return h_flex().w_full().pl(BUBBLE_FREE_SIDE).justify_end().child(bubble);
}

/**
 * A message just sent that the transcript does not hold yet: the person's bubble with its text in the muted color, the
 * names of the files that went with it, and "Sending…" under it, in the column of a turn at the end of the conversation.
 * The bubble's id is the message's own, which stays while it is pending whatever lands before it.
 */
export function drawPending(env: DrawEnv, message: PendingMessage): Element {
  // On the accent, the muted color would not read: the cards look fades the whole bubble instead.
  const cards = env.look === "cards";
  const ink = cards ? "accent_foreground" : "muted";
  const bubble = bubbleBox(env)
    .opacity(cards ? PENDING_OPACITY : 1)
    .child(div().text_size(BODY_TEXT).text_color(env.palette.get(ink)).child(message.text))
    .children(
      message.files.length === 0
        ? []
        : [muted(env, message.files.join(", "), SMALL_TEXT).text_color(env.palette.get(ink))],
    );
  const sending = v_flex()
    .items_end()
    .gap(SPACE.hair)
    .max_w("100%")
    .child(bubble)
    .child(muted(env, PENDING_LABEL, SMALL_TEXT));
  return v_flex()
    .id(`pending-message-${message.id}`)
    .w_full()
    .max_w(env.width)
    .child(h_flex().w_full().pl(BUBBLE_FREE_SIDE).justify_end().child(sending));
}

/** What the drawing of the queued messages asks of the view: the theme and what each row's buttons do. */
export type QueueEnv = {
  palette: Palette;
  /** The column's largest width, as the conversation's. */
  width: ColumnWidth;
  /** Pressed on Edit: the queued message's id. */
  edit(id: number, cx: Context): void;
  /** Pressed on Remove. */
  remove(id: number, cx: Context): void;
  /** Pressed on Send now. */
  sendNow(id: number, cx: Context): void;
};

/** The most the rows may take of the window's height, in pixels, before they scroll. */
const QUEUE_MAX_HEIGHT = 200;
const DISABLED_OPACITY = 0.4;

/** A small text button of a queued row, named for a screen reader; a disabled one is faded and does nothing. */
function queueAction(
  env: QueueEnv,
  id: string,
  label: string,
  enabled: boolean,
  press: (cx: Context) => void,
): Element {
  const button = Button.new(id)
    .accessibility_label(label)
    .disabled(!enabled)
    .opacity(enabled ? 1 : DISABLED_OPACITY)
    .child(div().text_size(SMALL_TEXT).font_medium().text_color(env.palette.get("accent")).child(label));
  return enabled ? button.cursor_pointer().on_click((_event, cx) => press(cx)) : button;
}

/**
 * One queued message: its text in a bubble as a person's message is drawn, but outlined and in the muted colour so that
 * a message still waiting reads differently from one that was sent, and under it the note and the actions that act on it
 * (`queuedActions` says which work: none while it is being sent, only Remove once it may have been sent).
 */
function queuedRow(env: QueueEnv, row: QueuedRow): Element {
  const bubble = v_flex()
    .max_w("100%")
    .gap(SPACE.small - SPACE.hair)
    .px(SPACE.large - SPACE.hair)
    .py(SPACE.small + SPACE.hair)
    .rounded(BUBBLE_RADIUS)
    .bg(env.palette.get("raised"))
    .border(1)
    .border_color(env.palette.get("border"))
    .child(div().text_size(BODY_TEXT).text_color(env.palette.get("muted")).child(row.text))
    .children(
      row.files.length === 0
        ? []
        : [div().text_size(SMALL_TEXT).text_color(env.palette.get("muted")).child(row.files.join(", "))],
    );
  const shown = queuedActions(row);
  const actions = h_flex()
    .gap(SPACE.medium)
    .items_center()
    .justify_end()
    .child(div().text_size(SMALL_TEXT).text_color(env.palette.get("muted")).child(shown.note))
    .child(queueAction(env, `queued-edit-${row.id}`, "Edit", shown.edit, (cx) => env.edit(row.id, cx)))
    .child(queueAction(env, `queued-remove-${row.id}`, "Remove", shown.remove, (cx) => env.remove(row.id, cx)))
    .child(queueAction(env, `queued-send-now-${row.id}`, "Send now", shown.sendNow, (cx) => env.sendNow(row.id, cx)));
  const column = v_flex().items_end().gap(SPACE.hair).max_w("100%").child(bubble).child(actions);
  return v_flex()
    .id(`queued-${row.id}`)
    .w_full()
    .child(h_flex().w_full().pl(BUBBLE_FREE_SIDE).justify_end().child(column));
}

/**
 * The messages waiting for the agent's turn to end, in the order they will be sent, as the rows between the conversation and the
 * input card, in the column of a turn. They take at most `QUEUE_MAX_HEIGHT` and scroll past it.
 *
 * @param {QueueEnv} env - The theme and what each row's buttons do.
 * @param {readonly QueuedRow[]} rows - The card's queued messages.
 * @returns {Element[]} The block of rows; none when nothing is queued.
 */
export function drawQueued(env: QueueEnv, rows: readonly QueuedRow[]): Element[] {
  if (rows.length === 0) return [];
  return [
    v_flex()
      .id("chat-queued")
      .w_full()
      .flex_shrink_0()
      .items_center()
      .px(SPACE.large + SPACE.small)
      .pb(SPACE.small)
      .child(
        v_flex()
          .id("chat-queued-rows")
          .w_full()
          .max_w(env.width)
          .max_h(QUEUE_MAX_HEIGHT)
          .gap(SPACE.medium)
          .overflow_y_scrollbar()
          .children(rows.map((row) => queuedRow(env, row))),
      ),
  ];
}

function agentText(env: DrawEnv, row: AgentTextRow): Element {
  const parts = shellFences(row.markdown);
  const drawn = parts.map((part, index) =>
    part.kind === "shell"
      ? fenceBlock(env, `text-${row.id}-shell-${index}`, part)
      : TextView.markdown(`text-${row.id}${index === 0 ? "" : `-${index}`}`, part.text)
          .raw_html(false)
          .w_full()
          .text_size(BODY_TEXT)
          .selectable(true),
  );
  return drawn.length === 1 && parts[0]?.kind === "markdown"
    ? (drawn[0] as Element)
    : v_flex().w_full().gap(SPACE.small).children(drawn);
}

function notice(env: DrawEnv, row: NoticeRow): Element {
  return h_flex().w_full().justify_center().child(muted(env, row.text));
}

/**
 * A row whose content opens and closes by height. The content is drawn once the row was opened, measured at its natural
 * height, and the row's box eases between nothing and that height.
 */
function fold(
  env: DrawEnv,
  row: { id: string; defaultOpen: boolean },
  header: Element,
  body: () => Element[],
): Element {
  const open = env.disclosure.isOpen(row);
  if (open) env.mounted.add(row.id);
  const content = env.mounted.has(row.id)
    ? [
        v_flex()
          .id(`${row.id}-content`)
          .w_full()
          .flex_shrink_0()
          .on_size_change((size, cx) => env.measured(row.id, size.height, cx))
          .children(body()),
      ]
    : [];
  return v_flex()
    .w_full()
    .child(header)
    .child(
      v_flex()
        .id(`${row.id}-fold`)
        .w_full()
        .overflow_hidden()
        .h(open ? (env.heights.get(row.id) ?? 0) : 0)
        .opacity(open ? 1 : 0)
        .transition("height", FOLD)
        .transition("opacity", FOLD)
        .children(content),
    );
}

/** The header of a row that opens: pressed, it toggles the row. */
function header(
  env: DrawEnv,
  row: { id: string; defaultOpen: boolean },
  open: boolean,
  height: number,
  content: Element[],
): Element {
  return h_flex()
    .id(`${row.id}-header`)
    .w_full()
    .h(height)
    .items_center()
    .gap(SPACE.small - SPACE.hair)
    .cursor_pointer()
    .on_click((_event, cx) => env.toggle(row, cx))
    .child(icon(env, open ? "chevron-down" : "chevron-right"))
    .children(content);
}

function runningDot(env: DrawEnv, id: string): Element {
  return div()
    .id(`${id}-running`)
    .size(DOT)
    .rounded_full()
    .flex_shrink_0()
    .bg(env.palette.get("working"))
    .loop("opacity", PULSE);
}

/**
 * One call of an open group: its terminal-look lines, and under them a thumbnail for each image its result holds,
 * indented as the call's output lines are.
 */
function call(env: DrawEnv, row: ToolCallRow): Element {
  const pictures = row.result === undefined ? [] : images(env, row.result.images, RESULT_INSET);
  if (env.look === "cards")
    return v_flex().w_full().gap(SPACE.tight).child(drawCardsToolCall(env, row)).children(pictures);
  return v_flex()
    .w_full()
    .gap(SPACE.tight)
    .pl(TOOL_INDENT)
    .pb(SPACE.small)
    .child(drawToolCall(env, row))
    .children(pictures.map((row) => h_flex().w_full().pl(RESULT_IMAGE_INDENT).child(row)));
}

/** Text in the code font, as the terminal writes a group's label and names. */
function code(env: DrawEnv, text: string, color: string): Element {
  const run = div().text_size(TOOL_TEXT).text_color(env.palette.get(color)).whitespace_nowrap().child(text);
  return env.mono === "" ? run : run.font_family(env.mono);
}

function toolGroup(env: DrawEnv, row: ToolGroupRow): Element {
  const open = env.disclosure.isOpen(row);
  const status = row.running
    ? runningDot(env, row.id)
    : row.failed
      ? icon(env, "circle-x", "blocked")
      : icon(env, "check", RAN);
  if (env.look === "cards") {
    const title = [
      div()
        .flex_shrink_0()
        .text_size(LABEL_TEXT + 1)
        .font_semibold()
        .text_color(env.palette.get("foreground"))
        .child(row.title),
      div()
        .min_w(0)
        .truncate()
        .flex_1()
        .text_size(LABEL_TEXT + 1)
        .text_color(env.palette.get("dim"))
        .child(row.names),
      status,
    ];
    return groupCard(env.palette, (cardHeader, cardBody) =>
      fold(env, row, cardHeader(header(env, row, open, CARD_ROW_HEIGHT, title)), () =>
        cardBody(row.calls.map((item) => call(env, item))),
      ),
    );
  }
  const title = [
    code(env, row.title, "foreground").flex_shrink_0(),
    code(env, row.names, "muted").min_w(0).truncate().flex_1(),
    status,
  ];
  return fold(env, row, header(env, row, open, TOOL_ROW_HEIGHT, title), () => row.calls.map((item) => call(env, item)));
}

function worked(env: DrawEnv, row: WorkedRow): Element {
  const open = env.disclosure.isOpen(row);
  const title = [
    div().text_size(LABEL_TEXT).text_color(env.palette.get("muted")).child(row.label),
    div().flex_1().h_px().bg(env.palette.get("border")),
  ];
  return fold(env, row, header(env, row, open, WORKED_ROW_HEIGHT, title), () => [
    v_flex()
      .w_full()
      .gap(SPACE.medium)
      .pb(SPACE.small)
      .children(row.rows.map((item) => draw(env, item))),
  ]);
}

function draw(env: DrawEnv, row: ChatRow | FoldedRow): Element {
  switch (row.kind) {
    case "person":
      return person(env, row);
    case "agent-text":
      return agentText(env, row);
    case "tool-group":
      return toolGroup(env, row);
    case "edit":
      return env.look === "cards" ? drawCardsEdit(env, row) : drawEdit(env, row);
    case "worked":
      return worked(env, row);
    case "notice":
      return notice(env, row);
    case "request":
      return drawRequestRow(env.palette, row);
    case "sub-agent":
      return drawSubAgentRow(
        env.subAgents ?? {
          palette: env.palette,
          width: env.width,
          look: env.look,
          mono: env.mono,
          now: Date.now(),
          live: () => undefined,
          choose: () => undefined,
        },
        row,
      );
  }
}

/**
 * One turn: its rows in a column. A turn that has just arrived is drawn faded and a little below its place, and moves
 * to its place when `env.entering` no longer holds it.
 */
export function drawTurn(env: DrawEnv, turn: TurnRows): Element {
  const entering = env.entering.has(turn.id);
  return v_flex()
    .id(`turn-${turn.id}`)
    .w_full()
    .max_w(env.width)
    .gap(SPACE.medium)
    .relative()
    .opacity(entering ? 0 : 1)
    .top(entering ? ENTER_RISE : 0)
    .transition("opacity", ENTER)
    .transition("top", ENTER)
    .on_size_change((size, cx) => env.columnMeasured(size.width, cx))
    .children(turn.rows.map((row) => draw(env, row)));
}
