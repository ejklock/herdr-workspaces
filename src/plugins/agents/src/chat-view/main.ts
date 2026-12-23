// The screen of a chat pane: for the terminal its props name it draws the conversation of the agent's session as it
// grows; for any other agent it names the agent and says what it can show. It never follows the focus.
import { div, svg } from "gpui-kit";
import type { Element, Entity } from "gpui-kit";
import { ScrollHandle, TextareaState, v_flex, h_flex } from "gpui-base";
import { run } from "herdr";
import { ENTER, ENTER_RISE, Palette, STATUS_PULSE } from "@herdr-ade/look";
import type { Clock } from "#follow/follow.ts";
import type { SubAgent } from "@herdr-ade/agent-port";
import { backCommand } from "#chat/pane-swap.ts";
import type { ComposerMsg, HistoryReading } from "#ui/composer/model.ts";
import { drawCard, LIST_ACTIONS, LIST_PANE_CONTEXT } from "#ui/composer/view/card.ts";
import { historyOf, type HistoryKey } from "#ui/composer/input-history.ts";
import type { MenuKey } from "#ui/composer/menu.ts";
import { enterModifier, type Button, type Composer, type QueuedRow, type SendMode } from "#ui/composer/store.ts";
import { drawPending, drawQueued, drawTurn, type DrawEnv } from "#ui/conversation/view/draw.ts";
import type { ImageEnv } from "#ui/images/view/draw-images.ts";
import { SPACE } from "#ui/conversation/view/primitives.ts";
import {
  chatWidth,
  columnWidth,
  conversationLook,
  MEDIUM_COLUMN,
  subAgentPlace,
  subAgentViewParts,
  toolCallsShown,
  type ColumnWidth,
} from "#kernel/options.ts";
import {
  drawPromptCard,
  drawSubAgentFoot,
  drawSubAgentHeader,
  drawSubAgentList,
  drawWorkingFooter,
  type SubAgentEnv,
} from "#ui/sub-agent/view/draw-subagents.ts";
import { imageKey } from "./images.ts";
import type { FramedPictures, ImagesMsg } from "#ui/images/model.ts";
import { picturesShown } from "#ui/images/walk.ts";
import { shownOf } from "./pending.ts";
import { ConversationRows, type ChatRows, type Disclosure } from "./rows.ts";
import { AreaWatch, FocusWatch, KeyboardWatch } from "./scroll.ts";
import { ChatSession, type SessionState } from "./session.ts";
import { MAIN_ENTRY, type ListKey } from "./subagent-keys.ts";
import { cardElapsed, conversationEndSpacer } from "#ui/pill/running-pill.ts";
import { ClockSlots } from "#ui/clocks/slots.ts";
import type { ClockEntity } from "#ui/clocks/view/clock-text.ts";
import type { EscapeNow } from "#ui/composer/escape-key.ts";
import { cardInputs, escapeNow } from "#ui/composer/card-inputs.ts";
import { drawPill } from "#ui/pill/view/draw-pill.ts";
import { drawRequestCard } from "#ui/request/view/draw-request.ts";
import { pressCardKey, type CardKey } from "./request-card.ts";
import type { ScrollLook } from "#ui/scroll/model.ts";
import type { SubAgentDrawn } from "#ui/sub-agent/model.ts";
import type { BetweenDraws } from "#ui/conversation/between-draws.ts";
import type { DrawnFrame } from "#ui/conversation/drawn-frame.ts";
import type { Model } from "#ui/conversation/model.ts";
import type { KeyboardHandles } from "#ui/conversation/view.ts";
import { pinnedStep, SUB_AGENT_MISSING } from "#ui/sub-agent/pinned.ts";
import { listedSubAgents, promptOf } from "./subagent-lines.ts";
import { chatStateOf, type ChatState, type Status } from "./state.ts";

const SIDE_PADDING = 16;
const DOT = 7;
const BODY_TEXT = 14;
const LABEL_TEXT = 12;
const BUTTON_HEIGHT = 28;
const HEADER_HEIGHT = 44;
const JUMP_HEIGHT = 32;
const JUMP_BOTTOM = 16;

const SCROLL_AREA = "chat-scroll";
const SUB_AGENT_AREA = "chat-sub-agent-scroll";
const FINDING_SUB_AGENT = "Finding the sub-agent…";
/** A sub-agent's turns are drawn in place, with no entrance. */
const NOTHING_ENTERS: ReadonlySet<string> = new Set();
const FINDING_HEADLINE = "Finding the conversation…";
const EMPTY_CONVERSATION = "No messages yet";

type Unlinked = Extract<ChatState, { kind: "unlinked" }>;

/** What the drawing of a conversation is given besides its state: the theme and what it asks about the pictures. */
type Looks = { readonly palette: Palette; readonly pictures: ImageEnv };

/** What a screen is built from: the session, the shared composer, the frame it draws, and the handles it draws through. */
export type ScreenParts = {
  readonly session: ChatSession;
  /** The composer every chat pane shares. */
  readonly composer: Composer;
  readonly frame: DrawnFrame;
  readonly between: BetweenDraws;
  readonly keyboard: KeyboardHandles;
  readonly asks: KeyboardWatch;
  readonly clocks: ClockSlots<ClockEntity>;
  /** The layout's options in Settings > Look, as they are when it is called. */
  readonly layoutOptions: () => Record<string, boolean | string>;
  readonly clock: Clock;
  /** Where a click and the first layout are noted for the next look at the focus. */
  readonly focusWatch: FocusWatch;
  /** The sub-agent the pane was opened for; undefined for a pane opened for none. */
  readonly pinnedFor: string | undefined;
};

