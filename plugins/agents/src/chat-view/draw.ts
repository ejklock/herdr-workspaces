// Draws the rows of a conversation with gpui-kit, in the layout docs/research/0002 maps on the theme's own
// colors: the person's bubble, the agent's Markdown, a group of tool calls and a finished turn's "Worked for" row, which
// open and close by height. It holds no state of its own: the view passes in what is open and what was measured.
import { div, image, svg } from "gpui-kit";
import type { Context, Element } from "gpui-kit";
import { TextView, h_flex, v_flex } from "gpui-base";
import { ENTER, ENTER_RISE, FOLD, PULSE } from "../look/motion.ts";
import type { Palette } from "../look/palette.ts";
import type { ImageReference } from "../port/conversation.ts";
import { openBox, thumbnailBox, type ImageSize } from "./image-size.ts";
import { imageKey, type ImageState } from "./images.ts";
import { imageLabel, type Disclosure, type FoldedRow, type NoticeRow, type PersonRow, type ChatRow, type ToolCallRow, type ToolGroupRow, type TurnRows, type WorkedRow, type AgentTextRow } from "./rows.ts";

/** The width of the conversation: a comfortable line for reading, centered in the area with the side padding it gives. */
export const CONTENT_WIDTH = 760;

/** The spacing scale every gap and padding takes from. */
export const SPACE = { hair: 2, tight: 4, small: 8, medium: 12, large: 16, section: 24 } as const;

/** Type sizes: the reading text, tool titles, labels and code, and the smallest metadata. */
const BODY_TEXT = 14;
const TOOL_TEXT = 13;
const LABEL_TEXT = 12;
const CODE_TEXT = 12;
const SMALL_TEXT = 11;
const BUBBLE_RADIUS = 18;
const BUBBLE_FREE_SIDE = 48;
const CODE_RADIUS = 10;
const TOOL_ROW_HEIGHT = 32;
const WORKED_ROW_HEIGHT = 28;
const ICON = 14;
const TOOL_INDENT = 22;
const OUTPUT_MAX_HEIGHT = 240;
const DOT = 7;

/** A picture opened in place is at most this wide: the conversation's width less the padding of a message and a tool result. */
const OPEN_MAX_WIDTH = CONTENT_WIDTH - 2 * TOOL_INDENT - 2 * SPACE.large;
const PICTURE_RADIUS = 10;
const PLACEHOLDER_ICON = 24;

