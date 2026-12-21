// A chat pane, which stands in a terminal pane's place: for the terminal its props name it binds the agent's session,
// follows its transcript and draws the conversation as it grows; for any other agent it names the agent and says what
// it can show. It never follows the focus, and its life ends with its pane.
import { View, div, svg } from "gpui-kit";
import type { Context, AsyncContext, Element, Entity, FocusHandle } from "gpui-kit";
import { ScrollHandle, TextareaState, v_flex, h_flex } from "gpui-base";
import {
  agents,
  appHome,
  exec,
  focused,
  hc,
  knownAgents,
  layoutOptions,
  nextCommand,
  notify,
  panes,
  pickFiles,
  props,
  readTextFile,
  run,
  setShared,
  settings,
  shared as sharedValue,
  terminals,
  theme,
  window,
  writeTextFile,
} from "herdr";
import { ENTER, ENTER_DELAY_MS, ENTER_RISE, Palette, STATUS_PULSE } from "@herdr-ade/look";
import { LogWriter, localMachines } from "@herdr-ade/kernel";
import { startProgram, type ProgramCopy } from "@herdr-ade/view-program";
import { createHelperRunners } from "../helper/runner.ts";
import type { Clock } from "#follow/follow.ts";
import type { AgentRequest, HelperRunners, ImageReference, RequestAnswer, SubAgent, Turn } from "@herdr-ade/agent-port";
import { backCommand } from "../chat/pane-swap.ts";
import { adapterChooser, promptReaderFor, requestAdapterFor } from "#adapters/registry.ts";
import { SystemClipboard, sweepPastedImages } from "#adapters/clipboard.ts";
import { composerAdapters, composerFieldSource, composerSource, fieldAdapters } from "#adapters/composer.ts";
import { conversationAdapters, linkSession, loopReports, sessionSource } from "#adapters/session.ts";
import type { ComposerModel, ComposerMsg, FieldSeen } from "#ui/composer/model.ts";
import { makeComposerField, type ComposerFieldHandle } from "#ui/composer/view/handles.ts";
import type { Seen } from "#ui/conversation/model.ts";
import { conversationProgram } from "#ui/conversation/program.ts";
import { Arrivals } from "./arrivals.ts";
import { fileSize } from "./attachments.ts";
import {
  drawCard,
  FIELD_MAX_ROWS,
  HISTORY_BINDINGS,
  LIST_ACTIONS,
  LIST_BINDINGS,
  LIST_PANE_BINDINGS,
  LIST_PANE_CONTEXT,
  MENU_BINDINGS,
  sendOtherBinding,
} from "./card.ts";
import {
  browseAfterEdit,
  historyKeysLive,
  historyOf,
  pressHistoryKey,
  routeListKey,
  type Browse,
  type HistoryKey,
} from "./input-history.ts";
import { CompletionMenu, type MenuKey, type MenuPress, type ReadTicket } from "./completion-menu.ts";
import {
  fieldPlaceholder,
  SharedComposer,
  type Button,
  type Card,
  type Composer,
  type QueuedRow,
  type SendMode,
} from "./composer.ts";
import { drawPending, drawQueued, drawTurn, SPACE, type DrawEnv, type ImageEnv } from "./draw.ts";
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
} from "./draw-subagents.ts";
import { cleanImageCache, ImageStore, imageKey, type ImageSource } from "./images.ts";
import { LaterActions, startLooking, type LookTask, type Observed } from "./looks.ts";
import { isHostCopy } from "./host.ts";
import { sessionKey, type PendingMessage, type Shown } from "./pending.ts";
import { ConversationRows, Disclosure } from "./rows.ts";
import { ScrollFollow } from "./scroll.ts";
import { ChatSession, type SessionState } from "./session.ts";
import { shownTerminalOf } from "./shown.ts";
import { listKeysLive, MAIN_ENTRY, pressKeyedList, runningLabel, type ListKey } from "./subagent-keys.ts";
import {
  cardElapsed,
  conversationEndSpacer,
  doneSeenAt,
  ESC_HINT,
  pillShape,
  pillView,
  type PillView,
} from "./running-pill.ts";
import { ClockSlots } from "./clock-slots.ts";
import { makeClockText, type ClockEntity } from "./clock-view.ts";
import { escapeAction, escInterrupts, sameEscPress, type EscapeNow } from "./escape-key.ts";
import { drawPill } from "./draw-pill.ts";
import { drawRequestCard } from "./draw-request.ts";
import {
  choiceFor,
  clickOption,
  pressCardKey,
  REQUEST_BINDINGS,
  type CardChoice,
  type CardKey,
  type CardPress,
} from "./request-card.ts";
import { RequestDesk, type AnswerOutcome } from "./requests.ts";
import { claimsOf, claimsWith, focusArrived, ownPaneAfter, sameClaims, type PaneProof } from "./own-pane.ts";
import { pinnedStep, SUB_AGENT_MISSING } from "./pinned.ts";
import { listedSubAgents, promptOf, viewingPlaceholder } from "./subagent-lines.ts";
import {
  chatStateOf,
  programOf,
  statusOfTerminal,
  type ChatState,
  type Status,
  type StatusLists,
  type TerminalRow,
} from "./state.ts";

const SIDE_PADDING = 16;
const DOT = 7;
const BODY_TEXT = 14;
const LABEL_TEXT = 12;
const BUTTON_HEIGHT = 28;
const HEADER_HEIGHT = 44;
const JUMP_HEIGHT = 32;
const JUMP_BOTTOM = 16;

/** How often the scroll area is looked at, to pin it to the newest row and to see when the top is reached. */
const SCROLL_POLL_MS = 100;
const SCROLL_AREA = "chat-scroll";
const SUB_AGENT_AREA = "chat-sub-agent-scroll";
const FINDING_SUB_AGENT = "Finding the sub-agent…";
/** A sub-agent's turns are drawn in place, with no entrance. */
const NOTHING_ENTERS: ReadonlySet<string> = new Set();
const FINDING_HEADLINE = "Finding the conversation…";
/** What a pane opened for a sub-agent says once the main conversation, read from its start, does not name it. */
/** The shared value in which each copy of the chat view claims its pane (own-pane.ts). */
const PANE_CLAIMS = "chat-view-panes";
/** How long a click or a first draw counts as proof that the focused pane is this copy's, for the focus to follow it. */
const PROOF_MS = 1500;
const EMPTY_CONVERSATION = "No messages yet";
/** How often the screen of an agent that waits for the person is read for its request, in milliseconds. */
const REQUEST_LOOK_MS = 1000;
/** How soon after an answer went out the screen is read again, for the next page or the agent's going on, in milliseconds. */
const REQUEST_AGAIN_MS = 300;
const OWN_PLACEHOLDER = "Type your own answer, then Enter";

type Unlinked = Extract<ChatState, { kind: "unlinked" }>;

/**
 * A name part that no other fetch of an image uses, in this chat view or in another: the time and a random number.
 *
 * @returns {string} Letters and digits.
 */
const imageToken = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

/**
 * The app's terminal list, as the rows the chat view reads.
 *
 * @returns {TerminalRow[]} Each terminal's address, finished turns, status word and program, parked ones included.
 */
const liveTerminals = (): TerminalRow[] =>
  terminals().map((row) => ({
    address: String(row["address"]),
    turn: row["turn"],
    status: row["status"],
    program: row["program"],
  }));

/**
 * The lists a terminal's status is read from, as the app reports them now.
 *
 * @returns {StatusLists} The agents, the panes and the terminals.
 */
const statusLists = (): StatusLists => ({ agents: agents(), panes: panes(), terminals: liveTerminals() });

/** Whether the completion menu's keys were bound: the keymap is the app's, so once for every chat view. */
let menuKeysBound = false;

/** Whether the key that does the send Enter does not was bound: once for every chat view, as the menu's keys. */
let sendKeyBound = false;

/** How the key held with Enter is written in the field's placeholder and the hint: `⌘` on macOS, `Ctrl+` elsewhere. */
const CTRL = "Ctrl+";
const COMMAND = "⌘";

/**
 * The machines that run on this computer, as the last chat pane to open read them; undefined until one has. It is
 * module-level because the shared composer reads where a terminal runs with no pane to ask.
 */
let localHere: ReadonlySet<string> | undefined;

/**
 * The one composer of every chat pane, made when the first pane opens and kept until the mod is reloaded: a terminal's
 * draft, files and queued messages outlive the chat pane that showed them, which closes when the person switches the
 * pane back to the terminal.
 */
let shared: SharedComposer | undefined;

/**
 * The shared composer's waits (a note taken off the card, the reads of a prompt after a key), kept until an open copy's
 * own timer, a pane's or the host copy's, runs them: no timer of the shared composer belongs to a pane that may close before it ticks.
 */
const later = new LaterActions(() => Date.now());

/**
 * Where the terminal's program has a prompt reading, from the app's lists now and not from any one pane.
 *
 * @param {string} terminal - The terminal's address.
 * @returns {ReturnType<typeof promptReaderFor>} The reading of the program's prompt; undefined for a program with none.
 */
function promptReaderOf(terminal: string): ReturnType<typeof promptReaderFor> {
  const row = liveTerminals().find((candidate) => candidate.address === terminal);
  const key = row === undefined ? undefined : programOf(row)?.key;
  return key === undefined ? undefined : promptReaderFor(key);
}