/**
 * What draws the chat and takes its presses. The root program has it draw each model through its handles; what runs
 * between two draws asks the frame it fills, not this.
 */
export class ChatScreen {
  private readonly session: ChatSession;
  /** The composer every chat pane shares, which keeps what a terminal's card holds after this pane closes. */
  private readonly composer: Composer;
  /** What the last draw showed and attached, and the way to send the program a message. */
  private readonly frame: DrawnFrame;
  /** What a press reads: the terminal it acts on, the agent's status there and what is shown. */
  private readonly between: BetweenDraws;
  private readonly keyboard: KeyboardHandles;
  /** Which asks for the keyboard a draw has sent on their way and which are over. */
  private readonly asks: KeyboardWatch;
  /** The small views of the words that move with the clock, the turn's time and the running sub-agents' times. */
  private readonly clocks: ClockSlots<ClockEntity>;
  /** The layout's options in Settings > Look, as they are when it is called. */
  private readonly layoutOptions: () => Record<string, boolean | string>;
  /** The time a key of the request card and an Esc are told by. */
  private readonly clock: Clock;
  /** Where a click and the first layout are noted for the next look at the focus. */
  private readonly focusWatch: FocusWatch;
  /** The sub-agent this pane was opened for, as its props name it; undefined for a pane opened for none. */
  private readonly pinnedFor: string | undefined;
  private readonly scroll = ScrollHandle.new();
  private readonly subScroll = ScrollHandle.new();
  private readonly rowModel = new ConversationRows();
  /** The rows of the sub-agent shown, kept apart from the main conversation's so neither redraws the other's. */
  private readonly subRows = new ConversationRows();
  private readonly mounted = new Set<string>();
  private readonly heights = new Map<string, number>();
  /** Where the look before found the main scroll area, and which scroll a draw made last. */
  private readonly areaWatch = new AreaWatch();
  /** Which of the scrolls asked of a sub-agent's view a draw of it has made. */
  private readonly subAreaWatch = new AreaWatch();
  /**
   * The width the conversation's column was measured at, to the half pixel at zoom 1; its medium width until it is. It is
   * kept here and not in the program's model, as the rows' heights are: a message that changes the model owes a draw, and
   * the loop runs no command while one is owed, so a pane's divider dragged at a new width each frame would hold a send,
   * or a turn's entrance, until the drag ends (1 s of holding measured for an Enter pressed 1 s before that end).
   */
  private column = MEDIUM_COLUMN;

  /**
   * @param {ScreenParts} parts - The session, the composer, the frame and the handles the screen draws through.
   */
  constructor(parts: ScreenParts) {
    this.session = parts.session;
    this.composer = parts.composer;
    this.frame = parts.frame;
    this.between = parts.between;
    this.keyboard = parts.keyboard;
    this.asks = parts.asks;
    this.clocks = parts.clocks;
    this.layoutOptions = parts.layoutOptions;
    this.clock = parts.clock;
    this.focusWatch = parts.focusWatch;
    this.pinnedFor = parts.pinnedFor;
  }

  /** The model being drawn, or the one drawn last. */
  private get model(): Model {
    return this.frame.model;
  }

  /** Sends the input card's part of the program a message. */
  private toCard(msg: ComposerMsg): void {
    this.frame.send({ type: "composer", msg });
  }

  /**
   * What the tick of the scroll's watch reads of the chat.
   *
   * @returns {ScrollLook} The area now, untracked while the chat is not laid out or draws something else in its place,
   *   the messages not yet shown, and whether the session's recheck is due: 30 s on one turn, or 3 s after a send the
   *   conversation does not show yet.
   */
  scrollLook(): ScrollLook {
    const state = this.session.state();
    const kindAndEpoch = state?.kind === "conversation" ? `${state.kind} ${state.epoch}` : String(state?.kind);
    const drawn = this.frame.laidOut && this.frame.mainArea;
    const dueKey = this.frame.laidOut ? this.session.recheckDue() : undefined;
    return {
      area: this.areaWatch.look(kindAndEpoch, drawn ? this.scroll : undefined),
      pending: this.between.pending(),
      recheckDue: dueKey !== undefined,
      dueBefore: this.areaWatch.dueBefore(dueKey),
    };
  }

  /** Releases what the screen holds: the session and the scroll areas. */
  close(): void {
    this.session.hide();
    this.scroll.release();
    this.subScroll.release();
  }

  /** The kit's state of the input card's text field in use now, which the card draws and the menu and the history read. */
  private get field(): TextareaState {
    return this.keyboard.field.state();
  }

  /** What the field holds now: the text a press of the card carries. */
  private fieldText(): string {
    return this.field.value();
  }

  /**
   * One of the menu's keys: the program takes it with what the field holds, and the menu picks, moves or closes, or leaves
   * Enter to be sent as it always was.
   *
   * @param {MenuKey} key - The key pressed.
   */
  private pressMenuKey(key: MenuKey): void {
    const seen = this.between.menuSeen();
    // The menu's Esc is that press's whole action: the chat's own Esc, should the same press reach it, does nothing.
    if (key === "escape") this.toCard({ type: "escapeTaken", at: seen.now });
    this.toCard({ type: "menuKey", key, text: this.fieldText(), seen });
  }

