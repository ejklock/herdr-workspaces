// Draws the rows of a conversation with gpui-kit, in the layout docs/research/0002 maps on the theme's own
// colors: the person's bubble, the agent's Markdown, a group of tool calls and a finished turn's "Worked for" row, which
// open and close by height, and a change to a file, drawn open. A group's header is the terminal's: a chevron that
// turns when the group opens, its label and the names of its tools in the code font, the names cut with "…", and its
// state at the right. draw-tools.ts draws the calls and the changes in the terminal's look, draw-cards.ts in the cards
// look the person chose in Settings > Look (env.look), which also gives the person's bubble the accent color and puts a
// group in a rounded card. `#ui/images/view/draw-images.ts` draws the images of a message and of a tool's result. The
// rows of messages that wait for the agent's turn to end are drawn here, with their Edit, Remove and Send now. It holds
// no state of its own: the view passes in what is open and what was measured.
import { div } from "gpui-kit";
import type { Context, Element, Entity } from "gpui-kit";
import { Button, TextView, h_flex, v_flex } from "gpui-base";
import { queuedActions, type QueuedRow } from "#ui/composer/store.ts";
import { ENTER, ENTER_RISE, FOLD, STATUS_PULSE, TOOL_RAN_THEME_KEY, type Palette } from "@herdr-ade/look";
import { images, type ImageEnv } from "#ui/images/view/draw-images.ts";
import { SMALL_TEXT, SPACE, icon } from "#ui/conversation/view/primitives.ts";
import type { PendingMessage } from "#chat-view/pending.ts";
import { sentRowKey } from "#ui/scroll/model.ts";
import {
  type Disclosure,
  type EditRow,
  type FoldedRow,
  type NoticeRow,
  type PersonRow,
  type ChatRow,
  type ToolCallRow,
  type ToolGroupRow,
  type TurnRows,
  type WorkedRow,
  type AgentTextRow,
} from "#chat-view/rows.ts";
import { INDENT as RESULT_IMAGE_INDENT, TOOL_TEXT, drawEdit, drawToolCall, moreFold } from "./draw-tools.ts";
import { drawSubAgentRow, type SubAgentEnv } from "#ui/sub-agent/view/draw-subagents.ts";
import { drawRequestRow } from "#ui/request/view/draw-request-row.ts";
import { GAP as CARD_GAP, accentBubble, drawCardsEdit, drawCardsToolCall, groupCard } from "./draw-cards.ts";
import { fenceBlock, outputFold } from "./draw-shell.ts";
import { shellFences } from "#chat-view/shell-syntax.ts";
import type { ColumnWidth, ConversationLook } from "#kernel/options.ts";
import { scrollBox } from "#ui/conversation/view/scroll-box.ts";
import { OPENED_AT_ONCE, type NearList } from "#ui/conversation/near-window.ts";
import { resultStamp, rowStamp } from "#ui/conversation/row-stamp.ts";
import { nearItems, type NearEnv } from "#ui/conversation/view/near-items.ts";
import type { BlockScrolls } from "#ui/blocks/view/block-view.ts";
import type { BlockDraw } from "#ui/blocks/slots.ts";

/** Type sizes: the reading text, then tool titles, labels and code. */
const BODY_TEXT = 14;
const LABEL_TEXT = 12;
const BUBBLE_RADIUS = 18;
const BUBBLE_FREE_SIDE = 48;
const PENDING_LABEL = "Sending…";
const PENDING_OPACITY = 0.7;
const TOOL_ROW_HEIGHT = 32;
const CARD_ROW_HEIGHT = 38;
const WORKED_ROW_HEIGHT = 28;
const TOOL_INDENT = 22;
const DOT = 7;

/**
 * What sits beside a picture, which an opened picture leaves room for: a message's bubble (the free side and the
 * padding on both) and a tool result (the call's indent and the result's own).
 */
const BUBBLE_INSET = BUBBLE_FREE_SIDE + 2 * (SPACE.large - SPACE.hair);
const RESULT_INSET = TOOL_INDENT + RESULT_IMAGE_INDENT;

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
  /** Whether the conversation opens with this draw: a row that stands open then takes its full height at once. */
  opening?: boolean;
  toggle(row: { id: string; defaultOpen: boolean }): void;
  measured(id: string, height: number, cx: Context): void;
  /** The column's largest width, from the chat width the person chose in Settings > Look: pixels, or the pane's whole width. */
  width: ColumnWidth;
  /** The width the conversation's column was measured at; the column's own largest width until it is. */
  column: number;
  /** A turn was laid out at another size than before, in the window's pixels; its width is the column's. */
  turnMeasured(id: string, size: { width: number; height: number }, cx: Context): void;
  /** What cutting a turn to what is near the screen asks of the view; a turn drawn without it is drawn whole. */
  near?: NearEnv;
  images: ImageEnv;
  /** What a sub-agent's row asks of the view; a row drawn without it shows only what the parent's transcript says. */
  subAgents?: SubAgentEnv;
  /**
   * What a draw mounts for a block that costs much to draw, in a view of its own that is drawn again only when `stamp`
   * changes (`#ui/blocks/slots.ts`): undefined until the view is made. Without it each block is drawn in place.
   *
   * @param {string} place - The block's place, unique in one draw.
   * @param {string} stamp - What the block is drawn from beside the theme, the look and the font.
   * @param {BlockDraw<Element, BlockScrolls>} draw - Draws the block, from what its view keeps for it.
   */
  block?(place: string, stamp: string, draw: BlockDraw<Element, BlockScrolls>): Element | Entity | undefined;
};