/**
 * The shared composer, made on the first call. Nothing it holds belongs to a pane: its waits run on whichever pane's
 * own timer is open (see `later`), so closing a pane never stops a notice or a handshake another pane can go on with.
 *
 * @returns {SharedComposer} The composer.
 */
function sharedComposer(): SharedComposer {
  shared ??= new SharedComposer({
    hc,
    pickFiles: () => pickFiles({ prompt: "Attach", multiple: true }),
    sizeOf: (path) => fileSize(exec, path),
    clipboard: new SystemClipboard({ exec, platform: () => window()?.platform, appHome, now: () => Date.now() }),
    isLocal: (terminal) => shownTerminalOf({ terminal, terminals: liveTerminals(), local: localHere })?.local,
    promptReader: promptReaderOf,
    after: (milliseconds, action) => later.after(milliseconds, action),
    now: () => Date.now(),
  });
  return shared;
}

/**
 * Where the terminal's program has a request adapter, from the app's lists now.
 *
 * @param {string} terminal - The terminal's address.
 * @returns {ReturnType<typeof requestAdapterFor>} How the program's requests are read and answered; undefined for a program with none.
 */
function requestAdapterOf(terminal: string): ReturnType<typeof requestAdapterFor> {
  const row = liveTerminals().find((candidate) => candidate.address === terminal);
  const key = row === undefined ? undefined : programOf(row)?.key;
  return key === undefined ? undefined : requestAdapterFor(key);
}

/**
 * What the card says of an answer that did not go out; undefined for one that did.
 *
 * @param {AnswerOutcome} outcome - What the answer came to.
 * @returns {string | undefined} The note.
 */
function answerNote(outcome: AnswerOutcome): string | undefined {
  switch (outcome.kind) {
    case "sent":
      return undefined;
    case "changed":
      return "The terminal showed something else when the answer was about to go out, so nothing was sent. The card shows it as it is now.";
    case "refused":
      return "This answer cannot be given from the chat. Answer it in the terminal.";
    case "failed":
      return `Could not answer: ${outcome.reason}`;
  }
}

/**
 * Every terminal the app has and its agent's status now.
 *
 * @returns {Observed} Each terminal's address and its agent's status.
 */
function observedTerminals(): Observed {
  const lists = statusLists();
  return lists.terminals.map((row) => [row.address, statusOfTerminal(row.address, lists)] as const);
}

/** What a screen is built from besides the context and the props: the hidden copy's none, or the session and what runs it. */
type ScreenParts =
  | { readonly host: true }
  | {
      readonly host: false;
      readonly runners: HelperRunners;
      readonly session: ChatSession;
      readonly clock: Clock;
      readonly field: ComposerFieldHandle;
    };

/**
 * Everything the chat draws and does besides the root program's own state: the fields, the timers and the drawing of one
 * session's state. The root program lends it its screen through its handles and draws it.
 */
class ChatScreen {
  private entered = false;
  /** True until the chat is laid out: nothing is followed before. */
  private hidden = true;
  /** The terminal this chat pane was opened for, from its props; undefined when the props name none. */
  private terminal: string | undefined;
  /**
   * The git branch of the terminal's folder, read from the terminal's pane: once when the chat pane opens, before the
   * terminal is parked, and again only while a pane shows the terminal; null until a pane named one.
   */
  private branch: string | null = null;
  private agentPrograms: ReadonlySet<string> = new Set();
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
  /** The composer's text field, which the root program fills, remakes and gives the keyboard through commands; undefined for the hidden copy. */
  private fieldHandle: ComposerFieldHandle | undefined;
  /** Whether the card's Send is switched off from a press the store has not reported on yet; lent at each draw. */
  private pressed = false;
  /** How the key held with Enter is written: `⌘` on macOS, `Ctrl+` elsewhere, as the window's platform says. */
  private modifier = CTRL;
  /** The name of the program in the terminal the chat shows, as the last frame saw it. */
  private cardAgent = "the agent";
  /** The composer every chat pane shares, which keeps what a terminal's card holds after this pane closes. */
  private composer: Composer | undefined;
  /** Sends a message of the input card to the root program, which runs it as a command of the composer; lent at each draw. */
  private sendComposer: ((msg: ComposerMsg) => void) | undefined;
  /** This copy's own look at the agents for the messages queued behind a turn; its timer ends with the copy. */
  private looking: LookTask | undefined;
  /** The poll that follows the scroll, the menu, the pending rows and the clocks every `SCROLL_POLL_MS`; it ends with the copy, so a closed copy asks for no draw. */
  private polling: LookTask | undefined;
  /** What the slash and the at sign complete, and whether the menu is open. */
  private menu: CompletionMenu | undefined;
  /** The focus handle of the field's wrapper, which carries the menu's key context. */
  private menuFocus: FocusHandle | undefined;
  /** The keyboard's place in a sub-agent's view in place of the pane, which draws no field to hold it. */
  private paneFocus: FocusHandle | undefined;
  /** What the menu showed when the view last asked for a redraw, so only a change of it asks again. */
  private menuShown = "";
  /** The terminal the chat shows, as the last frame saw it. */
  private cardTerminal: string | undefined;
  /** True until the field has taken the keyboard since the chat was shown. */
  private focusPending = true;
  /** Where ↑ and ↓ stand among the sent messages, for the terminal whose draft the field held then. */
  private browsing = new Map<string, Browse>();
  /** The width the conversation's column was measured at; its largest width until it is, so a picture opened never overflows it. */
  private column = MEDIUM_COLUMN;
  private runners: HelperRunners | undefined;
  private asyncContext: AsyncContext | undefined;
  /** The images of the conversation shown, and where they lie; both are made anew when another session is shown. */
  private images: ImageStore | undefined;
  private imageSource: ImageSource | undefined;
  /** The images the person opened larger, by key. */
  private readonly openImages = new Set<string>();
  /** The images drawn once at their start, so they have faded in, and those waiting for their fade to begin. */
  private readonly appearedImages = new Set<string>();
  private readonly appearingImages = new Set<string>();
  private fadeScheduled = false;
  /** How many pending messages the last frame drew after the turns. */
  private pendingDrawn = 0;
  /**
   * The local time every look at the pending messages judges by: taken once at each scroll poll, so the target the scroll
   * area is sent to and the frame drawn after it agree on how many messages are pending when one is 30 s old between them.
   */
  private frameNow = Date.now();
  /** Whether the cache was cleaned: once for this chat view, when it first shows a conversation that can hold images. */
  private cacheCleaned = false;

  /** Whether this copy is the hidden one in the layout, which only looks at the queue and draws nothing. */
  private host = false;

  /** The call id of the sub-agent whose conversation the chat shows; undefined while it shows the main agent's. */
  private chosen: string | undefined;
  /** The call id of the sub-agent a pane opened with Open in pane shows, alone and for its whole life. */
  private pinned: string | undefined;
  /** The key of the list's entry that ↑ and ↓ highlighted (`MAIN_ENTRY` or a sub-agent's call id); undefined while none is. */
  private highlighted: string | undefined;
  /** This copy's token in the shared pane claims, and the pane it learned it holds (own-pane.ts). */
  private readonly token = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  private ownPane: string | undefined;
  /** The pane focused on the last tick, to see the focus arrive at this copy's pane. */
  private lastFocused: string | null | undefined;
  /** How sure this copy is, until `proofUntil`, that the focused pane is its own. */
  private proof: PaneProof = "none";
  private proofUntil = 0;
  /** The rows of the sub-agent shown, kept apart from the main conversation's so neither redraws the other's. */
  private readonly subRows = new ConversationRows();
  private subScroll: ScrollHandle | undefined;
  /** How many turns of the sub-agent shown were drawn, so the view follows its newest row as it grows. */
  private subTurns = -1;
  /** The agent's status at the last tick, the moment the chat saw its turn end, and what the pill drew; see `watchPill`. */
  private pillStatus: Status | undefined;
  private doneSince: number | undefined;
  private pillDrawn = "hidden";
  /** The small views of the words that move with the clock: the turn's time and the running sub-agents' times. */
  private readonly clocks = new ClockSlots<ClockEntity>();
  /** The layout's options in Settings > Look, read once at the start of each draw. */
  private options: Readonly<Record<string, boolean | string>> = {};
  /** When the chat last took an Esc, so one press that reaches it twice acts once; see `keyDown`. */
  private lastEscAt: number | undefined;
  /** Reads what the agent waits for and answers it; see `watchRequest`. */
  private requestDesk: RequestDesk | undefined;
  /** The request the card shows in the input card's place, and the terminal it is from; undefined while none shows. */
  private shownRequest: { terminal: string; request: AgentRequest } | undefined;
  /** The person's highlight and ticks on the request card. */
  private requestChoice: CardChoice | undefined;
  /** The keyboard's place on the request card, which draws no field to hold it. */
  private requestFocus: FocusHandle | undefined;
  /** The field for the person's own words on a question that takes them. */
  private ownField: TextareaState | undefined;
  /** When the screen was last read for a request, whether a read is on its way, and whether an answer is. */
  private requestLookAt = 0;
  private requestLooking = false;
  private requestSending = false;
  /** Why the last answer did not go out; undefined when it did. */
  private requestNote: string | undefined;
  /** Whether the chat already asked for the draw its due session recheck needs. */
  private recheckAsked = false;

