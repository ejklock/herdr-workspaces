// Draws the chat's input card with gpui-kit: one rounded card under the conversation with the agent's status line on
// top, a chip for each attached file, the text field, and under it the attach button and the round send
// button, which becomes Stop while the agent works; between the left buttons and the send button sits the prompt line
// (folder, git branch and account email), and while the agent works the Steer and Queue switch with the key that does
// the other. Files dropped on the card are attached. Above the card, while the
// completion menu is open, the menu's rows. It holds no state of its own: the view passes in what the composer and the
// menu say and what to do when a button is pressed, a row is clicked or the menu's key is pressed.
import { div, svg } from "gpui-kit";
import type { Context, Element, Entity, FocusHandle } from "gpui-kit";
import { Button, Textarea, h_flex, v_flex } from "gpui-base";
import type { TextareaState } from "gpui-base";
import { ENTER, SHELL_DRAFT_THEME_KEY, type Palette } from "@herdr-ade/look";
import { sizeLabel, type Attachment } from "#ui/composer/attachments.ts";
import type { MenuKey, MenuRow, MenuView } from "#ui/composer/menu.ts";
import type { HistoryKey } from "#ui/composer/input-history.ts";
import type { ListKey } from "#chat-view/subagent-keys.ts";
import type { Card, HeldNotice, SendMode } from "#ui/composer/store.ts";
import type { ColumnWidth } from "#kernel/options.ts";
import { promptLine } from "#ui/composer/prompt-line.ts";
import type { Status } from "#chat-view/state.ts";

/**
 * The key context the field's wrapper takes while the completion menu is open. The menu's keys are bound to it, so
 * they reach the menu before the text field acts on them; with the menu closed the context is absent and no key is
 * taken.
 */
export const MENU_CONTEXT = "ChatCompletionMenu";

/** The action each key of the open menu dispatches. */
export const MENU_ACTIONS: Readonly<Record<MenuKey, string>> = {
  up: "chat-completion-menu.up",
  down: "chat-completion-menu.down",
  tab: "chat-completion-menu.tab",
  escape: "chat-completion-menu.escape",
  enter: "chat-completion-menu.enter",
};

/**
 * The key bindings that route the menu's keys: each is live only for the text field (`Input`, the context of its own
 * bindings of these keys) inside the open menu's context, and a binding in a deeper context wins over the field's.
 */
export const MENU_BINDINGS: readonly { keystroke: string; action: string; context: string }[] = (
  Object.keys(MENU_ACTIONS) as MenuKey[]
).map((key) => ({
  keystroke: key,
  action: MENU_ACTIONS[key],
  context: `${MENU_CONTEXT} > Input`,
}));

/** The key context the field's wrapper takes while the list of sub-agents under the card takes the arrows. */
export const LIST_CONTEXT = "ChatSubAgentList";

/** The action each key of the list of sub-agents dispatches. */
export const LIST_ACTIONS: Readonly<Record<ListKey, string>> = {
  up: "chat-sub-agent-list.up",
  down: "chat-sub-agent-list.down",
  enter: "chat-sub-agent-list.enter",
  escape: "chat-sub-agent-list.escape",
};

/**
 * The key bindings that route the list's keys: live only for the text field inside the list's context, which the
 * field's wrapper takes while the field is empty and the completion menu is closed, so they win over the field's own.
 */
export const LIST_BINDINGS: readonly { keystroke: string; action: string; context: string }[] = (
  Object.keys(LIST_ACTIONS) as ListKey[]
).map((key) => ({
  keystroke: key,
  action: LIST_ACTIONS[key],
  context: `${LIST_CONTEXT} > Input`,
}));

/**
 * The key context the field's wrapper takes while the completion menu is closed and the list of sub-agents does not
 * take the arrows, so ↑ and ↓ reach the sent messages (`#ui/composer/input-history.ts`) before the field.
 */
export const HISTORY_CONTEXT = "ChatInputHistory";

/** The action each arrow dispatches while the field takes them for the sent messages. */
export const HISTORY_ACTIONS: Readonly<Record<HistoryKey, string>> = {
  up: "chat-input-history.up",
  down: "chat-input-history.down",
};

