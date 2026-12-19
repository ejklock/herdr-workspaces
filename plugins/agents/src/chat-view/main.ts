// The chat that replaces a tab's main area: for the focused terminal it binds the agent's session, follows its
// transcript and draws the conversation as it grows; for any other agent it names the agent and says what it can show.
import { randomUUID } from "crypto";
import { View, div, image, svg } from "gpui-kit";
import type { Context, AsyncContext, Element } from "gpui-kit";
import { Button, ScrollHandle, TextareaState, v_flex, h_flex } from "gpui-base";
import { agents, appHome, exec, focused, hc, knownAgents, nextCommand, panes, pickFiles, readTextFile, run, settings, spaces, terminals, theme } from "herdr";
import { ENTER, ENTER_DELAY_MS, ENTER_RISE, PULSE } from "../look/motion.ts";
import { Palette } from "../look/palette.ts";
import { createHelperRunners } from "../helper/runner.ts";
import { AgentStarter, argvOfTerminal, startPlaceOf, NO_START, type StartChoice, type StartPlace, type StartView } from "../launch/launch.ts";
import { adapterChooser, startableAgents } from "./adapters.ts";
import { Arrivals } from "./arrivals.ts";
import { fileSize } from "./attachments.ts";
import { drawCard, FIELD_MAX_ROWS } from "./card.ts";
import { Composer } from "./composer.ts";
import { drawTurn, CONTENT_WIDTH, SPACE, type DrawEnv } from "./draw.ts";
import { localMachines } from "./machines.ts";
import { ConversationRows, Disclosure } from "./rows.ts";
import { ScrollFollow } from "./scroll.ts";
import { ChatSession, type SessionState } from "./session.ts";
import { focusedTerminalOf, shownTerminalOf } from "./shown.ts";
import { chatStateOf, statusOfTerminal, type ChatState, type Status } from "./state.ts";

/** Sent by the toggle block when the terminals take the main area back, so the next showing starts its entrance anew. */
const HIDDEN = "hidden";
const SIDE_PADDING = 16;
const DOT = 7;
const BODY_TEXT = 14;
const LABEL_TEXT = 12;
const BUTTON_HEIGHT = 28;
const HEADER_HEIGHT = 44;
const JUMP_HEIGHT = 32;
const JUMP_BOTTOM = 16;
const START_ICON = 14;
const DISABLED_OPACITY = 0.35;
/** How long the start of an agent waits between looks at the focus for the new tab's terminal. */
const PAIR_PAUSE_MS = 250;

/** How often the scroll area is looked at, to pin it to the newest row and to see when the top is reached. */
const SCROLL_POLL_MS = 100;
const SCROLL_AREA = "chat-scroll";
const FINDING_HEADLINE = "Finding the conversation…";
const EMPTY_CONVERSATION = "No messages yet";
const NEW_CONVERSATION = "New conversation — send the first message";

type Unlinked = Extract<ChatState, { kind: "unlinked" }>;

export default class ChatView extends View {
  private entered = false;
  /** True until the chat is laid out, and again once the terminals take the area back: nothing is followed meanwhile. */
  private hidden = true;
  private agentPrograms: ReadonlySet<string> = new Set();
  private local: ReadonlySet<string> | undefined;
  private session: ChatSession | undefined;
  private scroll: ScrollHandle | undefined;
  private zoom = 1;
  private readonly rowModel = new ConversationRows();
  private readonly disclosure = new Disclosure();
  private readonly arrivals = new Arrivals();
  private readonly follow = new ScrollFollow();
  private readonly mounted = new Set<string>();
  private readonly heights = new Map<string, number>();
  private jump = false;
  private entranceScheduled = false;
  private epoch: number | undefined;
  /** How many turns were drawn when earlier turns were asked for, so the turn the person was at can be shown again. */
  private anchor: number | undefined;
  private field: TextareaState | undefined;
  private composer: Composer | undefined;
  /** Starts an agent in a new tab, from a Start button or a key command. */
  private starter: AgentStarter | undefined;
  /** The terminal the chat shows, as the last frame saw it. */
  private cardTerminal: string | undefined;
  /** Whether the terminal the chat shows has its files on this computer, as the last frame saw it. */
  private cardLocal: boolean | undefined;
  /** The terminal whose draft the field holds; undefined until the field has been filled for the terminal shown. */
  private fieldTerminal: string | undefined;
  /** True until the field has taken the keyboard since the chat was shown. */
  private focusPending = true;
  /** The kind of view drawn last, to give the field the keyboard again when the view changes under it. */
  private drawnKind: SessionState["kind"] | undefined;

