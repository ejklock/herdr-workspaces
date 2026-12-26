// The chat pane role: the view Herdr makes for each copy of the chat, and what every copy in the process shares (the one
// composer and its waits, the machines last listed, the keys bound once). This is where the chat's program meets Herdr:
// its reads and calls are Herdr's own, and its handles are the kit's.
import { View, div } from "gpui-kit";
import type { Context, AsyncContext, Element, Entity } from "gpui-kit";
import { TextareaState } from "gpui-base";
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
  spaces,
  terminals,
  theme,
  window,
  writeTextFile,
} from "herdr";
import { LogWriter } from "@herdr-ade/kernel";
import { ownContext, startProgram, type ProgramCopy } from "@herdr-ade/view-program";
import { createHelperRunners, type FoundHere } from "#helper/runner.ts";
import { adapterChooser } from "#adapters/registry.ts";
import { folderTeller } from "#adapters/chat-folders.ts";
import { SystemClipboard } from "#adapters/clipboard.ts";
import {
  composerAdapters,
  composerFieldSource,
  composerSource,
  fieldReading,
  fieldAdapters,
  historyAdapters,
  listAdapters,
  menuAdapters,
} from "#adapters/composer.ts";
import { appAdapters } from "#adapters/app.ts";
import { keyboardAdapters, settleField, type KeyboardDeps } from "#adapters/keyboard.ts";
import {
  dropClaims,
  focusSource,
  onScreenReading,
  paneAdapters,
  paneReading,
  withoutGoneClaims,
  type ClaimReads,
  type PaneDeps,
} from "#adapters/own-pane.ts";
import { conversationAdapters, linkSession, loopReports, sessionSource } from "#adapters/session.ts";
import { terminalReads } from "#adapters/terminals.ts";
import { betweenDraws } from "#ui/conversation/between-draws.ts";
import { DrawnFrame } from "#ui/conversation/drawn-frame.ts";
import { makeComposerField } from "#ui/composer/view/handles.ts";
import { DrawnRows } from "#ui/conversation/drawn-rows.ts";
import { MeasuredSizes } from "#ui/conversation/measured-sizes.ts";
import { conversationProgram, pinnedBy, terminalNamedBy } from "#ui/conversation/program.ts";
import { conversationView } from "#ui/conversation/view.ts";
import { drawReadings } from "#ui/conversation/readings.ts";
import { fileSize } from "#ui/composer/attachments.ts";
import {
  FIELD_MAX_ROWS,
  HISTORY_BINDINGS,
  LIST_BINDINGS,
  LIST_PANE_BINDINGS,
  MENU_BINDINGS,
  SEND_BINDING,
  sendOtherBinding,
} from "#ui/composer/view/card.ts";
import { sendMode } from "#kernel/options.ts";
import { fieldPlaceholder, SharedComposer } from "#ui/composer/store.ts";
import { linkImages } from "#adapters/images.ts";
import { LaterActions, queueLook, startLooking, type LookDeps, type LookTask } from "#chat-view/looks.ts";
import { isHostCopy } from "#chat-view/host.ts";
import { FocusWatch, KeyboardWatch } from "#chat-view/scroll.ts";
import { shownTerminalOf } from "#chat-view/shown.ts";
import type { StatusLists } from "#chat-view/state.ts";
import { BlockSlots } from "#ui/blocks/slots.ts";
import { makeBlock, type BlockEntity, type BlockScrolls } from "#ui/blocks/view/block-view.ts";
import { ClockSlots } from "#ui/clocks/slots.ts";
import { makeClockText, type ClockEntity } from "#ui/clocks/view/clock-text.ts";
import { clocksAdapters } from "#adapters/clocks.ts";
import { REQUEST_BINDINGS } from "#chat-view/request-card.ts";
import { RequestDesk } from "#chat-view/requests.ts";
import { requestAdapters } from "#adapters/request.ts";
import { scrollAdapters } from "#adapters/scroll.ts";
import { subAgentAdapters } from "#adapters/sub-agent.ts";
import { ScrollAreas } from "#ui/conversation/view/areas.ts";
import type { ChatHandles, KeyboardHandles } from "#ui/conversation/view/handles.ts";
import { chatPresses } from "#ui/conversation/view/presses.ts";