/** What the view gives the drawing: the colors, the state of the rows it keeps, and what to do when one is pressed or measured. */
export type DrawEnv = {
  palette: Palette;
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
  images: ImageEnv;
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
const muted = (env: DrawEnv, text: string, size = LABEL_TEXT): Element => div().text_size(size).text_color(env.palette.get("muted")).child(text);

const icon = (env: DrawEnv, name: string, color = "muted", size = ICON): Element => svg(`mods/chat-view/${name}.svg`).size(size).flex_shrink_0().text_color(env.palette.get(color));

/** A small pill with the image icon, as a picture that is not shown appears: it says why, and a press tries again. */
function chip(env: DrawEnv, label: string, id: string, press: () => void): Element {
  return h_flex().id(id).items_center().gap(SPACE.tight).px(SPACE.small).py(SPACE.hair).rounded_full().bg(env.palette.get("hover")).cursor_pointer()
    .on_click(() => press())
    .child(icon(env, "image", "muted", 12))
    .child(div().text_size(SMALL_TEXT).text_color(env.palette.get("muted")).child(label));
}

/** The place a picture takes while its bytes come: the box of a picture whose size is not known, with the image icon. */
function placeholder(env: DrawEnv, id: string): Element {
  const { width, height } = thumbnailBox(undefined);
  return h_flex().id(id).w(width).h(height).flex_shrink_0().items_center().justify_center().rounded(PICTURE_RADIUS).bg(env.palette.get("hover"))
    .child(icon(env, "image", "dim", PLACEHOLDER_ICON));
}

/** A picture that is ready: a thumbnail that a press opens larger in place and a second press closes. */
function picture(env: DrawEnv, reference: ImageReference, id: string, path: string, size: ImageSize | undefined): Element {
  const open = env.images.isOpen(reference);
  const { width, height } = open ? openBox(size, OPEN_MAX_WIDTH) : thumbnailBox(size);
  const drawn = image(path).id(`${id}-picture`).w(width).h(height).opacity(env.images.appeared(reference) ? 1 : 0).transition("opacity", ENTER);
  return div().id(id).w(width).h(height).flex_shrink_0().rounded(PICTURE_RADIUS).overflow_hidden().bg(env.palette.get("hover")).border(1).border_color(env.palette.get("border")).cursor_pointer()
    .on_click((_event, cx) => env.images.toggle(reference, cx))
    .child(drawn);
}

/** One image of a message or a tool result: a placeholder while it loads, the picture once it is ready, a chip when it is not shown. */
function imageOf(env: DrawEnv, reference: ImageReference): Element {
  env.images.request(reference);
  const id = `image-${imageKey(reference)}`;
  const state = env.images.stateOf(reference);
  switch (state.kind) {
    case "loading":
      return placeholder(env, id);
    case "ready":
      return picture(env, reference, id, state.path, state.size);
    case "failed":
      return chip(env, `${imageLabel(reference)}: ${state.reason}`, id, () => env.images.retry(reference));
  }
}

/** The images of a message or a tool result in a row that wraps; nothing for none. */
function images(env: DrawEnv, references: readonly ImageReference[]): Element[] {
  return references.length === 0 ? [] : [h_flex().flex_wrap().gap(SPACE.small).children(references.map(reference => imageOf(env, reference)))];
}

function code(env: DrawEnv, text: string, color: "foreground" | "blocked" = "foreground"): Element {
  const block = div().w_full().rounded(CODE_RADIUS).bg(env.palette.get("raised")).px(SPACE.medium).py(SPACE.small + SPACE.hair).text_size(CODE_TEXT).text_color(env.palette.get(color)).child(text);
  return env.mono === "" ? block : block.font_family(env.mono);
}

function person(env: DrawEnv, row: PersonRow): Element {
  const bubble = v_flex().id(`person-${row.id}`).max_w("100%").gap(SPACE.small - SPACE.hair).px(SPACE.large - SPACE.hair).py(SPACE.small + SPACE.hair).rounded(BUBBLE_RADIUS).bg(env.palette.get("raised"))
    .child(div().text_size(BODY_TEXT).child(row.text))
    .children(images(env, row.images));
  return h_flex().w_full().pl(BUBBLE_FREE_SIDE).justify_end().child(bubble);
}

function agentText(row: AgentTextRow): Element {
  return TextView.markdown(`text-${row.id}`, row.markdown).raw_html(false).w_full().text_size(BODY_TEXT).selectable(true);
}

function notice(env: DrawEnv, row: NoticeRow): Element {
  return h_flex().w_full().justify_center().child(muted(env, row.text));
}

/**
 * A row whose content opens and closes by height. The content is drawn once the row was opened, measured at its natural
 * height, and the row's box eases between nothing and that height.
 */
function fold(env: DrawEnv, row: { id: string; defaultOpen: boolean }, header: Element, body: () => Element[]): Element {
  const open = env.disclosure.isOpen(row);
  if (open) env.mounted.add(row.id);
  const content = env.mounted.has(row.id)
    ? [v_flex().id(`${row.id}-content`).w_full().flex_shrink_0().on_size_change((size, cx) => env.measured(row.id, size.height, cx)).children(body())]
    : [];
  return v_flex().w_full()
    .child(header)
    .child(
      v_flex().id(`${row.id}-fold`).w_full().overflow_hidden().h(open ? (env.heights.get(row.id) ?? 0) : 0).opacity(open ? 1 : 0)
        .transition("height", FOLD).transition("opacity", FOLD).children(content),
    );
}

/** The header of a row that opens: pressed, it toggles the row. */
function header(env: DrawEnv, row: { id: string; defaultOpen: boolean }, open: boolean, height: number, content: Element[]): Element {
  return h_flex().id(`${row.id}-header`).w_full().h(height).items_center().gap(SPACE.small - SPACE.hair).cursor_pointer()
    .on_click((_event, cx) => env.toggle(row, cx))
    .child(icon(env, open ? "chevron-down" : "chevron-right"))
    .children(content);
}

function runningDot(env: DrawEnv, id: string): Element {
  return div().id(`${id}-running`).size(DOT).rounded_full().flex_shrink_0().bg(env.palette.get("working")).loop("opacity", PULSE);
}

function call(env: DrawEnv, row: ToolCallRow): Element {
  const result = row.result;
  const outcome: Element[] =
    result === undefined
      ? [h_flex().items_center().gap(SPACE.small - SPACE.hair).child(runningDot(env, row.id)).child(muted(env, "Running"))]
      : [
          ...(result.text === "" && result.images.length > 0
            ? []
            : [
                v_flex().id(`${row.id}-output`).w_full().max_h(OUTPUT_MAX_HEIGHT).overflow_y_scrollbar()
                  .child(code(env, result.text === "" ? "(no output)" : result.text, result.failed ? "blocked" : "foreground")),
              ]),
          ...images(env, result.images),
        ];
  return v_flex().w_full().gap(SPACE.small - SPACE.hair).pl(TOOL_INDENT).pb(SPACE.small)
    .child(div().text_size(TOOL_TEXT).font_medium().text_color(env.palette.get("muted")).child(row.name))
    .child(code(env, row.input === "{}" ? "(no input)" : row.input))
    .children(outcome);
}

function toolGroup(env: DrawEnv, row: ToolGroupRow): Element {
  const open = env.disclosure.isOpen(row);
  const status = row.running
    ? runningDot(env, row.id)
    : row.failed
      ? icon(env, "circle-x", "blocked")
      : icon(env, "check", "muted");
  const title = [
    icon(env, "wrench"),
    div().text_size(TOOL_TEXT).font_medium().text_color(env.palette.get("muted")).child(row.title),
    div().text_size(TOOL_TEXT).text_color(env.palette.get("dim")).truncate().flex_1().child(row.names),
    status,
  ];
  return fold(env, row, header(env, row, open, TOOL_ROW_HEIGHT, title), () => row.calls.map(item => call(env, item)));
}

function worked(env: DrawEnv, row: WorkedRow): Element {
  const open = env.disclosure.isOpen(row);
  const title = [
    div().text_size(LABEL_TEXT).text_color(env.palette.get("muted")).child(row.label),
    div().flex_1().h_px().bg(env.palette.get("border")),
  ];
  return fold(env, row, header(env, row, open, WORKED_ROW_HEIGHT, title), () => [v_flex().w_full().gap(SPACE.medium).pb(SPACE.small).children(row.rows.map(item => draw(env, item)))]);
}

function draw(env: DrawEnv, row: ChatRow | FoldedRow): Element {
  switch (row.kind) {
    case "person":
      return person(env, row);
    case "agent-text":
      return agentText(row);
    case "tool-group":
      return toolGroup(env, row);
    case "worked":
      return worked(env, row);
    case "notice":
      return notice(env, row);
  }
}

/**
 * One turn: its rows in a column. A turn that has just arrived is drawn faded and a little below its place, and moves
 * to its place when `env.entering` no longer holds it.
 */
export function drawTurn(env: DrawEnv, turn: TurnRows): Element {
  const entering = env.entering.has(turn.id);
  return v_flex().id(`turn-${turn.id}`).w_full().max_w(CONTENT_WIDTH).gap(SPACE.medium).relative()
    .opacity(entering ? 0 : 1).top(entering ? ENTER_RISE : 0).transition("opacity", ENTER).transition("top", ENTER)
    .children(turn.rows.map(row => draw(env, row)));
}