  override init(_props: unknown, cx: AsyncContext): void {
    this.scroll = ScrollHandle.new();
    this.field = this.newField();
    this.composer = new Composer({
      hc,
      pickFiles: () => pickFiles({ prompt: "Attach", multiple: true }),
      sizeOf: path => fileSize(exec, path),
      isLocal: terminal => (terminal === this.cardTerminal ? this.cardLocal : undefined),
      after: (milliseconds, action) => cx.timer.after(milliseconds, action),
      changed: () => this.cardChanged(cx),
      sent: terminal => this.session?.messageSent(terminal),
    });
    const clock = { now: () => Date.now(), sleep: (milliseconds: number) => cx.sleep(milliseconds) };
    const runners = createHelperRunners({ exec, hc, appHome, readTextFile });
    this.session = new ChatSession({ hc, adapterFor: adapterChooser(runners, clock), clock, changed: () => this.sessionChanged(cx) });
    this.starter = new AgentStarter(
      {
        knownAgents: options => knownAgents(options),
        openTab: args => void run("tab.new", args),
        focusedTab: () => focused()?.tab ?? null,
        // The chat only takes a start from its own button or key while it is showing, and the new tab takes the focus with
        // its terminals showing, so the chat is toggled on for it to keep the person in the chat.
        tabFocused: () => void run("chat.toggle"),
        newId: randomUUID,
        now: () => Date.now(),
        changed: () => cx.notify(),
        focusedTerminal: () => focusedTerminalOf({ focus: focused(), agents: agents(), panes: panes() }),
        argvOf: terminal => argvOfTerminal(hc, terminal),
        pause: () => cx.sleep(PAIR_PAUSE_MS),
        started: terminal => this.session?.startedHere(terminal),
      },
      startableAgents,
    );
    cx.spawn(async cx => {
      this.agentPrograms = new Set((await knownAgents()).map(program => program.key));
      cx.notify();
    });
    cx.spawn(async cx => {
      const listing = await hc(["machine", "ls", "--json"]).then(answer => (answer.code === 0 ? answer.stdout : ""), () => "");
      this.local = localMachines(listing);
      cx.notify();
    });
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
        if (command === HIDDEN) {
          this.entered = false;
          this.hidden = true;
          this.session?.hide();
          this.follow.reset();
          this.jump = false;
          this.anchor = undefined;
          this.field?.blur();
          this.fieldTerminal = undefined;
          this.focusPending = true;
          cx.notify();
        } else if (this.starter !== undefined) {
          void this.starter.command(command, this.place());
        }
      }
    });
    cx.timer.every(SCROLL_POLL_MS, cx => {
      this.syncField();
      this.watchScroll(cx);
    });
  }

  override close(): void {
    this.session?.hide();
    this.scroll?.release();
    this.field?.release();
  }

  /**
   * The text field of the input card: one row that grows with its text up to `FIELD_MAX_ROWS`. Enter sends and
   * Shift+Enter breaks the line; what is typed is kept as the shown terminal's draft.
   *
   * @returns {TextareaState} The field's state, made once.
   */
  private newField(): TextareaState {
    const field = TextareaState.new({ placeholder: "Message the agent" });
    field.set_auto_grow(1, FIELD_MAX_ROWS);
    field.on("change", (_event, cx) => {
      if (this.fieldTerminal !== undefined) this.composer?.edit(this.fieldTerminal, field.value());
      cx.notify();
    });
    field.on("submit", (event, cx) => {
      if (!event.shift) this.submitCard(cx);
    });
    return field;
  }

  /**
   * Fills the field with the draft of the terminal the chat shows once that terminal changes, and gives it the keyboard
   * once the conversation is drawn. A draft that was sent is cleared from the field here too.
   */
  private syncField(): void {
    const { field, composer, cardTerminal } = this;
    if (field === undefined || composer === undefined || this.hidden || cardTerminal === undefined) return;
    if (this.fieldTerminal !== cardTerminal) {
      this.fieldTerminal = cardTerminal;
      field.set_value(composer.draft(cardTerminal));
    }
    if (this.focusPending && this.cardState() !== undefined) {
      this.focusPending = false;
      field.focus();
    }
  }

  /** Runs when a send or a stop started or ended: empties the field after a send that worked, and asks for a redraw. */
  private cardChanged(cx: AsyncContext): void {
    const { field, composer, fieldTerminal } = this;
    if (field !== undefined && composer !== undefined && fieldTerminal !== undefined && field.value() !== composer.draft(fieldTerminal)) {
      field.set_value(composer.draft(fieldTerminal));
    }
    cx.notify();
  }

  /**
   * The terminal the card is drawn for and acts on: the one whose draft the field holds, which is the shown terminal
   * except for the moment between a switch and the next sync, so a draft is never sent with another terminal's status.
   */
  private targetTerminal(): string | undefined {
    return this.fieldTerminal ?? this.cardTerminal;
  }

  /** The session's state while the input card is drawn: a conversation, or a new one that waits for its first message. */
  private cardState(): Extract<SessionState, { kind: "conversation" | "new-conversation" }> | undefined {
    const state = this.session?.state();
    return state?.kind === "conversation" || state?.kind === "new-conversation" ? state : undefined;
  }

  /** Sends the draft or stops the turn, as the card's button says. */
  private pressCard(cx: Context): void {
    const state = this.cardState();
    const terminal = this.targetTerminal();
    if (terminal === undefined || state === undefined) return;
    void this.composer?.press(terminal, statusOfTerminal(terminal, agents(), panes()), state.shellPrefix);
    cx.notify();
  }

  /** What Enter in the field does: sends the draft, and never stops the turn. */
  private submitCard(cx: Context): void {
    const state = this.cardState();
    const terminal = this.targetTerminal();
    if (terminal === undefined || state === undefined) return;
    void this.composer?.submit(terminal, statusOfTerminal(terminal, agents(), panes()), state.shellPrefix);
    cx.notify();
  }

  /** Where a new agent's tab would open: the focused space and the focused pane's folder. */
  private place(): StartPlace | undefined {
    return startPlaceOf(focused(), spaces());
  }

  /** Starts the agent a Start button names, in a new tab. */
  private startAgent(agent: string): void {
    const place = this.place();
    if (this.starter !== undefined && place !== undefined) void this.starter.start(place, agent);
  }

  private toggleShell(cx: Context): void {
    const terminal = this.targetTerminal();
    if (terminal === undefined) return;
    this.composer?.toggleShell(terminal);
    cx.notify();
  }

  /** Opens the file picker and attaches what the person chooses to the terminal the card acts for. */
  private chooseFiles(): void {
    const terminal = this.targetTerminal();
    if (terminal !== undefined) void this.composer?.choose(terminal);
  }

  /** Attaches files dropped on the card to the terminal it acts for. */
  private dropFiles(paths: string[]): void {
    const terminal = this.targetTerminal();
    if (terminal !== undefined) void this.composer?.attach(terminal, paths);
  }

  private removeFile(path: string, cx: Context): void {
    const terminal = this.targetTerminal();
    if (terminal === undefined) return;
    this.composer?.detach(terminal, path);
    cx.notify();
  }

  /**
   * Starts the entrance when the chat has just been laid out: the content is drawn at its start first, then moved to its place.
   *
   * @param {Context} cx - The context of the layout event.
   */
  private reveal(cx: Context): void {
    if (this.hidden) {
      this.hidden = false;
      cx.notify();
    }
    if (this.entered) return;
    cx.timer.after(ENTER_DELAY_MS, cx => {
      this.entered = true;
      cx.notify();
    });
  }

  /**
   * Runs when the session's state changed because something finished: starts the entrance of the turns that arrived,
   * keeps the area at the newest row, or at the turn the person was at when earlier turns came in, and asks for a redraw.
   *
   * @param {AsyncContext} cx - The view's context.
   */
  private sessionChanged(cx: AsyncContext): void {
    const state = this.session?.state();
    if (state?.kind === "conversation") {
      this.startEntrance(state, cx);
      this.keepPlace(state);
    } else {
      this.follow.reset();
      this.jump = false;
    }
    cx.notify();
  }

  /** Starts the entrance of the turns that arrived, once, a moment after they were drawn at their start. */
  private startEntrance(state: Extract<SessionState, { kind: "conversation" }>, cx: AsyncContext): void {
    const entering = this.arrivals.observe(state.turns.map(turn => turn.id), state.epoch);
    if (entering.size === 0 || this.entranceScheduled) return;
    this.entranceScheduled = true;
    cx.timer.after(ENTER_DELAY_MS, cx => {
      this.entranceScheduled = false;
      this.arrivals.start();
      cx.notify();
    });
  }

  /** Keeps the area at the newest row when it follows it, or at the turn the person was at when earlier turns came in. */
  private keepPlace(state: Extract<SessionState, { kind: "conversation" }>): void {
    if (state.epoch !== this.epoch) {
      this.epoch = state.epoch;
      if (this.anchor === undefined) this.follow.reset();
      else if (!this.follow.pinned) this.scroll?.scroll_to_item(Math.max(0, state.turns.length - this.anchor));
      this.anchor = undefined;
    } else if (state.earlier !== "loading") {
      this.anchor = undefined;
    }
    if (this.follow.pinned) this.scroll?.scroll_to_item(state.turns.length);
  }

  /** Looks at the scroll area: pins it to the newest row, shows the jump button and asks for earlier turns at the top. */
  private watchScroll(cx: AsyncContext): void {
    const state = this.session?.state();
    const scroll = this.scroll;
    if (this.hidden || scroll === undefined || state?.kind !== "conversation") return;
    const decision = this.follow.sample(
      { offset: scroll.offset().y, viewport: scroll.viewport_size().height, content: scroll.content_size().height },
      state.earlier === "available",
    );
    if (decision.scrollToBottom) scroll.scroll_to_item(state.turns.length);
    if (decision.askEarlier) {
      this.anchor = state.turns.length;
      this.session?.loadEarlier();
    }
    if (decision.jump !== this.jump) {
      this.jump = decision.jump;
      cx.notify();
    }
  }

  private jumpToLatest(cx: Context): void {
    const state = this.session?.state();
    this.follow.jumped();
    this.jump = false;
    if (state?.kind === "conversation") this.scroll?.scroll_to_item(state.turns.length);
    cx.notify();
  }

  render(): Element {
    const palette = new Palette(theme());
    const place = this.place();
    const chat = chatStateOf({ focus: focused(), agents: agents(), panes: panes(), agentPrograms: this.agentPrograms, start: this.starter?.view(place) ?? NO_START });
    if (chat.kind === "no-agent") void this.starter?.watch(place);
    const live = terminals().map(row => ({ address: String(row["address"]), turn: row["turn"], program: row["program"] }));
    const shown = shownTerminalOf({ focus: focused(), agents: agents(), panes: panes(), terminals: live, local: this.local });
    const open = new Set(live.map(row => row.address));
    this.session?.observe({ shown: this.hidden ? undefined : shown, open });
    this.composer?.forgetClosed(open);
    this.cardTerminal = shown?.terminal;
    this.cardLocal = shown?.local;
    const view: SessionState = this.session?.state() ?? { kind: "no-conversation" };
    // The card is drawn anew when the view changes (a new conversation becoming the followed one, a frame with no card),
    // and the field has lost the keyboard by then, so it takes the keyboard again.
    if (view.kind !== this.drawnKind) this.focusPending = true;
    this.drawnKind = view.kind;
    this.zoom = Number(settings()["zoom"] ?? 1) || 1;
    return v_flex().id("chat-root").size_full().bg(palette.get("background")).text_color(palette.get("foreground"))
      .on_size_change((_size, cx) => this.reveal(cx))
      .child(
        v_flex().id("chat-content").flex_1().min_h(0).relative()
          .opacity(this.entered ? 1 : 0).top(this.entered ? 0 : ENTER_RISE)
          .transition("opacity", ENTER).transition("top", ENTER)
          .child(this.content(view, chat, palette)),
      );
  }

  private content(view: SessionState, chat: ChatState, palette: Palette): Element {
    switch (view.kind) {
      case "conversation":
        return this.conversation(view, chat, palette);
      case "new-conversation":
        return this.newConversation(view, chat, palette);
      default:
        return this.message(view, chat, palette);
    }
  }

  /**
   * A conversation that has no transcript yet: the agent's header, a line saying what to do (or, once the card sent a
   * message and the binder still cannot tell, why), and the input card.
   */
  private newConversation(view: Extract<SessionState, { kind: "new-conversation" }>, chat: ChatState, palette: Palette): Element {
    const saying = view.problem === undefined
      ? [div().text_size(LABEL_TEXT).text_color(palette.get("muted")).child(NEW_CONVERSATION)]
      : [div().id("chat-new-conversation-problem").text_size(BODY_TEXT).child(view.problem.text), div().text_size(LABEL_TEXT).text_color(palette.get("muted")).child(view.problem.hint)];
    return v_flex().size_full()
      .child(this.header(chat, palette))
      .child(v_flex().flex_1().min_h(0).items_center().justify_center().px(SIDE_PADDING).child(v_flex().w_full().max_w(CONTENT_WIDTH).items_center().gap(10).children(saying)))
      .children(this.inputCard(undefined, palette));
  }

  /** What the chat says when there is no conversation to draw: the agent, a headline, a hint and the way back to the terminal. */
  private message(view: SessionState, chat: ChatState, palette: Palette): Element {
    const rows: Element[] = [];
    if (chat.kind === "unlinked") rows.push(this.agentRow(chat, palette));
    const { headline, hint } = this.wording(view, chat);
    rows.push(div().text_size(BODY_TEXT).child(headline));
    if (hint !== undefined) rows.push(div().text_size(LABEL_TEXT).text_color(palette.get("muted")).child(hint));
    if (chat.kind === "no-agent") rows.push(...this.startRows(chat.start, palette));
    rows.push(this.terminalButton(chat, palette, 6));
    return v_flex().size_full().items_center().justify_center().px(SIDE_PADDING)
      .child(v_flex().w_full().max_w(CONTENT_WIDTH).items_center().gap(10).children(rows));
  }

  /** Why a start failed, when it did, and one button for each agent the chat can start in this tab. */
  private startRows(start: StartView, palette: Palette): Element[] {
    const problem = start.problem === undefined ? [] : [div().id("chat-start-problem").text_size(LABEL_TEXT).text_color(palette.get("blocked")).child(start.problem)];
    return [...problem, ...start.choices.map(choice => this.startButton(choice, start.starting, palette))];
  }

  /** A Start button, named for a screen reader by its label; it is faded and does nothing while a start is under way. */
  private startButton(choice: StartChoice, starting: boolean, palette: Palette): Element {
    const button = Button.new(`chat-start-${choice.agent}`).h(BUTTON_HEIGHT).px(12).gap(6).mt(6).flex().items_center().justify_center().rounded_full()
      .bg(palette.get("raised")).text_color(palette.get("foreground")).border(1).border_color(palette.get("border"))
      .accessibility_label(choice.label).disabled(starting).opacity(starting ? DISABLED_OPACITY : 1).transition("opacity", ENTER);
    const icon = choice.icon === null ? [] : [choice.tint ? svg(choice.icon).size(START_ICON).text_color(palette.get("foreground")) : image(choice.icon).size(START_ICON)];
    const labelled = button.children(icon).child(div().text_size(LABEL_TEXT).font_medium().child(choice.label));
    return starting
      ? labelled
      : labelled.cursor_pointer().hover(style => style.bg(palette.get("hover"))).on_click((_event, cx) => {
        this.startAgent(choice.agent);
        cx.notify();
      });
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
      case "new-conversation":
      case "conversation":
        return { headline: chat.headline, hint: chat.kind === "unlinked" ? chat.hint : undefined };
    }
  }

  /** The agent's header and, under it, the conversation in a scroll area that follows its newest row. */
  private conversation(view: Extract<SessionState, { kind: "conversation" }>, chat: ChatState, palette: Palette): Element {
    const env: DrawEnv = {
      palette,
      mono: String(settings()["font_family"] ?? ""),
      disclosure: this.disclosure,
      mounted: this.mounted,
      heights: this.heights,
      entering: this.arrivals.entering,
      toggle: (row, cx) => {
        this.disclosure.toggle(row);
        cx.notify();
      },
      measured: (id, height, cx) => {
        const measured = Math.round((height / this.zoom) * 2) / 2;
        if (this.heights.get(id) === measured) return;
        this.heights.set(id, measured);
        cx.notify();
      },
    };
    const turns = this.rowModel.of(view.turns).map(turn => drawTurn(env, turn));
    const area = v_flex().id(SCROLL_AREA).size_full().items_center().px(SIDE_PADDING).pt(SPACE.large).pb(SPACE.medium).gap(SPACE.section).overflow_y_scrollbar();
    const tracked = this.scroll === undefined ? area : area.track_scroll(this.scroll);
    const content: Element[] = turns.length === 0
      ? [div().text_size(LABEL_TEXT).text_color(palette.get("muted")).child(EMPTY_CONVERSATION)]
      : turns;
    return v_flex().size_full()
      .child(this.header(chat, palette))
      .children(view.notice === undefined ? [] : [div().w_full().px(SIDE_PADDING).py(6).text_size(LABEL_TEXT).text_color(palette.get("blocked")).child(view.notice)])
      .child(
        v_flex().relative().flex_1().min_h(0)
          .child(tracked.children(content).child(div().id("chat-bottom").w_full().h(1).flex_shrink_0()))
          .child(this.jumpButton(palette)),
      )
      .children(this.inputCard(view, palette));
  }

  /**
   * The input card under the conversation; nothing until the chat knows which terminal it shows.
   *
   * @param {Extract<SessionState, { kind: "conversation" }> | undefined} view - The conversation on screen; undefined for a new one with no permission mode yet.
   * @param {Palette} palette - The theme's colors.
   * @returns {Element[]} The card, or nothing.
   */
  private inputCard(view: Extract<SessionState, { kind: "conversation" }> | undefined, palette: Palette): Element[] {
    const { field, composer } = this;
    const terminal = this.targetTerminal();
    if (field === undefined || composer === undefined || terminal === undefined) return [];
    const status = statusOfTerminal(terminal, agents(), panes());
    return [
      drawCard({
        palette,
        field,
        card: composer.card(terminal, status),
        status,
        permissionLabel: view?.permissionLabel,
        branch: panes().find(pane => pane.terminal === terminal)?.branch ?? null,
        press: cx => this.pressCard(cx),
        toggleShell: cx => this.toggleShell(cx),
        attach: () => this.chooseFiles(),
        detach: (path, cx) => this.removeFile(path, cx),
        drop: paths => this.dropFiles(paths),
      }),
    ];
  }

  private header(chat: ChatState, palette: Palette): Element {
    return h_flex().w_full().h(HEADER_HEIGHT).px(SIDE_PADDING).flex_shrink_0().items_center().justify_between()
      .border_b(1).border_color(palette.get("border"))
      .child(chat.kind === "unlinked" ? this.agentRow(chat, palette) : div().text_size(BODY_TEXT).font_medium().child("Conversation"))
      .child(this.terminalButton(chat, palette, 0));
  }

  /** The button that fades in once the person scrolled up and takes them back to the newest row. */
  private jumpButton(palette: Palette): Element {
    const visible = this.jump;
    return h_flex().absolute().bottom(JUMP_BOTTOM).left_0().right_0().justify_center().child(
      h_flex().id("chat-jump").h(JUMP_HEIGHT).px(14).gap(6).items_center().rounded_full()
        .bg(palette.get("raised")).border(1).border_color(palette.get("border"))
        .opacity(visible ? 1 : 0).transition("opacity", ENTER)
        .when(visible, button => button.cursor_pointer().hover(style => style.bg(palette.get("hover"))).on_click((_event, cx) => this.jumpToLatest(cx)))
        .child(svg("mods/chat-view/arrow-down.svg").size(14).text_color(palette.get("muted")))
        .child(div().text_size(LABEL_TEXT).font_medium().child("Latest")),
    );
  }

  private agentRow(state: Unlinked, palette: Palette): Element {
    const row = h_flex().items_center().gap(8)
      .child(svg("mods/chat-view/bot.svg").size(16).text_color(palette.get("muted")));
    if (state.status !== undefined) row.child(this.statusDot(state.status, palette));
    row.child(div().text_size(BODY_TEXT).font_medium().child(state.program));
    if (state.status !== undefined) row.child(div().text_size(LABEL_TEXT).text_color(palette.get("dim")).child(state.status));
    return row;
  }

  /** A working agent's dot pulses; any other status holds still. */
  private statusDot(status: Status, palette: Palette): Element {
    const dot = div().id(`chat-status-${status}`).size(DOT).rounded_full().bg(palette.get(status));
    return status === "working" ? dot.loop("opacity", PULSE) : dot;
  }

  private terminalButton(state: ChatState, palette: Palette, top: number): Element {
    return h_flex().id("chat-terminal").h(BUTTON_HEIGHT).px(12).gap(6).mt(top).items_center().rounded_full().cursor_pointer()
      .bg(palette.get("raised")).text_color(palette.get("foreground"))
      .hover(style => style.bg(palette.get("hover")))
      .on_click(() => run("chat.toggle"))
      .child(svg("mods/chat-view/square-terminal.svg").size(14).text_color(palette.get("muted")))
      .child(div().text_size(LABEL_TEXT).font_medium().child(state.action));
  }
}