/** The key bindings of the sent messages' arrows: live only for the text field inside the history's context. */
export const HISTORY_BINDINGS: readonly { keystroke: string; action: string; context: string }[] = (
  Object.keys(HISTORY_ACTIONS) as HistoryKey[]
).map((key) => ({
  keystroke: key,
  action: HISTORY_ACTIONS[key],
  context: `${HISTORY_CONTEXT} > Input`,
}));

/** The key context a sub-agent's view takes in place of the pane, where no field is drawn and the view takes the list's keys. */
export const LIST_PANE_CONTEXT = "ChatSubAgentPane";

/** The key bindings that route the list's keys in a sub-agent's view in place of the pane, to the same actions as the field's. */
export const LIST_PANE_BINDINGS: readonly { keystroke: string; action: string; context: string }[] = (
  Object.keys(LIST_ACTIONS) as ListKey[]
).map((key) => ({
  keystroke: key,
  action: LIST_ACTIONS[key],
  context: LIST_PANE_CONTEXT,
}));

/**
 * The key context the field's wrapper always takes, which Enter and Cmd+Enter (Ctrl+Enter off macOS) are bound to, so the
 * keystroke reaches the card before the text field inserts a line.
 */
export const SEND_CONTEXT = "ChatCardField";

/** The action Enter dispatches: the send, as the card's switch and button say. */
export const SEND_ACTION = "chat-card.send";

/**
 * The key binding of Enter in the field. The field's own Enter puts a line break at the caret and says "submit" after it,
 * Shift or not (seen in Herdr 0.1.21), so a send heard from there showed a second line and carried it. Shift+Enter has
 * no binding here and stays the field's. Bound before the keys of the menu and the list, whose Enter then wins while
 * they are open.
 */
export const SEND_BINDING = { keystroke: "enter", action: SEND_ACTION, context: `${SEND_CONTEXT} > Input` } as const;

/** The action the Cmd/Ctrl+Enter keystroke dispatches: the send that Enter does not do. */
export const SEND_OTHER_ACTION = "chat-card.send-other";

/**
 * The key binding of the send that Enter does not do, live only for the text field inside the card's field wrapper:
 * Cmd+Enter on macOS, Ctrl+Enter elsewhere.
 *
 * @param {boolean} mac - Whether the app runs on macOS.
 * @returns {{ keystroke: string; action: string; context: string }} The binding for `cx.bind_keys`.
 */
export const sendOtherBinding = (mac: boolean): { keystroke: string; action: string; context: string } => ({
  keystroke: mac ? "cmd-enter" : "ctrl-enter",
  action: SEND_OTHER_ACTION,
  context: `${SEND_CONTEXT} > Input`,
});

/** The most rows the field grows to before it scrolls. */
export const FIELD_MAX_ROWS = 8;

const CARD_RADIUS = 20;
const CARD_PADDING = 14;
const BODY_TEXT = 14;
const LABEL_TEXT = 12;
/** What the status line says while the draft is a shell command. */
const SHELL_LABEL = "! Shell command";
const BUTTON_SIZE = 32;
const ICON = 16;
const DOT = 7;
const SPIN_ICON = 12;
const SPIN_MS = 900;
const DIVIDER_HEIGHT = 12;
const DISABLED_OPACITY = 0.35;
const CHIP_RADIUS = 12;
const CHIP_ICON_BOX = 36;
const CHIP_NAME_WIDTH = 150;
const REMOVE_SIZE = 20;
const MENU_RADIUS = CARD_RADIUS - 4;
const MENU_PADDING = 6;
const MENU_ROW_HEIGHT = 30;
const MENU_ROW_RADIUS = 10;
const MENU_ROW_PADDING = 10;

