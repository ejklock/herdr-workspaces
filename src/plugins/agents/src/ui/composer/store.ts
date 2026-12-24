// The state of the chat's input card: the draft and the attached files each terminal keeps, which button the card shows,
// and what pressing it runs through `hc`. It imports nothing from Herdr or gpui, so everything outside the process
// (`hc`, the files, the clock) is a fake in its tests and the view only draws what `card()` says.
import { landedPath } from "#helper/runner.ts";
import { addAttachment, messageOf, removeAttachment, type Attachment } from "./attachments.ts";
import type { PromptReading, ReadPrompt } from "@herdr-ade/agent-port";
import type { SendMode } from "#kernel/options.ts";
import { PendingMessages, type PendingMessage, type Shown } from "#chat-view/pending.ts";
import { MessageQueue, type QueuedMessage } from "./queue.ts";
import type { Status } from "#chat-view/state.ts";

/** What `hc` answered: its exit code and what it printed. */
export type HcAnswer = { code: number; stdout: string; stderr: string };

/** How long the note on a file that was left out stays on the card, in milliseconds. */
const NOTICE_MS = 5000;

/**
 * What this computer's clipboard holds that a message can carry: a picture written to a file, or the files that were
 * copied (with how many of them the clipboard named without a path that could be found), or why there is nothing to attach.
 */
export type ClipboardContent =
  | { kind: "image"; path: string }
  | { kind: "files"; paths: readonly string[]; unlocated?: number }
  | { kind: "empty" }
  | { kind: "failed"; reason: string };

/** This computer's clipboard, read for a paste into a chat whose agent's files are on another machine. */
export type PasteSource = {
  /** Reads the clipboard; a picture on it is written to a file of its own. Never rejects. */
  read(): Promise<ClipboardContent>;
  /** Removes a file that `read` wrote; one that is already gone is not an error. Never rejects. */
  discard(path: string): Promise<void>;
};

/** What the composer reaches outside the process through. */
export type ComposerDeps = {
  /** Runs `hc` with the arguments; may reject when it cannot run. */
  hc(args: string[]): Promise<HcAnswer>;
  /** Opens the system's file picker; the chosen files' absolute paths, or null when the person cancels. May reject when the picker cannot open. */
  pickFiles(): Promise<string[] | null>;
  /** Reads a file's size in bytes; undefined when it cannot be read. */
  sizeOf(path: string): Promise<number | undefined>;
  /** Whether the terminal's files are on this computer, so a file needs no copy; undefined when that is not known. */
  isLocal(terminal: string): boolean | undefined;
  /** This computer's clipboard, which a paste with no text reads for a terminal on another machine; undefined when it cannot be read, so the paste goes to the terminal as Ctrl+V. */
  clipboard?: PasteSource;
  /** What the person chose Enter to do while the agent works; read at each press and each draw. */
  sendMode(): SendMode;
  /** Runs the action once the milliseconds have passed. */
  after(milliseconds: number, action: () => void): void;
  /** The local time, in milliseconds since the epoch. */
  now(): number;
  /** Called when what `card()` says changed because of something that finished or started on its own. */
  changed(): void;
  /** How to read the prompt of the program in the terminal; undefined when the program has no prompt reading. */
  promptReader(terminal: string): ReadPrompt | undefined;
};

/**
 * The notice for text the terminal's prompt holds: what to say, and the name of the action that sends the message anyway;
 * the action is undefined when the draft is one that a message put after it would change, so there is no way to send over it.
 */
export type HeldNotice = { message: string; action: string | undefined };

/** What in the prompt held the message at the last press, as its adapter read it: a draft, or a sub-agent that would get it. */
type Holding = Extract<PromptReading, { kind: "draft" | "sub-agent" }>;

/** A reading of the prompt that could be told. */
type Told = Exclude<PromptReading, { kind: "unknown" }>;

/** The card's round button: Send, or Stop while the agent works and nothing is typed. */
export type Button = "send" | "stop";

/** What the card draws for one terminal. */
export type Card = {
  /** Send, or Stop while the agent works and nothing is typed. */
  button: Button;
  /** Whether pressing the button does anything. */
  enabled: boolean;
  /** Whether the button is Stop and a stop that succeeded waits for the agent's status to leave working; the card draws it disabled meanwhile. */
  stopping: boolean;
  /** Whether a stop that succeeded waits for the agent's status to leave working, whatever the button shows: Esc is refused meanwhile. */
  stopWaits: boolean;
  /** The agent's state in words, for the status line. */
  state: string;
  /** What to tell the person to do about the state, or why Send is off while shell mode is on with files attached; undefined when there is nothing to say. */
  hint: string | undefined;
  /** Whether the message goes out as a shell command. */
  shell: boolean;
  /** Why the last press failed; undefined when it did not, and until the person edits the draft. */
  error: string | undefined;
  /** The files that go with the next message, in the order they were added. */
  chips: readonly Attachment[];
  /** Why a file was left out, for a few seconds after; undefined when there is nothing to say. */
  notice: string | undefined;
  /** What to tell the person when the last press found unsent text in the terminal's prompt; undefined until then and once it no longer holds. */
  held: HeldNotice | undefined;
  /** What Enter does while the agent works, as the person chose it; the other key does the other. */
  mode: SendMode;
  /** Whether a message can wait for the turn to end: the agent works and shell mode, whose commands are never queued, is off. */
  queueable: boolean;
  /** The messages waiting for the turn to end, oldest first. */
  queued: readonly QueuedRow[];
};

/**
 * Where a queued message stands: it waits for its turn to end, it is next after the send in flight, its send is in flight, or its send has gone unanswered for
 * so long that it is not known whether it landed. A message in the last state is never sent again by itself.
 */
export type QueuedState = "waiting" | "next" | "sending" | "unknown";

/**
 * A queued message as the card lists it: the text, the names of its files, where it stands and whether its `hc send` was
 * issued, which is when the message may start to land.
 */
export type QueuedRow = { id: number; text: string; files: readonly string[]; state: QueuedState; issued: boolean };

const QUEUED_NOTE = "Queued · sends when the turn ends";
const NEXT_NOTE = "Queued · sends next";
const SENDING_NOTE = "Sending…";
const UNKNOWN_NOTE = "May have been sent · check the terminal";

/** What a queued row says and which of its buttons work: a button that would do nothing is disabled. */
export type QueuedActions = { note: string; edit: boolean; remove: boolean; sendNow: boolean };

/**
 * The note and the buttons of a queued row. A row that waits has all three buttons, and one that is next after the send
 * in flight has no Send now, as it goes by itself. One whose send is being made ready
 * can only be removed, which stops it; once `hc send` was issued it has none, as the message may be about to land, and
 * one whose send went unanswered for long can only be removed: the message may be in the terminal already.
 *
 * @param {QueuedRow} row - The row as the card lists it.
 * @returns {QueuedActions} The note to draw and which buttons work.
 */
export function queuedActions(row: QueuedRow): QueuedActions {
  if (row.state === "sending") return { note: SENDING_NOTE, edit: false, remove: !row.issued, sendNow: false };
  if (row.state === "unknown") return { note: UNKNOWN_NOTE, edit: false, remove: true, sendNow: false };
  if (row.state === "next") return { note: NEXT_NOTE, edit: true, remove: true, sendNow: false };
  return { note: QUEUED_NOTE, edit: true, remove: true, sendNow: true };
}

const IDLE_PLACEHOLDER = "Ask anything. @ files, / commands";
const OTHER_MODE: Record<SendMode, SendMode> = { steer: "queue", queue: "steer" };

/**
 * What the empty field says: how to message the agent and which key does what while it works, or the usual line when
 * no message can be queued.
 *
 * @param {Pick<Card, "queueable" | "mode">} card - Whether a message can be queued, and what Enter does.
 * @param {string} agent - The agent's name.
 * @param {string} modifier - How the key held with Enter is written, such as `⌘` or `Ctrl+`.
 * @returns {string} The placeholder.
 */
export function fieldPlaceholder(card: Pick<Card, "queueable" | "mode">, agent: string, modifier: string): string {
  if (!card.queueable) return IDLE_PLACEHOLDER;
  return `Message ${agent} — Enter to ${card.mode}, ${modifier}Enter to ${OTHER_MODE[card.mode]}`;
}

/**
 * How the key held with Enter is written in the field's placeholder.
 *
 * @param {boolean} macOS - Whether the window runs on macOS.
 * @returns {string} `⌘` on macOS, `Ctrl+` elsewhere.
 */
export const enterModifier = (macOS: boolean): string => (macOS ? "⌘" : "Ctrl+");

const STATE_WORDS: Record<Status, string> = {
  working: "Working",
  blocked: "Waiting for you",
  done: "Done",
  idle: "Idle",
};
const BLOCKED_HINT = "Answer in the terminal.";
const SHELL_FILES_HINT = "Shell mode sends a command; delete the ! to send files";
const LOCATION_UNKNOWN = "it is not known whether the terminal runs on this computer";

/**
 * What one terminal's card keeps while the window lives. `noticeId` tells a notice from an earlier one of the same
 * words. `held` is what in the terminal's prompt held the message at the last press; undefined once the draft was
 * edited, shell mode was switched or a press found the prompt free. `typedBox` is the last box a send found to hold a
 * person's draft, so the looks at a queued message do not try it again. `heldFor` is the id of the queued message whose
 * send found the draft there, undefined when it was the card's own draft. `turnRunning` is true from the moment the agent
 * was seen working (or a message was queued behind its turn) until the turn ends. `heldBack` is true from the moment a
 * queued message's send found text in the prompt until one goes out or fails, and `triedAt` is when a queued message
 * was last sent, to space the retries. `pasteBase` is undefined when no paste with no text waits, and is set once one
 * was forwarded to the terminal; its `base` is the text the terminal's prompt held before that paste, and is undefined
 * when the prompt could not be read then or held a draft that more text cannot follow. It is kept until a message went
 * out, the draft was emptied, or a look at the prompt that could be read found it holding something other than that
 * text and the agent's image tokens: while it is kept with a `base` and the prompt reads that way, what the agent put
 * in its prompt for the paste (an image's token) goes before the draft. Without a `base` it only lets a shell command
 * check the prompt for a waiting token.
 */