/**
 * A name that no other call gives, in this chat view or in another: the time and a random number. It names each fetch of
 * an image and is each copy's token in the claims of the panes.
 *
 * @returns {string} Letters and digits.
 */
const uniqueName = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

const OWN_PLACEHOLDER = "Type your own answer, then Enter";

/** The lists of a copy that acts for no terminal, which has no status to read: its watch reads none of the app's. */
const NO_LISTS: StatusLists = { agents: [], panes: [], terminals: [] };

/** Whether the completion menu's keys were bound: the keymap is the app's, so once for every chat view. */
let menuKeysBound = false;

/** Whether the key that does the send Enter does not was bound: once for every chat view, as the menu's keys. */
let sendKeyBound = false;

/**
 * The machines that run on this computer, as the last chat pane to open read them; undefined until one has. Each pane's
 * `app.machines` command writes it, a pane that opens starts from it and every draw reads it. It is module-level because
 * the shared composer reads where a terminal runs with no pane to ask.
 */
let localHere: ReadonlySet<string> | undefined;

/** Where the first chat pane found the reader helper on this computer, so that a later one asks for no system and CPU. */
const helperHere: FoundHere = {};

/** The machines last listed as running on this computer, as a list of their own; undefined until a listing answered. */
const listedHere = (): readonly string[] | undefined => localHere && [...localHere];

/** When each copy of the chat last read the claims of the panes: module-level, since a copy may end with no closing. */
const claimReads: ClaimReads = new Map();

/** The readings of the app's terminals, which every pane and the shared composer take. */
const reads = terminalReads({ agents, panes, terminals, settings, layoutOptions, theme, window, local: listedHere });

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
    isLocal: (terminal) => shownTerminalOf({ terminal, terminals: reads.rows(), local: localHere })?.local,
    promptReader: reads.promptReader,
    sendMode: () => sendMode(layoutOptions()),
    after: (milliseconds, action) => later.after(milliseconds, action),
    now: () => Date.now(),
  });
  return shared;
}

/**
 * What a copy's look at the agents for the messages queued behind a turn reaches: the shared composer and the shared waits.
 *
 * @returns {LookDeps} The app's terminals, the composer, the waits and the notice of a look that failed.
 */
function queueDeps(): LookDeps {
  return {
    terminals: reads.observed,
    shared: sharedComposer(),
    later,
    report: (error) =>
      void notify({
        title: "The chat view could not look at the agents",
        body: error instanceof Error ? error.message : String(error),
        level: "error",
      }),
  };
}

/**
 * Binds Enter, the keys of the completion menu, the sub-agents' list, the request card and the history, and the key of the
 * send Enter does not do, on the first call; later calls bind nothing.
 *
 * @param {AsyncContext} cx - The view's context.
 * @param {boolean} macOS - Whether the window runs on macOS, which says which key does the other send.
 */
function bindKeysOnce(cx: AsyncContext, macOS: boolean): void {
  if (!menuKeysBound) {
    menuKeysBound = true;
    // Of two bindings of one key that are both live, the later one wins.
    cx.bind_keys([
      SEND_BINDING,
      ...MENU_BINDINGS,
      ...LIST_BINDINGS,
      ...LIST_PANE_BINDINGS,
      ...REQUEST_BINDINGS,
      ...HISTORY_BINDINGS,
    ]);
  }
  if (!sendKeyBound) {
    sendKeyBound = true;
    cx.bind_keys([sendOtherBinding(macOS)]);
  }
}

/**
 * The field for the person's own words on a question that takes them: one line that grows to three; Enter without Shift
 * gives the words as the answer.
 *
 * @param {(text: string) => void} submitted - What takes the words.
 * @returns {TextareaState} The field, empty.
 */
