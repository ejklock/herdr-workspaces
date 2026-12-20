// The state of the chat's input card: the draft and the attached files each terminal keeps, which button the card shows,
// and what pressing it runs through `hc`. It imports nothing from Herdr or gpui, so everything outside the process
// (`hc`, the files, the clock) is a fake in its tests and the view only draws what `card()` says.
import { landedPath } from "../helper/runner.ts";
import { addAttachment, messageOf, removeAttachment, type Attachment } from "./attachments.ts";
import type { PromptReading, ReadPrompt } from "../port/prompt.ts";
import { PendingMessages, type PendingMessage, type Shown } from "./pending.ts";
import type { Status } from "./state.ts";

/** What `hc` answered: its exit code and what it printed. */
export type HcAnswer = { code: number; stdout: string; stderr: string };

/** How long the note on a file that was left out stays on the card, in milliseconds. */
const NOTICE_MS = 5000;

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

/** The draft the prompt held at the last press, as its adapter read it. */
type Draft = Extract<PromptReading, { kind: "draft" }>;

/** What the card draws for one terminal. */
export type Card = {
  /** Send, or Stop while the agent works and nothing is typed. */
  button: "send" | "stop";
  /** Whether pressing the button does anything. */
  enabled: boolean;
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
};

const STATE_WORDS: Record<Status, string> = { working: "Working", blocked: "Waiting for you", done: "Done", idle: "Idle" };
const BLOCKED_HINT = "Answer in the terminal.";
const SHELL_FILES_HINT = "Shell mode sends a command; turn it off to send files";
const LOCATION_UNKNOWN = "it is not known whether the terminal runs on this computer";

/**
 * What one terminal's card keeps while the window lives. `noticeId` tells a notice from an earlier one of the same
 * words. `held` is the draft the terminal's prompt held when the last press found it there; undefined once the draft was
 * edited, shell mode was switched or a press found the prompt free.
 */
type Entry = {
  draft: string;
  shell: boolean;
  error: string | undefined;
  chips: readonly Attachment[];
  notice: string | undefined;
  noticeId: number;
  held: Draft | undefined;
};

/** What the card reads for a terminal nothing was typed, attached or switched for; it is only read, never changed. */
const UNTOUCHED: Readonly<Entry> = { draft: "", shell: false, error: undefined, chips: [], notice: undefined, noticeId: 0, held: undefined };

/** How a press treats text a person left in the terminal's prompt: look for it first, or send over it. */
type PromptPolicy = "check" | "send-over";

const HELD_ACTION = "Send anyway";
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
const CANNOT_APPEND = "The terminal's prompt now holds text that a message added to it would change. Send or clear it there.";
const NOT_RESTORED = "The terminal's prompt did not come back as it was after the keys were sent, and the message was not sent. Check what it holds in the terminal.";
const PROMPT_UNREAD = "The terminal's prompt could not be read after the keys were sent, so the message was not sent. Check what it holds in the terminal.";

/**
 * What the card says of the draft the terminal's prompt holds; the draft is quoted on one line, cut when long. A draft
 * that a message put after it would change has no action to send anyway.
 */
function heldNotice(held: Draft | undefined): HeldNotice | undefined {
  if (held === undefined) return undefined;
  const line = held.text.replace(/\s+/g, " ").trim();
  const quoted = line.length > HELD_QUOTE_MAX ? `${line.slice(0, HELD_QUOTE_MAX - 1).trimEnd()}…` : line;
  const message = `The terminal's prompt has unsent text: “${quoted}”. Send or clear it there`;
  return held.appendable ? { message: `${message}, or`, action: HELD_ACTION } : { message: `${message}.`, action: undefined };
}

/** Where the files of one send can be read by the agent, or why they cannot. */
type Landed = { paths: string[] } | { failure: string };

const hasText = (draft: string): boolean => draft.trim() !== "";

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

/**
 * The input cards of every terminal: the draft, the attached files and shell mode each keeps, and what a press runs.
 *
 * A press while one is in flight for the same terminal is refused, so a message is never sent twice.
 */