  /** A click on a row of the menu: picks it. */
  private pickRow(index: number): void {
    this.toCard({ type: "menuRow", index });
  }

  /**
   * Sends the draft or stops the turn, as the card's button says.
   *
   * @param {Button} button - The button the card showed when it was drawn, which this press is made on: a press that reaches the store after the card turned into another button does nothing.
   */
  private pressCard(button: Button): void {
    this.toCard({ type: "press", text: this.fieldText(), button, ...this.between.target() });
  }

  /**
   * Sends the draft although the terminal's prompt holds text, after the card said so.
   *
   * @param {Button} button - The button the card showed when it was drawn.
   */
  private sendAnyway(button: Button): void {
    this.toCard({ type: "sendAnyway", text: this.fieldText(), button, ...this.between.target() });
  }

  /** What Cmd/Ctrl+Enter in the field does: the send that Enter does not do, which is queueing while the switch is on Steer. */
  private sendOtherCard(): void {
    this.toCard({
      type: "submitOther",
      text: this.fieldText(),
      button: this.between.button(),
      ...this.between.target(),
    });
  }

  private setMode(mode: SendMode): void {
    this.toCard({ type: "setMode", terminal: this.between.terminal(), mode });
  }

  /** Puts a queued message back in the draft, when the draft is empty. */
  private editQueued(id: number): void {
    const terminal = this.between.terminal();
    this.toCard({ type: "editQueued", terminal, id });
    if (terminal !== undefined) this.field.focus();
  }

  private removeQueued(id: number): void {
    this.toCard({ type: "removeQueued", terminal: this.between.terminal(), id });
  }

  /** Sends a queued message at once, into the running turn. */
  private sendQueuedNow(id: number): void {
    this.toCard({ type: "sendQueuedNow", id, ...this.between.target() });
  }

  /** Opens the file picker and attaches what the person chooses to the terminal the card acts for. */
  private chooseFiles(): void {
    this.toCard({ type: "choose", terminal: this.between.terminal() });
  }

  /** Attaches files dropped on the card to the terminal it acts for. */
  private dropFiles(paths: string[]): void {
    this.toCard({ type: "drop", terminal: this.between.terminal(), paths });
  }

  private removeFile(path: string): void {
    this.toCard({ type: "detach", terminal: this.between.terminal(), path });
  }

  /**
   * Takes a size the chat was given: from the first on the chat follows its terminal. The root program is told of each and
   * takes the first, after which the content, drawn at its start, moves to its place.
   */
  private reveal(): void {
    if (!this.frame.laidOut) {
      this.frame.laidOut = true;
      // The pane focused at the first draw is likely this copy's: Herdr focuses a pane it just split.
      this.focusWatch.noteLikely(Date.now());
    }
    this.frame.send({ type: "appEvent", msg: { type: "laidOut" } });
  }

  /**
   * Forgets the terminal's messages that the conversation drawn holds, and those of a session this copy saw left after
   * they were sent. Only the draw of the main conversation does it: the messages are shared by every copy of the chat on
   * the terminal, and a copy that only reads them may still show a session the others have left.
   */
  private settlePending(view: Extract<SessionState, { kind: "conversation" }>): void {
    const terminal = this.between.terminal();
    if (terminal !== undefined) this.composer.forgetAndClaimPending(terminal, shownOf(view));
  }

  /**
   * Takes the main area where the scroll's part last asked, once. It is the only scroll of the main area, and it runs as
   * the area is built, so the layout of the same draw moves it and the index is one of the rows that draw built. A scroll
   * to the newest row asked before the person scrolled up is not made.
   *
   * @param {number} end - The index of the marker under the rows this draw built, which is how many they are.
   */
  private placeArea(end: number): void {
    const target = this.areaWatch.due(this.model.scroll.scrollTo);
    if (target === undefined || (target === "newest" && !this.model.scroll.pinned)) return;
    this.scroll.scroll_to_item(target === "newest" ? end : target);
  }

  /**
   * Takes a sub-agent's view to its newest row where its part of the program last asked, once. It is the only scroll of
   * that view, and it runs as the view is built, so the index is one of the rows that draw built.
   *
   * @param {number} end - The index of the marker under the rows this draw built, which is how many they are.
   */
  private placeSubAgentArea(end: number): void {
    if (this.subAreaWatch.due(this.frame.subAgent.scrollTo) !== undefined) this.subScroll.scroll_to_item(end);
  }

  /**
   * The pictures a draw of a state of the session shows: those of the sub-agent shown while its view is drawn, else those
   * of the main conversation. It is read before the draw, so it sees the folded rows as the draw before left them.
   *
   * @param {SessionState} state - The state about to be drawn.
   * @param {string | undefined} shown - The call id of the sub-agent shown; undefined for the main conversation.
   * @param {Disclosure} open - Which rows that draw shows open.
   * @returns {FramedPictures | undefined} Where the pictures lie and each one in drawing order; undefined for a state with
   *   no conversation and for a pane opened for a sub-agent that draws none of it.
   */
  framePictures(state: SessionState, shown: string | undefined, open: Disclosure): FramedPictures | undefined {
    if (state.kind !== "conversation") return undefined;
    const agent = shown === undefined ? undefined : this.agentOf(shown);
    if (agent !== undefined) {
      const { live, split } = this.subAgentContent(agent);
      return this.picturesOf(live?.source ?? state.source, split.turns, open);
    }
    if (this.pinnedFor !== undefined) return undefined;
    return this.picturesOf(state.source, this.rowModel.of(state.turns, toolCallsShown(this.layoutOptions())), open);
  }