/** What the view gives the drawing: the field's state, what the composer says about the terminal and what a press does. */
export type CardEnv = {
  palette: Palette;
  /** The column's largest width, as the conversation's, so the card lines up with it. */
  width: ColumnWidth;
  field: TextareaState;
  card: Card;
  /** The agent's status; undefined when it reports none. */
  status: Status | undefined;
  /** The permission mode to show beside the state, as it reads; undefined when there is none to show. */
  permissionLabel: string | undefined;
  /** The git branch of the terminal's folder; null when it is in none. */
  branch: string | null;
  /** The folder the agent works in; undefined when it is not known. */
  folder: string | undefined;
  /** The signed-in account's email; undefined when it is not known. */
  email: string | undefined;
  /** The code font's family for the prompt line; empty for the app's own font. */
  mono: string;
  /** Pressed on Send or Stop. */
  press(cx: Context): void;
  /** Pressed on the action of the notice about text in the terminal's prompt. */
  sendAnyway(cx: Context): void;
  /** How the key held with Enter is written in the hint, as `⌘` or `Ctrl+`. */
  modifier: string;
  /** Pressed on a side of the Steer and Queue switch. */
  setMode(mode: SendMode, cx: Context): void;
  /** Enter was pressed in the field, with no Shift and no menu or list open that takes it. */
  enter(cx: Context): void;
  /** Cmd/Ctrl+Enter was pressed in the field: the send that Enter does not do. */
  sendOther(cx: Context): void;
  /** Pressed on the attach button. */
  attach(cx: Context): void;
  /** Pressed on the x of a chip: the path of its file. */
  detach(path: string, cx: Context): void;
  /** Files were dropped on the card: their absolute paths. */
  drop(paths: string[], cx: Context): void;
  /** What the completion menu shows above the card. */
  menu: MenuView;
  /** The focus handle of the field's wrapper, which carries the menu's key context. */
  menuFocus: FocusHandle;
  /** One of the menu's keys was pressed in the field while the menu is open. */
  menuKey(key: MenuKey, cx: Context): void;
  /** Whether the list of sub-agents under the card takes ↑, ↓, Enter and Esc from the field now. */
  listKeys: boolean;
  /** One of the list's keys was pressed in the field while the list takes them. */
  listKey(key: ListKey, cx: Context): void;
  /** Whether the field takes ↑ and ↓ for the sent messages now (`historyKeysLive`). */
  historyKeys: boolean;
  /** ↑ or ↓ was pressed in the field while it takes them for the sent messages. */
  historyKey(key: HistoryKey, cx: Context): void;
  /** What the status line says of the running sub-agents ("2 sub-agents running"); undefined while none runs. */
  running: string | undefined;
  /**
   * The turn's time after a dot while the agent works ("· 42s"), as words or as the small view that keeps it moving (see
   * `ui/clocks/slots.ts`); undefined otherwise or when no line says when the turn started.
   */
  elapsed: string | Entity | undefined;
  /** "Esc interrupt" while the next Esc in the chat would interrupt the agent; undefined otherwise. */
  escHint: string | undefined;
  /** A row of the menu was clicked: its index among the rows in view. */
  pickRow(index: number, cx: Context): void;
};

/** A thin vertical line between two parts of the status line. */
const divider = (palette: Palette): Element => div().w(1).h(DIVIDER_HEIGHT).flex_shrink_0().bg(palette.get("border"));

/** The agent's state: a turning ring while the agent works, else a dot; its name; and while it works the turn's time. */
function stateLabel({ palette, card, status, elapsed }: CardEnv): Element {
  const mark =
    status === "working"
      ? svg("mods/chat-view/loader-circle.svg")
          .id("chat-card-status-working")
          .size(SPIN_ICON)
          .flex_shrink_0()
          .text_color(palette.get("working"))
          .spin(SPIN_MS)
      : div()
          .id(`chat-card-status-${status ?? "idle"}`)
          .size(DOT)
          .flex_shrink_0()
          .rounded_full()
          .bg(palette.get(status ?? "idle"));
  const time =
    status === "working" && elapsed !== undefined
      ? [div().id("chat-card-elapsed").text_size(LABEL_TEXT).text_color(palette.get("muted")).child(elapsed)]
      : [];
  return h_flex()
    .items_center()
    .gap(6)
    .child(mark)
    .child(
      div()
        .text_size(LABEL_TEXT)
        .font_medium()
        .text_color(palette.get(status ?? "idle"))
        .child(card.state),
    )
    .children(time);
}

/**
 * The status line: the agent's state, how many sub-agents run while any does, the permission label when there is one
 * and the shell-mode mark; at its right, "Esc interrupt" while the next Esc would interrupt the agent.
 */