  /**
   * @param {AsyncContext} cx - The view's context.
   * @param {Record<string, unknown>} given - The props Herdr gave the copy (a pane split off with a mod hands them to `props()`, not to `init`).
   * @param {ScreenParts} parts - The session and what runs it; none for the hidden copy, which only looks at the queue.
   */
  constructor(cx: AsyncContext, given: Record<string, unknown>, parts: ScreenParts) {
    this.asyncContext = cx;
    this.host = parts.host;
    if (parts.host) {
      this.lookAtQueue(cx);
      return;
    }
    const named: unknown = given["terminal"];
    this.terminal = typeof named === "string" && named !== "" ? named : undefined;
    const pinned: unknown = given["subAgent"];
    this.pinned = typeof pinned === "string" && pinned !== "" ? pinned : undefined;
    this.chosen = this.pinned;
    this.subScroll = ScrollHandle.new();
    this.readBranch();
    this.scroll = ScrollHandle.new();
    this.fieldHandle = parts.field;
    this.composer = sharedComposer().composer;
    this.lookAtQueue(cx);
    const { clock } = parts;
    this.runners = parts.runners;
    this.session = parts.session;
    this.menu = new CompletionMenu(clock);
    this.menuFocus = cx.focus_handle();
    this.paneFocus = cx.focus_handle();
    this.requestFocus = cx.focus_handle();
    this.requestDesk = new RequestDesk({ hc, adapterFor: requestAdapterOf, sleep: clock.sleep });
    this.ownField = this.newOwnField();
    if (!menuKeysBound) {
      menuKeysBound = true;
      cx.bind_keys([
        ...MENU_BINDINGS,
        ...LIST_BINDINGS,
        ...LIST_PANE_BINDINGS,
        ...REQUEST_BINDINGS,
        ...HISTORY_BINDINGS,
      ]);
    }
    const mac = window()?.platform === "macos";
    this.modifier = mac ? COMMAND : CTRL;
    if (!sendKeyBound) {
      sendKeyBound = true;
      cx.bind_keys([sendOtherBinding(mac)]);
    }
    cx.spawn(async (cx) => {
      this.agentPrograms = new Set((await knownAgents()).map((program) => program.key));
      cx.notify();
    });
    cx.spawn(async (cx) => {
      const listing = await hc(["machine", "ls", "--json"]).then(
        (answer) => (answer.code === 0 ? answer.stdout : ""),
        () => "",
      );
      localHere = localMachines(listing);
      cx.notify();
    });
    this.hearFocus(cx);
    this.polling = cx.timer.every(SCROLL_POLL_MS, (cx) => {
      this.frameNow = Date.now();
      this.followMenu(cx);
      this.watchScroll(cx);
      this.watchPinned();
      this.watchPending(cx);
      this.watchPill(cx);
      this.settleClocks(cx);
      this.watchRecheck(cx);
      this.watchRequest(cx);
      this.watchFocus();
    });
  }

  /**
   * Draws the chat once the session's recheck is due: 30 s on one turn, or 3 s after a send the conversation does not
   * show yet. The chat no longer draws each second while the agent works.
   *
   * @param {AsyncContext} cx - The view's context, asked for a draw.
   * @returns {void}
   */
  private watchRecheck(cx: AsyncContext): void {
    const state = this.session?.state();
    const sent =
      this.pendingDrawn > 0 && state?.kind === "conversation" ? this.pendingOf(state).map((message) => message.at) : [];
    this.session?.awaitSent(sent);
    const due = !this.hidden && this.session?.recheckDue() === true;
    // Once per recheck: a copy Herdr does not draw while it is off screen would otherwise ask ten times a second.
    if (due && !this.recheckAsked) cx.notify();
    this.recheckAsked = due;
  }

  /**
   * Counts the pane focused now as likely or surely this copy's for a moment, so the next ticks learn its pane.
   *
   * @param {PaneProof} proof - Sure after a "focus" command; likely after a click in the chat or its first draw.
   */
  private proveFocus(proof: PaneProof): void {
    if (this.host || (proof === "likely" && this.proof === "sure" && Date.now() < this.proofUntil)) return;
    this.proof = proof;
    this.proofUntil = Date.now() + PROOF_MS;
  }

  /**
   * Learns which pane is this copy's (own-pane.ts) and gives the field the keyboard when the focus arrives there, however
   * it moved: pane.focus, pane.go or a click. The hidden copy in the layout holds no pane and never takes the keyboard.
   */
  private watchFocus(): void {
    if (this.host) return;
    const focusedPane = focused()?.pane;
    const chatPanes = panes()
      .filter((row) => row.mod === "chat-view")
      .map((row) => row.pane);
    const claims = claimsOf(sharedValue(PANE_CLAIMS));
    const proof = Date.now() < this.proofUntil ? this.proof : "none";
    const own = ownPaneAfter({ own: this.ownPane, token: this.token, claims, chatPanes, focusedPane, proof });
    if (own !== undefined && own === focusedPane) this.proofUntil = 0;
    if (focusArrived(own, this.lastFocused, focusedPane)) this.wantKeyboard();
    this.ownPane = own;
    this.lastFocused = focusedPane;
    const next = claimsWith(claims, this.token, own, chatPanes);
    if (!sameClaims(claims, next)) setShared(PANE_CLAIMS, next);
  }

  /**
   * The pane is focusable: the host sends "focus" when pane.go moves onto it or a popup over it closes, and the field takes
   * it on the next poll, so typing and Esc reach this chat whichever element held the keyboard before.
   */
  private hearFocus(cx: AsyncContext): void {
    cx.spawn(async (cx) => {
      try {
        for (;;) {
          if ((await nextCommand()) !== "focus") continue;
          this.focusPending = true;
          this.proveFocus("sure");
          cx.notify();
        }
      } catch {
        // The host ends the stream when this copy closes.
      }
    });
  }

  /** Starts this copy's own look at the agents for the messages queued behind a turn, on the shared composer and the shared waits. */
  private lookAtQueue(cx: AsyncContext): void {
    this.looking = startLooking({
      every: (milliseconds, tick) => cx.timer.every(milliseconds, () => tick()),
      terminals: observedTerminals,
      shared: sharedComposer(),
      later,
      report: (error) =>
        void notify({
          title: "The chat view could not look at the agents",
          body: error instanceof Error ? error.message : String(error),
          level: "error",
        }),
    });
  }

  /** Takes the branch from the pane that shows the terminal, when one does; a parked terminal keeps the branch read last. */
  private readBranch(): void {
    const pane = panes().find((row) => row.terminal !== null && row.terminal === this.terminal);
    if (pane !== undefined) this.branch = pane.branch;
  }

  /** Releases what the screen holds: the timers of the hidden copy, the session and the host handles. */
  close(): void {
    this.looking?.cancel();
    this.polling?.cancel();
    this.session?.hide();
    this.images?.close();
    this.scroll?.release();
    this.subScroll?.release();
    this.fieldHandle?.release();
    this.ownField?.release();
    this.menuFocus?.release();
    this.clocks.clear();
  }

  /** The kit's state of the input card's text field in use now, which the card draws and the menu and the history read; undefined for the hidden copy. */
  private get field(): TextareaState | undefined {
    return this.fieldHandle?.state();
  }

  /** The terminal whose draft the field holds; undefined until the field has been filled for the terminal shown. */
  private get fieldTerminal(): string | undefined {
    return this.fieldHandle?.holds();
  }

  /** What the field holds now: the text a press of the card carries. */
  private fieldText(): string {
    return this.field?.value() ?? "";
  }

  /**
   * Runs for each change of the field's text, before the root program is told: keeps the text as the shown terminal's
   * draft, keeps a browsing among the sent messages going only over its own text, clears the list's highlight and
   * follows the completion menu.
   *
   * @param {string} text - The whole text the field holds.
   */
  fieldEdited(text: string): void {
    const terminal = this.fieldTerminal;
    if (terminal !== undefined) {
      this.composer?.edit(terminal, text);
      if (this.browsing.has(terminal)) this.keepBrowsing(terminal, browseAfterEdit(this.browsing.get(terminal), text));
    }
    if (text !== "") this.highlighted = undefined;
    const cx = this.asyncContext;
    if (cx === undefined) return;
    this.followMenu(cx);
    cx.notify();
  }

  /**
   * What Enter in the field does: an open completion menu picks, moves or closes; otherwise the text the field held at the
   * press is sent.
   *
   * @param {string} text - What the field held when Enter was pressed.
   */
  pressEnter(text: string): void {
    const cx = this.asyncContext;
    if (cx !== undefined) this.pressMenuKey("enter", cx, false, text);
  }

  /** Gives the keyboard to what holds it now, once the root program asked for it. */
  takeKeyboard(): void {
    this.focusPending = false;
    this.keyboardHolder().focus();
  }

  /** Asks for the field to take the keyboard when the chat is next drawn. */
  private wantKeyboard(): void {
    this.focusPending = true;
    this.asyncContext?.notify();
  }

