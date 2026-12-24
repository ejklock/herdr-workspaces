// Draws the card that takes the input card's place while the agent waits for the person: a question with its options
// (ticks on one that takes several, a field for the person's own words on one that takes one), the review of the
// answers, a plan to approve or a permission with its command. It draws only the port's request and the card's own
// state, and holds none: the view passes in what a key, a click and the own-words field do.
import { div, svg } from "gpui-kit";
import type { Context, Element, FocusHandle } from "gpui-kit";
import { Button, Textarea, h_flex, v_flex } from "gpui-base";
import type { TextareaState } from "gpui-base";
import { ENTER, type Palette } from "@herdr-ade/look";
import type { AgentRequest, RequestOption } from "@herdr-ade/agent-port";
import type { ColumnWidth } from "#kernel/options.ts";
import {
  CARD_KEYS,
  OWN_FIELD_CONTEXT,
  REQUEST_ACTIONS,
  REQUEST_CONTEXT,
  onOwnWords,
  type CardChoice,
  type CardKey,
} from "#chat-view/request-card.ts";
import { scrollBox } from "#ui/conversation/view/scroll-box.ts";

const CARD_RADIUS = 20;
const CARD_PADDING = 14;
const BODY_TEXT = 14;
const TITLE_TEXT = 15;
const LABEL_TEXT = 12;
const OPTION_RADIUS = 11;
const KEY_BOX = 20;
const CHIP_RADIUS = 999;
const BLOCK_RADIUS = 10;
const PLAN_MAX_HEIGHT = 230;

/** What the view gives the drawing. */
export type RequestCardEnv = {
  palette: Palette;
  /** The column's largest width, so the card lines up with the conversation. */
  width: ColumnWidth;
  /** The code font's family for a command; empty for the app's own font. */
  mono: string;
  request: AgentRequest;
  choice: CardChoice;
  /** The field for the person's own words; undefined while the request takes none. */
  own: TextareaState | undefined;
  /** The keyboard's place on the card. */
  focus: FocusHandle;
  /** Whether an answer is on its way, so the card takes no other. */
  sending: boolean;
  /** Why the last answer did not go out; undefined when it did or none was given. */
  note: string | undefined;
  /** A key of the card was pressed. */
  key(key: CardKey, cx: Context): void;
  /** An option was clicked: its index. */
  click(index: number, cx: Context): void;
  /** The mouse went down in the field for the person's own words. */
  clickOwn(): void;
  /** ↑ was pressed in that field. */
  ownUp(): void;
};

/** One short chip: a question's name, in the accent while it is the one shown, with a check once answered. */
function chip(palette: Palette, label: string, shown: boolean, answered: boolean, index: number): Element {
  const color = shown ? palette.get("accent") : palette.get("muted");
  return h_flex()
    .id(`chat-request-tab-${index}`)
    .flex_shrink_0()
    .items_center()
    .gap(4)
    .px(8)
    .py(2)
    .rounded(CHIP_RADIUS)
    .bg(shown ? palette.get("selected") : palette.get("hover"))
    .children(answered ? [svg("mods/chat-view/check.svg").size(11).text_color(color)] : [])
    .child(div().text_size(LABEL_TEXT).font_medium().text_color(color).child(label));
}

/** The card's top line: the questions' chips and where the person is, or what kind of request it is. */
function topLine(env: RequestCardEnv): Element {
  const { palette, request } = env;
  const muted = (text: string): Element => div().text_size(LABEL_TEXT).text_color(palette.get("muted")).child(text);
  const row = h_flex().id("chat-request-top").w_full().min_w(0).items_center().gap(6);
  if (request.kind === "question" || request.kind === "review") {
    const shown = request.kind === "question" ? request.tab : -1;
    const place = request.kind === "question" ? `${request.tab + 1} of ${request.tabs.length}` : "Review";
    return row
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .flex_wrap()
          .gap(6)
          .children(request.tabs.map((tab, index) => chip(palette, tab.label, index === shown, tab.answered, index))),
      )
      .child(div().ml_auto().flex_shrink_0().child(muted(place)));
  }
  const icon = request.kind === "plan" ? "square-pen" : "square-terminal";
  const kind = request.kind === "plan" ? "Plan" : "Permission";
  return row
    .child(svg(`mods/chat-view/${icon}.svg`).size(13).text_color(palette.get("blocked")))
    .child(div().text_size(LABEL_TEXT).font_medium().text_color(palette.get("blocked")).child(kind))
    .child(muted(`· ${request.title}`));
}

/** What the card asks, in the larger type. */
function title(env: RequestCardEnv): Element {
  const { request, palette } = env;
  const words =
    request.kind === "question"
      ? request.text
      : request.kind === "review"
        ? "Review your answers"
        : request.kind === "plan"
          ? request.title
          : request.question || request.title;
  const row = h_flex()
    .id("chat-request-title")
    .w_full()
    .min_w(0)
    .items_baseline()
    .gap(8)
    .child(div().min_w(0).text_size(TITLE_TEXT).font_semibold().child(words));
  return request.kind === "question" && request.multiple
    ? row.child(div().flex_shrink_0().text_size(LABEL_TEXT).text_color(palette.get("muted")).child("choose any"))
    : row;
}