function statusLine(env: CardEnv): Element {
  const { palette, card } = env;
  const permission = env.permissionLabel;
  const parts: Element[] = [stateLabel(env)];
  if (env.running !== undefined)
    parts.push(
      divider(palette),
      div()
        .id("chat-card-running")
        .text_size(LABEL_TEXT)
        .font_medium()
        .text_color(palette.get("foreground"))
        .child(env.running),
    );
  if (permission !== undefined)
    parts.push(
      divider(palette),
      div().text_size(LABEL_TEXT).font_medium().text_color(palette.get("accent")).child(permission),
    );
  if (card.shell)
    parts.push(
      divider(palette),
      div()
        .id("chat-card-shell-mark")
        .text_size(LABEL_TEXT)
        .font_semibold()
        .text_color(palette.get(SHELL_DRAFT_THEME_KEY))
        .child(SHELL_LABEL),
    );
  const hint =
    env.escHint === undefined
      ? []
      : [
          div()
            .id("chat-card-esc-hint")
            .ml_auto()
            .flex_shrink_0()
            .whitespace_nowrap()
            .text_size(LABEL_TEXT)
            .text_color(palette.get("muted"))
            .child(env.escHint),
        ];
  return h_flex().w_full().min_w(0).items_center().gap(10).children(parts).children(hint);
}

/**
 * The prompt line, in the look of a shell prompt: the arrow, the agent's folder, `git:(branch)` and the account's email,
 * each in its theme color. It takes the room between the left buttons and the send button, and a line longer than that
 * is cut at its end, so it never pushes a button.
 */
function promptRow(env: CardEnv): Element {
  const { palette, mono } = env;
  const words = promptLine({ folder: env.folder, branch: env.branch, email: env.email }).map((word) =>
    h_flex()
      .flex_shrink_0()
      .items_center()
      .children(
        word.map((run) => {
          const text = div()
            .whitespace_nowrap()
            .text_size(LABEL_TEXT)
            .text_color(palette.get(run.color))
            .child(run.text);
          return mono === "" ? text : text.font_family(mono);
        }),
      ),
  );
  return h_flex().id("chat-card-prompt").flex_1().min_w(0).overflow_hidden().items_center().gap(8).children(words);
}

/** What the card says while the send of a queued message has gone unanswered for long: the message may still arrive, so it is not sent again by itself. */
const UNKNOWN_OUTCOME =
  "A queued message may have been sent: it is not known whether it arrived. Check the terminal; Remove drops it from the list.";

/** The notice that the terminal's prompt holds unsent text, ending in the action that sends the message anyway when the notice has one. */
function heldNote(env: CardEnv, held: HeldNotice): Element {
  const { palette } = env;
  const action = held.action;
  const row = h_flex()
    .id("chat-card-held")
    .w_full()
    .min_w(0)
    .flex_wrap()
    .gap(4)
    .text_size(LABEL_TEXT)
    .text_color(palette.get("blocked"))
    .child(div().min_w(0).child(held.message));
  if (action === undefined) return row;
  return row
    .child(
      Button.new("chat-card-send-anyway")
        .flex_shrink_0()
        .cursor_pointer()
        .accessibility_label(action)
        .on_click((_event, cx) => env.sendAnyway(cx))
        .child(div().text_size(LABEL_TEXT).font_medium().text_color(palette.get("accent")).child(action)),
    )
    .child(div().child("."));
}

/** The lines under the status line that say why the last press failed, why a file was left out, that the terminal's prompt holds text, that a queued message's send is unconfirmed and why the card cannot send; none when all is well. */
function note(env: CardEnv): Element[] {
  const { palette, card } = env;
  const lines: Element[] = [];
  if (card.error !== undefined)
    lines.push(div().text_size(LABEL_TEXT).text_color(palette.get("blocked")).child(`Could not send: ${card.error}`));
  if (card.notice !== undefined)
    lines.push(
      div().id("chat-card-notice").text_size(LABEL_TEXT).text_color(palette.get("blocked")).child(card.notice),
    );
  if (card.held !== undefined) lines.push(heldNote(env, card.held));
  if (card.queued.some((row) => row.state === "unknown"))
    lines.push(
      div().id("chat-card-unknown").text_size(LABEL_TEXT).text_color(palette.get("blocked")).child(UNKNOWN_OUTCOME),
    );
  if (card.hint !== undefined)
    lines.push(div().text_size(LABEL_TEXT).text_color(palette.get("muted")).child(card.hint));
  return lines;
}