  /**
   * What the chat reads of its field at each draw: the terminal shown, whether a conversation is drawn, whether the
   * keyboard is asked for, the placeholder the card calls for and what the field is now. The root program decides from it
   * what the field is asked to do.
   *
   * @returns {FieldSeen} The reading.
   */
  fieldSeen(): FieldSeen {
    const handle = this.fieldHandle;
    const conversation = this.session?.state().kind === "conversation";
    return {
      shown: this.hidden ? undefined : this.seen().shown?.terminal,
      conversation,
      keyboard: this.focusPending,
      placeholder: this.wantedPlaceholder(conversation),
      field: {
        terminal: handle?.holds(),
        text: handle?.value() ?? "",
        placeholder: handle?.placeholder() ?? "",
      },
    };
  }

  /**
   * What the empty field should say: what the card's state calls for, or a sub-agent's viewing line while one is viewed.
   * Herdr gives a field its placeholder when it is made, so a new text is a new field. Undefined while the chat is not
   * laid out, shows no conversation or acts for no terminal.
   */
  private wantedPlaceholder(conversation: boolean): string | undefined {
    const { composer } = this;
    const terminal = this.targetTerminal();
    if (composer === undefined || this.hidden || terminal === undefined || !conversation) return undefined;
    const viewed = this.chosenAgent();
    if (viewed !== undefined) return viewingPlaceholder(viewed.agentType);
    const status = statusOfTerminal(terminal, statusLists());
    return fieldPlaceholder(composer.card(terminal, status), this.cardAgent, this.modifier);
  }

  /**
   * The terminal the completion menu follows: the one whose draft the field holds, while the chat draws its
   * conversation. Undefined otherwise, and the menu is closed.
   */
  private menuTerminal(): string | undefined {
    const terminal = this.fieldTerminal;
    if (terminal === undefined || terminal !== this.cardTerminal || this.session?.state().kind !== "conversation")
      return undefined;
    return terminal;
  }

  /**
   * Gives the menu the field's text and caret and the terminal as they are now, runs the reads it asks for, the
   * commands among them as soon as the terminal is shown, and asks for a redraw when what the menu shows changed. A
   * selection counts as no caret: the menu closes. In shell mode a slash starts a path and not a command, so the menu
   * is given no text and stays closed.
   *
   * @param {Context} cx - The context of the poll or the field's event.
   */
  private followMenu(cx: Context): void {
    const { field, menu } = this;
    if (field === undefined || menu === undefined) return;
    const range = field.selected_range();
    const terminal = this.menuTerminal();
    const shell = terminal !== undefined && this.composer?.card(terminal, undefined).shell === true;
    // A message the arrows brought back opens no menu while it is shown unchanged, so the next arrow goes on browsing.
    const quiet = shell || this.recalledShown();
    menu.follow(terminal, quiet ? "" : field.value(), range.start === range.end ? range.end : 0);
    for (const read of [menu.takeRead(), menu.askCommands()]) if (read !== undefined) this.readList(read, cx);
    const shown = JSON.stringify(menu.view());
    if (shown === this.menuShown) return;
    this.menuShown = shown;
    cx.notify();
  }

  /** Reads the list a ticket asks for through the session and hands the answer to the menu, which drops it when the terminal changed meanwhile. */
  private readList(read: ReadTicket, cx: Context): void {
    const session = this.session;
    if (session === undefined) return;
    cx.spawn(async (cx) => {
      const answer = read.kind === "command" ? await session.commands() : await session.files();
      if (this.menu?.finish(read, answer) === true) {
        this.menuShown = JSON.stringify(this.menu.view());
        cx.notify();
      }
    });
  }

  /**
   * What one of the menu's keys does. An open menu picks, moves or closes; a key it leaves alone, Enter with no row to
   * pick, sends as it always does.
   *
   * @param {MenuKey} key - The key pressed.
   * @param {Context} cx - The context of the event.
   * @param {boolean} refresh - Whether to give the menu the field's caret first, which the arrows and Tab need and the field's own Enter does not.
   * @param {string} [text] - What the field held when Enter was pressed, which a send then carries; the field's text now when none is given.
   */
  private pressMenuKey(key: MenuKey, cx: Context, refresh: boolean, text?: string): void {
    // The menu's Esc is that press's whole action: the chat's own Esc, should the same press reach it, does nothing.
    if (key === "escape") this.lastEscAt = Date.now();
    if (refresh) this.followMenu(cx);
    const press = this.menu?.press(key) ?? { kind: "unhandled" as const };
    if (press.kind === "unhandled" && key === "enter") this.submitCard(text);
    this.afterPress(press, cx);
  }

  /** Writes a pick into the field, or just redraws for a key the menu took. */
  private afterPress(press: MenuPress, cx: Context): void {
    const { field, fieldTerminal } = this;
    if (press.kind === "picked" && field !== undefined) {
      field.set_value(press.text);
      field.set_selected_range({ start: press.caret, end: press.caret });
      if (fieldTerminal !== undefined) this.composer?.edit(fieldTerminal, press.text);
      field.focus();
      this.followMenu(cx);
    }
    cx.notify();
  }

  /** A click on a row of the menu: picks it. */
  private pickRow(index: number, cx: Context): void {
    this.afterPress(this.menu?.pickShown(index) ?? { kind: "unhandled" }, cx);
  }

  /**
   * Where this pane sits on the shared composer: the terminal its card acts for and what its chat shows, so a message sent
   * from here is kept as pending in this pane.
   *
   * @returns {{ terminal(): string | undefined; shown(): Shown | undefined }} The two questions the composer asks of a pane.
   */
  composerSeat(): { terminal(): string | undefined; shown(): Shown | undefined } {
    return { terminal: () => this.targetTerminal(), shown: () => this.shownNow() };
  }

  /**
   * The terminal the card's actions act on and the agent's status there, read at the press. No status is read when no
   * terminal is.
   *
   * @returns {{ terminal: string | undefined; status: Status | undefined }} The terminal and its agent's status.
   */
  private target(): { terminal: string | undefined; status: Status | undefined } {
    const terminal = this.targetTerminal();
    return { terminal, status: terminal === undefined ? undefined : statusOfTerminal(terminal, statusLists()) };
  }

  /**
   * The terminal the card is drawn for and acts on: the one whose draft the field holds, which is the shown terminal
   * except for the moment between a switch and the next sync, so a draft is never sent with another terminal's status.
   */
  private targetTerminal(): string | undefined {
    return this.fieldTerminal ?? this.cardTerminal;
  }

  /**
   * The button the card shows now, for a press from the keyboard, which has no drawn button to carry; Send while the card
   * acts for no terminal, where no press is made.
   */
  private buttonNow(): Button {
    const { terminal, status } = this.target();
    return terminal === undefined ? "send" : (this.composer?.card(terminal, status).button ?? "send");
  }

  /**
   * Sends the draft or stops the turn, as the card's button says.
   *
   * @param {Button} button - The button the card showed when it was drawn, which this press is made on: a press that reaches the store after the card turned into another button does nothing.
   */
  private pressCard(button: Button): void {
    this.sendComposer?.({ type: "press", text: this.fieldText(), button, ...this.target() });
  }

  /**
   * Sends the draft although the terminal's prompt holds text, after the card said so.
   *
   * @param {Button} button - The button the card showed when it was drawn.
   */
  private sendAnyway(button: Button): void {
    this.sendComposer?.({ type: "sendAnyway", text: this.fieldText(), button, ...this.target() });
  }

  /**
   * What Enter in the field does: sends the text the field held at the press, and never stops the turn.
   *
   * @param {string} [text] - What the field held at the press; its text now when none is given.
   */
  private submitCard(text: string = this.fieldText()): void {
    this.sendComposer?.({ type: "submit", text, button: this.buttonNow(), ...this.target() });
  }

  /** What Cmd/Ctrl+Enter in the field does: the send that Enter does not do, which is queueing while the switch is on Steer. */
  private sendOtherCard(): void {
    this.sendComposer?.({ type: "submitOther", text: this.fieldText(), button: this.buttonNow(), ...this.target() });
  }

  private setMode(mode: SendMode): void {
    this.sendComposer?.({ type: "setMode", terminal: this.targetTerminal(), mode });
  }

  /** Puts a queued message back in the draft, when the draft is empty. */
  private editQueued(id: number): void {
    const terminal = this.targetTerminal();
    this.sendComposer?.({ type: "editQueued", terminal, id });
    if (terminal !== undefined) this.field?.focus();
  }

  private removeQueued(id: number): void {
    this.sendComposer?.({ type: "removeQueued", terminal: this.targetTerminal(), id });
  }

  /** Sends a queued message at once, into the running turn. */
  private sendQueuedNow(id: number): void {
    this.sendComposer?.({ type: "sendQueuedNow", id, ...this.target() });
  }

  /** What the chat shows now, for the shared composer to keep a message it sends as pending; undefined while nothing is drawn. */
  private shownNow(): Shown | undefined {
    const state = this.session?.state();
    return this.hidden || state?.kind !== "conversation" ? undefined : this.shownOf(state);
  }

  /** Opens the file picker and attaches what the person chooses to the terminal the card acts for. */
  private chooseFiles(): void {
    this.sendComposer?.({ type: "choose", terminal: this.targetTerminal() });
  }

  /** Attaches files dropped on the card to the terminal it acts for. */
  private dropFiles(paths: string[]): void {
    this.sendComposer?.({ type: "drop", terminal: this.targetTerminal(), paths });
  }

  private removeFile(path: string): void {
    this.sendComposer?.({ type: "detach", terminal: this.targetTerminal(), path });
  }