/** A block in its own view, or drawn in place by an env that mounts none; nothing while its view is not made. */
function blockOf(
  env: DrawEnv,
  place: string,
  stamp: readonly unknown[],
  draw: BlockDraw<Element, BlockScrolls>,
): (Element | Entity)[] {
  const mounted = env.block === undefined ? draw() : env.block(place, stamp.join(":"), draw);
  return mounted === undefined ? [] : [mounted];
}

/** A line of muted text, as under a heading. */
const muted = (env: DrawEnv, text: string, size = LABEL_TEXT): Element =>
  div().text_size(size).text_color(env.palette.get("muted")).child(text);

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
 * The bubble's id is the message's own, which stays while it is pending whatever lands before it. It enters as a turn that
 * arrived does.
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
  return entrance(v_flex().id(`pending-message-${message.id}`), env.entering.has(sentRowKey(message)))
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
        scrollBox(
          "chat-queued-rows",
          v_flex()
            .gap(SPACE.medium)
            .children(rows.map((row) => queuedRow(env, row).flex_shrink_0())),
          { most: QUEUE_MAX_HEIGHT },
        ).max_w(env.width),
      ),
  ];
}

function agentText(env: DrawEnv, row: AgentTextRow): Element {
  const parts = shellFences(row.markdown);
  const markdown = (text: string, index: number): Element =>
    TextView.markdown(`text-${row.id}${index === 0 ? "" : `-${index}`}`, text)
      .raw_html(false)
      .w_full()
      .text_size(BODY_TEXT)
      .selectable(true);
  const [only] = parts;
  if (parts.length === 1 && only?.kind === "markdown") return markdown(only.text, 0);
  return v_flex()
    .w_full()
    .gap(SPACE.small)
    .children(
      parts.flatMap((part, index) => {
        if (part.kind === "markdown") return [markdown(part.text, index)];
        const id = `text-${row.id}-shell-${index}`;
        // An agent's text only grows while it is written, so its length tells two apart.
        const stamp = [env.column, part.console, part.code.length];
        return blockOf(env, id, stamp, () => fenceBlock(env, id, part));
      }),
    );
}

function notice(env: DrawEnv, row: NoticeRow): Element {
  return h_flex().w_full().justify_center().child(muted(env, row.text));
}

/**
 * A row whose content opens and closes by height. The content is drawn once the row was opened, measured at its natural
 * height, and the row's box eases between nothing and that height. One that stands open as the conversation opens has no
 * height of its own until all of it is open: it is as tall as what it holds, which changes with each part that comes, and
 * Herdr eases no length from none (0.1.21), so the first height it is given is taken at once. From nothing, a group of 120
 * commands was laid out again at each frame of the ease.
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
  const height = env.heights.get(row.id);
  const box = v_flex().id(`${row.id}-fold`).w_full().overflow_hidden();
  const natural = open && env.opening === true;
  return v_flex()
    .w_full()
    .child(header)
    .child(
      (natural ? box : box.h(open ? (height ?? 0) : 0))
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
    .on_click(() => env.toggle(row))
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
    .loop("opacity", STATUS_PULSE);
}

/**
 * One call of an open group: its terminal-look lines, and under them a thumbnail for each image its result holds,
 * indented as the call's output lines are.
 */
function call(env: DrawEnv, row: ToolCallRow): Element {
  const pictures = row.result === undefined ? [] : images(env, row.result.images, RESULT_INSET);
  const drawCall = env.look === "cards" ? drawCardsToolCall : drawToolCall;
  const stamp = [
    resultStamp(row.result),
    env.disclosure.isOpen(outputFold(row)),
    row.content.kind === "command" ? env.column : "",
  ];
  const drawn = blockOf(env, `call-${row.id}`, stamp, (scrolls) => drawCall({ ...env, scrolls }, row));
  if (env.look === "cards") return v_flex().w_full().gap(SPACE.tight).children(drawn).children(pictures);
  return v_flex()
    .w_full()
    .gap(SPACE.tight)
    .pl(TOOL_INDENT)
    .pb(SPACE.small)
    .children(drawn)
    .children(pictures.map((row) => h_flex().w_full().pl(RESULT_IMAGE_INDENT).child(row)));
}

/** Text in the code font, as the terminal writes a group's label and names. */
function code(env: DrawEnv, text: string, color: string): Element {
  const run = div().text_size(TOOL_TEXT).text_color(env.palette.get(color)).whitespace_nowrap().child(text);
  return env.mono === "" ? run : run.font_family(env.mono);
}