/** The small x of a chip, named for a screen reader, that takes the file off the message. */
function removeButton(env: CardEnv, file: Attachment, index: number): Element {
  return Button.new(`chat-attachment-remove-${index}`)
    .size(REMOVE_SIZE)
    .flex_shrink_0()
    .flex()
    .items_center()
    .justify_center()
    .rounded_full()
    .cursor_pointer()
    .accessibility_label(`Remove ${file.name}`)
    .hover((style) => style.bg(env.palette.get("hover")))
    .on_click((_event, cx) => env.detach(file.path, cx))
    .child(svg("mods/chat-view/x.svg").size(12).text_color(env.palette.get("muted")));
}

/**
 * What a chip shows at its start: a picture icon for an image, a file icon for anything else. Herdr's `image()` element
 * reads only files inside the app's own folder, so the picture itself cannot be drawn.
 */
function chipIcon(palette: Palette, file: Attachment): Element {
  return div()
    .size(CHIP_ICON_BOX)
    .flex_shrink_0()
    .flex()
    .items_center()
    .justify_center()
    .rounded(8)
    .bg(palette.get("hover"))
    .child(
      svg(`mods/chat-view/${file.image ? "image" : "file"}.svg`)
        .size(ICON)
        .text_color(palette.get("muted")),
    );
}

/** One chip: the file's icon, its name and size, and the x that removes it. */
function chip(env: CardEnv, file: Attachment, index: number): Element {
  const { palette } = env;
  return h_flex()
    .id(`chat-attachment-${index}`)
    .items_center()
    .gap(8)
    .p(6)
    .rounded(CHIP_RADIUS)
    .bg(palette.get("background"))
    .border(1)
    .border_color(palette.get("border"))
    .child(chipIcon(palette, file))
    .child(
      v_flex()
        .min_w(0)
        .max_w(CHIP_NAME_WIDTH)
        .child(div().truncate().text_size(LABEL_TEXT).font_medium().child(file.name))
        .child(div().text_size(LABEL_TEXT).text_color(palette.get("muted")).child(sizeLabel(file.size))),
    )
    .child(removeButton(env, file, index));
}

/** The chips of the attached files, wrapping onto more rows when they do not fit; none when nothing is attached. */
function chips(env: CardEnv): Element[] {
  if (env.card.chips.length === 0) return [];
  return [
    h_flex()
      .id("chat-attachments")
      .w_full()
      .flex_wrap()
      .gap(6)
      .children(env.card.chips.map((file, index) => chip(env, file, index))),
  ];
}

/** The attach button: a "+" that opens the system's file picker. */
function attachButton(env: CardEnv): Element {
  const { palette } = env;
  return roundButton("chat-card-attach", "Attach files")
    .cursor_pointer()
    .bg(palette.get("hover"))
    .border(1)
    .border_color(palette.get("hover"))
    .on_click((_event, cx) => env.attach(cx))
    .child(svg("mods/chat-view/plus.svg").size(ICON).text_color(palette.get("muted")));
}

/** A round button of the card's bottom row, named for a screen reader. */
function roundButton(id: string, label: string): Element {
  return Button.new(id)
    .size(BUTTON_SIZE)
    .flex_shrink_0()
    .relative()
    .flex()
    .items_center()
    .justify_center()
    .rounded_full()
    .accessibility_label(label);
}

/** One side of the Steer and Queue switch, a button named for a screen reader; the side that is on takes the theme's selected color. */
function modeSide(env: CardEnv, mode: SendMode, label: string): Element {
  const { palette, card } = env;
  const on = card.mode === mode;
  return Button.new(`chat-card-mode-${mode}`)
    .px(10)
    .py(3)
    .rounded(7)
    .selected(on)
    .accessibility_label(label)
    .cursor_pointer()
    .bg(on ? palette.get("selected") : palette.get("hover"))
    .on_click((_event, cx) => env.setMode(mode, cx))
    .child(
      div()
        .text_size(LABEL_TEXT)
        .font_medium()
        .text_color(palette.get(on ? "foreground" : "muted"))
        .child(label),
    );
}