  /**
   * Starts the entrance when the chat has just been laid out: the content is drawn at its start first, then moved to its place.
   *
   * @param {Context} cx - The context of the layout event.
   */
  private reveal(cx: Context): void {
    if (this.hidden) {
      this.hidden = false;
      // The pane focused at the first draw is likely this copy's: Herdr focuses a pane it just split.
      this.proveFocus("likely");
      cx.notify();
    }
    if (this.entered) return;
    cx.timer.after(ENTER_DELAY_MS, (cx) => {
      this.entered = true;
      cx.notify();
    });
  }

  /**
   * Runs when the session's state changed because something finished: starts the entrance of the turns that arrived,
   * keeps the area at the newest row, or at the turn the person was at when earlier turns came in, and follows the
   * sub-agent chosen. It asks for no redraw: the root program does, once the state it holds is the new one.
   *
   * @param {SessionState} state - The state the session has now.
   */
  sessionArrived(state: SessionState): void {
    if (state.kind === "conversation") {
      this.startEntrance(state);
      this.keepPlace(state);
    } else {
      this.follow.reset();
      this.jump = false;
    }
    // A sub-agent is followed from the change that makes its watch, which a draw must not start.
    this.session?.openSubAgent(this.chosen);
  }

  /** Starts the entrance of the turns that arrived, once, a moment after they were drawn at their start. */
  private startEntrance(state: Extract<SessionState, { kind: "conversation" }>): void {
    const entering = this.arrivals.observe(
      state.turns.map((turn) => turn.id),
      state.epoch,
    );
    if (entering.size === 0 || this.entranceScheduled) return;
    this.entranceScheduled = true;
    this.asyncContext?.timer.after(ENTER_DELAY_MS, (cx) => {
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
    if (this.follow.pinned) this.scroll?.scroll_to_item(this.newestItem(state));
  }

  /** What the pending messages are judged against: the loaded turns and which session they belong to, by its value. */
  private shownOf(state: Extract<SessionState, { kind: "conversation" }>): Shown {
    return { session: sessionKey(state.source), turns: state.turns };
  }

  /**
   * The pending messages to draw after the turns now, in the order sent.
   *
   * @param {Extract<SessionState, { kind: "conversation" }>} state - The conversation shown.
   * @returns {PendingMessage[]} The messages sent from the card that the transcript does not hold yet.
   */
  private pendingOf(state: Extract<SessionState, { kind: "conversation" }>): PendingMessage[] {
    const terminal = this.targetTerminal();
    return terminal === undefined ? [] : (this.composer?.pending(terminal, this.shownOf(state), this.frameNow) ?? []);
  }

  /**
   * The index of the item the area follows: the marker under the turns, which sits after the pending messages that are
   * to be drawn. It is read from the state now and not from the last frame, so a pending message that just went never
   * leaves an index past the end of the area, which the area answers by scrolling to its start.
   */
  private newestItem(state: Extract<SessionState, { kind: "conversation" }>): number {
    return state.turns.length + this.pendingOf(state).length;
  }

  /**
   * Asks for a redraw when the number of pending messages is no longer the number drawn: the transcript took one, or 30 s
   * passed for one. Nothing else redraws the view then.
   */
  private watchPending(cx: AsyncContext): void {
    const state = this.session?.state();
    if (this.pendingDrawn === 0 || state?.kind !== "conversation") return;
    if (this.pendingOf(state).length === this.pendingDrawn) return;
    this.pendingDrawn = 0;
    cx.notify();
  }

  /**
   * The store of the images of the session shown: the same while the session is, a new one with nothing opened or faded
   * for another session. The first store of a chat view also cleans the cache of old pictures and removes the pasted pictures a closed app left. The view only draws a conversation once `init` ran, so the runners and the context are there.
   */
  private storeFor(source: ImageSource): ImageStore {
    const { runners, asyncContext } = this;
    if (runners === undefined || asyncContext === undefined)
      throw new Error("the chat view drew a conversation before it was initialised");
    if (this.images !== undefined && this.imageSource === source) return this.images;
    if (!this.cacheCleaned) {
      this.cacheCleaned = true;
      void cleanImageCache({ exec, appHome });
      void sweepPastedImages({ exec, appHome });
    }
    this.images?.close();
    this.openImages.clear();
    this.appearedImages.clear();
    this.appearingImages.clear();
    this.imageSource = source;
    this.images = new ImageStore({ runners, exec, writeTextFile, appHome, token: imageToken }, source, () =>
      asyncContext.notify(),
    );
    return this.images;
  }

  /** What the drawing asks about the images of the session shown. */
  private imageEnv(source: ImageSource): ImageEnv {
    const store = this.storeFor(source);
    return {
      stateOf: (reference) => store.stateOf(reference),
      request: (reference) => store.request(reference),
      retry: (reference) => store.retry(reference),
      isOpen: (reference) => this.openImages.has(imageKey(reference)),
      toggle: (reference, cx) => {
        const key = imageKey(reference);
        if (!this.openImages.delete(key)) this.openImages.add(key);
        cx.notify();
      },
      appeared: (reference) => this.imageAppeared(reference),
    };
  }

  /**
   * Whether an image has faded in. The first time one is drawn it is drawn at its start, and a moment later the view
   * redraws it at its place, so it eases in over the box that waited for it.
   */
  private imageAppeared(reference: ImageReference): boolean {
    const key = imageKey(reference);
    if (this.appearedImages.has(key)) return true;
    this.appearingImages.add(key);
    if (this.fadeScheduled) return false;
    this.fadeScheduled = true;
    this.asyncContext?.timer.after(ENTER_DELAY_MS, (cx) => {
      this.fadeScheduled = false;
      for (const waiting of this.appearingImages) this.appearedImages.add(waiting);
      this.appearingImages.clear();
      cx.notify();
    });
    return false;
  }

  /**
   * Looks at the scroll area: pins it to the newest row, shows the jump button and asks for earlier turns at the top.
   * While a sub-agent's view stands in its place the area is not drawn, so it is left alone.
   */
  private watchScroll(cx: AsyncContext): void {
    const state = this.session?.state();
    const scroll = this.scroll;
    if (
      this.hidden ||
      scroll === undefined ||
      state?.kind !== "conversation" ||
      this.pinned !== undefined ||
      this.chosenAgent() !== undefined
    )
      return;
    const decision = this.follow.sample(
      { offset: scroll.offset().y, viewport: scroll.viewport_size().height, content: scroll.content_size().height },
      state.earlier === "available",
    );
    if (decision.scrollToBottom) scroll.scroll_to_item(this.newestItem(state));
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
    if (state?.kind === "conversation") this.scroll?.scroll_to_item(this.newestItem(state));
    cx.notify();
  }

  /**
   * What the chat sees of the app now, which the root program passes to the session after a draw: the terminal shown, the
   * addresses of every terminal that exists, and whether the session's recheck is due.
   *
   * @returns {Seen} The reading.
   */
  seen(): Seen {
    const live = liveTerminals();
    const shown = shownTerminalOf({ terminal: this.terminal, terminals: live, local: localHere });
    return {
      shown: this.hidden ? undefined : shown,
      open: live.map((row) => row.address),
      recheck: this.session?.recheckDue() === true,
    };
  }

  /**
   * Draws the chat for the state the session last reported. It calls nothing of the session that starts work.
   *
   * @param {SessionState} view - The state to draw.
   * @param {ComposerModel} composerModel - The composer's part of the program's model, which says whether a send was pressed that the store has not reported on yet.
   * @param {(msg: ComposerMsg) => void} send - Sends a message of the input card to the root program; the card's actions use the one the last draw was lent.
   * @returns {Element} The chat's root element.
   */
  draw(view: SessionState, composerModel: ComposerModel, send: (msg: ComposerMsg) => void): Element {
    this.sendComposer = send;
    this.pressed = composerModel.pressed;
    this.options = layoutOptions();
    const palette = new Palette(theme());
    this.readBranch();
    const live = liveTerminals();
    const chat = chatStateOf({
      terminal: this.terminal,
      agents: agents(),
      terminals: live,
      agentPrograms: this.agentPrograms,
    });
    const shown = shownTerminalOf({ terminal: this.terminal, terminals: live, local: localHere });
    const open = new Set(live.map((row) => row.address));
    this.menu?.retain(open);
    this.cardTerminal = shown?.terminal;
    this.cardAgent =
      programOf(live.find((row) => row.address === shown?.terminal) ?? { address: "" })?.name ?? "the agent";
    this.zoom = Number(settings()["zoom"] ?? 1) || 1;
    this.clocks.begin();
    const content = this.content(view, chat, palette);
    this.clocks.end();
    return (
      v_flex()
        .id("chat-root")
        .size_full()
        .bg(palette.get("background"))
        .text_color(palette.get("foreground"))
        .on_size_change((_size, cx) => this.reveal(cx))
        .on_key_down((event, cx) => this.keyDown(event.keystroke, cx))
        // A click anywhere in the chat gives the field the keyboard, so Esc then reaches it; the pane it lands on is likely this copy's.
        .on_mouse_down("left", () => {
          this.wantKeyboard();
          this.proveFocus("likely");
        })
        .child(
          v_flex()
            .id("chat-content")
            .flex_1()
            .min_h(0)
            .relative()
            .opacity(this.entered ? 1 : 0)
            .top(this.entered ? 0 : ENTER_RISE)
            .transition("opacity", ENTER)
            .transition("top", ENTER)
            .child(content),
        )
    );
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

  /** The chat column's largest width, from the options read at the start of the draw. */
  private columnWidth(): ColumnWidth {
    return columnWidth(chatWidth(this.options));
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
    palette: Palette,
  ): Element {
    const width = this.columnWidth();
    const env: DrawEnv = {
      ...this.drawEnv(this.subAgentEnv(palette, width), this.imageEnv(view.source)),
      entering: this.arrivals.entering,
      columnMeasured: (width, cx) => {
        const measured = Math.round((width / this.zoom) * 2) / 2;
        if (this.column === measured) return;
        this.column = measured;
        cx.notify();
      },
    };
    const turns = this.rowModel.of(view.turns, toolCallsShown(this.options)).map((turn) => drawTurn(env, turn));
    const pending = this.pendingOf(view);
    this.pendingDrawn = pending.length;
    pending.forEach((message) => turns.push(drawPending(env, message)));
    const area = v_flex()
      .id(SCROLL_AREA)
      .size_full()
      .items_center()
      .px(SIDE_PADDING)
      .pt(SPACE.large)
      .pb(SPACE.medium)
      .gap(SPACE.section)
      .overflow_y_scrollbar();
    const tracked = this.scroll === undefined ? area : area.track_scroll(this.scroll);
    const content: Element[] =
      turns.length === 0
        ? [div().text_size(LABEL_TEXT).text_color(palette.get("muted")).child(EMPTY_CONVERSATION)]
        : turns;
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
          .child(
            tracked
              .children(content)
              .child(div().id("chat-bottom").w_full().h(conversationEndSpacer(SPACE.section)).flex_shrink_0()),
          )
          .child(this.jumpButton(palette))
          .children(drawPill(palette, this.pill(view), { column: width, sidePadding: SIDE_PADDING })),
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
        drawSubAgentList(this.subAgentEnv(palette, width), listedSubAgents(view.turns), undefined, this.highlighted),
      );
  }

  /**
   * What the chat draws: the conversation of the sub-agent chosen, the main conversation, or what the chat says when it
   * has none. A pane opened for a sub-agent shows that sub-agent alone, says it is finding it while earlier pages of the
   * main conversation are read, and says it is not there once the start is read without it.
   */
  private content(view: SessionState, chat: ChatState, palette: Palette): Element {
    if (view.kind !== "conversation") return this.message(view, chat, palette);
    const agent = this.chosenAgent();
    if (agent !== undefined) return this.subAgentView(view, agent, palette);
    if (this.pinned !== undefined) {
      const missing = pinnedStep(false, view.earlier).show === "missing";
      return this.message(
        missing
          ? { kind: "stopped", text: SUB_AGENT_MISSING.headline, hint: SUB_AGENT_MISSING.hint }
          : { kind: "finding" },
        chat,
        palette,
      );
    }
    return this.conversation(view, chat, palette);
  }

  /**
   * A pane opened for a sub-agent the loaded part of the main conversation does not name asks for earlier turns, one
   * page at a time, until it is named or the start is read.
   */
  private watchPinned(): void {
    if (this.hidden || this.pinned === undefined) return;
    const state = this.session?.state();
    if (state?.kind !== "conversation" || !pinnedStep(this.chosenAgent() !== undefined, state.earlier).loadEarlier)
      return;
    this.session?.loadEarlier();
  }

  /** The sub-agent chosen, as the main conversation says it now; undefined while none is or the conversation does not name it. */
  private chosenAgent(): SubAgent | undefined {
    const chosen = this.chosen;
    return chosen === undefined ? undefined : this.session?.subAgents().find((agent) => agent.callId === chosen);
  }

  /** What the drawing of the sub-agents asks of this view. */
  private subAgentEnv(palette: Palette, width: ColumnWidth): SubAgentEnv {
    return {
      palette,
      width,
      look: conversationLook(this.options),
      mono: String(settings()["font_family"] ?? ""),
      now: Date.now(),
      ticking: (key, read) => this.ticking(key, read),
      live: (callId) => this.session?.subAgentLive(callId),
      choose: (callId, cx) => this.choose(callId, cx),
    };
  }

  /** Shows a sub-agent's conversation, or the main agent's for undefined; a pane opened for a sub-agent keeps it. */
  private choose(callId: string | undefined, cx: Context): void {
    if (this.pinned !== undefined || callId === this.chosen) return;
    this.chosen = callId;
    this.subTurns = -1;
    this.session?.openSubAgent(callId);
    // The field keeps the keyboard, so Esc comes back here and what is typed still goes to the main agent; in place of
    // the pane, where no field is drawn, the view itself takes it.
    this.keyboardHolder().focus();
    cx.notify();
  }

  /** What takes the keyboard now: the view itself while it shows a sub-agent in place of the pane, else the card's field. */
  private keyboardHolder(): { focus(): void } {
    if (this.shownRequest !== undefined && this.requestFocus !== undefined) return this.requestFocus;
    const inPane = this.chosen !== undefined && this.pinned === undefined && subAgentPlace(layoutOptions()) === "pane";
    return (inPane ? this.paneFocus : this.field) ?? { focus: () => undefined };
  }

  /**
   * One of the list's keys, pressed in the empty field: ↑ and ↓ move the highlight, Enter opens the highlighted entry
   * (or sends as the field's own Enter does when none is), and Esc does what `keyDown` says: it clears the highlight,
   * else leaves a sub-agent's view, else interrupts the working agent.
   */
  private pressListKey(key: ListKey, cx: Context): void {
    const state = this.session?.state();
    const agents = state?.kind === "conversation" ? listedSubAgents(state.turns) : [];
    const press = pressKeyedList([MAIN_ENTRY, ...agents.map((agent) => agent.callId)], this.highlighted, key);
    if (press.kind === "highlight") this.highlighted = press.key;
    if (press.kind === "open") {
      this.highlighted = undefined;
      this.choose(press.key === MAIN_ENTRY ? undefined : press.key, cx);
    }
    const fieldShown = this.chosen === undefined || subAgentPlace(layoutOptions()) === "chat";
    if (press.kind === "unhandled" && key === "enter" && fieldShown) this.pressMenuKey("enter", cx, false);
    if (key === "escape") this.keyDown("escape", cx);
    cx.notify();
  }

  /**
   * One of the list's keys, pressed in the empty field: with nothing highlighted ↑ brings back the newest sent message
   * when there is one (`routeListKey`); every other key is the list's. A sub-agent's view in place of the pane draws no
   * field, so its keys go to the list directly.
   */
  private pressFieldListKey(pressed: ListKey, cx: Context): void {
    const key = routeListKey(pressed, this.highlighted, this.sentMessages().length);
    if (key === "history") this.pressHistory("up", cx);
    else this.pressListKey(key, cx);
  }

  /** Keeps a terminal's browsing among its sent messages, or drops it once it ended. */
  private keepBrowsing(terminal: string, browse: Browse): void {
    if (browse === undefined) this.browsing.delete(terminal);
    else this.browsing.set(terminal, browse);
  }

  /** Whether the field shows, unchanged, the message the arrows brought back for the terminal the card acts on. */
  private recalledShown(): boolean {
    const terminal = this.targetTerminal();
    const browse = terminal === undefined ? undefined : this.browsing.get(terminal);
    return browse !== undefined && browse.shown === this.field?.value();
  }

  /** The messages ↑ brings back for the terminal the card acts on, newest first; none while no conversation is drawn. */
  private sentMessages(): string[] {
    const state = this.session?.state();
    if (state?.kind !== "conversation") return [];
    return historyOf(
      state.turns,
      this.pendingOf(state).map((message) => message.text),
    );
  }

  /**
   * ↑ or ↓ in the field while it takes them for the sent messages: moves the caret a line, or puts a sent message (or
   * the draft kept before browsing) in the field as the draft, as `input-history.ts` says.
   */
  private pressHistory(key: HistoryKey, cx: Context): void {
    const { field } = this;
    const terminal = this.targetTerminal();
    if (field === undefined || terminal === undefined) return;
    const range = field.selected_range();
    // A send or a switch of terminal can empty the field without a change event: browsing goes on only over its own text.
    const browse = browseAfterEdit(this.browsing.get(terminal), field.value());
    const press = pressHistoryKey(
      { text: field.value(), caret: key === "up" ? range.start : range.end, browse, entries: this.sentMessages() },
      key,
    );
    if (press.kind === "recall") {
      this.keepBrowsing(terminal, press.browse);
      field.set_value(press.text);
      this.composer?.edit(terminal, press.text);
      this.highlighted = undefined;
    }
    field.set_selected_range({ start: press.caret, end: press.caret });
    this.followMenu(cx);
    cx.notify();
  }

  /**
   * Esc does the first thing that applies (see `escape-key.ts`): the completion menu takes it, else it clears the
   * highlight, else it leaves a sub-agent's view, else it interrupts the working agent as the card's Stop does. One
   * press reaches the chat both as the list's key and as a key down, so a second Esc that soon after is ignored.
   */
  private keyDown(keystroke: string, cx: Context): void {
    if (keystroke !== "escape") return;
    const now = Date.now();
    if (sameEscPress(this.lastEscAt, now)) return;
    this.lastEscAt = now;
    const terminal = this.targetTerminal();
    const status = terminal === undefined ? undefined : statusOfTerminal(terminal, statusLists());
    const action = escapeAction(this.escapeNow(status));
    if (action === "clear-highlight") this.highlighted = undefined;
    if (action === "leave-sub-agent") this.choose(undefined, cx);
    if (action === "interrupt") this.sendComposer?.({ type: "interrupt", terminal, status });
    cx.notify();
  }

  /** What the chat holds for an Esc now, with the agent's status. */
  private escapeNow(status: Status | undefined): EscapeNow {
    return {
      menuOpen: this.menu !== undefined && this.menu.view().kind !== "closed",
      highlighted: this.highlighted !== undefined,
      subAgentShown: this.chosen !== undefined || this.pinned !== undefined,
      pinned: this.pinned !== undefined,
      status,
    };
  }

  /** Opens the sub-agent shown in a pane beside this one, which shows it alone. */
  private openInPane(callId: string): void {
    if (this.terminal === undefined) return;
    void run("pane.split", {
      direction: "right",
      mod: "chat-view",
      props: { terminal: this.terminal, subAgent: callId },
    });
  }

  /** How many of the conversation's sub-agents run now. */
  private runningSubAgents(): number {
    return this.session?.subAgents().filter((agent) => agent.state === "running").length ?? 0;
  }

  /** What the pill at the bottom right shows for the agent the chat shows and its newest turn. */
  private pill(view: Extract<SessionState, { kind: "conversation" }>): PillView {
    const terminal = this.targetTerminal();
    if (terminal === undefined) return { kind: "hidden" };
    const turn = view.turns.at(-1);
    const status = statusOfTerminal(terminal, statusLists());
    return pillView({
      status,
      startedAt: turn?.startedAt ?? null,
      endedAt: turn?.endedAt ?? null,
      now: Date.now(),
      doneSince: this.doneSince,
      running: this.runningSubAgents(),
      escInterrupts: escInterrupts(this.escapeNow(status)),
    });
  }

  /**
   * Notes when the agent's turn ends, so the pill says Done for a few seconds, and draws the chat anew only when the status
   * changed or what the pill draws did: Done fading out on time. The pill draws no time, and the card's and the sub-agents'
   * times move in small views of their own (see `settleClocks`), so a tick that moves only the clock draws nothing.
   */
  private watchPill(cx: AsyncContext): void {
    const terminal = this.targetTerminal();
    const status = terminal === undefined ? undefined : statusOfTerminal(terminal, statusLists());
    const since = doneSeenAt({ before: this.pillStatus, now: status, at: Date.now(), since: this.doneSince });
    const changed = status !== this.pillStatus || since !== this.doneSince;
    this.pillStatus = status;
    this.doneSince = since;
    const state = this.session?.state();
    const drawn = state?.kind === "conversation" ? pillShape(this.pill(state)) : "hidden";
    if (!changed && drawn === this.pillDrawn) return;
    this.pillDrawn = drawn;
    if (!this.hidden) cx.notify();
  }

  /**
   * What a draw mounts where words move with the clock: the place's small view once the timer made it, else the words now.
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
   * Makes the small views the last draw asked for and releases those it no longer did, from the timer, where Herdr allows
   * that; a view made draws the chat once more, so it is mounted in place of the words.
   */
  private settleClocks(cx: AsyncContext): void {
    if (this.clocks.settle((_key, read) => makeClockText(cx, read))) cx.notify();
  }

  /**
   * A sub-agent's conversation: its header, the prompt the main agent gave it on a card of its own, its rows as the main
   * conversation's are drawn, and while it runs a footer that says so. Under it the input card, which still writes to the
   * main agent, and the list; a pane opened for the sub-agent has neither.
   */
  private subAgentView(
    view: Extract<SessionState, { kind: "conversation" }>,
    agent: SubAgent,
    palette: Palette,
  ): Element {
    const width = this.columnWidth();
    const subAgents = this.subAgentEnv(palette, width);
    const content = this.subAgentRows(view, agent, subAgents);
    const area = v_flex()
      .id(SUB_AGENT_AREA)
      .size_full()
      .items_center()
      .px(SIDE_PADDING)
      .pt(SPACE.large)
      .pb(SPACE.medium)
      .gap(SPACE.section)
      .overflow_y_scrollbar();
    const tracked = this.subScroll === undefined ? area : area.track_scroll(this.subScroll);
    const pinned = this.pinned !== undefined;
    const parts = subAgentViewParts({
      place: subAgentPlace(this.options),
      pinned,
      terminalKnown: this.terminal !== undefined,
    });
    const header = drawSubAgentHeader(
      subAgents,
      {
        back: pinned ? undefined : (cx) => this.choose(undefined, cx),
        openInPane: parts.openInPane ? () => this.openInPane(agent.callId) : undefined,
      },
      agent,
      HEADER_HEIGHT,
    );
    const listed = listedSubAgents(view.turns);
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
          .children(drawPill(palette, this.pill(view), { column: width, sidePadding: SIDE_PADDING })),
      )
      .children(parts.card ? this.inputCard(view, palette, width) : [])
      .children(parts.list === "under-card" ? drawSubAgentList(subAgents, listed, agent.callId, this.highlighted) : [])
      .children(parts.list === "foot" ? drawSubAgentFoot(subAgents, listed, agent.callId, this.highlighted) : []);
    if (parts.keys !== "view" || this.paneFocus === undefined) return shown;
    // In place of the pane no field is drawn, so the view holds the keyboard and takes the list's keys itself.
    const keyed = shown.id("chat-sub-agent-pane").track_focus(this.paneFocus).key_context(LIST_PANE_CONTEXT);
    for (const key of Object.keys(LIST_ACTIONS) as ListKey[])
      keyed.on_action(LIST_ACTIONS[key], (_event, cx) => this.pressListKey(key, cx));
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
      disclosure: this.disclosure,
      mounted: this.mounted,
      heights: this.heights,
      entering: NOTHING_ENTERS,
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
      column: this.column,
      columnMeasured: () => undefined,
      images,
      subAgents,
    };
  }

