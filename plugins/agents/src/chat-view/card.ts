// Draws the chat's input card with gpui-kit: one rounded card under the conversation with the agent's status line on
// top, a chip for each attached file, the text field, and under it the attach and shell-mode buttons and the round send
// button, which becomes Stop while the agent works. Files dropped on the card are attached. It holds no state of its
// own: the view passes in what the composer says and what to do when a button is pressed.
import { div, svg } from "gpui-kit";
import type { Context, Element } from "gpui-kit";
import { Button, Textarea, h_flex, v_flex } from "gpui-base";
import type { TextareaState } from "gpui-base";
import { ENTER, PULSE } from "../look/motion.ts";
import type { Palette } from "../look/palette.ts";
import { sizeLabel, type Attachment } from "./attachments.ts";
import type { Card } from "./composer.ts";
import { CONTENT_WIDTH } from "./draw.ts";
import type { Status } from "./state.ts";

/** The most rows the field grows to before it scrolls. */
export const FIELD_MAX_ROWS = 8;

const CARD_RADIUS = 20;
const CARD_PADDING = 14;
const BODY_TEXT = 14;
const LABEL_TEXT = 12;
const BUTTON_SIZE = 32;
const ICON = 16;
const DOT = 7;
const DIVIDER_HEIGHT = 12;
const DISABLED_OPACITY = 0.35;
const CHIP_RADIUS = 12;
const CHIP_ICON_BOX = 36;
const CHIP_NAME_WIDTH = 150;
const REMOVE_SIZE = 20;

/** What the view gives the drawing: the field's state, what the composer says about the terminal and what a press does. */
export type CardEnv = {
  palette: Palette;
  field: TextareaState;
  card: Card;
  /** The agent's status; undefined when it reports none. */
  status: Status | undefined;
  /** The permission mode to show beside the state, as it reads; undefined when there is none to show. */
  permissionLabel: string | undefined;
  /** The git branch of the terminal's folder; null when it is in none. */
  branch: string | null;
  /** Pressed on Send or Stop. */
  press(cx: Context): void;
  /** Pressed on the shell-mode button. */
  toggleShell(cx: Context): void;
  /** Pressed on the attach button. */
  attach(cx: Context): void;
  /** Pressed on the x of a chip: the path of its file. */
  detach(path: string, cx: Context): void;
  /** Files were dropped on the card: their absolute paths. */
  drop(paths: string[], cx: Context): void;
};

/** A thin vertical line between two parts of the status line. */
const divider = (palette: Palette): Element => div().w(1).h(DIVIDER_HEIGHT).flex_shrink_0().bg(palette.get("border"));

/** The agent's state: a dot, pulsing while the agent works, and its name. */
function stateLabel({ palette, card, status }: CardEnv): Element {
  const dot = div().id(`chat-card-status-${status ?? "idle"}`).size(DOT).flex_shrink_0().rounded_full().bg(palette.get(status ?? "idle"));
  return h_flex().items_center().gap(6)
    .child(status === "working" ? dot.loop("opacity", PULSE) : dot)
    .child(div().text_size(LABEL_TEXT).font_medium().text_color(palette.get(status ?? "idle")).child(card.state));
}

/** The status line: the agent's state, the permission label when there is one, the shell-mode mark and the branch. */
function statusLine(env: CardEnv): Element {
  const { palette, card, branch } = env;
  const permission = env.permissionLabel;
  const parts: Element[] = [stateLabel(env)];
  if (permission !== undefined) parts.push(divider(palette), div().text_size(LABEL_TEXT).font_medium().text_color(palette.get("accent")).child(permission));
  if (card.shell) parts.push(divider(palette), div().text_size(LABEL_TEXT).font_medium().text_color(palette.get("accent")).child("Shell mode"));
  if (branch !== null) {
    parts.push(
      divider(palette),
      h_flex().min_w(0).items_center().gap(5)
        .child(svg("mods/chat-view/git-branch.svg").size(13).flex_shrink_0().text_color(palette.get("muted")))
        .child(div().min_w(0).truncate().text_size(LABEL_TEXT).text_color(palette.get("muted")).child(branch)),
    );
  }
  return h_flex().w_full().min_w(0).items_center().gap(10).children(parts);
}

/** The lines under the status line that say why the last press failed, why a file was left out and why the card cannot send; none when all is well. */
function note({ palette, card }: CardEnv): Element[] {
  const lines: Element[] = [];
  if (card.error !== undefined) lines.push(div().text_size(LABEL_TEXT).text_color(palette.get("blocked")).child(`Could not send: ${card.error}`));
  if (card.notice !== undefined) lines.push(div().id("chat-card-notice").text_size(LABEL_TEXT).text_color(palette.get("blocked")).child(card.notice));
  if (card.hint !== undefined) lines.push(div().text_size(LABEL_TEXT).text_color(palette.get("muted")).child(card.hint));
  return lines;
}

/** The small x of a chip, named for a screen reader, that takes the file off the message. */
function removeButton(env: CardEnv, file: Attachment, index: number): Element {
  return Button.new(`chat-attachment-remove-${index}`).size(REMOVE_SIZE).flex_shrink_0().flex().items_center().justify_center().rounded_full()
    .cursor_pointer().accessibility_label(`Remove ${file.name}`).hover(style => style.bg(env.palette.get("hover")))
    .on_click((_event, cx) => env.detach(file.path, cx))
    .child(svg("mods/chat-view/x.svg").size(12).text_color(env.palette.get("muted")));
}