/**
 * The Steer and Queue switch and, beside it, the key that does the other: shown only while the agent works and shell
 * mode is off, since only then is there a turn to queue behind.
 */
function sendSwitch(env: CardEnv): Element[] {
  const { palette, card } = env;
  if (!card.switchable) return [];
  const other = card.mode === "steer" ? "queue" : "steer";
  return [
    h_flex()
      .id("chat-card-mode")
      .flex_shrink_0()
      .p(2)
      .gap(2)
      .rounded(9)
      .bg(palette.get("hover"))
      .child(modeSide(env, "steer", "Steer"))
      .child(modeSide(env, "queue", "Queue")),
    div()
      .id("chat-card-mode-hint")
      .flex_shrink_0()
      .whitespace_nowrap()
      .text_size(LABEL_TEXT)
      .text_color(palette.get("muted"))
      .child(`${env.modifier}↵ ${other}`),
  ];
}

/** The label a screen reader hears on the round button: Stopping… while a stop waits for the agent to leave work. */
const buttonLabel = (card: Card): string => {
  if (card.stopping) return "Stopping…";
  return card.button === "stop" ? "Stop" : "Send";
};

/** The round send button; while the agent works and nothing is typed it is Stop, and while a stop waits it is Stopping…. A disabled one is faded and does nothing. */
function sendButton(env: CardEnv): Element {
  const { palette, card } = env;
  const stop = card.button === "stop";
  const button = roundButton(stop ? "chat-card-stop" : "chat-card-send", buttonLabel(card))
    .disabled(!card.enabled)
    .bg(palette.get("foreground"))
    .opacity(card.enabled ? 1 : DISABLED_OPACITY)
    .transition("opacity", ENTER)
    .child(
      svg(`mods/chat-view/${stop ? "square" : "arrow-up"}.svg`)
        .size(stop ? 14 : ICON)
        .text_color(palette.get("background")),
    );
  return card.enabled ? button.cursor_pointer().on_click((_event, cx) => env.press(cx)) : button;
}

/** A description on one line: its line breaks and runs of spaces become single spaces. */
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/** The content of a row: a command's name, what it takes and what it does, or a file's name and the folder it is in. */
function rowContent(env: CardEnv, row: MenuRow): Element[] {
  const { palette } = env;
  const parts: Element[] = [];
  if (row.kind === "command") {
    parts.push(div().flex_shrink_0().text_size(BODY_TEXT).font_medium().child(`/${row.name}`));
    if (row.argumentHint !== undefined)
      parts.push(
        div().flex_shrink_0().text_size(LABEL_TEXT).text_color(palette.get("muted")).child(oneLine(row.argumentHint)),
      );
    if (row.description !== undefined)
      parts.push(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_size(LABEL_TEXT)
          .text_color(palette.get("muted"))
          .child(oneLine(row.description)),
      );
    return parts;
  }
  parts.push(div().flex_shrink_0().text_size(BODY_TEXT).child(row.name));
  if (row.folder !== "")
    parts.push(
      div().flex_1().min_w(0).truncate().text_size(LABEL_TEXT).text_color(palette.get("muted")).child(row.folder),
    );
  return parts;
}

/** One row of the menu, a button named for a screen reader by what it picks; the highlighted one takes the theme's selected color. */
function menuRow(env: CardEnv, row: MenuRow, index: number, highlighted: boolean): Element {
  const { palette } = env;
  return Button.new(`chat-menu-row-${index}`)
    .w_full()
    .h(MENU_ROW_HEIGHT)
    .px(MENU_ROW_PADDING)
    .flex()
    .flex_row()
    .gap(8)
    .items_center()
    .flex_shrink_0()
    .rounded(MENU_ROW_RADIUS)
    .selected(highlighted)
    .accessibility_label(row.kind === "command" ? `/${row.name}` : row.path)
    .cursor_pointer()
    .bg(highlighted ? palette.get("selected") : palette.get("raised"))
    .hover((style) => style.bg(palette.get("hover")))
    .on_click((_event, cx) => env.pickRow(index, cx))
    .children(rowContent(env, row));
}

/**
 * The completion menu, above the card and as wide as it: up to eight rows, or one line that says why there is none.
 * Nothing while the menu is closed.
 */