  /** The rows of a sub-agent's conversation: the prompt's card, its turns, a line while it is not read, and its footer. */
  private subAgentRows(
    view: Extract<SessionState, { kind: "conversation" }>,
    agent: SubAgent,
    subAgents: SubAgentEnv,
  ): Element[] {
    const live = this.session?.subAgentLive(agent.callId);
    const env = this.drawEnv(subAgents, this.imageEnv(live?.source ?? view.source));
    const split = promptOf(this.subRows.of(live?.turns ?? []));
    const content: Element[] = split.prompt === undefined ? [] : [drawPromptCard(subAgents, split.prompt)];
    content.push(...split.turns.map((turn) => drawTurn(env, turn)));
    if (live?.loaded !== true)
      content.push(
        div()
          .text_size(LABEL_TEXT)
          .text_color(subAgents.palette.get("muted"))
          .child(agent.state === "running" ? FINDING_SUB_AGENT : EMPTY_CONVERSATION),
      );
    content.push(...drawWorkingFooter(subAgents, agent));
    this.followSubAgent(split.turns.length, content.length);
    return content;
  }

  /**
   * Takes the sub-agent's view to its newest row when it has more turns than last drawn.
   *
   * @param {number} turns - How many turns of the sub-agent are drawn.
   * @param {number} bottom - The index of the area's last child, the empty row under the conversation.
   */
  private followSubAgent(turns: number, bottom: number): void {
    if (turns === this.subTurns) return;
    this.subTurns = turns;
    const scroll = this.subScroll;
    this.asyncContext?.timer.after(ENTER_DELAY_MS, () => scroll?.scroll_to_item(bottom));
  }