export class Composer {
  private readonly deps: ComposerDeps;
  private readonly entries = new Map<string, Entry>();
  private readonly inFlight = new Set<string>();
  private readonly awaiting = new PendingMessages();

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
    entry.error = undefined;
    entry.held = undefined;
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
      this.showNotice(this.entry(terminal), `Could not open the file picker: ${error instanceof Error ? error.message : String(error)}`);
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
  }

  /**
   * Switches shell mode, which takes the notice for text in the terminal's prompt off the card: a shell command is sent
   * as it is, so the notice and its action no longer say what a press does.
   *
   * @param {string} terminal - The terminal whose shell mode is switched.
   */
  toggleShell(terminal: string): void {
    const entry = this.entry(terminal);
    entry.shell = !entry.shell;
    entry.held = undefined;
  }

  /**
   * What the card draws.
   *
   * @param {string} terminal - The terminal's address.
   * @param {Status | undefined} status - The agent's status; undefined when it reports none.
   * @returns {Card} The button, whether it works, the status line's words, shell mode and the last error.
   */
  card(terminal: string, status: Status | undefined): Card {
    const entry = this.entries.get(terminal) ?? UNTOUCHED;
    const filled = hasText(entry.draft) || entry.chips.length > 0;
    const shellFiles = entry.shell && entry.chips.length > 0;
    const stop = showsStop(status, filled);
    return {
      button: stop ? "stop" : "send",
      enabled: !this.inFlight.has(terminal) && pressWorks(stop, status, filled, shellFiles),
      state: STATE_WORDS[status ?? "idle"],
      hint: hintOf(status, shellFiles),
      shell: entry.shell,
      error: entry.error,
      chips: entry.chips,
      notice: entry.notice,
      held: heldNotice(entry.held),
    };
  }

  /**
   * Presses the card's button: Stop interrupts the agent's turn, Send puts the draft and the attached files into the
   * terminal. Does nothing when the button is disabled, which includes shell mode with files attached: a shell command
   * has no way to carry files. A send first copies each file beside a terminal of another
   * machine, one after the other, and sends nothing if a copy fails. A send that worked clears the draft (unless more
   * was typed meanwhile), the files it carried and shell mode; a press that failed keeps the draft and the files and
   * records why. A message that is not a shell command is kept as pending from the press (see `pending`) and taken back
   * if the copies or the send fail.
   *
   * Before a message that is not a shell command goes out, the terminal's screen is read once when its program has a
   * prompt reading: text a person left in the prompt would make `hc send` wait past the time Herdr gives a mod's call,
   * so the press sends nothing, copies nothing, keeps the draft and the files, and the card says what the prompt holds
   * and offers `sendAnyway`. A prompt that is free, a reading that cannot tell and a screen that cannot be read send as
   * if there were no reading.
   *
   * @param {string} terminal - The terminal's address.
   * @param {Status | undefined} status - The agent's status; undefined when it reports none.
   * @param {string} shellPrefix - What the agent expects before a shell command, put before the message in shell mode.
   * @param {Shown | undefined} shown - What the chat shows at the press; with none the message is not kept as pending.
   * @returns {Promise<void>} Settles when the press has ended; never rejects.
   */
  async press(terminal: string, status: Status | undefined, shellPrefix: string, shown?: Shown): Promise<void> {
    await this.pressWith(terminal, status, shellPrefix, shown, "check");
  }

  /**
   * Sends the message the card holds although the terminal's prompt holds text, which `press` found there: the message
   * goes in after the draft and both are submitted. Does nothing unless the card shows that notice with its action
   * (the draft is one that more text can follow) and the press would work. The screen is read again first: when the
   * person has cleared the prompt meanwhile the message goes out alone, and when the prompt now holds a draft that more
   * text would change nothing goes out. Then the line is deleted (which releases the hold on the draft) and pasted
   * back, each key followed by reading the screen until the prompt's box was seen to change and then seen as it was
   * before; the message goes out only after that. Any other outcome sends nothing, keeps the draft and the files, and
   * records only what was seen (see `sendOverDraft`). Shell mode takes the notice away, so a shell command never comes
   * here.
   *
   * @param {string} terminal - The terminal's address.
   * @param {Status | undefined} status - The agent's status; undefined when it reports none.
   * @param {string} shellPrefix - What the agent expects before a shell command, put before the message in shell mode.
   * @param {Shown | undefined} shown - What the chat shows at the press; with none the message is not kept as pending.
   * @returns {Promise<void>} Settles when the press has ended; never rejects.
   */
  async sendAnyway(terminal: string, status: Status | undefined, shellPrefix: string, shown?: Shown): Promise<void> {
    if (this.entries.get(terminal)?.held?.appendable !== true) return;
    await this.pressWith(terminal, status, shellPrefix, shown, "send-over");
  }

  /**
   * The messages sent from the card to the terminal that the transcript does not hold yet, to draw at the end of its
   * conversation, in the order pressed.
   *
   * @param {string} terminal - The terminal's address.
   * @param {Shown} shown - What the chat shows now.
   * @param {number} now - The local time to judge by; the view takes it once for a frame so every look of the frame agrees. Defaults to the clock's now.
   * @returns {PendingMessage[]} The messages; none when nothing was sent, the transcript holds them by now, they are 30 s old or the session changed.
   */
  pending(terminal: string, shown: Shown, now: number = this.deps.now()): PendingMessage[] {
    return this.awaiting.current(terminal, shown, now);
  }

  /**
   * What Enter does: sends the draft when Send is what the card shows and works. It never stops the agent, so Enter on
   * an empty draft while the agent works, or pressed again after a send, does nothing; only the Stop button stops.
   *
   * @param {string} terminal - The terminal's address.
   * @param {Status | undefined} status - The agent's status; undefined when it reports none.
   * @param {string} shellPrefix - What the agent expects before a shell command, put before the message in shell mode.
   * @param {Shown | undefined} shown - What the chat shows at the press; with none the message is not kept as pending.
   * @returns {Promise<void>} Settles when the send has ended; never rejects.
   */
  async submit(terminal: string, status: Status | undefined, shellPrefix: string, shown?: Shown): Promise<void> {
    if (this.card(terminal, status).button !== "send") return;
    await this.press(terminal, status, shellPrefix, shown);
  }

  /**
   * Drops what is kept for the terminals that no longer exist.
   *
   * @param {ReadonlySet<string>} open - The addresses of every terminal that exists.
   */
  forgetClosed(open: ReadonlySet<string>): void {
    for (const terminal of this.entries.keys()) if (!open.has(terminal)) this.entries.delete(terminal);
    this.awaiting.forgetClosed(open);
  }

  private async pressWith(terminal: string, status: Status | undefined, shellPrefix: string, shown: Shown | undefined, policy: PromptPolicy): Promise<void> {
    const card = this.card(terminal, status);
    if (!card.enabled) return;
    const entry = this.entry(terminal);
    this.inFlight.add(terminal);
    entry.error = undefined;
    this.deps.changed();
    const failure = card.button === "stop" ? await this.run(["interrupt", terminal]) : await this.send(terminal, entry, card.shell ? shellPrefix : undefined, shown, policy);
    this.inFlight.delete(terminal);
    entry.error = failure;
    this.deps.changed();
  }

  private entry(terminal: string): Entry {
    let entry = this.entries.get(terminal);
    if (entry === undefined) {
      entry = { draft: "", shell: false, error: undefined, chips: [], notice: undefined, noticeId: 0, held: undefined };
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
   * Sends the draft and the files, and on success clears what went. The `--` ends `hc`'s options, so a message that
   * starts with a dash is text and never an option. A message that is not a shell command is kept as pending from the
   * start, before the copies and the send, so the chat shows it at once.
   *
   * @param {string | undefined} shellPrefix - What goes before a shell command; undefined when the message is not one.
   * @param {Shown | undefined} shown - What the chat shows at the press.
   * @param {PromptPolicy} policy - `check` looks at the terminal's prompt first and sends nothing when it holds text,
   *   which the entry then records; `send-over` sends over that text.
   * @returns {Promise<string | undefined>} Why it failed; undefined when it worked or when the prompt held text.
   */
  private async send(terminal: string, entry: Entry, shellPrefix: string | undefined, shown: Shown | undefined, policy: PromptPolicy): Promise<string | undefined> {
    const sent = entry.draft;
    const files = entry.chips;
    const read = this.readerToCheck(terminal, shellPrefix, policy);
    if (read !== undefined && (await this.holdsDraft(terminal, entry, read))) return undefined;
    entry.held = undefined;
    const pending = this.keepPending(terminal, sent, files, shellPrefix, shown);
    // The press asked for a redraw before the screen was read; the view draws a message recorded after that only when told.
    if (pending !== undefined && read !== undefined) this.deps.changed();
    const failure = await this.deliver(terminal, sent, files, shellPrefix, policy);
    if (failure !== undefined) {
      if (pending !== undefined) this.awaiting.withdraw(terminal, pending);
      return failure;
    }
    if (entry.draft === sent) entry.draft = "";
    entry.chips = entry.chips.filter(chip => !files.includes(chip));
    entry.shell = false;
    return undefined;
  }

  /** Copies the files where the agent can read them, then sends the message; why that failed, or undefined when it worked. */
  private async deliver(terminal: string, sent: string, files: readonly Attachment[], shellPrefix: string | undefined, policy: PromptPolicy): Promise<string | undefined> {
    const landed = await this.landed(terminal, files);
    if ("failure" in landed) return landed.failure;
    const message = messageOf(sent, landed.paths);
    if (shellPrefix === undefined && policy === "send-over") return this.sendOverDraft(terminal, message);
    return this.run(["send", terminal, "--", `${shellPrefix ?? ""}${message}`]);
  }

  /**
   * Sends the message after the text the terminal's prompt holds, which `hc send` alone would wait on, as a handshake
   * with the screen: nothing is submitted unless the prompt's box was seen to change after the line was deleted and
   * then seen equal to what it was before, once the line was pasted back. The line is pasted back only after a change
   * was seen, and every other path sends nothing and says only what was seen.
   *
   * A prompt that holds nothing now gets the message alone, and one that holds a draft that more text would change
   * gets nothing. When every read within the bound shows the box as it was, nothing was deleted (a suggestion the
   * agent drew in the empty box, say), and the message goes alone; a redraw slower than the bound looks the same, and
   * leaves the deleted line in the agent's kill ring.
   */
  private async sendOverDraft(terminal: string, message: string): Promise<string | undefined> {
    const read = this.deps.promptReader(terminal);
    const before = read === undefined ? undefined : await this.reading(terminal, read);
    if (read === undefined || before?.kind !== "draft") return this.run(["send", terminal, "--", message]);
    if (!before.appendable) return CANNOT_APPEND;
    const cut = await this.run(["keys", terminal, ...CUT_LINE]);
    if (cut !== undefined) return cut;
    const changed = await this.watch(terminal, read, box => box !== before.box);
    if (changed === "unread") return PROMPT_UNREAD;
    if (changed === "unseen") return this.run(["send", terminal, "--", message]);
    return this.pasteBack(terminal, read, before.box, message);
  }

  /** Pastes the deleted line back and sends the message after it once the box was seen as it was before the cut; why it did not, or undefined once sent. */
  private async pasteBack(terminal: string, read: ReadPrompt, box: string, message: string): Promise<string | undefined> {
    const pasted = await this.run(["keys", terminal, ...PASTE_BACK]);
    if (pasted !== undefined) return pasted;
    const restored = await this.watch(terminal, read, now => now === box);
    if (restored === "unread") return PROMPT_UNREAD;
    if (restored === "unseen") return NOT_RESTORED;
    return this.run(["send", terminal, "--", `\n${message}`]);
  }

  /**
   * Reads the terminal's screen up to `PROMPT_POLL_READS` times, waiting `PROMPT_POLL_MS` before each, until the box
   * satisfies `wanted`: "seen" when one did, "unseen" when every read showed a box that did not, "unread" at the first
   * screen that could not be read or told, which is never taken for a change.
   */
  private async watch(terminal: string, read: ReadPrompt, wanted: (box: string) => boolean): Promise<"seen" | "unseen" | "unread"> {
    for (let reads = 0; reads < PROMPT_POLL_READS; reads += 1) {
      await new Promise<void>(resolve => this.deps.after(PROMPT_POLL_MS, resolve));
      const reading = await this.reading(terminal, read);
      if (reading.kind === "unknown") return "unread";
      if (wanted(reading.box)) return "seen";
    }
    return "unseen";
  }

  /** What reads the terminal's prompt before this send: only a message that is not a shell command, under the `check` policy, and only where the program has a reader. */
  private readerToCheck(terminal: string, shellPrefix: string | undefined, policy: PromptPolicy): ReadPrompt | undefined {
    return shellPrefix === undefined && policy === "check" ? this.deps.promptReader(terminal) : undefined;
  }

  /** Keeps a message that is not a shell command as pending, so the chat shows it at once; undefined for a shell command. */
  private keepPending(terminal: string, sent: string, files: readonly Attachment[], shellPrefix: string | undefined, shown: Shown | undefined): number | undefined {
    if (shellPrefix !== undefined || shown === undefined) return undefined;
    return this.awaiting.record(terminal, { text: sent.trimEnd(), files: files.map(file => file.name), at: this.deps.now() }, shown);
  }

  /** Reads the terminal's prompt; true when it holds text, which the entry then records for the card to show. */
  private async holdsDraft(terminal: string, entry: Entry, read: ReadPrompt): Promise<boolean> {
    const draft = await this.draftIn(terminal, read);
    if (draft === undefined) return false;
    entry.held = draft;
    return true;
  }

  /** The draft the terminal's prompt holds, read off its screen; undefined when it holds none, cannot be told or the screen cannot be read. */
  private async draftIn(terminal: string, read: ReadPrompt): Promise<Draft | undefined> {
    const reading = await this.reading(terminal, read);
    return reading.kind === "draft" ? reading : undefined;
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
    if (local) return { paths: files.map(file => file.path) };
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
    const cannot = (reason: string): { failure: string } => ({ failure: `${file.name} could not be copied to the terminal's machine: ${reason}` });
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
      return { failure: error instanceof Error ? error.message : String(error) };
    }
  }
}