function menuBox(env: CardEnv): Element[] {
  const { palette, menu } = env;
  if (menu.kind === "closed") return [];
  const content: Element[] =
    menu.kind === "message"
      ? [
          div()
            .id("chat-menu-message")
            .h(MENU_ROW_HEIGHT)
            .px(MENU_ROW_PADDING)
            .flex()
            .items_center()
            .text_size(LABEL_TEXT)
            .text_color(palette.get("muted"))
            .child(oneLine(menu.text)),
        ]
      : menu.rows.map((row, index) => menuRow(env, row, index, index === menu.highlighted));
  return [
    v_flex()
      .id("chat-menu")
      .w_full()
      .max_w(env.width)
      .mb(6)
      .p(MENU_PADDING)
      .rounded(MENU_RADIUS)
      .bg(palette.get("raised"))
      .border(1)
      .border_color(palette.get("border"))
      .children(content),
  ];
}

/**
 * The text field in a wrapper that, while the menu is open, takes the menu's key context and handles its actions, so
 * ↑, ↓, Tab, Escape and Enter reach the menu before the field; while the list of sub-agents takes the keys it takes the
 * list's context instead, so ↑, ↓, Enter and Escape reach the list; otherwise it takes the sent messages' context, so
 * ↑ and ↓ reach them.
 */
function fieldBox(env: CardEnv): Element {
  const { palette, menu } = env;
  const wrapper = div()
    .id("chat-field")
    .w_full()
    .track_focus(env.menuFocus)
    .when(menu.kind !== "closed", (element) => element.key_context(MENU_CONTEXT))
    .when(menu.kind === "closed" && env.listKeys, (element) => element.key_context(LIST_CONTEXT))
    .when(env.historyKeys, (element) => element.key_context(HISTORY_CONTEXT));
  for (const key of Object.keys(MENU_ACTIONS) as MenuKey[])
    wrapper.on_action(MENU_ACTIONS[key], (_event, cx) => env.menuKey(key, cx));
  for (const key of Object.keys(LIST_ACTIONS) as ListKey[])
    wrapper.on_action(LIST_ACTIONS[key], (_event, cx) => env.listKey(key, cx));
  for (const key of Object.keys(HISTORY_ACTIONS) as HistoryKey[])
    wrapper.on_action(HISTORY_ACTIONS[key], (_event, cx) => env.historyKey(key, cx));
  const field = wrapper.child(
    Textarea.new(env.field).w_full().text_size(BODY_TEXT).text_color(palette.get("foreground")),
  );
  return div()
    .w_full()
    .key_context(SEND_CONTEXT)
    .on_action(SEND_ACTION, (_event, cx) => env.enter(cx))
    .on_action(SEND_OTHER_ACTION, (_event, cx) => env.sendOther(cx))
    .child(field);
}

/**
 * The input card.
 *
 * @param {CardEnv} env - The field, the composer's card for the terminal, the agent's status and permission label, the prompt line's folder, branch and email, the completion menu, and what each press, a click on a row and a drop do.
 * @returns {Element} The card, to be placed as the last child of the chat's column; the menu is its first child, above its body.
 */
export function drawCard(env: CardEnv): Element {
  const { palette } = env;
  return v_flex()
    .id("chat-card")
    .w_full()
    .flex_shrink_0()
    .items_center()
    .px(CARD_PADDING + 2)
    .pb(CARD_PADDING + 2)
    .pt(4)
    .children(menuBox(env))
    .child(
      v_flex()
        .id("chat-card-body")
        .w_full()
        .max_w(env.width)
        .gap(8)
        .p(CARD_PADDING)
        .rounded(CARD_RADIUS)
        .bg(palette.get("raised"))
        .border(1)
        .border_color(palette.get(env.card.shell ? SHELL_DRAFT_THEME_KEY : "border"))
        .on_drop(({ paths }, cx) => env.drop(paths, cx))
        .child(statusLine(env))
        .children(note(env))
        .children(chips(env))
        .child(fieldBox(env))
        .child(
          h_flex()
            .w_full()
            .items_center()
            .gap(12)
            .child(h_flex().flex_shrink_0().items_center().gap(8).child(attachButton(env)))
            .children(sendSwitch(env))
            .child(promptRow(env))
            .child(sendButton(env)),
        ),
    );
}