  /** The messages waiting for the turn to end, for the terminal the card acts for. */
  private queuedRows(): readonly QueuedRow[] {
    const terminal = this.targetTerminal();
    if (terminal === undefined || this.composer === undefined) return [];
    return this.composer.card(terminal, statusOfTerminal(terminal, statusLists())).queued;
  }

  /** The card as drawn: its Send is off from a press until the store reports on it, whatever the store says yet. */
  private cardShown(card: Card): Card {
    return this.pressed ? { ...card, enabled: false } : card;
  }

  /** The input card under the conversation; nothing until the chat knows which terminal it shows. */
  private inputCard(
    view: Extract<SessionState, { kind: "conversation" }>,
    palette: Palette,
    width: ColumnWidth,
  ): Element[] {
    const { field, composer, menu, menuFocus } = this;
    const terminal = this.targetTerminal();
    if (
      field === undefined ||
      composer === undefined ||
      menu === undefined ||
      menuFocus === undefined ||
      terminal === undefined
    )
      return [];
    const asked = this.requestCard(terminal, palette, width);
    if (asked !== undefined) return [asked];
    const status = statusOfTerminal(terminal, statusLists());
    const menuOpen = menu.view().kind !== "closed";
    const listKeys = listKeysLive({
      fieldText: field.value(),
      menuOpen,
      entries: listedSubAgents(view.turns).length + 1,
    });
    const card = this.cardShown(composer.card(terminal, status));
    return [
      drawCard({
        palette,
        width,
        field,
        card,
        status,
        permissionLabel: view.permissionLabel,
        branch: this.branch,
        folder: this.session?.folder(),
        email: menu.email(terminal),
        mono: String(settings()["font_family"] ?? ""),
        press: () => this.pressCard(card.button),
        sendAnyway: () => this.sendAnyway(card.button),
        modifier: this.modifier,
        setMode: (mode) => this.setMode(mode),
        sendOther: () => this.sendOtherCard(),
        attach: () => this.chooseFiles(),
        detach: (path) => this.removeFile(path),
        drop: (paths) => this.dropFiles(paths),
        menu: menu.view(),
        menuFocus,
        menuKey: (key, cx) => this.pressMenuKey(key, cx, true),
        listKeys,
        listKey: (key, cx) => this.pressFieldListKey(key, cx),
        historyKeys: historyKeysLive({
          menuOpen,
          listKeys,
          text: field.value(),
          browse: terminal === undefined ? undefined : this.browsing.get(terminal),
        }),
        historyKey: (key, cx) => this.pressHistory(key, cx),
        running: runningLabel(this.runningSubAgents()),
        elapsed: status === "working" ? this.turnElapsed(view.turns.at(-1)?.startedAt ?? null) : undefined,
        escHint: escInterrupts(this.escapeNow(status)) ? ESC_HINT : undefined,
        pickRow: (index, cx) => this.pickRow(index, cx),
      }),
    ];
  }