  private picturesOf(source: FramedPictures["source"], turns: ChatRows, disclosure: Disclosure): FramedPictures {
    return { source, references: picturesShown({ turns, disclosure, mounted: this.mounted }) };
  }

  /**
   * Draws the chat. It calls nothing of the session that starts work.
   *
   * @param {Model} model - What is drawn, which the frame has taken.
   * @returns {Element} The chat's root element.
   */
  draw(model: Model): Element {
    const { terminal, app: seen, entered, agentPrograms } = model;
    const palette = new Palette(seen.theme);
    const chat = chatStateOf({
      terminal,
      agents: seen.agent === undefined ? [] : [seen.agent],
      terminals: seen.row === undefined ? [] : [seen.row],
      agentPrograms: new Set(agentPrograms),
    });
    this.clocks.begin();
    const content = this.content(model.session, chat, { palette, pictures: this.pictureEnv() });
    this.clocks.end();
    return (
      v_flex()
        .id("chat-root")
        .size_full()
        .bg(palette.get("background"))
        .text_color(palette.get("foreground"))
        .on_size_change(() => this.reveal())
        .on_key_down((event) => this.keyDown(event.keystroke))
        // A click anywhere in the chat asks for the keyboard, so Esc then reaches the chat; the pane it lands on is likely this copy's.
        .on_mouse_down("left", () => {
          this.frame.send({ type: "keyboard", msg: { type: "asked" } });
          this.focusWatch.noteLikely(Date.now());
        })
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
        )
    );
  }

  /**
   * What the drawing asks about the pictures of the source shown, answered by the pictures' part of the model: drawing one
   * changes nothing, and a press sends the part a message.
   */
  private pictureEnv(): ImageEnv {
    const { states, open, appeared } = this.model.images;
    const send = (msg: ImagesMsg): void => this.frame.send({ type: "images", msg });
    return {
      stateOf: (reference) => states.get(imageKey(reference)) ?? { kind: "loading" },
      retry: (reference) => send({ type: "retry", reference }),
      isOpen: (reference) => open.has(imageKey(reference)),
      toggle: (reference) => send({ type: "toggled", reference }),
      appeared: (reference) => appeared.has(imageKey(reference)),
    };
  }

  /** What the chat says when there is no conversation to draw: the agent, a headline, a hint and the way back to the terminal. */
  private message(view: SessionState, chat: ChatState, palette: Palette): Element {
    const rows: Element[] = [];
    if (chat.kind === "unlinked") rows.push(this.agentRow(chat, palette));
    const { headline, hint } = this.wording(view, chat);
    rows.push(div().text_size(BODY_TEXT).child(headline));
    if (hint !== undefined) rows.push(div().text_size(LABEL_TEXT).text_color(palette.get("muted")).child(hint));
    rows.push(this.terminalButton(chat, palette, 6));
    return v_flex()
      .size_full()
      .items_center()
      .justify_center()
      .px(SIDE_PADDING)
      .child(v_flex().w_full().max_w(this.columnWidth()).items_center().gap(10).children(rows));
  }

  /** The chat column's largest width, from the options the model holds. */
  private columnWidth(): ColumnWidth {
    return columnWidth(chatWidth(this.model.app.options));
  }

  private wording(view: SessionState, chat: ChatState): { headline: string; hint: string | undefined } {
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

  /** The agent's header and, under it, the conversation in a scroll area that follows its newest row. */
  private conversation(
    view: Extract<SessionState, { kind: "conversation" }>,
    chat: ChatState,
    { palette, pictures }: Looks,
  ): Element {
    const width = this.columnWidth();
    const rows = this.rowModel.of(view.turns, toolCallsShown(this.model.app.options));
    const env: DrawEnv = {
      ...this.drawEnv(this.subAgentEnv(palette, width), pictures),
      entering: this.model.scroll.entering,
      columnMeasured: (width, cx) => {
        const measured = Math.round((width / this.model.app.zoom) * 2) / 2;
        if (this.column === measured) return;
        this.column = measured;
        cx.notify();
      },
    };
    const turns = rows.map((turn) => drawTurn(env, turn));
    this.model.scroll.pending.forEach((message) => turns.push(drawPending(env, message)));
    const area = v_flex()
      .id(SCROLL_AREA)
      .size_full()
      .items_center()
      .px(SIDE_PADDING)
      .pt(SPACE.large)
      .gap(SPACE.section)
      .overflow_y_scrollbar();
    const tracked = area.track_scroll(this.scroll);
    this.frame.mainArea = true;
    this.settlePending(view);
    const content: Element[] =
      turns.length === 0
        ? [div().text_size(LABEL_TEXT).text_color(palette.get("muted")).child(EMPTY_CONVERSATION)]
        : turns;
    this.placeArea(content.length);
    // The margin under the last row is part of the marker, not a padding of the area: showing the marker is then the end.
    const marker = conversationEndSpacer(SPACE.section) + SPACE.medium;
    return v_flex()
      .size_full()
      .child(this.header(chat, palette))
      .children(
        view.notice === undefined
          ? []
          : [
              div()
                .w_full()
                .px(SIDE_PADDING)
                .py(6)
                .text_size(LABEL_TEXT)
                .text_color(palette.get("blocked"))
                .child(view.notice),
            ],
      )
      .child(
        v_flex()
          .relative()
          .flex_1()
          .min_h(0)
          .child(tracked.children(content).child(div().id("chat-bottom").w_full().h(marker).flex_shrink_0()))
          .child(this.jumpButton(palette))
          .children(drawPill(palette, this.model.pill.mark, { column: width, sidePadding: SIDE_PADDING })),
      )
      .children(
        drawQueued(
          {
            palette,
            width,
            edit: (id) => this.editQueued(id),
            remove: (id) => this.removeQueued(id),
            sendNow: (id) => this.sendQueuedNow(id),
          },
          this.queuedRows(),
        ),
      )
      .children(this.inputCard(view, palette, width))
      .children(
        drawSubAgentList(
          this.subAgentEnv(palette, width),
          listedSubAgents(view.turns),
          undefined,
          this.model.composer.highlighted,
        ),
      );
  }

  /**
   * What the chat draws: the conversation of the sub-agent chosen, the main conversation, or what the chat says when it
   * has none. A pane opened for a sub-agent shows that sub-agent alone, says it is finding it while earlier pages of the
   * main conversation are read, and says it is not there once the start is read without it.
   */
  private content(view: SessionState, chat: ChatState, looks: Looks): Element {
    const { palette } = looks;
    if (view.kind !== "conversation") return this.message(view, chat, palette);
    const agent = this.shownAgent();
    if (agent !== undefined) return this.subAgentView(view, agent, looks);
    if (this.frame.subAgent.pinned !== undefined) {
      const missing = pinnedStep(false, view.earlier).show === "missing";
      return this.message(
        missing
          ? { kind: "stopped", text: SUB_AGENT_MISSING.headline, hint: SUB_AGENT_MISSING.hint }
          : { kind: "finding" },
        chat,
        palette,
      );
    }
    return this.conversation(view, chat, looks);
  }

  /** The sub-agent of that call, as the main conversation says it now; undefined while the conversation does not name it. */
  private agentOf(callId: string): SubAgent | undefined {
    return this.session.subAgents().find((agent) => agent.callId === callId);
  }

  /** The sub-agent shown, as the main conversation says it now; undefined while none is or the conversation does not name it. */
  private shownAgent(): SubAgent | undefined {
    const { shown } = this.frame.subAgent;
    return shown === undefined ? undefined : this.agentOf(shown);
  }

  /** What the drawing of the sub-agents asks of this view. */
  private subAgentEnv(palette: Palette, width: ColumnWidth): SubAgentEnv {
    return {
      palette,
      width,
      look: conversationLook(this.model.app.options),
      mono: this.model.app.mono,
      now: Date.now(),
      ticking: (key, read) => this.ticking(key, read),
      live: (callId) => this.session.subAgentLive(callId),
      choose: (callId) => this.between.choose(callId),
    };
  }

  /** The keys of the list's entries now, in order: the main agent's, then each sub-agent's call id. */
  private listEntryKeys(): string[] {
    const state = this.session.state();
    const agents = state?.kind === "conversation" ? listedSubAgents(state.turns) : [];
    return [MAIN_ENTRY, ...agents.map((agent) => agent.callId)];
  }

  /**
   * One of the list's keys, pressed in the empty field: the root program takes it with what the press saw, and the list
   * it moves, the sent message ↑ brings back while none is highlighted, or Enter it leaves to the field are its decision
   * from the highlight it holds. Esc is the chat's own Esc.
   *
   * @param {ListKey} key - The key pressed.
   */
  private pressFieldListKey(key: ListKey): void {
    if (key === "escape") {
      this.pressEscape();
      return;
    }
    this.toCard({
      type: "listKey",
      key,
      entries: this.listEntryKeys(),
      menu: this.between.menuSeen(),
      ...this.historyReading(),
    });
  }

  /**
   * One of the list's keys, pressed in a sub-agent's view in place of the pane, which draws no field to bring a sent
   * message back into: the root program moves the highlight or opens the entry. Esc is the chat's own Esc.
   *
   * @param {ListKey} key - The key pressed.
   */
  private pressPaneListKey(key: ListKey): void {
    if (key === "escape") this.pressEscape();
    else this.toCard({ type: "paneListKey", key, entries: this.listEntryKeys() });
  }

  /** The messages ↑ brings back for the terminal the card acts on, newest first; none while no conversation is drawn. */
  private sentMessages(): string[] {
    const state = this.session.state();
    if (state?.kind !== "conversation") return [];
    return historyOf(
      state.turns,
      this.between.pending().map((message) => message.text),
    );
  }

  /**
   * What an arrow or a key of the list reads of the field and of the conversation at the press.
   *
   * @returns {HistoryReading} The reading.
   */
  private historyReading(): HistoryReading {
    const { field } = this;
    const { start, end } = field.selected_range();
    return {
      terminal: this.between.terminal(),
      text: field.value(),
      selection: { start, end },
      sent: this.sentMessages(),
    };
  }

  /**
   * ↑ or ↓ in the field while it takes them for the sent messages: the root program moves the caret a line, or puts a
   * sent message (or the draft kept before the arrows) in the field as the draft, as `#ui/composer/input-history.ts`
   * says.
   *
   * @param {HistoryKey} key - The arrow pressed.
   */
  private pressArrow(key: HistoryKey): void {
    this.toCard({ type: "historyKey", key, ...this.historyReading() });
  }

  /**
   * A key down of the chat: only Esc is its own.
   *
   * @param {string} keystroke - The key pressed.
   */
  private keyDown(keystroke: string): void {
    if (keystroke === "escape") this.pressEscape();
  }

  /**
   * An Esc, as the list's key and as a key down alike: the root program does the first thing that applies (see
   * `#ui/composer/escape-key.ts`) from what it holds and from what the press saw here, and takes one press that reaches
   * the chat twice once.
   */
  private pressEscape(): void {
    const { terminal, status } = this.between.target();
    const { menuOpen, subAgentShown, pinned, stopping } = this.escapeSaw(status);
    this.toCard({
      type: "escape",
      at: this.clock.now(),
      terminal,
      status,
      menuOpen,
      // Read for the press itself: a highlight the program holds may be newer than the one the last draw showed.
      entries: this.listEntryKeys(),
      subAgentShown,
      pinned,
      stopping,
    });
  }

  /**
   * What the chat holds for an Esc now, with the agent's status: the menu and the highlight as the last draw showed them
   * (a highlight counts while the list still holds its entry), and what only the screen knows of a sub-agent's view and of
   * a stop that waits, whatever the card's button shows. It is what an Esc carries to the program. The
   * list's entries are read, a walk through the transcript, only while a highlight waits to be checked against them.
   *
   * @param {Status | undefined} status - The agent's status; undefined when it reports none.
   * @returns {EscapeNow} What the next Esc would find.
   */
  private escapeSaw(status: Status | undefined): EscapeNow {
    const terminal = this.between.terminal();
    const entries = this.model.composer.highlighted === undefined ? [] : this.listEntryKeys();
    return escapeNow({
      composer: this.model.composer,
      entries,
      status,
      stopping: terminal !== undefined && this.composer.card(terminal, status).stopWaits === true,
      ...this.shownSubAgent(),
    });
  }

  /** Whether the chat shows a sub-agent's conversation instead of the main agent's, and whether a pane shows it alone. */
  private shownSubAgent(): { subAgentShown: boolean; pinned: boolean } {
    const { shown, pinned } = this.frame.subAgent;
    return { subAgentShown: shown !== undefined || pinned !== undefined, pinned: pinned !== undefined };
  }

  /** How many of the conversation's sub-agents run now. */
  private runningSubAgents(): number {
    return this.session.subAgents().filter((agent) => agent.state === "running").length;
  }

  /**
   * What a draw mounts where words move with the clock: the place's small view once it is made, else the words now.
   *
   * @param {string} key - The place, unique in one draw.
   * @param {() => string} read - The place's words now.
   */
  private ticking(key: string, read: () => string): Entity | string {
    const slot = this.clocks.slot(key, read);
    return typeof slot === "string" ? slot : slot.entity;
  }

  /**
   * The turn's time after a dot, as the card writes it while the agent works ("· 42s"): its small view, or the words.
   *
   * @param {number | null} startedAt - When the newest turn started; null when no line of it says.
   * @returns {Entity | string | undefined} Undefined while no line says when the turn started.
   */
  private turnElapsed(startedAt: number | null): Entity | string | undefined {
    if (startedAt === null) return undefined;
    return this.ticking("card-elapsed", () => cardElapsed(startedAt, Date.now()));
  }

  /**
   * A sub-agent's conversation: its header, the prompt the main agent gave it on a card of its own, its rows as the main
   * conversation's are drawn, and while it runs a footer that says so. Under it the input card, which still writes to the
   * main agent, and the list; a pane opened for the sub-agent has neither.
   */
  private subAgentView(
    view: Extract<SessionState, { kind: "conversation" }>,
    agent: SubAgent,
    { palette, pictures }: Looks,
  ): Element {
    const width = this.columnWidth();
    const subAgents = this.subAgentEnv(palette, width);
    const content = this.subAgentRows(agent, subAgents, pictures);
    const area = v_flex()
      .id(SUB_AGENT_AREA)
      .size_full()
      .items_center()
      .px(SIDE_PADDING)
      .pt(SPACE.large)
      .pb(SPACE.medium)
      .gap(SPACE.section)
      .overflow_y_scrollbar();
    const tracked = area.track_scroll(this.subScroll);
    this.placeSubAgentArea(content.length);
    const pinned = this.frame.subAgent.pinned !== undefined;
    const parts = subAgentViewParts({
      place: subAgentPlace(this.model.app.options),
      pinned,
      terminalKnown: this.model.terminal !== undefined,
    });
    const header = drawSubAgentHeader(
      subAgents,
      {
        back: pinned ? undefined : () => this.between.choose(undefined),
        openInPane: parts.openInPane
          ? () => this.frame.send({ type: "subAgent", msg: { type: "paneButton", callId: agent.callId } })
          : undefined,
      },
      agent,
      HEADER_HEIGHT,
    );
    const listed = listedSubAgents(view.turns);
    const { highlighted } = this.model.composer;
    const shown = v_flex()
      .size_full()
      .child(header)
      .child(
        v_flex()
          .relative()
          .flex_1()
          .min_h(0)
          .child(
            tracked
              .children(content)
              .child(
                div().id("chat-sub-agent-bottom").w_full().h(conversationEndSpacer(SPACE.section)).flex_shrink_0(),
              ),
          )
          .children(drawPill(palette, this.model.pill.mark, { column: width, sidePadding: SIDE_PADDING })),
      )
      .children(parts.card ? this.inputCard(view, palette, width) : [])
      .children(parts.list === "under-card" ? drawSubAgentList(subAgents, listed, agent.callId, highlighted) : [])
      .children(parts.list === "foot" ? drawSubAgentFoot(subAgents, listed, agent.callId, highlighted) : []);
    const paneFocus = this.keyboard.pane;
    if (parts.keys !== "view") return shown;
    this.frame.attach("pane");
    // In place of the pane no field is drawn, so the view holds the keyboard and takes the list's keys itself.
    const keyed = shown.id("chat-sub-agent-pane").track_focus(paneFocus).key_context(LIST_PANE_CONTEXT);
    for (const key of Object.keys(LIST_ACTIONS) as ListKey[])
      keyed.on_action(LIST_ACTIONS[key], () => this.pressPaneListKey(key));
    return keyed;
  }

  /**
   * What the drawing of the rows needs of this view, for the main conversation and a sub-agent's alike; the main
   * conversation's turns also enter and its column is measured, a sub-agent's are drawn in place.
   */
  private drawEnv(subAgents: SubAgentEnv, images: ImageEnv): DrawEnv {
    return {
      palette: subAgents.palette,
      width: subAgents.width,
      // Read while drawing, so Herdr draws the chat again when the person changes the look in Settings > Look.
      look: subAgents.look,
      mono: subAgents.mono,
      disclosure: this.model.disclosure,
      mounted: this.mounted,
      heights: this.heights,
      entering: NOTHING_ENTERS,
      toggle: (row) => this.frame.send({ type: "rows", msg: { type: "toggled", row } }),
      measured: (id, height, cx) => {
        const measured = Math.round((height / this.model.app.zoom) * 2) / 2;
        if (this.heights.get(id) === measured) return;
        this.heights.set(id, measured);
        cx.notify();
      },
      column: this.column,
      columnMeasured: () => undefined,
      images,
      subAgents,
    };
  }

  /**
   * What the view of a sub-agent holds: its transcript as followed now, the prompt and the turns to draw, and whether the
   * line of a transcript not read yet is among them.
   */
  private subAgentContent(agent: SubAgent) {
    const live = this.session.subAgentLive(agent.callId);
    const split = promptOf(this.subRows.of(live?.turns ?? []));
    const unread = live?.loaded !== true;
    return { live, split, unread };
  }

  /**
   * What a draw of a state of the session shows of a sub-agent's view, which the view follows.
   *
   * @param {SessionState} state - The state about to be drawn.
   * @param {string} callId - The call id of the sub-agent shown.
   * @returns {SubAgentDrawn | undefined} How many turns it holds; undefined while its view is not drawn.
   */
  subAgentDrawn(state: SessionState, callId: string): SubAgentDrawn | undefined {
    const agent = state.kind === "conversation" ? this.agentOf(callId) : undefined;
    if (agent === undefined) return undefined;
    return { turns: this.subAgentContent(agent).split.turns.length };
  }

  /** The rows of a sub-agent's conversation: the prompt's card, its turns, a line while it is not read, and its footer. */
  private subAgentRows(agent: SubAgent, subAgents: SubAgentEnv, pictures: ImageEnv): Element[] {
    const { split, unread } = this.subAgentContent(agent);
    const env = this.drawEnv(subAgents, pictures);
    const content: Element[] = split.prompt === undefined ? [] : [drawPromptCard(subAgents, split.prompt)];
    content.push(...split.turns.map((turn) => drawTurn(env, turn)));
    if (unread)
      content.push(
        div()
          .text_size(LABEL_TEXT)
          .text_color(subAgents.palette.get("muted"))
          .child(agent.state === "running" ? FINDING_SUB_AGENT : EMPTY_CONVERSATION),
      );
    content.push(...drawWorkingFooter(subAgents, agent));
    return content;
  }

  /** The messages waiting for the turn to end, for the terminal the card acts for. */
  private queuedRows(): readonly QueuedRow[] {
    const terminal = this.between.terminal();
    if (terminal === undefined) return [];
    return this.composer.card(terminal, this.model.app.status).queued;
  }

  /** The input card under the conversation; nothing until the chat knows which terminal it shows. */
  private inputCard(
    view: Extract<SessionState, { kind: "conversation" }>,
    palette: Palette,
    width: ColumnWidth,
  ): Element[] {
    const { field, composer } = this;
    const menuFocus = this.keyboard.menu;
    const terminal = this.between.terminal();
    if (terminal === undefined) return [];
    const asked = this.requestCard(terminal, palette, width);
    if (asked !== undefined) return [asked];
    const status = this.model.app.status;
    const { card, menu, email, listKeys, historyKeys, running, escHint } = cardInputs({
      composer: this.model.composer,
      terminal,
      fieldText: field.value(),
      entries: [MAIN_ENTRY, ...listedSubAgents(view.turns).map((agent) => agent.callId)],
      card: composer.card(terminal, status),
      status,
      running: this.runningSubAgents(),
      ...this.shownSubAgent(),
    });
    this.frame.attach("field");
    return [
      drawCard({
        palette,
        width,
        field,
        card,
        status,
        permissionLabel: view.permissionLabel,
        branch: this.model.branch,
        folder: this.session.folder(),
        email,
        mono: this.model.app.mono,
        press: () => this.pressCard(card.button),
        sendAnyway: () => this.sendAnyway(card.button),
        modifier: enterModifier(this.model.macOS),
        setMode: (mode) => this.setMode(mode),
        sendOther: () => this.sendOtherCard(),
        attach: () => this.chooseFiles(),
        detach: (path) => this.removeFile(path),
        drop: (paths) => this.dropFiles(paths),
        menu,
        menuFocus,
        menuKey: (key) => this.pressMenuKey(key),
        listKeys,
        listKey: (key) => this.pressFieldListKey(key),
        historyKeys,
        historyKey: (key) => this.pressArrow(key),
        running,
        elapsed: status === "working" ? this.turnElapsed(view.turns.at(-1)?.startedAt ?? null) : undefined,
        escHint,
        pickRow: (index) => this.pickRow(index),
      }),
    ];
  }

  /**
   * One of the request card's keys: the root program takes it with the conversation's turns and the time. The field for
   * the person's own words takes the keyboard at the press itself when the key asks for it, so that what is typed right
   * after the key goes into it.
   *
   * @param {CardKey} key - The key pressed.
   */
  private pressRequestKey(key: CardKey): void {
    const { shown, sending } = this.model.request;
    if (shown !== undefined && !sending && pressCardKey(shown.request, shown.choice, key).own) {
      this.keyboard.ownField.focus();
      this.asks.pressed();
    }
    this.frame.send({ type: "request", msg: { type: "key", key, turns: this.between.turns(), at: this.clock.now() } });
  }

  /** The request card for the terminal, while the agent waits on a request; undefined otherwise. */
  private requestCard(terminal: string, palette: Palette, width: ColumnWidth): Element | undefined {
    const { shown, sending, note } = this.model.request;
    const focus = this.keyboard.request;
    if (shown === undefined || shown.terminal !== terminal) return undefined;
    this.frame.attach("request");
    return drawRequestCard({
      palette,
      width,
      mono: this.model.app.mono,
      request: shown.request,
      choice: shown.choice,
      own: this.keyboard.ownField,
      focus,
      sending,
      note,
      key: (key) => this.pressRequestKey(key),
      click: (option) =>
        this.frame.send({ type: "request", msg: { type: "click", option, turns: this.between.turns() } }),
    });
  }

  private header(chat: ChatState, palette: Palette): Element {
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
          ? this.agentRow(chat, palette)
          : div().text_size(BODY_TEXT).font_medium().child("Conversation"),
      )
      .child(this.terminalButton(chat, palette, 0));
  }

  /** The button that fades in once the person scrolled up and takes them back to the newest row. */
  private jumpButton(palette: Palette): Element {
    const visible = this.model.scroll.jump;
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
              .on_click(() => this.frame.send({ type: "scroll", msg: { type: "latest" } })),
          )
          .child(svg("mods/chat-view/arrow-down.svg").size(14).text_color(palette.get("muted")))
          .child(div().text_size(LABEL_TEXT).font_medium().child("Latest")),
      );
  }

  private agentRow(state: Unlinked, palette: Palette): Element {
    const row = h_flex()
      .items_center()
      .gap(8)
      .child(svg("mods/chat-view/bot.svg").size(16).text_color(palette.get("muted")));
    if (state.status !== undefined) row.child(this.statusDot(state.status, palette));
    row.child(div().text_size(BODY_TEXT).font_medium().child(state.program));
    if (state.status !== undefined)
      row.child(div().text_size(LABEL_TEXT).text_color(palette.get("dim")).child(state.status));
    return row;
  }

  /** A working agent's dot pulses; any other status holds still. */
  private statusDot(status: Status, palette: Palette): Element {
    const dot = div().id(`chat-status-${status}`).size(DOT).rounded_full().bg(palette.get(status));
    return status === "working" ? dot.loop("opacity", STATUS_PULSE) : dot;
  }

  /**
   * Asks the chat toggle to turn this chat pane back into its terminal. The command names the terminal, since the pane
   * that has the focus when the click lands is not always this one; a chat pane whose props name no terminal does nothing.
   * The command is the one `backCommand` in `chat/pane-swap.ts` builds and the toggle reads with `backTerminalOf`.
   */
  private turnBackToTerminal(): void {
    if (this.model.terminal !== undefined) run(backCommand(this.model.terminal));
  }

  private terminalButton(state: ChatState, palette: Palette, top: number): Element {
    return h_flex()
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
      .on_click(() => this.turnBackToTerminal())
      .child(svg("mods/chat-view/square-terminal.svg").size(14).text_color(palette.get("muted")))
      .child(div().text_size(LABEL_TEXT).font_medium().child(state.action));
  }
}
