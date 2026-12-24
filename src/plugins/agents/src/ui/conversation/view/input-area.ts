// The chat's input area, under the conversation: the messages queued behind the turn, then the input card, or in its place
// the card of the request the agent waits on. It is drawn from the model, with what the store says the card draws and the
// kit's handles; what a press does is the presses' (`./presses.ts`).
import type { Element, Entity, FocusHandle } from "gpui-kit";
import type { TextareaState } from "gpui-base";
import type { Palette } from "@herdr-ade/look";
import type { ColumnWidth } from "#kernel/options.ts";
import { cardInputs } from "#ui/composer/card-inputs.ts";
import type { Composer } from "#ui/composer/store.ts";
import { drawCard } from "#ui/composer/view/card.ts";
import type { BetweenDraws } from "#ui/conversation/between-draws.ts";
import type { DrawnFrame } from "#ui/conversation/drawn-frame.ts";
import type { Model } from "#ui/conversation/model.ts";
import { drawQueued } from "#ui/conversation/view/draw.ts";
import { subAgentShownIn, type Presses } from "#ui/conversation/view/presses.ts";
import { cardElapsed } from "#ui/pill/running-pill.ts";
import { drawRequestCard } from "#ui/request/view/draw-request.ts";
import type { ChatSession, SessionState } from "#chat-view/session.ts";
import { MAIN_ENTRY } from "#chat-view/subagent-keys.ts";
import { onOwnWords } from "#chat-view/request-card.ts";
import { listedSubAgents } from "#chat-view/subagent-lines.ts";

/** What the input area is drawn through. */
export type InputAreaParts = {
  /** Takes what the draw attached that can hold the keyboard. */
  readonly frame: Pick<DrawnFrame, "attach">;
  readonly between: Pick<BetweenDraws, "terminal">;
  readonly keyboard: {
    readonly field: { readonly state: () => TextareaState };
    readonly menu: FocusHandle;
    readonly request: FocusHandle;
    readonly ownField: TextareaState;
  };
  readonly session: Pick<ChatSession, "folder" | "subAgents">;
  readonly composer: Pick<Composer, "card">;
  readonly presses: Presses;
  /** What is mounted where words move with the clock: the place's small view once it is made, else the words now. */
  readonly ticking: (key: string, read: () => string) => Entity | string;
};

/** The theme and the column the area lines up with. */
export type InputAreaLook = { readonly palette: Palette; readonly width: ColumnWidth };

type Conversation = Extract<SessionState, { kind: "conversation" }>;

/**
 * Draws the messages waiting for the turn to end, for the terminal the card acts for.
 *
 * @param {InputAreaParts} parts - What the area is drawn through.
 * @param {Model} model - What is drawn.
 * @param {InputAreaLook} look - The theme and the column.
 * @returns {Element[]} The rows' block; none while nothing is queued or the card acts for no terminal.
 */
export function queuedArea(
  { between, composer, presses }: InputAreaParts,
  model: Model,
  { palette, width }: InputAreaLook,
): Element[] {
  const terminal = between.terminal();
  if (terminal === undefined) return [];
  const { editQueued: edit, removeQueued: remove, sendQueuedNow: sendNow } = presses;
  return drawQueued(
    { palette, width, edit: (id) => edit(id), remove: (id) => remove(id), sendNow: (id) => sendNow(id) },
    composer.card(terminal, model.app.status).queued,
  );
}

/** The card of the request the agent of the terminal waits on; undefined while it waits on none. */
function requestCard(
  { frame, keyboard, presses }: InputAreaParts,
  { request: { shown, sending, note }, app }: Model,
  terminal: string,
  { palette, width }: InputAreaLook,
): Element | undefined {
  if (shown === undefined || shown.terminal !== terminal) return undefined;
  frame.attach("request");
  if (onOwnWords(shown.request, shown.choice)) frame.attach("ownField");
  return drawRequestCard({
    palette,
    width,
    mono: app.mono,
    request: shown.request,
    choice: shown.choice,
    own: keyboard.ownField,
    focus: keyboard.request,
    sending,
    note,
    key: (key) => presses.requestKey(key),
    click: (option) => presses.requestOption(option),
    clickOwn: () => presses.requestOwn(),
    ownUp: () => presses.requestOwnUp(),
  });
}

/**
 * The turn's time after a dot, as the card writes it while the agent works ("· 42s"): its small view, or the words.
 *
 * @param {InputAreaParts["ticking"]} ticking - Answers what is mounted for the place.
 * @param {number | null | undefined} startedAt - When the newest turn started; null when no line of it says, undefined
 *   while there is no turn.
 * @returns {Entity | string | undefined} Undefined while nothing says when the turn started.
 */
function turnElapsed(
  ticking: InputAreaParts["ticking"],
  startedAt: number | null | undefined,
): Entity | string | undefined {
  if (startedAt === null || startedAt === undefined) return undefined;
  return ticking("card-elapsed", () => cardElapsed(startedAt, Date.now()));
}

/** The input card of the terminal: what it draws that is data, the field and what its presses do. */
function inputCard(
  parts: InputAreaParts,
  model: Model,
  view: Conversation,
  terminal: string,
  { palette, width }: InputAreaLook,
): Element {
  const { keyboard, session, composer, presses } = parts;
  const { status, mono } = model.app;
  const field = keyboard.field.state();
  const inputs = cardInputs({
    composer: model.composer,
    terminal,
    fieldText: field.value(),
    entries: [MAIN_ENTRY, ...listedSubAgents(view.turns).map((agent) => agent.callId)],
    card: composer.card(terminal, status),
    status,
    running: session.subAgents().filter((agent) => agent.state === "running").length,
    ...subAgentShownIn(model.subAgent),
  });
  const { button } = inputs.card;
  parts.frame.attach("field");
  return drawCard({
    ...inputs,
    palette,
    width,
    field,
    status,
    permissionLabel: view.permissionLabel,
    branch: model.branch,
    folder: session.folder(),
    mono,
    press: () => presses.card(button),
    sendAnyway: () => presses.sendAnyway(button),
    enter: () => presses.menuKey("enter"),
    sendOther: () => presses.sendOther(),
    attach: () => presses.chooseFiles(),
    detach: (path) => presses.removeFile(path),
    drop: (paths) => presses.dropFiles(paths),
    menuFocus: keyboard.menu,
    menuKey: (key) => presses.menuKey(key),
    listKey: (key) => presses.fieldListKey(key),
    historyKey: (key) => presses.historyKey(key),
    elapsed: status === "working" ? turnElapsed(parts.ticking, view.turns.at(-1)?.startedAt) : undefined,
    pickRow: (index) => presses.menuRow(index),
  });
}

/**
 * Draws the card under the conversation: the input card, or the card of the request the agent waits on in its place.
 *
 * @param {InputAreaParts} parts - What the area is drawn through; its frame is told what takes the keyboard.
 * @param {Model} model - What is drawn.
 * @param {Conversation} view - The conversation above the card.
 * @param {InputAreaLook} look - The theme and the column.
 * @returns {Element[]} The card; none until the chat knows which terminal it shows.
 */
export function inputArea(parts: InputAreaParts, model: Model, view: Conversation, look: InputAreaLook): Element[] {
  const terminal = parts.between.terminal();
  if (terminal === undefined) return [];
  return [requestCard(parts, model, terminal, look) ?? inputCard(parts, model, view, terminal, look)];
}