  /** The field for the person's own words: one line that grows to three; Enter gives the words as the answer. */
  private newOwnField(): TextareaState {
    const field = TextareaState.new({ placeholder: OWN_PLACEHOLDER });
    field.set_auto_grow(1, 3);
    field.on("submit", (event, cx) => {
      if (event.shift) return;
      const text = field.value().trim();
      if (text !== "") this.answerRequest({ kind: "own", text }, cx);
    });
    return field;
  }

  /** The terminal and the conversation of the agent the chat shows, while it waits for the person; else undefined. */
  private waitingAgent(): { terminal: string; turns: readonly Turn[] } | undefined {
    const terminal = this.targetTerminal();
    const state = this.session?.state();
    if (this.hidden || terminal === undefined || state?.kind !== "conversation") return undefined;
    return statusOfTerminal(terminal, statusLists()) === "blocked" ? { terminal, turns: state.turns } : undefined;
  }

  /**
   * Reads the screen of the agent the chat shows once a second while it waits for the person, so the card shows the
   * request it waits on, page by page; the card goes once the agent no longer waits. Nothing is read while an answer is
   * on its way.
   */
  private watchRequest(cx: AsyncContext): void {
    const waiting = this.waitingAgent();
    if (waiting === undefined) {
      if (this.shownRequest !== undefined) this.takeRequest(this.shownRequest.terminal, undefined, cx);
      return;
    }
    const now = Date.now();
    const desk = this.requestDesk;
    if (desk === undefined || this.requestLooking || this.requestSending || now - this.requestLookAt < REQUEST_LOOK_MS)
      return;
    this.requestLooking = true;
    this.requestLookAt = now;
    const { terminal, turns } = waiting;
    cx.spawn(async (cx) => {
      const request = await desk.look(terminal, turns);
      this.requestLooking = false;
      if (terminal === this.targetTerminal()) this.takeRequest(terminal, request, cx);
    });
  }

  /** Shows the request read, or none; a new request starts the card over and takes the keyboard. */
  private takeRequest(terminal: string, request: AgentRequest | undefined, cx: { notify(): void }): void {
    const before = this.shownRequest;
    if (
      before !== undefined &&
      request !== undefined &&
      before.terminal === terminal &&
      JSON.stringify(before.request) === JSON.stringify(request)
    )
      return;
    const other = request?.same !== before?.request.same || terminal !== before?.terminal;
    this.shownRequest = request === undefined ? undefined : { terminal, request };
    this.requestChoice = request === undefined ? undefined : choiceFor(request, other ? undefined : this.requestChoice);
    if (other) {
      this.requestNote = undefined;
      this.ownField?.set_value("");
      this.focusPending = true;
    }
    cx.notify();
  }

  /** A key pressed on the request card; its Esc is that press's whole action, as the menu's is. */
  private pressRequestKey(key: CardKey, cx: Context): void {
    const shown = this.shownRequest;
    const choice = this.requestChoice;
    if (shown === undefined || choice === undefined || this.requestSending) return;
    if (key === "escape") this.lastEscAt = Date.now();
    this.afterRequestPress(pressCardKey(shown.request, choice, key), cx);
  }

  /** A click on an option of the request card. */
  private clickRequestOption(index: number, cx: Context): void {
    const shown = this.shownRequest;
    const choice = this.requestChoice;
    if (shown === undefined || choice === undefined || this.requestSending) return;
    this.afterRequestPress(clickOption(shown.request, choice, index), cx);
  }

  /** Keeps the card's place, gives the own-words field the keyboard when asked, and sends the answer a press gave. */
  private afterRequestPress(press: CardPress, cx: Context): void {
    this.requestChoice = press.choice;
    if (press.own) this.ownField?.focus();
    if (press.answer !== undefined) this.answerRequest(press.answer, cx);
    cx.notify();
  }

  /**
   * Gives the agent the answer, through the desk, which sends it only while the terminal still shows the request the card
   * showed; the screen is read again soon after, for the next page or for the agent's going on.
   */
  private answerRequest(answer: RequestAnswer, cx: Context): void {
    const shown = this.shownRequest;
    const desk = this.requestDesk;
    const state = this.session?.state();
    if (shown === undefined || desk === undefined || this.requestSending || state?.kind !== "conversation") return;
    const turns: readonly Turn[] = state.turns;
    this.requestSending = true;
    this.requestNote = undefined;
    cx.notify();
    this.asyncContext?.spawn(async (cx) => {
      const outcome = await desk.answer(shown.terminal, shown.request, answer, turns);
      this.requestSending = false;
      this.requestNote = answerNote(outcome);
      if (outcome.kind === "sent") this.ownField?.set_value("");
      this.requestLookAt = outcome.kind === "sent" ? Date.now() - REQUEST_LOOK_MS + REQUEST_AGAIN_MS : 0;
      cx.notify();
    });
  }

  /** The request card for the terminal, while the agent waits on a request; undefined otherwise. */
  private requestCard(terminal: string, palette: Palette, width: ColumnWidth): Element | undefined {
    const shown = this.shownRequest;
    const { requestChoice: choice, requestFocus: focus } = this;
    if (shown === undefined || shown.terminal !== terminal || choice === undefined || focus === undefined)
      return undefined;
    return drawRequestCard({
      palette,
      width,
      mono: String(settings()["font_family"] ?? ""),
      request: shown.request,
      choice,
      own: this.ownField,
      focus,
      sending: this.requestSending,
      note: this.requestNote,
      key: (key, cx) => this.pressRequestKey(key, cx),
      click: (index, cx) => this.clickRequestOption(index, cx),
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
    const visible = this.jump;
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
              .on_click((_event, cx) => this.jumpToLatest(cx)),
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
    if (this.terminal !== undefined) run(backCommand(this.terminal));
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

/** The chat pane's view: the root program mounted over a screen, or for the hidden copy the screen alone, which draws nothing. */
export default class ChatView extends View {
  private screen: ChatScreen | undefined;
  private mounted: ProgramCopy | undefined;

  override init(_props: unknown, cx: AsyncContext): void {
    const given: Record<string, unknown> = props() ?? {};
    if (isHostCopy(given)) {
      this.screen = new ChatScreen(cx, given, { host: true });
      return;
    }
    const clock = { now: () => Date.now(), sleep: (milliseconds: number) => cx.sleep(milliseconds) };
    const runners = createHelperRunners({ exec, hc, appHome, readTextFile });
    const link = linkSession({ hc, adapterFor: adapterChooser(runners, clock, exec), exec, clock });
    const field = makeComposerField(fieldPlaceholder({ switchable: false, mode: "steer" }, "", ""), FIELD_MAX_ROWS);
    const screen = new ChatScreen(cx, given, { host: false, runners, session: link.session, clock, field });
    const store = sharedComposer();
    const program = conversationProgram(
      {
        seen: () => screen.seen(),
        fieldSeen: () => screen.fieldSeen(),
        session: sessionSource(link, (state) => screen.sessionArrived(state)),
        composer: composerSource(store, screen.composerSeat(), field),
        field: composerFieldSource(field, {
          terminal: () => screen.composerSeat().terminal(),
          edited: (text) => screen.fieldEdited(text),
        }),
      },
      { screen },
    );
    const log = new LogWriter({ appHome, readTextFile: (path) => readTextFile(path), writeTextFile }, "agents.log");
    this.screen = screen;
    this.mounted = startProgram(
      program,
      {
        adapters: {
          ...conversationAdapters(link),
          ...composerAdapters(store.composer, (message) => log.write("chat-view", message)),
          ...fieldAdapters(field, store.composer, {
            enter: (text) => screen.pressEnter(text),
            takeKeyboard: () => screen.takeKeyboard(),
          }),
        },
        ...loopReports(log, "chat-view"),
        started: (viewCx) => log.useSleep((milliseconds) => viewCx.sleep(milliseconds)),
      },
      given,
      cx,
    );
  }

  render(_cx: Context): Element | Entity | string {
    if (this.mounted === undefined) return div().id("chat-host").size_full();
    return this.mounted.render();
  }

  /** The loop stops first, with the sources of the session's and the composer's changes, so a late change reaches no listener of a screen being released. */
  override close(): void {
    this.mounted?.close();
    this.screen?.close();
  }
}