/** The calls of a group that are near the screen. */
const callsOf = (env: DrawEnv, row: ToolGroupRow, within: NearList | undefined): Element[] => {
  const cards = env.look === "cards";
  return nearItems(env.near, within, {
    items: row.calls,
    gap: cards ? CARD_GAP : 0,
    inset: cards ? CARD_ROW_HEIGHT + CARD_GAP : TOOL_ROW_HEIGHT,
    of: ({ result }) => resultStamp(result),
    moves: ({ result }, { loads }) => result?.images.some(loads) === true,
    atOnce: () => true,
    draw: (item) => call(env, item),
  });
};

/** How long a text the kit reads as it draws it may be, in characters of up to three bytes: 4 KiB (gpui-kit in Herdr 0.1.21). */
const READ_AT_ONCE = Math.floor(4096 / 3);

/** Whether a row takes its last height at its first layout: a long text is read after it, and a long list built after it. */
function heightAtOnce(row: ChatRow | FoldedRow): boolean {
  switch (row.kind) {
    case "agent-text":
      return row.markdown.length <= READ_AT_ONCE;
    case "tool-group":
      return row.calls.length <= OPENED_AT_ONCE;
    case "person":
    case "edit":
      return true;
    default:
      return false;
  }
}

/** The rows of a list that are near the screen: a turn's own, or those a "Worked" row folds. */
const rowsOf = (
  env: DrawEnv,
  rows: readonly (ChatRow | FoldedRow)[],
  within: NearList | undefined,
  inset = 0,
): Element[] =>
  nearItems(env.near, within, {
    items: rows,
    gap: SPACE.medium,
    inset,
    of: rowStamp,
    moves: (row, { moves }) => moves(row),
    atOnce: heightAtOnce,
    draw: (row, own) => draw(env, row, own),
  });

function toolGroup(env: DrawEnv, row: ToolGroupRow, within: NearList | undefined): Element {
  const open = env.disclosure.isOpen(row);
  const status = row.running
    ? runningDot(env, row.id)
    : row.failed
      ? icon(env, "circle-x", "blocked")
      : icon(env, "check", TOOL_RAN_THEME_KEY);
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
        cardBody(callsOf(env, row, within)),
      ),
    );
  }
  const title = [
    code(env, row.title, "foreground").flex_shrink_0(),
    code(env, row.names, "muted").min_w(0).truncate().flex_1(),
    status,
  ];
  return fold(env, row, header(env, row, open, TOOL_ROW_HEIGHT, title), () => callsOf(env, row, within));
}

/** A change to a file, in a box of the column's width, which its view takes the width from. */
function edit(env: DrawEnv, row: EditRow): Element {
  const drawEditRow = env.look === "cards" ? drawCardsEdit : drawEdit;
  const stamp = [resultStamp(row.result), env.disclosure.isOpen(moreFold(row))];
  return v_flex()
    .w_full()
    .children(blockOf(env, `edit-${row.id}`, stamp, (scrolls) => drawEditRow({ ...env, scrolls }, row)));
}

function worked(env: DrawEnv, row: WorkedRow, within: NearList | undefined): Element {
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
      .children(rowsOf(env, row.rows, within, WORKED_ROW_HEIGHT)),
  ]);
}

function draw(env: DrawEnv, row: ChatRow | FoldedRow, within: NearList | undefined): Element {
  switch (row.kind) {
    case "person":
      return person(env, row);
    case "agent-text":
      return agentText(env, row);
    case "tool-group":
      return toolGroup(env, row, within);
    case "edit":
      return edit(env, row);
    case "worked":
      return worked(env, row, within);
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

/** A row of the conversation's column that is drawn faded and a little below its place while it waits, and moves to it after. */
const entrance = (row: Element, waiting: boolean): Element =>
  row
    .relative()
    .opacity(waiting ? 0 : 1)
    .top(waiting ? ENTER_RISE : 0)
    .transition("opacity", ENTER)
    .transition("top", ENTER);

/** How a turn's window has it: the height it takes at least, undefined for its rows' own, and the list its rows are in. */
export type TurnPlace = { readonly least: number | undefined; readonly within: NearList | undefined };

const WHOLE: TurnPlace = { least: undefined, within: undefined };

/**
 * One turn: its rows in a column. A turn that has just arrived is drawn faded and a little below its place, and moves
 * to its place when `env.entering` no longer holds it.
 *
 * @param {DrawEnv} env - What the view gives the drawing.
 * @param {TurnRows} turn - The turn.
 * @param {TurnPlace} [place] - How its window has it; nothing for a turn drawn whole.
 * @returns {Element} The turn's column.
 */
export function drawTurn(env: DrawEnv, turn: TurnRows, { least, within }: TurnPlace = WHOLE): Element {
  const column = v_flex().id(`turn-${turn.id}`);
  return entrance(least === undefined ? column : column.min_h(least), env.entering.has(turn.id))
    .w_full()
    .max_w(env.width)
    .gap(SPACE.medium)
    .on_size_change((size, cx) => env.turnMeasured(turn.id, size, cx))
    .children(rowsOf(env, turn.rows, within));
}