/** A block of monospaced text: a permission's command. */
function codeBlock(env: RequestCardEnv, lines: readonly string[]): Element {
  const { palette, mono } = env;
  const text = (line: string): Element => {
    const row = div()
      .text_size(LABEL_TEXT + 0.5)
      .whitespace_nowrap()
      .child(line);
    return mono === "" ? row : row.font_family(mono);
  };
  return v_flex()
    .id("chat-request-subject")
    .w_full()
    .min_w(0)
    .overflow_hidden()
    .px(12)
    .py(10)
    .rounded(BLOCK_RADIUS)
    .bg(palette.get("background"))
    .border(1)
    .border_color(palette.get("border"))
    .children(lines.map(text));
}

/** What the request shows besides its options: a permission's purpose and command, a plan, the review's answers. */
function body(env: RequestCardEnv): Element[] {
  const { palette, request } = env;
  if (request.kind === "permission") {
    const parts: Element[] = [];
    if (request.detail !== undefined)
      parts.push(div().text_size(LABEL_TEXT).text_color(palette.get("muted")).child(request.detail));
    if (request.subject.length > 0) parts.push(codeBlock(env, request.subject));
    return parts;
  }
  if (request.kind === "plan") {
    if (request.plan === undefined) return [];
    return [
      scrollBox(
        "chat-request-plan",
        v_flex()
          .px(14)
          .py(10)
          .rounded(BLOCK_RADIUS)
          .bg(palette.get("background"))
          .border(1)
          .border_color(palette.get("border"))
          .children(
            request.plan.split("\n").map((line) =>
              div()
                .text_size(BODY_TEXT - 0.5)
                .child(line === "" ? " " : line),
            ),
          ),
        { most: PLAN_MAX_HEIGHT },
      ),
    ];
  }
  if (request.kind === "review") {
    return request.answers.map((pair, index) =>
      h_flex()
        .id(`chat-request-answer-${index}`)
        .w_full()
        .min_w(0)
        .gap(10)
        .text_size(BODY_TEXT - 1)
        .child(div().flex_shrink_0().text_color(palette.get("muted")).child(pair.label))
        .child(div().min_w(0).child(pair.answer)),
    );
  }
  return [];
}

/** An option's mark: its number, or a tick box on a question that takes several. */
function mark(env: RequestCardEnv, index: number, on: boolean, box: boolean): Element {
  const { palette } = env;
  if (box) {
    return div()
      .size(16)
      .mt(2)
      .flex_shrink_0()
      .flex()
      .items_center()
      .justify_center()
      .rounded(4)
      .border(1.5)
      .border_color(on ? palette.get("accent") : palette.get("muted"))
      .bg(on ? palette.get("accent") : palette.get("raised"))
      .children(on ? [svg("mods/chat-view/check.svg").size(11).text_color(palette.get("background"))] : []);
  }
  return div()
    .size(KEY_BOX)
    .flex_shrink_0()
    .flex()
    .items_center()
    .justify_center()
    .rounded(6)
    .bg(on ? palette.get("accent") : palette.get("hover"))
    .child(
      div()
        .text_size(LABEL_TEXT - 0.5)
        .font_medium()
        .text_color(on ? palette.get("background") : palette.get("muted"))
        .child(index < 9 ? String(index + 1) : "·"),
    );
}

/** One option, a button named for a screen reader: its mark, its label and its description. */
function optionRow(env: RequestCardEnv, option: RequestOption, index: number): Element {
  const { palette, request, choice } = env;
  const box = request.kind === "question" && request.multiple;
  const on = box ? choice.ticked.includes(index) : option.chosen;
  const highlighted = choice.highlighted === index;
  const text = v_flex().min_w(0).flex_1().child(div().text_size(BODY_TEXT).font_medium().child(option.label));
  if (option.description !== undefined)
    text.child(
      div()
        .text_size(LABEL_TEXT + 0.5)
        .text_color(palette.get("muted"))
        .child(option.description),
    );
  const row = Button.new(`chat-request-option-${index}`)
    .w_full()
    .flex()
    .flex_row()
    .items_start()
    .gap(10)
    .px(10)
    .py(8)
    .rounded(OPTION_RADIUS)
    .selected(highlighted)
    .accessibility_label(option.label)
    .bg(highlighted ? palette.get("selected") : palette.get("background"))
    .border(1)
    .border_color(on || highlighted ? palette.get("accent") : palette.get("border"))
    .child(mark(env, index, on, box))
    .child(text);
  return env.sending
    ? row.opacity(0.6)
    : row
        .cursor_pointer()
        .hover((style) => style.bg(palette.get("hover")))
        .on_click((_event, cx) => env.click(index, cx));
}

/**
 * The field for the person's own words, where the question takes them, drawn as the place after the last option: its
 * number, and the highlight while the person is on it. Esc in it is the card's Esc. The mouse going down in it is heard
 * here before the chat's root hears it, whose ask for the keyboard then goes to this field and not to the card.
 */
