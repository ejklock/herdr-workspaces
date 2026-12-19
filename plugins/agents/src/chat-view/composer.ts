// The state of the chat's input card: the draft and the attached files each terminal keeps, which button the card shows,
// and what pressing it runs through `hc`. It imports nothing from Herdr or gpui, so everything outside the process
// (`hc`, the files, the clock) is a fake in its tests and the view only draws what `card()` says.
import { landedPath } from "../helper/runner.ts";
import { addAttachment, messageOf, removeAttachment, type Attachment } from "./attachments.ts";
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
};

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
};

const STATE_WORDS: Record<Status, string> = { working: "Working", blocked: "Waiting for you", done: "Done", idle: "Idle" };
const BLOCKED_HINT = "Answer in the terminal.";
const SHELL_FILES_HINT = "Shell mode sends a command; turn it off to send files";
const LOCATION_UNKNOWN = "it is not known whether the terminal runs on this computer";

/** What one terminal's card keeps while the window lives. `noticeId` tells a notice from an earlier one of the same words. */
type Entry = { draft: string; shell: boolean; error: string | undefined; chips: readonly Attachment[]; notice: string | undefined; noticeId: number };

/** What the card reads for a terminal nothing was typed, attached or switched for; it is only read, never changed. */
const UNTOUCHED: Readonly<Entry> = { draft: "", shell: false, error: undefined, chips: [], notice: undefined, noticeId: 0 };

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

  /** @param {string} terminal - The terminal whose shell mode is switched. */
  toggleShell(terminal: string): void {
    const entry = this.entry(terminal);
    entry.shell = !entry.shell;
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
   * @param {string} terminal - The terminal's address.
   * @param {Status | undefined} status - The agent's status; undefined when it reports none.
   * @param {string} shellPrefix - What the agent expects before a shell command, put before the message in shell mode.
   * @param {Shown | undefined} shown - What the chat shows at the press; with none the message is not kept as pending.
   * @returns {Promise<void>} Settles when the press has ended; never rejects.
   */
  async press(terminal: string, status: Status | undefined, shellPrefix: string, shown?: Shown): Promise<void> {
    const card = this.card(terminal, status);
    if (!card.enabled) return;
    const entry = this.entry(terminal);
    this.inFlight.add(terminal);
    entry.error = undefined;
    this.deps.changed();
    const failure = card.button === "stop" ? await this.run(["interrupt", terminal]) : await this.send(terminal, entry, card.shell ? shellPrefix : undefined, shown);
    this.inFlight.delete(terminal);
    entry.error = failure;
    this.deps.changed();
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

  private entry(terminal: string): Entry {
    let entry = this.entries.get(terminal);
    if (entry === undefined) {
      entry = { draft: "", shell: false, error: undefined, chips: [], notice: undefined, noticeId: 0 };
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
   * @returns {Promise<string | undefined>} Why it failed; undefined when it worked.
   */
  private async send(terminal: string, entry: Entry, shellPrefix: string | undefined, shown: Shown | undefined): Promise<string | undefined> {
    const sent = entry.draft;
    const files = entry.chips;
    const pending = shellPrefix === undefined && shown !== undefined
      ? this.awaiting.record(terminal, { text: sent.trimEnd(), files: files.map(file => file.name), at: this.deps.now() }, shown)
      : undefined;
    const failure = await this.deliver(terminal, sent, files, shellPrefix);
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
  private async deliver(terminal: string, sent: string, files: readonly Attachment[], shellPrefix: string | undefined): Promise<string | undefined> {
    const landed = await this.landed(terminal, files);
    if ("failure" in landed) return landed.failure;
    return this.run(["send", terminal, "--", `${shellPrefix ?? ""}${messageOf(sent, landed.paths)}`]);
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