function makeOwnField(submitted: (text: string) => void): TextareaState {
  const field = TextareaState.new({ placeholder: OWN_PLACEHOLDER });
  field.set_auto_grow(1, 3);
  field.on("submit", (event) => {
    if (!event.shift) submitted(field.value());
  });
  return field;
}

/**
 * Has the small views of the blocks match the draw just made, from a task right after it: Herdr refuses to make a view, or to
 * have one drawn again, while drawing. The chat is drawn again only to mount new ones.
 *
 * @param {BlockSlots<BlockEntity, Element, BlockScrolls>} blocks - The slots the draw asked for its blocks.
 * @param {AsyncContext} cx - The chat's context.
 * @param {(message: string) => void} report - Where the line about a view that could not be made is written.
 */
function settleBlocksAfterDraw(
  blocks: BlockSlots<BlockEntity, Element, BlockScrolls>,
  cx: AsyncContext,
  report: (message: string) => void,
): void {
  if (!blocks.due()) return;
  cx.timer.after(0, () => {
    try {
      const made = blocks.settle({
        make: (draw) => makeBlock(cx, draw),
        refresh: ({ entity }) => cx.notify(entity),
      });
      if (made) cx.notify();
    } catch (error) {
      report(`A block's view could not be made or drawn again: ${String(error)}`);
      cx.notify();
    }
  });
}

/**
 * The chat pane's view: the root program, whose handles it makes and releases. The hidden copy of the layout only looks at
 * the agents' queues: it draws nothing, holds no pane and never takes the keyboard.
 */
export default class ChatView extends View {
  /** The hidden copy's own look at the agents for the messages queued behind a turn; undefined for a chat pane, whose program looks. */
  private queueLook: LookTask | undefined;
  /** Ends the session and releases the scroll areas; undefined for the hidden copy, which has neither. */
  private leaveConversation: (() => void) | undefined;
  private keyboard: KeyboardHandles | undefined;
  /** The small views of the words that move with the clock; undefined for the hidden copy, which draws none. */
  private clocks: ClockSlots<ClockEntity> | undefined;
  /** The small views of the conversation's blocks; undefined for the hidden copy, which draws none. */
  private blocks: BlockSlots<BlockEntity, Element, BlockScrolls> | undefined;
  private mounted: ProgramCopy | undefined;
  /**
   * Settles the keyboard of a field the draw just made was the first to attach, and sends the ask for the keyboard that
   * draw is to give, if it is, and has the small views of the blocks match that draw; undefined for the hidden copy.
   */
  private afterDraw: (() => void) | undefined;
  /** Drops what this copy claims of the panes; undefined for the hidden copy, which claims none. */
  private leavePanes: (() => void) | undefined;