type Entry = {
  draft: string;
  shell: boolean;
  error: string | undefined;
  chips: readonly Attachment[];
  notice: string | undefined;
  noticeId: number;
  held: Holding | undefined;
  typedBox: string | undefined;
  heldFor: number | undefined;
  turnRunning: boolean;
  heldBack: boolean;
  triedAt: number;
  pasteBase: { base: string | undefined } | undefined;
  /** The queued messages that go out as soon as the send in flight landed, in the order pressed. */
  following: readonly Following[];
};

/** A message pressed while a send was in flight, by its id in the queue, with the status and the conversation at its press. */
type Following = { id: number; status: Status | undefined; shown: Shown | undefined };

/** What the card reads for a terminal nothing was typed, attached or switched for; it is only read, never changed. */
const UNTOUCHED: Readonly<Entry> = {
  draft: "",
  shell: false,
  error: undefined,
  chips: [],
  notice: undefined,
  noticeId: 0,
  held: undefined,
  typedBox: undefined,
  heldFor: undefined,
  turnRunning: false,
  heldBack: false,
  triedAt: 0,
  pasteBase: undefined,
  following: [],
};

/** How a press treats text a person left in the terminal's prompt: look for it first, or send over it. */
type PromptPolicy = "check" | "send-over";

const HELD_ACTION = "Send anyway";
/** How long after a look at the prompt of a terminal with a queued message held back the next look is taken, in milliseconds. */
const RETRY_MS = 1000;
/** How long the send of a queued message may go unanswered before the card says it is not known whether it landed, in milliseconds. */
const UNKNOWN_AFTER_MS = 15_000;
/** The most characters of the terminal's draft the notice quotes, the cut mark included. */
const HELD_QUOTE_MAX = 60;
/**
 * The keys that release the hold `hc send` keeps on a person's unsent draft: Claude Code's end of line, then delete to
 * the start of the line, which tells Herdr the draft was cleared. `PASTE_BACK` puts the deleted text where it was.
 */
const CUT_LINE = ["ctrl+e", "ctrl+u"];
/**
 * How long the composer waits for the prompt to be drawn again after a key: it reads the screen up to this many times,
 * this many milliseconds apart. The harness logs how long Claude Code takes to draw the box after a key (one read
 * showed it every time, about 0.1 s after `hc keys` returned), and this bound is a multiple of that.
 */
