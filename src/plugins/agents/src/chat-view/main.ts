// The screen of a chat pane: for the terminal its props name it draws the conversation of the agent's session as it
// grows; for any other agent it names the agent and says what it can show. It never follows the focus.
import { div } from "gpui-kit";
import type { Element, Entity } from "gpui-kit";
import { ScrollHandle, v_flex } from "gpui-base";
import { Palette } from "@herdr-ade/look";
import type { Clock } from "#follow/follow.ts";
import type { SubAgent } from "@herdr-ade/agent-port";
import { LIST_ACTIONS, LIST_PANE_CONTEXT } from "#ui/composer/view/card.ts";
import type { Composer } from "#ui/composer/store.ts";
import {
  drawHeader,
  drawLatest,
  drawMessage,
  drawNotice,
  drawRoot,
  HEADER_HEIGHT,
  quietLine,
  SIDE_PADDING,
  type ChromeEnv,
} from "#ui/conversation/view/chrome.ts";
import { drawPending, drawTurn, type DrawEnv } from "#ui/conversation/view/draw.ts";
import type { ImageEnv } from "#ui/images/view/draw-images.ts";
import { inputArea, queuedArea, type InputAreaParts } from "#ui/conversation/view/input-area.ts";
import { chatPresses, type Presses } from "#ui/conversation/view/presses.ts";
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
import type { ListKey } from "./subagent-keys.ts";
import { conversationEndSpacer } from "#ui/pill/running-pill.ts";
import { ClockSlots } from "#ui/clocks/slots.ts";
import type { ClockEntity } from "#ui/clocks/view/clock-text.ts";
import { drawPill } from "#ui/pill/view/draw-pill.ts";
import type { ScrollLook } from "#ui/scroll/model.ts";
import type { SubAgentDrawn } from "#ui/sub-agent/model.ts";
import type { BetweenDraws } from "#ui/conversation/between-draws.ts";
import type { DrawnFrame } from "#ui/conversation/drawn-frame.ts";
import type { Model } from "#ui/conversation/model.ts";
import type { KeyboardHandles } from "#ui/conversation/view.ts";
import { pinnedStep, SUB_AGENT_MISSING } from "#ui/sub-agent/pinned.ts";
import { listedSubAgents, promptOf } from "./subagent-lines.ts";
import { chatStateOf, type ChatState } from "./state.ts";