  override init(_props: unknown, cx: AsyncContext): void {
    const given: Record<string, unknown> = props() ?? {};
    if (isHostCopy(given)) {
      this.queueLook = startLooking(queueDeps(), (milliseconds, tick) => cx.timer.every(milliseconds, () => tick()));
      return;
    }
    const clock = { now: () => Date.now(), sleep: (milliseconds: number) => cx.sleep(milliseconds) };
    const runners = createHelperRunners({ exec, hc, appHome, readTextFile }, helperHere);
    const worksIn = folderTeller({
      shared: sharedValue,
      setShared,
      terminals: reads.rows,
      report: (message) => log.write("chat-view", message),
    });
    const link = linkSession({ hc, adapterFor: adapterChooser(runners, clock, exec), exec, clock, worksIn });
    const images = linkImages({ runners, exec, writeTextFile, appHome, token: uniqueName, sleep: clock.sleep });
    const field = makeComposerField(fieldPlaceholder({ queueable: false, mode: "steer" }, "", ""), FIELD_MAX_ROWS);
    const macOS = window()?.platform === "macos";
    const focusWatch = new FocusWatch();
    const paneToken = uniqueName();
    const readShared = withoutGoneClaims({ shared: sharedValue, now: clock.now }, paneToken, claimReads);
    const paneHost = { focused, panes, spaces, window, shared: readShared };
    const store = sharedComposer();
    const fieldNow = fieldReading(field, store.composer, clock.now);
    const own = ownContext(cx);
    const askDraw = (): void => own.notify();
    const frame = new DrawnFrame();
    const asks = new KeyboardWatch();
    bindKeysOnce(cx, macOS);
    const keyboard: KeyboardHandles = {
      field,
      menu: cx.focus_handle(),
      pane: cx.focus_handle(),
      request: cx.focus_handle(),
      ownField: makeOwnField((text) =>
        frame.send({ type: "request", msg: { type: "words", text, turns: between.turns() } }),
      ),
    };
    const { statusLists } = reads;
    const parts = { frame, asks, session: link.session, keyboard, composer: store.composer };
    const between = betweenDraws({ ...parts, field, fieldNow, statusLists });
    const clocks = new ClockSlots<ClockEntity>();
    const blocks = new BlockSlots<BlockEntity, Element, BlockScrolls>();
    const pressed = { ...parts, between, clock };
    const handles: ChatHandles = {
      ...pressed,
      clocks,
      blocks,
      focusWatch,
      rows: new DrawnRows({ session: link.session, layoutOptions, pinnedFor: pinnedBy(given) }),
      sizes: new MeasuredSizes(),
      areas: new ScrollAreas(),
      presses: chatPresses(pressed),
    };
    const { rows, areas } = handles;
    const program = conversationProgram(
      {
        ...drawReadings({
          field,
          composer: store.composer,
          rows: reads.rows,
          local: () => localHere,
          recheckDue: () => link.session.recheckDue(),
        }),
        app: reads.appSeen,
        local: listedHere,
        macOS,
        fieldNow,
        agentNow: () => {
          const held = field.holds();
          const follows = held !== undefined || terminalNamedBy(given) !== undefined;
          return { held, lists: follows ? reads.statusLists() : NO_LISTS, at: clock.now() };
        },
        subAgentDrawn: (state, callId) => rows.subAgentDrawn(state, callId),
        framePictures: (state, shown, open) => rows.framePictures(state, shown, open),
        scroll: { look: () => areas.look({ ...parts, between }) },
        pane: paneReading(
          { ...paneHost, now: clock.now },
          paneToken,
          focusWatch,
          // A pane opened for one sub-agent is named by no pair: the toggle's are the panes it opened over a terminal.
          pinnedBy(given) === undefined ? terminalNamedBy(given) : undefined,
        ),
        onScreen: onScreenReading(paneHost, paneToken),
        lookAtQueue: queueLook(queueDeps()),
        now: clock.now,
        glance: () => {
          const focus = focused();
          return [frame.draws, focus?.pane, focus?.terminal, field.caret(), ...areas.stands(frame)];
        },
        clocksDue: () => clocks.due(),
        focusCommands: focusSource(nextCommand, clock.now),
        images: images.source,
        session: sessionSource(link, () => {
          // A sub-agent is followed from the change that makes its watch, which a draw must not start.
          link.session.openSubAgent(frame.subAgent.shown);
        }),
        composer: composerSource(store, between, field),
        field: composerFieldSource(field, {
          terminal: between.terminal,
          edited: (text) => {
            const terminal = field.holds();
            if (terminal !== undefined) store.composer.edit(terminal, text);
          },
          menu: between.menuSeen,
        }),
      },
      { view: conversationView, handles },
    );
    const log = new LogWriter({ appHome, readTextFile: (path) => readTextFile(path), writeTextFile }, "agents.log");
    const paneDeps: PaneDeps = {
      shared: readShared,
      setShared,
      report: (message) => log.write("chat-view", message),
    };
    this.leavePanes = () => dropClaims(paneDeps, paneToken);
    // The session stops its follows before the areas its conversation is drawn in go.
    this.leaveConversation = () => {
      link.session.hide();
      areas.release();
    };
    const keyboardDeps: KeyboardDeps = {
      focusHolder: between.focusHolder,
      viewHadKeyboard: () => (frame.holds("pane") ? keyboard.pane.is_focused() : frame.takePaneHeld()),
      hostFocus: focused,
      watch: asks,
      report: (message) => log.write("chat-view", message),
    };
    // From a task right after the draw, since a render sends the program nothing; the program has the keyboard given by a
    // command, which runs with the ones asked before it.
    this.afterDraw = () => {
      // Before the ask, which may be for something else than the field.
      const settle = between.fieldUnsettled();
      if (settle !== undefined) {
        cx.timer.after(0, () => settleField(settle, keyboardDeps, frame.model.ownPane.own));
      }
      settleBlocksAfterDraw(blocks, cx, (message) => log.write("chat-view", message));
      const seq = between.askDrawn();
      if (seq !== undefined) cx.timer.after(0, () => frame.send({ type: "keyboard", msg: { type: "drawn", seq } }));
    };
    this.keyboard = keyboard;
    this.clocks = clocks;
    this.blocks = blocks;
    this.mounted = startProgram(
      program,
      {
        adapters: {
          ...conversationAdapters(link),
          ...appAdapters({
            sleep: clock.sleep,
            knownAgents,
            hc,
            keepLocal: (local) => {
              localHere = local;
            },
            askDraw,
            run,
          }),
          ...images.adapters,
          ...composerAdapters(store.composer, (message) => log.write("chat-view", message)),
          ...fieldAdapters(field, store.composer, between),
          ...menuAdapters({
            lists: { commands: () => link.session.commands(), files: () => link.session.files() },
            field,
            store: store.composer,
            seen: between.menuSeen,
            now: clock.now,
            report: (message) => log.write("chat-view", message),
          }),
          ...historyAdapters({
            field,
            store: store.composer,
            seen: between.menuSeen,
            report: (message) => log.write("chat-view", message),
          }),
          ...listAdapters({
            choose: between.choose,
            report: (message) => log.write("chat-view", message),
          }),
          ...subAgentAdapters({
            session: link.session,
            run,
            terminal: terminalNamedBy(given),
            report: (message) => log.write("chat-view", message),
          }),
          ...keyboardAdapters(keyboardDeps),
          ...paneAdapters(paneDeps),
          ...clocksAdapters({
            clocks,
            make: (read) => makeClockText(cx, read),
            report: (message) => log.write("chat-view", message),
          }),
          ...scrollAdapters({
            session: link.session,
            askDraw,
            sleep: clock.sleep,
            report: (message) => log.write("chat-view", message),
          }),
          ...requestAdapters({
            desk: new RequestDesk({ hc, adapterFor: reads.requestAdapter, sleep: clock.sleep }),
            terminal: between.terminal,
            ownField: keyboard.ownField,
            now: clock.now,
            report: (message) => log.write("chat-view", message),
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
    const drawn = this.mounted.render();
    // After the loop's draw, so the task comes after the one that runs the draw's commands: a field is filled before it
    // takes the keyboard.
    this.afterDraw?.();
    return drawn;
  }

  /**
   * The loop stops first, with the sources of the session's and the composer's changes, so a late change reaches no
   * listener of a copy being released, no claim is written after this copy's are dropped and no small view is made after
   * they are released. The hidden copy's look at the queues and the small views' timers stop next, once the program is closed and before
   * the session and the scroll areas go, so a release that throws leaves no timer running. The keyboard's handles are released last.
   */
  override close(): void {
    this.mounted?.close();
    this.leavePanes?.();
    this.queueLook?.cancel();
    this.clocks?.clear();
    this.blocks?.clear();
    this.leaveConversation?.();
    if (this.keyboard !== undefined) for (const handle of Object.values(this.keyboard)) handle.release();
  }
}