function ownField(env: RequestCardEnv): Element[] {
  const { own, palette, request, choice } = env;
  if (own === undefined || request.kind !== "question" || !request.ownAnswer) return [];
  const highlighted = onOwnWords(request, choice);
  return [
    h_flex()
      .id("chat-request-own")
      .key_context(OWN_FIELD_CONTEXT)
      .on_action(REQUEST_ACTIONS.escape, (_event, cx) => env.key("escape", cx))
      .on_action(REQUEST_ACTIONS.up, () => env.ownUp())
      .on_mouse_down("left", () => env.clickOwn())
      .w_full()
      .items_start()
      .gap(10)
      .px(10)
      .py(8)
      .rounded(OPTION_RADIUS)
      .border(1)
      .border_color(palette.get(highlighted ? "accent" : "border"))
      .bg(palette.get(highlighted ? "selected" : "background"))
      .child(mark(env, request.options.length, false, false))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .child(Textarea.new(own).w_full().text_size(BODY_TEXT).text_color(palette.get("foreground"))),
      ),
  ];
}

/** A text button of the card's last line, named for a screen reader; the primary one is filled with the accent. */
function action(env: RequestCardEnv, id: string, label: string, key: CardKey, primary: boolean): Element {
  const { palette } = env;
  const button = Button.new(`chat-request-${id}`)
    .flex_shrink_0()
    .px(12)
    .py(6)
    .rounded(10)
    .accessibility_label(label)
    .bg(primary ? palette.get("accent") : palette.get("hover"))
    .child(
      div()
        .text_size(LABEL_TEXT + 1)
        .font_medium()
        .text_color(primary ? palette.get("background") : palette.get("foreground"))
        .child(label),
    );
  return env.sending ? button.opacity(0.6) : button.cursor_pointer().on_click((_event, cx) => env.key(key, cx));
}

/** The keys the card or the field for the own words takes, as a hint at the start of its last line. */
function hint(request: AgentRequest, choice: CardChoice): string {
  if (onOwnWords(request, choice)) return "Enter send · ↑ options · Esc cancel";
  const own = request.kind === "question" && request.ownAnswer ? 1 : 0;
  const count = Math.min(9, request.options.length + own);
  const digits = count > 1 ? `1–${count}` : "1";
  if (request.kind === "question" && request.multiple)
    return `↑↓ move · ${digits} or Space tick · Enter next · Esc cancel`;
  return `↑↓ move · ${digits} or Enter choose · Esc cancel`;
}

/** The card's last line: the hint, and Back, Skip and Next where they apply. */
function actions(env: RequestCardEnv): Element {
  const { palette, request } = env;
  const buttons: Element[] = [];
  if ((request.kind === "question" && request.tab > 0) || request.kind === "review")
    buttons.push(action(env, "back", "Back", "left", false));
  if (request.kind === "question" && !request.multiple) buttons.push(action(env, "skip", "Skip", "right", false));
  if (request.kind === "question" && request.multiple) buttons.push(action(env, "next", "Next", "enter", true));
  return h_flex()
    .id("chat-request-actions")
    .w_full()
    .min_w(0)
    .items_center()
    .gap(8)
    .child(
      div()
        .flex_1()
        .min_w(0)
        .truncate()
        .text_size(LABEL_TEXT)
        .text_color(palette.get("muted"))
        .child(env.sending ? "Sending…" : hint(request, env.choice)),
    )
    .children(buttons);
}

/**
 * The request card, in the input card's place.
 *
 * @param {RequestCardEnv} env - The request, the card's state and what a key, a click and the own-words field do.
 * @returns {Element} The card, to be placed as the last child of the chat's column.
 */
export function drawRequestCard(env: RequestCardEnv): Element {
  const { palette } = env;
  const keyed = v_flex()
    .id("chat-request-keys")
    .w_full()
    .gap(10)
    .track_focus(env.focus)
    .key_context(REQUEST_CONTEXT)
    .child(topLine(env))
    .child(title(env))
    .children(body(env))
    .child(
      v_flex()
        .id("chat-request-options")
        .w_full()
        .gap(6)
        .children(env.request.options.map((option, index) => optionRow(env, option, index))),
    );
  for (const key of CARD_KEYS) keyed.on_action(REQUEST_ACTIONS[key], (_event, cx) => env.key(key, cx));
  const note =
    env.note === undefined
      ? []
      : [div().id("chat-request-note").text_size(LABEL_TEXT).text_color(palette.get("blocked")).child(env.note)];
  return v_flex()
    .id("chat-request")
    .w_full()
    .flex_shrink_0()
    .items_center()
    .px(CARD_PADDING + 2)
    .pb(CARD_PADDING + 2)
    .pt(4)
    .child(
      v_flex()
        .id("chat-request-body")
        .w_full()
        .max_w(env.width)
        .gap(10)
        .p(CARD_PADDING)
        .rounded(CARD_RADIUS)
        .bg(palette.get("raised"))
        .border(1)
        .border_color(palette.get("blocked"))
        .opacity(1)
        .transition("opacity", ENTER)
        .child(keyed)
        .children(ownField(env))
        .children(note)
        .child(actions(env)),
    );
}