/**
 * What a chip shows at its start: a picture icon for an image, a file icon for anything else. Herdr's `image()` element
 * reads only files inside the app's own folder, so the picture itself cannot be drawn.
 */
function chipIcon(palette: Palette, file: Attachment): Element {
  return div().size(CHIP_ICON_BOX).flex_shrink_0().flex().items_center().justify_center().rounded(8).bg(palette.get("hover"))
    .child(svg(`mods/chat-view/${file.image ? "image" : "file"}.svg`).size(ICON).text_color(palette.get("muted")));
}

/** One chip: the file's icon, its name and size, and the x that removes it. */
function chip(env: CardEnv, file: Attachment, index: number): Element {
  const { palette } = env;
  return h_flex().id(`chat-attachment-${index}`).items_center().gap(8).p(6).rounded(CHIP_RADIUS).bg(palette.get("background")).border(1).border_color(palette.get("border"))
    .child(chipIcon(palette, file))
    .child(
      v_flex().min_w(0).max_w(CHIP_NAME_WIDTH)
        .child(div().truncate().text_size(LABEL_TEXT).font_medium().child(file.name))
        .child(div().text_size(LABEL_TEXT).text_color(palette.get("muted")).child(sizeLabel(file.size))),
    )
    .child(removeButton(env, file, index));
}

/** The chips of the attached files, wrapping onto more rows when they do not fit; none when nothing is attached. */
function chips(env: CardEnv): Element[] {
  if (env.card.chips.length === 0) return [];
  return [h_flex().id("chat-attachments").w_full().flex_wrap().gap(6).children(env.card.chips.map((file, index) => chip(env, file, index)))];
}

/** The attach button: a "+" that opens the system's file picker. */
function attachButton(env: CardEnv): Element {
  const { palette } = env;
  return roundButton("chat-card-attach", "Attach files").cursor_pointer().bg(palette.get("hover")).border(1).border_color(palette.get("hover"))
    .on_click((_event, cx) => env.attach(cx))
    .child(svg("mods/chat-view/plus.svg").size(ICON).text_color(palette.get("muted")));
}

/** A round button of the card's bottom row, named for a screen reader. */
function roundButton(id: string, label: string): Element {
  return Button.new(id).size(BUTTON_SIZE).flex_shrink_0().relative().flex().items_center().justify_center().rounded_full().accessibility_label(label);
}

/** The shell-mode button: a "!" that takes the accent color, and an accent ring, while the mode is on. */
function shellButton(env: CardEnv): Element {
  const { palette, card } = env;
  return roundButton("chat-card-shell", "Shell mode").selected(card.shell).cursor_pointer()
    .bg(palette.get("hover")).border(1).border_color(palette.get(card.shell ? "accent" : "hover"))
    .on_click((_event, cx) => env.toggleShell(cx))
    .child(div().text_size(BODY_TEXT).font_semibold().text_color(palette.get(card.shell ? "accent" : "muted")).child("!"));
}

/** The round send button; while the agent works and nothing is typed it is Stop. A disabled one is faded and does nothing. */
function sendButton(env: CardEnv): Element {
  const { palette, card } = env;
  const stop = card.button === "stop";
  const button = roundButton(stop ? "chat-card-stop" : "chat-card-send", stop ? "Stop" : "Send").disabled(!card.enabled).bg(palette.get("foreground"))
    .opacity(card.enabled ? 1 : DISABLED_OPACITY).transition("opacity", ENTER)
    .child(svg(`mods/chat-view/${stop ? "square" : "arrow-up"}.svg`).size(stop ? 14 : ICON).text_color(palette.get("background")));
  return card.enabled ? button.cursor_pointer().on_click((_event, cx) => env.press(cx)) : button;
}

/**
 * The input card.
 *
 * @param {CardEnv} env - The field, the composer's card for the terminal, the agent's status, permission label and branch, and what each press and a drop do.
 * @returns {Element} The card, to be placed as the last child of the chat's column.
 */
export function drawCard(env: CardEnv): Element {
  const { palette } = env;
  return v_flex().id("chat-card").w_full().flex_shrink_0().items_center().px(CARD_PADDING + 2).pb(CARD_PADDING + 2).pt(4).child(
    v_flex().id("chat-card-body").w_full().max_w(CONTENT_WIDTH).gap(8).p(CARD_PADDING).rounded(CARD_RADIUS)
      .bg(palette.get("raised")).border(1).border_color(palette.get("border"))
      .on_drop(({ paths }, cx) => env.drop(paths, cx))
      .child(statusLine(env))
      .children(note(env))
      .children(chips(env))
      .child(Textarea.new(env.field).w_full().text_size(BODY_TEXT).text_color(palette.get("foreground")))
      .child(
        h_flex().w_full().items_center().justify_between()
          .child(h_flex().items_center().gap(8).child(attachButton(env)).child(shellButton(env)))
          .child(sendButton(env)),
      ),
  );
}
