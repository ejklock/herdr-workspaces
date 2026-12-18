// The state of the chat's input card: the draft each terminal keeps, which button the card shows, and what pressing it
// runs through `hc`. It imports nothing from Herdr or gpui, so everything outside the process (`hc`) is a fake in its
// tests and the view only draws what `card()` says.
import type { Status } from "./state.ts";

/** What `hc` answered: its exit code and what it printed. */
export type HcAnswer = { code: number; stdout: string; stderr: string };

/** What the composer reaches outside the process through. */
export type ComposerDeps = {
  /** Runs `hc` with the arguments; may reject when it cannot run. */
  hc(args: string[]): Promise<HcAnswer>;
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
  /** What to tell the person to do about the state; undefined when there is nothing to say. */
  hint: string | undefined;
  /** Whether the message goes out as a shell command. */
  shell: boolean;
  /** Why the last press failed; undefined when it did not, and until the person edits the draft. */
  error: string | undefined;
};

const STATE_WORDS: Record<Status, string> = { working: "Working", blocked: "Waiting for you", done: "Done", idle: "Idle" };
const BLOCKED_HINT = "Answer in the terminal.";

/** What one terminal's card keeps while the window lives. */
type Entry = { draft: string; shell: boolean; error: string | undefined };

const hasText = (draft: string): boolean => draft.trim() !== "";

/** Why `hc` failed, in one line: the first line it printed on its error output, else its exit code. */
function reasonOf(answer: HcAnswer): string {
  return answer.stderr.trim().split("\n")[0] || `hc exited with code ${answer.code}`;
}

/**
 * The input cards of every terminal: the draft and shell mode each keeps, and what a press runs.
 *
 * A press while one is in flight for the same terminal is refused, so a message is never sent twice.
 */
export class Composer {
  private readonly deps: ComposerDeps;
  private readonly entries = new Map<string, Entry>();
  private readonly inFlight = new Set<string>();

  /** @param {ComposerDeps} deps - `hc` and the function that says the card changed. */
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
    const entry = this.entries.get(terminal);
    const draft = entry?.draft ?? "";
    const busy = this.inFlight.has(terminal);
    const stop = status === "working" && !hasText(draft);
    return {
      button: stop ? "stop" : "send",
      enabled: !busy && (stop || (status !== "blocked" && hasText(draft))),
      state: STATE_WORDS[status ?? "idle"],
      hint: status === "blocked" ? BLOCKED_HINT : undefined,
      shell: entry?.shell ?? false,
      error: entry?.error,
    };
  }

  /**
   * Presses the card's button: Stop interrupts the agent's turn, Send puts the draft into the terminal. Does nothing
   * when the button is disabled. A send that worked clears the draft (unless more was typed meanwhile) and ends shell
   * mode; a press that failed keeps them and records why.
   *
   * @param {string} terminal - The terminal's address.
   * @param {Status | undefined} status - The agent's status; undefined when it reports none.
   * @param {string} shellPrefix - What the agent expects before a shell command, put before the message in shell mode.
   * @returns {Promise<void>} Settles when the press has ended; never rejects.
   */
  async press(terminal: string, status: Status | undefined, shellPrefix: string): Promise<void> {
    const card = this.card(terminal, status);
    if (!card.enabled) return;
    const entry = this.entry(terminal);
    const sent = entry.draft;
    // The `--` ends `hc`'s options, so a message that starts with a dash is text and never an option.
    const args = card.button === "stop" ? ["interrupt", terminal] : ["send", terminal, "--", `${card.shell ? shellPrefix : ""}${sent}`];
    this.inFlight.add(terminal);
    entry.error = undefined;
    this.deps.changed();
    const failure = await this.run(args);
    this.inFlight.delete(terminal);
    if (failure !== undefined) {
      entry.error = failure;
    } else if (card.button === "send") {
      if (entry.draft === sent) entry.draft = "";
      entry.shell = false;
    }
    this.deps.changed();
  }

  /**
   * What Enter does: sends the draft when Send is what the card shows and works. It never stops the agent, so Enter on
   * an empty draft while the agent works, or pressed again after a send, does nothing; only the Stop button stops.
   *
   * @param {string} terminal - The terminal's address.
   * @param {Status | undefined} status - The agent's status; undefined when it reports none.
   * @param {string} shellPrefix - What the agent expects before a shell command, put before the message in shell mode.
   * @returns {Promise<void>} Settles when the send has ended; never rejects.
   */
  async submit(terminal: string, status: Status | undefined, shellPrefix: string): Promise<void> {
    if (this.card(terminal, status).button !== "send") return;
    await this.press(terminal, status, shellPrefix);
  }

  /**
   * Drops what is kept for the terminals that no longer exist.
   *
   * @param {ReadonlySet<string>} open - The addresses of every terminal that exists.
   */
  forgetClosed(open: ReadonlySet<string>): void {
    for (const terminal of this.entries.keys()) if (!open.has(terminal)) this.entries.delete(terminal);
  }

  private entry(terminal: string): Entry {
    let entry = this.entries.get(terminal);
    if (entry === undefined) {
      entry = { draft: "", shell: false, error: undefined };
      this.entries.set(terminal, entry);
    }
    return entry;
  }

  /** Runs `hc`; answers why it failed, or undefined when it worked. */
  private async run(args: string[]): Promise<string | undefined> {
    try {
      const answer = await this.deps.hc(args);
      return answer.code === 0 ? undefined : reasonOf(answer);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  }
}