const SCROLL_AREA = "chat-scroll";
const SUB_AGENT_AREA = "chat-sub-agent-scroll";
const FINDING_SUB_AGENT = "Finding the sub-agent…";
/** A sub-agent's turns are drawn in place, with no entrance. */
const NOTHING_ENTERS: ReadonlySet<string> = new Set();
const EMPTY_CONVERSATION = "No messages yet";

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
  /** The small views of the words that move with the clock, the turn's time and the running sub-agents' times. */
  private readonly clocks: ClockSlots<ClockEntity>;
  /** The layout's options in Settings > Look, as they are when it is called. */
  private readonly layoutOptions: () => Record<string, boolean | string>;
  /** Where a click and the first layout are noted for the next look at the focus. */
  private readonly focusWatch: FocusWatch;
  /** The sub-agent this pane was opened for, as its props name it; undefined for a pane opened for none. */
  private readonly pinnedFor: string | undefined;
  /** What a press of the input area, and an Esc, sends the program. */
  private readonly presses: Presses;
  /** What the input area is drawn through. */
  private readonly input: InputAreaParts;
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
    this.clocks = parts.clocks;
    this.layoutOptions = parts.layoutOptions;
    this.focusWatch = parts.focusWatch;
    this.pinnedFor = parts.pinnedFor;
    this.presses = chatPresses(parts);
    this.input = { ...parts, presses: this.presses, ticking: (key, read) => this.ticking(key, read) };
  }

  /** The model being drawn, or the one drawn last. */
  private get model(): Model {
    return this.frame.model;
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
    const { terminal, app: seen, agentPrograms } = model;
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
    return drawRoot(palette, model, content, {
      sized: () => this.reveal(),
      keyDown: (keystroke) => this.keyDown(keystroke),
      // A click anywhere in the chat asks for the keyboard, so Esc then reaches the chat; the pane it lands on is likely this copy's.
      clicked: () => {
        this.frame.send({ type: "keyboard", msg: { type: "asked" } });
        this.focusWatch.noteLikely(Date.now());
      },
    });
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

  /** What the frame around the content is drawn with. */
  private chromeEnv(palette: Palette): ChromeEnv {
    return { palette, send: (msg) => this.frame.send(msg) };
  }

  /** The chat column's largest width, from the options the model holds. */
  private columnWidth(): ColumnWidth {
    return columnWidth(chatWidth(this.model.app.options));
  }

  /** The agent's header and, under it, the conversation in a scroll area that follows its newest row. */
  private conversation(
    view: Extract<SessionState, { kind: "conversation" }>,
    chat: ChatState,
    { palette, pictures }: Looks,
  ): Element {
    const width = this.columnWidth();
    const chrome = this.chromeEnv(palette);
    const rows = this.rowModel.of(view.turns, toolCallsShown(this.model.app.options));
    const env: DrawEnv = {
      ...this.drawEnv(this.subAgentEnv(palette, width), pictures),
      entering: this.model.scroll.entering,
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
    const content: Element[] = turns.length === 0 ? [quietLine(palette, EMPTY_CONVERSATION)] : turns;
    this.placeArea(content.length);
    // The margin under the last row is part of the marker, not a padding of the area: showing the marker is then the end.
    const marker = conversationEndSpacer(SPACE.section) + SPACE.medium;
    return v_flex()
      .size_full()
      .child(drawHeader(chrome, chat))
      .children(view.notice === undefined ? [] : [drawNotice(palette, view.notice)])
      .child(
        v_flex()
          .relative()
          .flex_1()
          .min_h(0)
          .child(tracked.children(content).child(div().id("chat-bottom").w_full().h(marker).flex_shrink_0()))
          .child(drawLatest(chrome, this.model))
          .children(drawPill(palette, this.model.pill.mark, { column: width, sidePadding: SIDE_PADDING })),
      )
      .children(queuedArea(this.input, this.model, { palette, width }))
      .children(inputArea(this.input, this.model, view, { palette, width }))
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
    const message = (said: SessionState): Element =>
      drawMessage(this.chromeEnv(palette), this.columnWidth(), said, chat);
    if (view.kind !== "conversation") return message(view);
    const agent = this.shownAgent();
    if (agent !== undefined) return this.subAgentView(view, agent, looks);
    if (this.frame.subAgent.pinned !== undefined) {
      const missing = pinnedStep(false, view.earlier).show === "missing";
      return message(
        missing
          ? { kind: "stopped", text: SUB_AGENT_MISSING.headline, hint: SUB_AGENT_MISSING.hint }
          : { kind: "finding" },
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

  /**
   * A key down of the chat: only Esc is its own.
   *
   * @param {string} keystroke - The key pressed.
   */
  private keyDown(keystroke: string): void {
    if (keystroke === "escape") this.presses.escape();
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
      .children(parts.card ? inputArea(this.input, this.model, view, { palette, width }) : [])
      .children(parts.list === "under-card" ? drawSubAgentList(subAgents, listed, agent.callId, highlighted) : [])
      .children(parts.list === "foot" ? drawSubAgentFoot(subAgents, listed, agent.callId, highlighted) : []);
    const paneFocus = this.keyboard.pane;
    if (parts.keys !== "view") return shown;
    this.frame.attach("pane");
    // In place of the pane no field is drawn, so the view holds the keyboard and takes the list's keys itself.
    const keyed = shown.id("chat-sub-agent-pane").track_focus(paneFocus).key_context(LIST_PANE_CONTEXT);
    for (const key of Object.keys(LIST_ACTIONS) as ListKey[])
      keyed.on_action(LIST_ACTIONS[key], () => this.presses.paneListKey(key));
    return keyed;
  }

  /**
   * What the drawing of the rows needs of this view, for the main conversation and a sub-agent's alike, whose columns are
   * one width; the main conversation's turns also enter, a sub-agent's are drawn in place.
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
      columnMeasured: (width, cx) => {
        const measured = Math.round((width / this.model.app.zoom) * 2) / 2;
        if (this.column === measured) return;
        this.column = measured;
        cx.notify();
      },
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
      content.push(quietLine(subAgents.palette, agent.state === "running" ? FINDING_SUB_AGENT : EMPTY_CONVERSATION));
    content.push(...drawWorkingFooter(subAgents, agent));
    return content;
  }
}