export const PROMPT_POLL_READS = 10;
export const PROMPT_POLL_MS = 100;
const PASTE_BACK = ["ctrl+y"];
/** The key that hides text the agent drew in its empty prompt, the one that takes it back, and how many reads the first is given. */
const TYPE_SPACE = ["space"];
const UNDO_SPACE = ["backspace"];
const HINT_POLL_READS = 5;
/** The key that makes the agent paste what the clipboard holds, an image included. */
const PASTE_CLIPBOARD = ["ctrl+v"];
/** What the agent puts in its prompt for the images it attached: one or more numbered tokens, each with the white space after it. */
const IMAGE_TOKENS = /^\s*(?:\[Image #\d+\]\s*)+$/;
const IMAGE_TOKEN = /\[Image #\d+\]/;
const IMAGE_BEFORE_SHELL =
  "The terminal's prompt holds an image, and a shell command typed after it would not run as one. Remove the image there, or delete the ! to send a message.";

/**
 * Whether the prompt's text is what it held before a paste followed by the agent's image tokens. A prompt that holds
 * only tokens counts too: the agent's suggestion, which the first token replaced, is not told from typed text, and a
 * prompt with nothing but tokens holds nothing a person typed.
 */
function holdsOnlyImageTokensAfter(base: string, text: string): boolean {
  return (text.startsWith(base) && IMAGE_TOKENS.test(text.slice(base.length))) || IMAGE_TOKENS.test(text);
}
const PASTE_AGAIN = "A message is being sent; paste again once it went out";
const CANNOT_APPEND =
  "The terminal's prompt now holds text that a message added to it would change. Send or clear it there.";
const ON_SUB_AGENT =
  "The terminal is now open on a sub-agent, which would get the message. Go back to main in the terminal and send again.";
const NOT_RESTORED =
  "The terminal's prompt did not come back as it was after the keys were sent, and the message was not sent. Check what it holds in the terminal.";
const NOT_MOVED =
  "The terminal's prompt did not change after its line was cut, so the message was not sent. If a line is missing there, Ctrl+Y in the terminal puts it back.";
const PROMPT_UNREAD =
  "The terminal's prompt could not be read after its line was cut, so the message was not sent. If a line is missing there, Ctrl+Y in the terminal puts it back.";

/** What the card says while the terminal is open on a sub-agent; there is no sending anyway, as the message would not reach the agent of this conversation. */
function subAgentNotice(name: string, queued: boolean): HeldNotice {
  const lead = `${queued ? "A queued message waits: the" : "The"} terminal is open on the sub-agent “${name}”, which would get the message.`;
  return {
    message: `${lead} Go back to main in the terminal and ${queued ? "it goes out" : "send again"}.`,
    action: undefined,
  };
}

/**
 * What the card says of what the terminal's prompt holds; a draft is quoted on one line, cut when long. A draft
 * that a message put after it would change has no action to send anyway. When the message that waits is a queued one the
 * card says so, and that it goes out by itself once the prompt is free.
 */
function heldNotice(held: Holding | undefined, queued: boolean): HeldNotice | undefined {
  if (held === undefined) return undefined;
  if (held.kind === "sub-agent") return subAgentNotice(held.name, queued);
  const line = held.text.replace(/\s+/g, " ").trim();
  const quoted = line.length > HELD_QUOTE_MAX ? `${line.slice(0, HELD_QUOTE_MAX - 1).trimEnd()}…` : line;
  const lead = `${queued ? "A queued message waits: the" : "The"} terminal's prompt has unsent text: “${quoted}”. Send or clear it there`;
  const message = queued ? `${lead} and it goes out` : lead;
  return held.appendable
    ? { message: `${message}, or`, action: HELD_ACTION }
    : { message: `${message}.`, action: undefined };
}

/** Where the files of one send can be read by the agent, or why they cannot. */
type Landed = { paths: string[] } | { failure: string };

/** What goes out in one send: the text and the files that go with it. */
type Outgoing = { text: string; files: readonly Attachment[] };

/** What a send took out of the card at its press, which goes back when the message did not go out. */
type Taken = Pick<Entry, "draft" | "chips" | "pasteBase">;

/** The card's own send, from its press: what it took, how it treats the prompt, and the message shown as pending. */
type CardSend = {
  taken: Taken;
  /** What goes before a shell command; undefined when the message is not one. */
  shellPrefix: string | undefined;
  shown: Shown | undefined;
  policy: PromptPolicy;
  /** The pending message; undefined for a shell command, with no conversation shown, or once it was withdrawn. */
  pending: number | undefined;
};

/**
 * A send of one terminal that has not answered: the queued message it carries (undefined for the card's own draft) and
 * the time `hc send` was issued, which stays undefined while the prompt is read or the keys of a handshake are sent.
 */
type Flight = { sends: boolean; queued: QueuedMessage | undefined; issuedAt: number | undefined };

/** Thrown inside a send of a queued message that was removed or edited before `hc send` was issued; nothing was sent. */
class Withdrawn extends Error {}

/** Why something that threw failed, in one line. */
const thrownReason = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** How a send ended: it went out, the terminal's prompt held text so nothing was sent, its message was removed or edited first, or a step failed. */
type Outcome = { kind: "sent" } | { kind: "held" } | { kind: "withdrawn" } | { kind: "failed"; reason: string };

const SENT: Outcome = { kind: "sent" };
const HELD: Outcome = { kind: "held" };
/** What a send of a queued message that was removed or edited before `hc send` ends as; nothing was sent. */
const WITHDRAWN: Outcome = { kind: "withdrawn" };
const EDIT_REFUSED = "Send or clear the draft before editing a queued message";
const NOTHING_TO_ATTACH = "Nothing to attach: the clipboard holds no image or file";

const hasText = (draft: string): boolean => draft.trim() !== "";

/**
 * What starts a draft that is a shell command, as Claude Code's own prompt takes it: the chat's convention, whatever the
 * agent puts before a command (`shellPrefix`), which replaces it when the command goes out.
 */
export const SHELL_MARK = "!";

/** The command a shell-mode draft holds, the mark taken off; the draft itself otherwise. */
const commandOf = (entry: { draft: string; shell: boolean }): string =>
  entry.shell ? entry.draft.slice(SHELL_MARK.length) : entry.draft;

/** Whether the card shows Stop: the agent works and there is nothing to send. */
function showsStop(status: Status | undefined, filled: boolean): boolean {
  return status === "working" && !filled;
}

/** Whether pressing the button does anything, leaving a send already in flight aside: Stop always, Send when there is something to send, the agent is not blocked and the message is not a shell command with files. */
function pressWorks(stop: boolean, status: Status | undefined, filled: boolean, shellFiles: boolean): boolean {
  return stop || (status !== "blocked" && !shellFiles && filled);
}

/** What to tell the person: to answer in the terminal while the agent is blocked, else why files cannot go in shell mode. */
function hintOf(status: Status | undefined, shellFiles: boolean): string | undefined {
  if (status === "blocked") return BLOCKED_HINT;
  return shellFiles ? SHELL_FILES_HINT : undefined;
}

/** Why `hc` failed, in one line: the first line it printed on its error output, else its exit code. */
function reasonOf(answer: HcAnswer): string {
  return answer.stderr.trim().split("\n")[0] || `hc exited with code ${answer.code}`;
}

/** How many times in a row a pane throws, asked to redraw, before it is taken for one that is gone. */
const THROWS_OF_A_DEAD_VIEW = 3;

/** A chat pane as the shared composer sees it: the terminal its card acts for, what its chat shows, and how to ask it to redraw. */
export type ComposerView = { terminal(): string | undefined; shown(): Shown | undefined; changed(): void };

/**
 * The one composer every chat pane shares, so what a terminal keeps (its draft, files, shell mode, queue) outlives the
 * pane that showed it: a pane closes when the person switches the pane back to the terminal, and opens again later.
 * The panes that are open tell it who they are, so it asks each to redraw when something changed, and each open pane's
 * own timer, or that of the hidden host copy the layout holds, gives it the agents' statuses (see `watch`), so a queued
 * message goes out when its turn has ended, with every chat pane closed too.
 */
export class SharedComposer {
  /** The composer itself, whose card, draft and queue every pane reads and changes. */
  readonly composer: Composer;
  /** The open panes, each with how many times in a row it threw when it was asked to redraw. */
  private readonly views = new Map<ComposerView, number>();

  /** @param {Omit<ComposerDeps, "changed">} deps - What the composer reaches outside the process through; none of it may belong to one pane. */
  constructor(deps: Omit<ComposerDeps, "changed">) {
    this.composer = new Composer({ ...deps, changed: () => this.changed() });
  }

  /**
   * Registers an open pane, which is asked to redraw whenever the composer's card changed.
   *
   * @param {ComposerView} view - The pane.
   * @returns {() => void} Unregisters the pane, for when it closes.
   */
  open(view: ComposerView): () => void {
    this.views.set(view, 0);
    return () => void this.views.delete(view);
  }

  /**
   * Looks at the agents' statuses (see `Composer.observe`), with what an open pane for each terminal shows, when one is
   * open (the one that learned its session last), so a message sent from here is kept as pending in that pane; with a
   * pane open for another terminal only, the message goes out without. An open pane's timer calls it (see
   * `startLooking`).
   *
   * @param {Iterable<readonly [string, Status | undefined]>} observed - Each terminal's address and its agent's status now.
   * @returns {Promise<void>} Settles when every look has ended; never rejects.
   */
  async watch(observed: Iterable<readonly [string, Status | undefined]>): Promise<void> {
    const looks: Promise<void>[] = [];
    for (const [terminal, status] of observed)
      looks.push(this.composer.observe(terminal, status, this.shownFor(terminal)));
    await Promise.all(looks);
  }

  /**
   * What a send with no press of its own is kept against: a pane that stayed on a left session shows the older reading,
   * so the panes of the terminal are asked which learned its session last.
   *
   * @param {string} terminal - The terminal's address.
   * @returns {Shown | undefined} What that pane shows, the first opened of those that learned theirs at the same time;
   *   undefined when no pane open for the terminal shows a conversation.
   */
  private shownFor(terminal: string): Shown | undefined {
    let latest: Shown | undefined;
    for (const view of this.views.keys()) {
      const shown = view.terminal() === terminal ? view.shown() : undefined;
      if (shown !== undefined && (latest === undefined || (shown.askedAt ?? 0) > (latest.askedAt ?? 0))) latest = shown;
    }
    return latest;
  }

  /**
   * Asks each open pane to redraw. One that throws each time is forgotten: a mods reload may end a copy of the chat with no closing
   * and make the next one in the same load, and the first one's field, released by then, throws at every read. Its throw
   * would otherwise end the send that reported the change.
   */
  private changed(): void {
    // oxlint-disable-next-line unicorn/no-useless-spread -- a view that changes may subscribe or unsubscribe, so the loop walks a snapshot
    for (const [view, threw] of [...this.views]) {
      try {
        view.changed();
        if (threw > 0 && this.views.has(view)) this.views.set(view, 0);
      } catch {
        if (threw + 1 >= THROWS_OF_A_DEAD_VIEW) this.views.delete(view);
        else if (this.views.has(view)) this.views.set(view, threw + 1);
      }
    }
  }
}

/**
 * The input cards of every terminal: the draft, the attached files and shell mode each keeps, and what a press runs.
 *
 * A terminal has one press in flight at most: a message pressed during a send waits in the queue for it, and any other
 * press meanwhile is refused, so a message is never sent twice.
 */
export class Composer {
  private readonly deps: ComposerDeps;
  private readonly entries = new Map<string, Entry>();
  private readonly inFlight = new Map<string, Flight>();
  /** The terminals whose clipboard is being read for a paste made during a send. */
  private readonly attaching = new Set<string>();
  /** The ids of the queued messages whose send may have landed, which no look sends again. */
  private readonly unconfirmed = new Set<number>();
  /** The terminals whose Stop button or Esc was answered with success and whose agent has not been seen to leave work since. */
  private readonly stopped = new Set<string>();
  private readonly awaiting = new PendingMessages();
  private readonly queue = new MessageQueue();
  /** The pictures read off the clipboard that a chip or a queued message still holds; each is removed once nothing holds it. */
  private readonly pasted = new Set<string>();

  /** @param {ComposerDeps} deps - `hc`, the files' sizes, where a terminal runs, a timer, the clock and the function that says the card changed. */
  constructor(deps: ComposerDeps) {
    this.deps = deps;
  }

  /**
   * @param {string} terminal - The terminal's address.
   * @returns {string} What was typed for the terminal and not sent; empty when nothing was.
   */
  draft(terminal: string): string {
    return this.entries.get(terminal)?.draft ?? "";
  }

  /**
   * Keeps what the person typed for the terminal, and drops the error of the last press, which no longer describes it.
   *
   * @param {string} terminal - The terminal's address.
   * @param {string} text - The whole draft as it stands.
   */
  edit(terminal: string, text: string): void {
    const entry = this.entry(terminal);
    entry.draft = text;
    entry.shell = text.startsWith(SHELL_MARK);
    entry.error = undefined;
    entry.held = undefined;
    entry.heldFor = undefined;
    if (!hasText(text)) entry.pasteBase = undefined;
  }

  /**
   * Adds files to the terminal's chips, in the order given. A file that is unreadable, over the size limit, already
   * attached or one too many is left out, and the reason shows on the card for a few seconds.
   *
   * @param {string} terminal - The terminal's address.
   * @param {readonly string[]} paths - The absolute paths of the files, on this computer.
   * @returns {Promise<void>} Settles when every file was read and added or left out; never rejects.
   */
  async attach(terminal: string, paths: readonly string[]): Promise<void> {
    const refusals: string[] = [];
    for (const path of paths) {
      const size = await this.deps.sizeOf(path);
      const entry = this.entry(terminal);
      const added = addAttachment(entry.chips, { path, size });
      entry.chips = added.chips;
      if (added.refusal !== undefined) refusals.push(added.refusal);
    }
    const entry = this.entry(terminal);
    entry.error = undefined;
    if (refusals.length > 0) this.showNotice(entry, refusals.join("; "));
    this.deps.changed();
  }

  /**
   * Opens the file picker and attaches what the person chooses. When the picker cannot open, the card says so for a few
   * seconds.
   *
   * @param {string} terminal - The terminal's address.
   * @returns {Promise<void>} Settles when the picker was closed and the files were added; never rejects.
   */
  async choose(terminal: string): Promise<void> {
    let paths: string[] | null;
    try {
      paths = await this.deps.pickFiles();
    } catch (error) {
      this.showNotice(this.entry(terminal), `Could not open the file picker: ${thrownReason(error)}`);
      this.deps.changed();
      return;
    }
    if (paths !== null) await this.attach(terminal, paths);
  }

  /**
   * Drops one chip, and the error of the last press, which no longer describes what would be sent.
   *
   * @param {string} terminal - The terminal's address.
   * @param {string} path - The path of the file whose chip is removed.
   */
  detach(terminal: string, path: string): void {
    const entry = this.entry(terminal);
    entry.chips = removeAttachment(entry.chips, path);
    entry.error = undefined;
    this.release([path]);
  }

  /** Removes each of the paths that is a picture read off the clipboard, now that no chip or queued message holds it. */
  private release(paths: readonly string[]): void {
    const clipboard = this.deps.clipboard;
    for (const path of paths) {
      if (!this.pasted.delete(path)) continue;
      clipboard?.discard(path).catch(() => undefined);
    }
  }

  /**
   * What the card draws.
   *
   * @param {string} terminal - The terminal's address.
   * @param {Status | undefined} status - The agent's status; undefined when it reports none.
   * @returns {Card} The button, whether it works, the status line's words, shell mode and the last error.
   */
  card(terminal: string, status: Status | undefined): Card {
    return this.cardOf(terminal, status, this.entries.get(terminal) ?? UNTOUCHED);
  }

  /**
   * The card as a press of the text finds it: what was typed after the press is the next message, so it neither fills the
   * card nor changes shell mode for this one ("!" pressed, then "ls" typed, is still a lone mark).
   */
  private cardAtPress(terminal: string, text: string, status: Status | undefined): Card {
    const entry = this.entries.get(terminal) ?? UNTOUCHED;
    return this.cardOf(terminal, status, { ...entry, draft: text, shell: text.startsWith(SHELL_MARK) });
  }

  private cardOf(terminal: string, status: Status | undefined, entry: Readonly<Entry>): Card {
    const filled = hasText(commandOf(entry)) || entry.chips.length > 0;
    const shellFiles = entry.shell && entry.chips.length > 0;
    const stop = showsStop(status, filled);
    const stopWaits = this.stopped.has(terminal);
    const stopping = stop && stopWaits;
    return {
      button: stop ? "stop" : "send",
      enabled:
        !stopping && pressWorks(stop, status, filled, shellFiles) && this.takesPress(terminal, stop, entry.shell),
      stopping,
      stopWaits,
      state: STATE_WORDS[status ?? "idle"],
      hint: hintOf(status, shellFiles),
      shell: entry.shell,
      error: entry.error,
      chips: entry.chips,
      notice: entry.notice,
      held: heldNotice(entry.held, entry.heldFor !== undefined),
      mode: this.deps.sendMode(),
      queueable: status === "working" && !entry.shell,
      queued: this.queue.list(terminal).map(({ id, text, files }) => ({
        id,
        text,
        files: files.map((file) => file.name),
        state: this.stateOf(terminal, id),
        issued: this.issuedFor(terminal, id),
      })),
    };
  }

  /**
   * Whether a press can be taken now: always with nothing in flight, and during a send for one more message, which waits
   * in the queue meanwhile. A Stop or a paste in flight takes none (the message would go without the pasted file), and
   * neither can wait: another Stop, and a shell command, which the queue does not hold.
   */
  private takesPress(terminal: string, stop: boolean, shell: boolean): boolean {
    if (this.attaching.has(terminal)) return false;
    const flight = this.inFlight.get(terminal);
    return flight === undefined || (flight.sends && !stop && !shell);
  }

  /**
   * Looks at the agent's status, which the view reports on every look at the terminal. When a turn that was seen working
   * has ended (the agent is idle or done) the oldest queued message is sent through the usual send: the terminal's
   * prompt is checked, the pending message is shown, and the next queued message waits for the turn that send starts.
   * A blocked agent and one that reports no status send nothing, and a send of the person's in flight waits for the next
   * look: the turn counts as ended only once a message could go. A message that was not delivered stays first in the
   * queue, and the card says why. One that was held back because the prompt held text is looked at again, at most once a
   * second, at the looks where the agent is idle or done, and goes out once the prompt reads free. A message queued
   * behind a turn counts that turn as running, so it goes out at the first look at an idle agent even when no look saw the
   * agent working. A terminal nothing was queued for is left untouched.
   *
   * @param {string} terminal - The terminal's address.
   * @param {Status | undefined} status - The agent's status now; undefined when it reports none.
   * @param {Shown | undefined} shown - What the chat shows now; with none the message is not kept as pending.
   * @returns {Promise<void>} Settles when the look has ended; never rejects.
   */
  async observe(terminal: string, status: Status | undefined, shown?: Shown): Promise<void> {
    if (status === "working") {
      this.entry(terminal).turnRunning = true;
      return;
    }
    this.stopped.delete(terminal);
    const entry = this.entries.get(terminal);
    if (entry === undefined || (status !== "idle" && status !== "done") || this.inFlight.has(terminal)) return;
    try {
      await this.lookAtIdle(terminal, entry, shown);
    } catch (error) {
      entry.error = thrownReason(error);
      this.deps.changed();
    }
  }

  /** What an idle or done agent's look does: sends the next queued message when its turn just ended, or looks again at a held-back one. */
  private async lookAtIdle(terminal: string, entry: Entry, shown: Shown | undefined): Promise<void> {
    if (entry.turnRunning) {
      entry.turnRunning = false;
      const next = this.nextToSend(terminal);
      if (next !== undefined) await this.dispatchQueued(terminal, next, shown, "check");
    } else if (entry.heldBack && this.deps.now() - entry.triedAt >= RETRY_MS) {
      await this.retryHeldBack(terminal, entry, shown);
    }
  }

  /**
   * Looks again at the prompt of a terminal whose first queued message was held back, at a look of the agent while it is
   * idle. The message stays in its row while the prompt still holds text, and goes out through the usual send once it
   * reads free. That send also tells a hint of the agent's own from a draft, by a key, so text goes to it only when two
   * looks in a row found the same: a person who is typing is left alone.
   */
  private async retryHeldBack(terminal: string, entry: Entry, shown: Shown | undefined): Promise<void> {
    entry.triedAt = this.deps.now();
    const first = this.queue.list(terminal)[0];
    if (first === undefined) {
      entry.heldBack = false;
      return;
    }
    const read = this.deps.promptReader(terminal);
    if (read !== undefined) {
      const holding = await this.holdingIn(terminal, read);
      const rested = holding?.kind === "draft" && holding.box === entry.held?.box && holding.box !== entry.typedBox;
      if (holding !== undefined && !rested) {
        entry.held = holding;
        entry.heldFor = first.id;
        this.deps.changed();
        return;
      }
    }
    if (this.inFlight.has(terminal)) return;
    const next = this.nextToSend(terminal);
    if (next !== undefined) await this.dispatchQueued(terminal, next, shown, "check");
  }

  /**
   * Whether the agents need to be looked at (see `observe`): a message waits in some terminal's queue, or a send is in
   * flight, which may put its queued message back, or a Stop succeeded and waits for the agent to be seen out of work.
   * With none of them, a look has nothing to do.
   *
   * @returns {boolean} True while a queued message may still have to go out or a Stop waits for the agent's status to change.
   */
  busy(): boolean {
    return this.queue.waiting() || this.inFlight.size > 0 || this.stopped.size > 0;
  }

  /**
   * Puts a queued message back in the card's draft, with its files, and takes it out of the queue. Refused, with a
   * short reason on the card, while the draft holds text or files: nothing moves then.
   *
   * @param {string} terminal - The terminal's address.
   * @param {number} id - The queued message's id.
   */
  editQueued(terminal: string, id: number): void {
    const entry = this.entry(terminal);
    if (hasText(entry.draft) || entry.chips.length > 0) {
      this.showNotice(entry, EDIT_REFUSED);
      this.deps.changed();
      return;
    }
    const message = this.takeQueued(terminal, entry, id);
    if (message === undefined) return;
    entry.draft = message.text;
    entry.chips = message.files;
    entry.error = undefined;
    this.deps.changed();
  }

  /**
   * Drops a queued message. The ones behind a message that may have been sent waited for it alone, so removing it lets
   * the next look at an idle agent send the oldest of them.
   *
   * @param {string} terminal - The terminal's address.
   * @param {number} id - The queued message's id.
   */
  removeQueued(terminal: string, id: number): void {
    const entry = this.entry(terminal);
    const heldTheRest = this.stateOf(terminal, id) === "unknown";
    const message = this.takeQueued(terminal, entry, id);
    if (message === undefined) return;
    if (heldTheRest) entry.turnRunning = true;
    this.release(message.files.map((file) => file.path));
    this.deps.changed();
  }

  /**
   * Sends a queued message at once, into the running turn, through the usual send. Does nothing while the agent waits
   * for the person or a send is in flight. A message that was not delivered stays in its place in the queue.
   *
   * @param {string} terminal - The terminal's address.
   * @param {number} id - The queued message's id.
   * @param {Status | undefined} status - The agent's status; undefined when it reports none.
   * @param {Shown | undefined} shown - What the chat shows at the press; with none the message is not kept as pending.
   * @returns {Promise<void>} Settles when the send has ended; never rejects.
   */
  async sendQueuedNow(terminal: string, id: number, status: Status | undefined, shown?: Shown): Promise<void> {
    await this.sendQueued(terminal, id, status, shown, "check");
  }

  /**
   * Presses the card's button: Stop interrupts the agent's turn, Send puts the draft and the attached files into the
   * terminal. A Stop that succeeded is not repeated: another Stop does nothing until the agent has been seen out of
   * work (see `observe`), and a Stop that failed can be pressed again. The press carries the text the field held and the button the
   * card showed, and is acted on only while the terminal's draft is that text or starts with it and the card shows that
   * button: a text that was sent or queued already, or that belongs to another pane's field does nothing, and neither
   * does a press of a button the card no longer shows (a Send whose card turned into Stop, which never stops the turn). A
   * press that does nothing for either reason announces the change, so every field takes the draft. A second press of the
   * same text never goes out twice. What is typed after the press stays in the draft, as the next message. Does nothing
   * when the button is disabled, which includes an empty text and shell mode with files attached: a shell command has no way to carry files. A send
   * first copies each file beside a terminal of another machine, one after the other, and sends nothing if a copy fails.
   * A send that worked clears the draft (unless
   * more was typed meanwhile), the files it carried and shell mode; a press that failed keeps the draft and the files and
   * records why. A message that is not a shell command is kept as pending from the press (see `pendingRows`) and taken back
   * if the copies or the send fail.
   *
   * Before a message that is not a shell command goes out, the terminal's screen is read once when its program has a
   * prompt reading: text a person left in the prompt would make `hc send` wait past the time Herdr gives a mod's call,
   * so the press sends nothing, copies nothing, keeps the draft and the files, and the card says what the prompt holds
   * and offers `sendAnyway`. A prompt that is free, a reading that cannot tell and a screen that cannot be read send as
   * if there were no reading. After a paste with no text (see `pasteWithoutText`) a prompt that reads what it held
   * before the paste followed by image tokens is not held: the message goes over it, as `sendAnyway` does.
   *
   * While the agent works and the draft is filled the person's choice in Settings decides: in steer mode the message goes at once as above, in
   * queue mode it joins the terminal's queue with its files, the draft and the files clear, and it is sent when the turn
   * ends (see `observe`). Shell mode never queues, and an idle agent has no turn to queue behind.
   *
   * A message pressed while another send is in flight leaves the card too: it is listed in the queue and goes out as soon
   * as that send landed. When that send is the card's own and did not go out, it comes back to the card after its text.
   *
   * @param {string} terminal - The terminal's address.
   * @param {string} text - What the field held at the press; the press does nothing unless the terminal's draft starts with it.
   * @param {Button} button - The button the card showed at the press; the press does nothing unless the card shows it now.
   * @param {Status | undefined} status - The agent's status; undefined when it reports none.
   * @param {string} shellPrefix - What the agent expects before a shell command, put before the message in shell mode.
   * @param {Shown | undefined} shown - What the chat shows at the press; with none the message is not kept as pending.
   * @returns {Promise<void>} Settles when the press has ended; never rejects.
   */
  async press(
    terminal: string,
    text: string,
    button: Button,
    status: Status | undefined,
    shellPrefix: string,
    shown?: Shown,
  ): Promise<void> {
    await this.pressWith(terminal, text, button, status, shellPrefix, shown, "check", false);
  }

  /**
   * Sends the message the card holds although the terminal's prompt holds text, which `press` found there: the message
   * goes in after the draft and both are submitted. Does nothing unless the card shows that notice with its action
   * (the draft is one that more text can follow), the terminal's draft starts with the text the press carries, the card shows the button it
   * carries, and the press would work. The
   * screen is read again first: when the person has cleared the prompt meanwhile the message goes out alone, and when the prompt now holds a draft that more
   * text would change nothing goes out. Then the line is deleted (which releases the hold on the draft) and pasted
   * back, each key followed by reading the screen until the prompt's box was seen to change and then seen as it was
   * before; the message goes out only after that. Any other outcome sends nothing, keeps the draft and the files, and
   * records only what was seen (see `sendOverDraft`). Shell mode takes the notice away, so a shell command never comes
   * here. It never queues the message, whatever the person chose for Enter. When the notice came from a queued message's send, that message is the one sent over the draft.
   *
   * @param {string} terminal - The terminal's address.
   * @param {string} text - What the field held at the press; the press does nothing unless the terminal's draft starts with it.
   * @param {Button} button - The button the card showed at the press; the press does nothing unless the card shows it now.
   * @param {Status | undefined} status - The agent's status; undefined when it reports none.
   * @param {string} shellPrefix - What the agent expects before a shell command, put before the message in shell mode.
   * @param {Shown | undefined} shown - What the chat shows at the press; with none the message is not kept as pending.
   * @returns {Promise<void>} Settles when the press has ended; never rejects.
   */
  async sendAnyway(
    terminal: string,
    text: string,
    button: Button,
    status: Status | undefined,
    shellPrefix: string,
    shown?: Shown,
  ): Promise<void> {
    const entry = this.entries.get(terminal);
    if (entry?.held?.kind !== "draft" || !entry.held.appendable || this.refuses(terminal, text, button, status)) return;
    if (entry.heldFor !== undefined) await this.sendQueued(terminal, entry.heldFor, status, shown, "send-over");
    else {
      // The person asked for the send itself, so with Queue chosen this press is the one that does not queue.
      const queues = this.deps.sendMode() === "queue";
      await this.pressWith(terminal, text, button, status, shellPrefix, shown, "send-over", queues);
    }
  }

  /**
   * Forgets the terminal's pending messages that the conversation drawn holds and those of a session the drawing copy saw
   * left after they were sent, and claims the person messages they landed on (see `PendingMessages.forgetAndClaim`).
   * Only the draw of the main conversation calls it; `pendingRows` is the read.
   *
   * @param {string} terminal - The terminal's address.
   * @param {Shown} shown - What the drawing copy shows.
   */
  forgetAndClaimPending(terminal: string, shown: Shown): void {
    this.awaiting.forgetAndClaim(terminal, shown, this.deps.now());
  }

  /**
   * The messages sent from the card to the terminal that the transcript does not hold yet, to draw at the end of its
   * conversation, in the order pressed. It changes nothing.
   *
   * @param {string} terminal - The terminal's address.
   * @param {Shown} shown - What the copy that reads shows.
   * @param {number} now - The local time to judge a message's age by. Defaults to the clock's now.
   * @returns {PendingMessage[]} The messages; none when nothing was sent, the transcript holds them by now, they are 30 s
   *   old or they were sent in another session than the one shown.
   */
  pendingRows(terminal: string, shown: Shown, now: number = this.deps.now()): PendingMessage[] {
    return this.awaiting.rows(terminal, shown, now);
  }

  /**
   * What Enter does: sends the draft when Send is what the card showed and shows now and works, or while the agent works
   * and the person chose Queue, queues it (see `press`). It never stops the agent, so Enter on an empty draft while the
   * agent works, or pressed again after a send, does nothing; only the Stop button stops.
   *
   * @param {string} terminal - The terminal's address.
   * @param {string} text - What the field held at the press; the press does nothing unless the terminal's draft starts with it.
   * @param {Button} button - The button the card showed at the press; anything but Send does nothing.
   * @param {Status | undefined} status - The agent's status; undefined when it reports none.
   * @param {string} shellPrefix - What the agent expects before a shell command, put before the message in shell mode.
   * @param {Shown | undefined} shown - What the chat shows at the press; with none the message is not kept as pending.
   * @returns {Promise<void>} Settles when the send has ended; never rejects.
   */
  async submit(
    terminal: string,
    text: string,
    button: Button,
    status: Status | undefined,
    shellPrefix: string,
    shown?: Shown,
  ): Promise<void> {
    if (button !== "send") this.deps.changed();
    else await this.press(terminal, text, button, status, shellPrefix, shown);
  }

  /**
   * What Cmd+Enter (Ctrl+Enter off macOS) does: the action Enter does not. While the agent works that is queueing when
   * the person chose Steer, and steering when they chose Queue; with the agent idle, or in shell mode, there is nothing to
   * queue behind and it sends at once, as Enter does. It never stops the agent.
   *
   * @param {string} terminal - The terminal's address.
   * @param {string} text - What the field held at the press; the press does nothing unless the terminal's draft starts with it.
   * @param {Button} button - The button the card showed at the press; anything but Send does nothing.
   * @param {Status | undefined} status - The agent's status; undefined when it reports none.
   * @param {string} shellPrefix - What the agent expects before a shell command, put before the message in shell mode.
   * @param {Shown | undefined} shown - What the chat shows at the press; with none the message is not kept as pending.
   * @returns {Promise<void>} Settles when the press has ended; never rejects.
   */
  async submitOther(
    terminal: string,
    text: string,
    button: Button,
    status: Status | undefined,
    shellPrefix: string,
    shown?: Shown,
  ): Promise<void> {
    if (button !== "send") this.deps.changed();
    else await this.pressWith(terminal, text, button, status, shellPrefix, shown, "check", true);
  }

  /**
   * Drops what is kept for the terminals that no longer exist, and removes the pictures read off the clipboard that their
   * chips and queued messages held. An empty list drops nothing: it says the app listed no terminal, which is not a sign
   * that every one of them closed.
   *
   * @param {ReadonlySet<string>} open - The addresses of every terminal that exists.
   */
  forgetClosed(open: ReadonlySet<string>): void {
    if (open.size === 0) return;
    for (const [terminal, entry] of this.entries) {
      if (open.has(terminal)) continue;
      this.release(entry.chips.map((chip) => chip.path));
      for (const message of this.queue.list(terminal)) this.release(message.files.map((file) => file.path));
      this.entries.delete(terminal);
    }
    this.forgetClosedStops(open);
    this.awaiting.forgetClosed(open);
    this.queue.forgetClosed(open);
    const kept = new Set<number>();
    for (const terminal of open) for (const message of this.queue.list(terminal)) kept.add(message.id);
    for (const id of this.unconfirmed) if (!kept.has(id)) this.unconfirmed.delete(id);
  }

  /**
   * One press of the card: Stop, queueing the draft, or sending it. `other` says the person asked for the action the
   * person's choice does not name (Cmd/Ctrl+Enter).
   */
  private async pressWith(
    terminal: string,
    text: string,
    button: Button,
    status: Status | undefined,
    shellPrefix: string,
    shown: Shown | undefined,
    policy: PromptPolicy,
    other: boolean,
  ): Promise<void> {
    const card = this.cardTaking(terminal, text, button, status);
    if (card === undefined) return;
    const entry = this.entry(terminal);
    if (card.button === "send" && card.queueable && (card.mode === "queue") !== other) {
      this.queueDraft(terminal, entry, text, true);
      return;
    }
    if (card.button === "stop") {
      await this.inFlightWith(terminal, entry, () => this.stopTurn(terminal));
      return;
    }
    if (this.inFlight.has(terminal)) {
      const { id } = this.queueDraft(terminal, entry, text, status === "working");
      entry.following = [...entry.following, { id, status, shown }];
      return;
    }
    const send = this.takeOut(terminal, entry, text, card.shell ? shellPrefix : undefined, shown, policy);
    let landed = false;
    await this.inFlightWith(
      terminal,
      entry,
      async () => {
        const outcome = await this.sendTaken(terminal, entry, send);
        landed = outcome.kind === "sent";
        return outcome.kind === "failed" ? outcome.reason : undefined;
      },
      () => {
        if (landed) this.release(send.taken.chips.map((file) => file.path));
        else this.putBack(terminal, entry, send);
      },
      true,
    );
    await this.sendFollowing(terminal, entry);
  }

  /** Sends the next message pressed during the send that just landed, which sends the one after it in turn; one removed or edited meanwhile is passed over. */
  private async sendFollowing(terminal: string, entry: Entry): Promise<void> {
    const at = entry.following.findIndex(({ id }) => this.queue.list(terminal).some((message) => message.id === id));
    const next = entry.following[at];
    entry.following = next === undefined ? [] : entry.following.slice(at + 1);
    if (next !== undefined) await this.sendQueued(terminal, next.id, next.status, next.shown, "check");
  }

  /**
   * Takes the text of the press and the files out of the card for a send, before anything is asked of `hc`, and keeps the message as
   * pending: `hc send` answers after 0.2 s while Claude Code works and 1.7 s while it is idle, and the card is free
   * from the press.
   */
  private takeOut(
    terminal: string,
    entry: Entry,
    text: string,
    shellPrefix: string | undefined,
    shown: Shown | undefined,
    policy: PromptPolicy,
  ): CardSend {
    const taken: Taken = { draft: text, chips: entry.chips, pasteBase: entry.pasteBase };
    this.leaveRest(entry, text);
    entry.chips = [];
    entry.pasteBase = undefined;
    if (entry.heldFor === undefined) entry.held = undefined;
    // A message after a paste may go over the prompt's text or not, which the prompt is read for first.
    const pending =
      taken.pasteBase === undefined
        ? this.keepPending(terminal, { text: taken.draft, files: taken.chips, shellPrefix, policy }, shown)
        : undefined;
    return { taken, shellPrefix, shown, policy, pending };
  }

  /**
   * Puts what a send took back in the card, before what was pressed, typed and attached since: it was written first, and
   * the caret stays with the newer text. A shell command goes last instead, since text put after it would run as part of
   * it. A terminal that closed meanwhile has no card, so its pasted pictures are removed.
   */
  private putBack(terminal: string, entry: Entry, { taken, pending }: CardSend): void {
    if (pending !== undefined) this.awaiting.withdraw(terminal, pending);
    if (this.entries.get(terminal) !== entry) {
      this.release(taken.chips.map((chip) => chip.path));
      return;
    }
    const followed = entry.following.flatMap(({ id }) => this.takeQueued(terminal, entry, id) ?? []);
    entry.following = [];
    const texts = [taken.draft, ...followed.map(({ text }) => text), entry.draft].filter(hasText);
    const commands = texts.filter((text) => text.startsWith(SHELL_MARK));
    entry.draft = [...texts.filter((text) => !commands.includes(text)), ...commands].join("\n");
    const chips = [...taken.chips, ...followed.flatMap(({ files }) => files), ...entry.chips];
    entry.chips = [...new Map(chips.map((chip) => [chip.path, chip])).values()];
    entry.pasteBase = taken.pasteBase;
    entry.shell = entry.draft.startsWith(SHELL_MARK);
  }

  /**
   * Handles a paste that held no text (an image, a screenshot, a copied file). For a terminal whose files are on another
   * machine, and where this computer's clipboard can be read, the clipboard is read here and what it holds is attached
   * as chips, which the next send copies beside the terminal as it does dropped files: a picture as a PNG file kept
   * under the app's folder until its chip is removed or its send has gone out, copied files by their paths. A clipboard
   * with nothing to attach, or one that cannot be read, attaches nothing and says why on the card for a few seconds; no
   * key is sent to the terminal.
   * For any other terminal (on this computer, or whose place is not known) the paste goes to the terminal as Ctrl+V, so
   * the agent attaches what the clipboard holds itself.
   * The draft stays the field's text. What the agent put in its prompt (the image's token) stays before the draft. The
   * prompt is read first, where the program has a reading, to keep the text it held before the paste: the next send of
   * the card puts the draft after the prompt, as `sendAnyway` does, only while the prompt reads that text followed by
   * image tokens, and otherwise looks at the prompt as any send does. A prompt that cannot be read first leaves nothing
   * to compare with, so the next send looks at it. A send of a shell command is refused while the prompt holds a token,
   * whether or not the prompt could be read first.
   * Does nothing when no terminal is shown, or while a Stop or another paste is in flight. During a send the clipboard
   * of this computer is attached as above, and a press waits for it; a Ctrl+V would cut into the keys of the send, so
   * the card says to paste again instead. A key that fails is recorded on the card with the draft kept.
   *
   * @param {string | undefined} terminal - The terminal's address; undefined when no terminal is shown.
   * @returns {Promise<void>} Settles when the key was sent or the clipboard's contents were attached; never rejects.
   */
  async pasteWithoutText(terminal: string | undefined): Promise<void> {
    if (terminal === undefined || this.attaching.has(terminal)) return;
    const flight = this.inFlight.get(terminal);
    if (flight?.sends === false) return;
    const entry = this.entry(terminal);
    const clipboard = this.deps.clipboard;
    const attaches = clipboard !== undefined && this.deps.isLocal(terminal) === false;
    if (flight !== undefined) {
      if (attaches) await this.attachDuringSend(terminal, entry, clipboard);
      else this.showNotice(entry, PASTE_AGAIN);
      this.deps.changed();
      return;
    }
    if (attaches) {
      await this.inFlightWith(terminal, entry, () => this.attachClipboard(terminal, entry, clipboard));
      return;
    }
    await this.inFlightWith(terminal, entry, async () => {
      const before = await this.promptTextBeforePaste(terminal, entry);
      const failure = await this.run(["keys", terminal, ...PASTE_CLIPBOARD]);
      if (failure === undefined) entry.pasteBase = { base: before };
      return failure;
    });
  }

  /**
   * Says on the card that some copied files had no path that could be found, so none was attached for them. The note
   * joins the card's notice only when that notice is the refusal this paste's own files drew; an unrelated notice still
   * showing is replaced.
   *
   * @param {string} terminal - The terminal's address.
   * @param {number} count - How many copied files could not be located.
   * @param {number} noticeBefore - The card's `noticeId` before the paste attached its files.
   */
  private noteUnlocated(terminal: string, count: number, noticeBefore: number): void {
    const entry = this.entry(terminal);
    const note = `${count === 1 ? "A copied file" : `${count} copied files`} could not be located, so ${count === 1 ? "it was" : "they were"} not attached`;
    const refused = entry.noticeId !== noticeBefore && entry.notice !== undefined;
    this.showNotice(entry, refused ? `${entry.notice}; ${note}` : note);
  }

  /** Attaches what the clipboard holds with a send in flight; the card takes no press meanwhile, so no message goes without its picture. */
  private async attachDuringSend(terminal: string, entry: Entry, clipboard: PasteSource): Promise<void> {
    this.attaching.add(terminal);
    try {
      await this.attachClipboard(terminal, entry, clipboard);
    } finally {
      this.attaching.delete(terminal);
    }
  }

  /** Reads the clipboard and attaches what it holds; the card says why when there is nothing to attach. Never rejects, and never fails the press. */
  private async attachClipboard(terminal: string, entry: Entry, clipboard: PasteSource): Promise<undefined> {
    const content = await clipboard
      .read()
      .catch((error: unknown): ClipboardContent => ({ kind: "failed", reason: thrownReason(error) }));
    switch (content.kind) {
      case "files": {
        const noticeBefore = this.entry(terminal).noticeId;
        await this.attach(terminal, content.paths);
        if (content.unlocated !== undefined) this.noteUnlocated(terminal, content.unlocated, noticeBefore);
        return undefined;
      }
      case "image":
        this.pasted.add(content.path);
        await this.attach(terminal, [content.path]);
        if (!this.entry(terminal).chips.some((chip) => chip.path === content.path)) this.release([content.path]);
        return undefined;
      case "empty":
        this.showNotice(entry, NOTHING_TO_ATTACH);
        return undefined;
      case "failed":
        this.showNotice(entry, `Could not read the clipboard: ${content.reason}`);
        return undefined;
    }
  }

  /**
   * The text the terminal's prompt holds before a paste; the one a paste before it left, when the prompt still reads that
   * followed by tokens. Undefined when the program has no prompt reading, the screen cannot be read, or the prompt
   * holds a draft that text cannot follow (a shell or slash command).
   */
  private async promptTextBeforePaste(terminal: string, entry: Entry): Promise<string | undefined> {
    const read = this.deps.promptReader(terminal);
    if (read === undefined) return undefined;
    const reading = await this.reading(terminal, read);
    if (reading.kind === "empty") return "";
    if (reading.kind !== "draft" || !reading.appendable) return undefined;
    const earlier = entry.pasteBase?.base;
    return earlier !== undefined && holdsOnlyImageTokensAfter(earlier, reading.text) ? earlier : reading.text;
  }

  /**
   * How a card's send treats the terminal's prompt while a paste waits: a shell command is refused while the prompt
   * holds an image token, and any other message follows `policyAfterPaste` when there is a `base` to compare the prompt
   * with, and otherwise looks at the prompt as any send does, without reading it first.
   */
  private async policyWhilePasteWaits(
    terminal: string,
    taken: Taken,
    base: string | undefined,
    shellPrefix: string | undefined,
    policy: PromptPolicy,
  ): Promise<PromptPolicy | "refused"> {
    if (shellPrefix !== undefined) return (await this.imageWaits(terminal, taken)) ? "refused" : policy;
    return policy === "check" && base !== undefined ? this.policyAfterPaste(terminal, taken, base) : policy;
  }

  /**
   * How a card's send treats the terminal's prompt after a paste: it sends over the prompt only while the prompt reads
   * what it held before the paste followed by image tokens. A prompt read any other way ends the paste's mark, and the
   * send looks at the prompt as any send does; a prompt that cannot be read keeps the mark.
   */
  private async policyAfterPaste(terminal: string, taken: Taken, base: string): Promise<PromptPolicy> {
    const read = this.deps.promptReader(terminal);
    if (read === undefined) return "check";
    const reading = await this.reading(terminal, read);
    if (reading.kind === "draft" && reading.appendable && holdsOnlyImageTokensAfter(base, reading.text))
      return "send-over";
    if (reading.kind !== "unknown") taken.pasteBase = undefined;
    return "check";
  }

  /** Whether the terminal's prompt holds an image token; a prompt read without one ends the paste's mark. */
  private async imageWaits(terminal: string, taken: Taken): Promise<boolean> {
    const read = this.deps.promptReader(terminal);
    if (read === undefined) return false;
    const reading = await this.reading(terminal, read);
    if (reading.kind === "draft" && IMAGE_TOKEN.test(reading.text)) return true;
    if (reading.kind !== "unknown") taken.pasteBase = undefined;
    return false;
  }

  /**
   * Interrupts the agent's turn for Esc, as the card's Stop button does, whatever the field holds; the draft stays. Does
   * nothing unless the agent works, while a press of the card is in flight, or after a stop that succeeded (by Esc or by
   * the button) with the agent not seen to leave work since.
   *
   * @param {string} terminal - The terminal's address.
   * @param {Status | undefined} status - The agent's status; undefined when it reports none.
   * @returns {Promise<void>} Settles when the interrupt has ended; never rejects.
   */
  async interrupt(terminal: string, status: Status | undefined): Promise<void> {
    if (status !== "working" || this.inFlight.has(terminal) || this.stopped.has(terminal)) return;
    await this.inFlightWith(terminal, this.entry(terminal), () => this.stopTurn(terminal));
  }

  /** Forgets the Stop of each terminal that no longer exists, so one that comes back can be stopped. */
  private forgetClosedStops(open: ReadonlySet<string>): void {
    for (const terminal of this.stopped) if (!open.has(terminal)) this.stopped.delete(terminal);
  }

  /** What the Stop button and Esc run: the stop, remembered once it succeeded so that no second Stop or Esc repeats it before the agent's status changes. */
  private async stopTurn(terminal: string): Promise<string | undefined> {
    const failure = await this.run(["interrupt", terminal]);
    if (failure === undefined) this.stopped.add(terminal);
    return failure;
  }

  /**
   * Runs one press with the terminal marked in flight, and records its failure, if any, on the card. `ended` runs once
   * the press is over, however it ended, before the change is announced; `sends` says the press sends a message.
   */
  private async inFlightWith(
    terminal: string,
    entry: Entry,
    act: () => Promise<string | undefined>,
    ended: () => void = () => undefined,
    sends = false,
  ): Promise<void> {
    this.inFlight.set(terminal, { sends, queued: undefined, issuedAt: undefined });
    entry.error = undefined;
    let failure: string | undefined;
    try {
      this.deps.changed();
      failure = await act();
    } catch (error) {
      failure = thrownReason(error);
    } finally {
      this.inFlight.delete(terminal);
    }
    ended();
    entry.error = failure;
    this.deps.changed();
  }

  /** The card as the press finds it; undefined when the press is refused or its button does nothing. */
  private cardTaking(terminal: string, text: string, button: Button, status: Status | undefined): Card | undefined {
    if (this.refuses(terminal, text, button, status)) return undefined;
    const card = this.cardAtPress(terminal, text, status);
    return card.enabled ? card : undefined;
  }

  /**
   * Whether a press is refused: the text it carries is not the terminal's draft now, the card does not show the button
   * it carries, or it is a Stop and the terminal's last Stop succeeded with the agent not seen to leave work since. A
   * refused press announces the store's change, so every pane's field takes the draft, whichever way it was refused.
   */
  private refuses(terminal: string, text: string, button: Button, status: Status | undefined): boolean {
    const repeatsStop = button === "stop" && this.stopped.has(terminal);
    if (!repeatsStop && this.isDraft(terminal, text) && this.cardAtPress(terminal, text, status).button === button)
      return false;
    this.deps.changed();
    return true;
  }

  /**
   * Whether the text a press carries is the terminal's draft now, or how it starts: a press reaches the store after the
   * chat's next draw (20 to 170 ms later in Herdr 0.1.21), and what is typed meanwhile is the next message. A press is
   * acted on only while it is: a text that was already sent or queued, was changed since, or belongs to another pane's field is not the draft, so it is never sent or
   * queued again, whichever way and however late the press reached the store.
   */
  private isDraft(terminal: string, text: string): boolean {
    const draft = this.entries.get(terminal)?.draft ?? "";
    return draft === text || (hasText(text) && draft.startsWith(text));
  }

  /** Leaves in the draft what was typed after the text of a press, before the press reached the store. */
  private leaveRest(entry: Entry, text: string): void {
    entry.draft = entry.draft.slice(text.length);
    entry.shell = entry.draft.startsWith(SHELL_MARK);
  }

  /**
   * Moves the text of the press and the files into the terminal's queue. `behindTurn` says a turn runs that the message
   * can wait for; one that follows a send to an idle agent has none, so it is not sent again by itself if it is refused.
   */
  private queueDraft(terminal: string, entry: Entry, text: string, behindTurn: boolean): QueuedMessage {
    const queued = this.queue.add(terminal, { text, files: entry.chips });
    this.leaveRest(entry, text);
    entry.chips = [];
    entry.error = undefined;
    entry.pasteBase = undefined;
    if (behindTurn) entry.turnRunning = true;
    if (entry.heldFor === undefined) entry.held = undefined;
    this.deps.changed();
    return queued;
  }

  /**
   * Where a queued message stands: it waits, it follows the send in flight, its send is being made ready or is in flight, or the send was issued and went
   * unanswered for 15 seconds or failed after that long, so it is not known whether it landed.
   */
  private stateOf(terminal: string, id: number): QueuedState {
    if (this.unconfirmed.has(id)) return "unknown";
    const flight = this.inFlight.get(terminal);
    if (flight?.queued?.id !== id) {
      const follows = this.entries.get(terminal)?.following.some((message) => message.id === id);
      return follows === true ? "next" : "waiting";
    }
    return this.sinceIssued(flight) >= UNKNOWN_AFTER_MS ? "unknown" : "sending";
  }

  /** Whether `hc send` was issued for the queued message and has not answered. */
  private issuedFor(terminal: string, id: number): boolean {
    const flight = this.inFlight.get(terminal);
    return flight?.queued?.id === id && flight.issuedAt !== undefined;
  }

  /** How long ago `hc send` of the flight was issued, in milliseconds; none while it was not. */
  private sinceIssued(flight: Flight): number {
    return flight.issuedAt === undefined ? -1 : this.deps.now() - flight.issuedAt;
  }

  /**
   * Takes a queued message out of the queue, and the notice about its held send with it. A message whose `hc send` was
   * issued less than 15 seconds ago stays, as it may be about to land; one whose send is still being made ready can go,
   * and then nothing is sent.
   */
  private takeQueued(terminal: string, entry: Entry, id: number): QueuedMessage | undefined {
    const flight = this.inFlight.get(terminal);
    if (flight?.queued?.id === id && this.stateOf(terminal, id) === "sending" && flight.issuedAt !== undefined)
      return undefined;
    const message = this.queue.take(terminal, id);
    if (message !== undefined) {
      this.unconfirmed.delete(id);
      this.dropHeldNotice(entry, id);
    }
    return message;
  }

  /** The oldest queued message a look may send: none while the oldest may have been sent already, so later rows wait until it is removed and never overtake it. */
  private nextToSend(terminal: string): QueuedMessage | undefined {
    const next = this.queue.first(terminal);
    return next === undefined || this.unconfirmed.has(next.id) ? undefined : next;
  }

  /** Whether the message is still in the terminal's queue with the text it had. */
  private stillQueued(terminal: string, message: QueuedMessage): boolean {
    return this.queue
      .list(terminal)
      .some((candidate) => candidate.id === message.id && candidate.text === message.text);
  }

  /** Takes the notice about a queued message's held send off the card. */
  private dropHeldNotice(entry: Entry, id: number): void {
    if (entry.heldFor !== id) return;
    entry.held = undefined;
    entry.heldFor = undefined;
  }

  /** Sends one queued message, which stays in the queue until its send landed; does nothing while the agent is blocked or a send is in flight. */
  private async sendQueued(
    terminal: string,
    id: number,
    status: Status | undefined,
    shown: Shown | undefined,
    policy: PromptPolicy,
  ): Promise<void> {
    if (status === "blocked" || this.inFlight.has(terminal)) return;
    const message = this.queue.list(terminal).find((candidate) => candidate.id === id);
    if (message === undefined) return;
    this.dropHeldNotice(this.entry(terminal), id);
    await this.dispatchQueued(terminal, message, shown, policy);
  }

  /**
   * Sends a queued message, which leaves the queue only once its send is known to have landed. One that did not go out
   * (the terminal's prompt held text, or a step failed or threw) stays in its place, so it is never lost, and the card
   * says which of the two it was. One whose `hc send` has not answered stays listed, and so does one whose `hc send`
   * failed 15 seconds or more after it was issued, as Herdr cuts a call at 30 seconds and a cut one may have landed:
   * the card says that it is not known whether it landed, and it is not sent again by itself. A message removed or
   * edited before `hc send` was issued is not sent, and an answer that comes for one removed later changes nothing.
   */
  private async dispatchQueued(
    terminal: string,
    message: QueuedMessage,
    shown: Shown | undefined,
    policy: PromptPolicy,
  ): Promise<void> {
    const entry = this.entry(terminal);
    this.unconfirmed.delete(message.id);
    const flight: Flight = { sends: true, queued: message, issuedAt: undefined };
    this.inFlight.set(terminal, flight);
    entry.error = undefined;
    entry.triedAt = this.deps.now();
    let outcome: Outcome;
    let pending: number | undefined;
    // Its row says "Sending…" meanwhile, so the message is pending only once the prompt was found free.
    const going = (): void => {
      pending = this.keepPending(terminal, { ...message, shellPrefix: undefined, policy }, shown);
      if (pending !== undefined) this.deps.changed();
    };
    try {
      this.deps.changed();
      outcome = await this.send(terminal, entry, message, undefined, policy, going);
    } catch (error) {
      outcome = { kind: "failed", reason: thrownReason(error) };
    } finally {
      this.inFlight.delete(terminal);
    }
    if (outcome.kind !== "sent" && pending !== undefined) this.awaiting.withdraw(terminal, pending);
    this.settleQueued(terminal, entry, message, outcome, flight);
    if (outcome.kind === "failed" || outcome.kind === "held") entry.following = [];
    this.deps.changed();
    await this.sendFollowing(terminal, entry);
  }

  /** Records how the send of a queued message ended: it leaves the queue when it landed, and is otherwise listed as it stands. */
  private settleQueued(terminal: string, entry: Entry, message: QueuedMessage, outcome: Outcome, flight: Flight): void {
    const listed = this.queue.list(terminal).some((candidate) => candidate.id === message.id);
    if (outcome.kind === "sent" || !listed) {
      this.queue.take(terminal, message.id);
      this.unconfirmed.delete(message.id);
      entry.heldBack = false;
      entry.heldFor = undefined;
      if (!listed && outcome.kind === "held") entry.held = undefined;
      if (outcome.kind === "sent") {
        entry.error = undefined;
        entry.pasteBase = undefined;
        this.release(message.files.map((file) => file.path));
      }
      return;
    }
    const unknown = this.mayHaveLanded(outcome, flight);
    if (unknown) this.unconfirmed.add(message.id);
    entry.heldBack = outcome.kind === "held";
    entry.heldFor = outcome.kind === "held" ? message.id : undefined;
    entry.error = outcome.kind === "failed" && !unknown ? outcome.reason : undefined;
  }

  /** Whether a send that failed may have landed all the same: its `hc send` was issued 15 seconds or more ago, and Herdr cuts a call at 30. */
  private mayHaveLanded(outcome: Outcome, flight: Flight): boolean {
    return outcome.kind === "failed" && this.sinceIssued(flight) >= UNKNOWN_AFTER_MS;
  }

  private entry(terminal: string): Entry {
    let entry = this.entries.get(terminal);
    if (entry === undefined) {
      entry = { ...UNTOUCHED };
      this.entries.set(terminal, entry);
    }
    return entry;
  }

  /** Shows the note on the card and takes it off after a few seconds, unless a newer note replaced it by then. */
  private showNotice(entry: Entry, text: string): void {
    entry.noticeId += 1;
    const id = entry.noticeId;
    entry.notice = text;
    this.deps.after(NOTICE_MS, () => {
      if (entry.noticeId !== id) return;
      entry.notice = undefined;
      this.deps.changed();
    });
  }

  /**
   * Sends what a press took out of the card. While a paste waits, the prompt says first how the message goes; a shell
   * command that would be typed after its image is held, and the card says why.
   */
  private async sendTaken(terminal: string, entry: Entry, send: CardSend): Promise<Outcome> {
    const { taken, shellPrefix, shown } = send;
    let { policy } = send;
    if (taken.pasteBase !== undefined) {
      const chosen = await this.policyWhilePasteWaits(terminal, taken, taken.pasteBase.base, shellPrefix, policy);
      if (chosen === "refused") {
        this.showNotice(entry, IMAGE_BEFORE_SHELL);
        return HELD;
      }
      policy = chosen;
      send.pending = this.keepPending(terminal, { text: taken.draft, files: taken.chips, shellPrefix, policy }, shown);
      if (send.pending !== undefined) this.deps.changed();
    }
    const text = commandOf({ draft: taken.draft, shell: shellPrefix !== undefined });
    const outcome = await this.send(terminal, entry, { text, files: taken.chips }, shellPrefix, policy);
    entry.heldFor = undefined;
    return outcome;
  }

  /**
   * Sends a message. The `--` ends `hc`'s options, so a message that starts with a dash is text and never an option.
   *
   * @param {Outgoing} outgoing - The text and the files that go out.
   * @param {string | undefined} shellPrefix - What goes before a shell command; undefined when the message is not one.
   * @param {PromptPolicy} policy - `check` looks at the terminal's prompt first and sends nothing when it holds text,
   *   which the entry then records; `send-over` sends over that text.
   * @param {() => void} [going] - Called once nothing holds the message, before the copies and the send.
   * @returns {Promise<Outcome>} That it went out, that the prompt held text, or why a step failed; a step that threw
   *   (a reader of the prompt, say) is a failure that sent nothing, and never rejects.
   */
  private async send(
    terminal: string,
    entry: Entry,
    { text, files }: Outgoing,
    shellPrefix: string | undefined,
    policy: PromptPolicy,
    going: () => void = () => undefined,
  ): Promise<Outcome> {
    try {
      const read = this.readerToCheck(terminal, shellPrefix, policy);
      if (read !== undefined && (await this.promptHolds(terminal, entry, read))) return HELD;
      entry.held = undefined;
      going();
      const failure = await this.deliver(terminal, text, files, shellPrefix, policy);
      return failure === undefined ? SENT : { kind: "failed", reason: failure };
    } catch (error) {
      return error instanceof Withdrawn ? WITHDRAWN : { kind: "failed", reason: thrownReason(error) };
    }
  }

  /**
   * Runs `hc send`, the one step that can put the message in the terminal. The time is taken here, as the unknown
   * outcome of a send counts from now on; a queued message that was removed or edited meanwhile is not sent.
   */
  private async sendLine(terminal: string, line: string): Promise<string | undefined> {
    const flight = this.inFlight.get(terminal);
    if (flight?.queued !== undefined) {
      if (!this.stillQueued(terminal, flight.queued)) throw new Withdrawn();
      flight.issuedAt = this.deps.now();
      this.deps.after(UNKNOWN_AFTER_MS, () => this.deps.changed());
    }
    return this.run(["send", terminal, "--", line]);
  }

  /** Copies the files where the agent can read them, then sends the message; why that failed, or undefined when it worked. */
  private async deliver(
    terminal: string,
    sent: string,
    files: readonly Attachment[],
    shellPrefix: string | undefined,
    policy: PromptPolicy,
  ): Promise<string | undefined> {
    const landed = await this.landed(terminal, files);
    if ("failure" in landed) return landed.failure;
    const message = messageOf(sent, landed.paths);
    if (shellPrefix === undefined && policy === "send-over") return this.sendOverDraft(terminal, message);
    return this.sendLine(terminal, `${shellPrefix ?? ""}${message}`);
  }

  /**
   * Sends the message after the text the terminal's prompt holds, which `hc send` alone would wait on, as a handshake
   * with the screen: nothing is submitted unless the prompt's box was seen to change after the line was deleted and
   * then seen equal to what it was before, once the line was pasted back. The line is pasted back only after a change
   * was seen, and every other path sends nothing and says only what was seen.
   *
   * A prompt that holds nothing now gets the message alone, and one that holds a draft that more text would change
   * gets nothing. When every read within the bound shows the box as it was and the adapter says the box could be a
   * suggestion the agent drew, nothing was deleted, and the message goes alone; a redraw slower than the bound looks
   * the same, and leaves the deleted line in the agent's kill ring. When the box cannot be a suggestion it is a
   * person's draft, so a box that did not change means the cut moved nothing or the redraw is late, and the message
   * would be submitted before the draft or after a cut line: nothing is sent and the notice says so.
   */
  private async sendOverDraft(terminal: string, message: string): Promise<string | undefined> {
    const read = this.deps.promptReader(terminal);
    const before = read === undefined ? undefined : await this.reading(terminal, read);
    if (before?.kind === "sub-agent") return ON_SUB_AGENT;
    if (read === undefined || before?.kind !== "draft") return this.sendLine(terminal, message);
    if (!before.appendable) return CANNOT_APPEND;
    const cut = await this.run(["keys", terminal, ...CUT_LINE]);
    if (cut !== undefined) return cut;
    const changed = await this.watch(terminal, read, ({ box }) => box !== before.box);
    if (changed === "unread") return PROMPT_UNREAD;
    if (changed === "unseen") return before.mayBeSuggestion ? this.sendLine(terminal, message) : NOT_MOVED;
    return this.pasteBack(terminal, read, before.box, message);
  }

  /** Pastes the deleted line back and sends the message after it once the box was seen as it was before the cut; why it did not, or undefined once sent. */
  private async pasteBack(
    terminal: string,
    read: ReadPrompt,
    box: string,
    message: string,
  ): Promise<string | undefined> {
    const pasted = await this.run(["keys", terminal, ...PASTE_BACK]);
    if (pasted !== undefined) return pasted;
    const restored = await this.watch(terminal, read, (now) => now.box === box);
    if (restored === "unread") return PROMPT_UNREAD;
    if (restored === "unseen") return NOT_RESTORED;
    return this.sendLine(terminal, `\n${message}`);
  }

  /**
   * Reads the terminal's screen up to `most` times, waiting `PROMPT_POLL_MS` before each, until the prompt
   * satisfies `wanted`: "seen" when one did, "unseen" when the reads that could be told showed a box that did not and
   * the last read could be told, "unread" when the bound ends on a read that could not be read or told. A read that cannot be told is one of the bound's reads, never a change and never an extra read.
   */
  private async watch(
    terminal: string,
    read: ReadPrompt,
    wanted: (now: Told) => boolean,
    most = PROMPT_POLL_READS,
  ): Promise<"seen" | "unseen" | "unread"> {
    let lastTold = true;
    for (let reads = 0; reads < most; reads += 1) {
      await new Promise<void>((resolve) => this.deps.after(PROMPT_POLL_MS, resolve));
      const reading = await this.reading(terminal, read);
      lastTold = reading.kind !== "unknown";
      if (reading.kind !== "unknown" && wanted(reading)) return "seen";
    }
    return lastTold ? "unseen" : "unread";
  }

  /** What reads the terminal's prompt before this send: only a message that is not a shell command, under the `check` policy, and only where the program has a reader. */
  private readerToCheck(
    terminal: string,
    shellPrefix: string | undefined,
    policy: PromptPolicy,
  ): ReadPrompt | undefined {
    return shellPrefix === undefined && policy === "check" ? this.deps.promptReader(terminal) : undefined;
  }

  /**
   * Keeps a message that is not a shell command as pending, so the chat shows it at once; undefined for a shell command.
   * A message sent over a draft is marked so, as the transcript will hold it after the draft.
   */
  private keepPending(
    terminal: string,
    sent: { text: string; files: readonly Attachment[]; shellPrefix: string | undefined; policy: PromptPolicy },
    shown: Shown | undefined,
  ): number | undefined {
    if (sent.shellPrefix !== undefined || shown === undefined) return undefined;
    const files = sent.files.map((file) => file.name);
    return this.awaiting.record(
      terminal,
      { text: sent.text.trimEnd(), files, at: this.deps.now(), overDraft: sent.policy === "send-over" },
      shown,
    );
  }

  /**
   * Whether something in the terminal's prompt holds the message, which the entry then records: a draft or a sub-agent
   * that would get it. Text the agent drew itself in its empty prompt holds nothing.
   */
  private async promptHolds(terminal: string, entry: Entry, read: ReadPrompt): Promise<boolean> {
    const holding = await this.holdingIn(terminal, read);
    if (holding === undefined) return false;
    if (holding.kind === "draft") {
      if (holding.appendable && holding.mayBeSuggestion && (await this.isHint(terminal, read))) return false;
      entry.typedBox = holding.box;
    }
    entry.held = holding;
    return true;
  }

  /**
   * Whether the text in the terminal's prompt is the agent's own, drawn dim while the prompt is empty: a suggestion or an
   * example. The screen's text has no color, but any key typed hides such text, so a space is typed and the prompt then
   * reads empty, where a draft still shows its text. The space is taken back at the caret either way, which leaves a draft
   * as it was. Claude Code 2.1.357 showed the space within 0.11 s, and a later redraw reads as a draft, as does a key that
   * failed: the message is then held, never sent.
   */
  private async isHint(terminal: string, read: ReadPrompt): Promise<boolean> {
    if ((await this.run(["keys", terminal, ...TYPE_SPACE])) !== undefined) return false;
    const seen = await this.watch(terminal, read, ({ kind }) => kind === "empty", HINT_POLL_READS);
    const undone = await this.run(["keys", terminal, ...UNDO_SPACE]);
    return seen === "seen" && undone === undefined;
  }

  /** What in the terminal's prompt would hold a message, read off its screen; undefined when nothing does, it cannot be told or the screen cannot be read. */
  private async holdingIn(terminal: string, read: ReadPrompt): Promise<Holding | undefined> {
    const reading = await this.reading(terminal, read);
    return reading.kind === "draft" || reading.kind === "sub-agent" ? reading : undefined;
  }

  /** What the terminal's prompt shows now, read off its screen; unknown when the screen cannot be read. */
  private async reading(terminal: string, read: ReadPrompt): Promise<PromptReading> {
    const asked = await this.ask(["read", terminal]);
    if ("failure" in asked || asked.answer.code !== 0) return { kind: "unknown" };
    return read(asked.answer.stdout);
  }

  /** Where the agent of the terminal can read each file: the original path on this computer, else the copy beside the terminal. */
  private async landed(terminal: string, files: readonly Attachment[]): Promise<Landed> {
    if (files.length === 0) return { paths: [] };
    const local = this.deps.isLocal(terminal);
    if (local === undefined) return { failure: LOCATION_UNKNOWN };
    if (local) return { paths: files.map((file) => file.path) };
    const paths: string[] = [];
    for (const file of files) {
      const copy = await this.copy(terminal, file);
      if ("failure" in copy) return copy;
      paths.push(copy.path);
    }
    return { paths };
  }

  /** Copies one file beside the terminal with `hc put`; the path it landed at, or why that failed. */
  private async copy(terminal: string, file: Attachment): Promise<{ path: string } | { failure: string }> {
    const asked = await this.ask(["put", "--json", terminal, file.path]);
    const cannot = (reason: string): { failure: string } => ({
      failure: `${file.name} could not be copied to the terminal's machine: ${reason}`,
    });
    if ("failure" in asked) return cannot(asked.failure);
    if (asked.answer.code !== 0) return cannot(reasonOf(asked.answer));
    const path = landedPath(asked.answer.stdout);
    return path === undefined ? { failure: `hc put did not say where ${file.name} landed` } : { path };
  }

  /** Runs `hc`; answers why it failed, or undefined when it worked. */
  private async run(args: string[]): Promise<string | undefined> {
    const asked = await this.ask(args);
    if ("failure" in asked) return asked.failure;
    return asked.answer.code === 0 ? undefined : reasonOf(asked.answer);
  }

  /** Runs `hc`; its answer, or why it could not run. */
  private async ask(args: string[]): Promise<{ answer: HcAnswer } | { failure: string }> {
    try {
      return { answer: await this.deps.hc(args) };
    } catch (error) {
      return { failure: thrownReason(error) };
    }
  }
}
