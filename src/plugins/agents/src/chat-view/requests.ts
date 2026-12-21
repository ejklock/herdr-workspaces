// Reads what the agent of a terminal waits for and gives it the person's answer, through the agent's request adapter.
// An answer goes out only while the terminal still shows the request the person answered: the screen is read again just
// before the keys, and a request that changed or went away in between gets no key at all. An answer in several steps
// (a key that opens a field, then the words) sends each later step only once the screen shows what it waits for, and
// sends nothing more when the screen does not show it within a short while. It imports nothing from Herdr, so `hc` is
// a fake in its tests.
import type { Turn } from "@herdr-ade/agent-port/conversation.ts";
import type { AgentRequest, KeyStep, RequestAdapter, RequestAnswer } from "@herdr-ade/agent-port/request.ts";
import type { HcAnswer } from "./composer.ts";

/**
 * What an answer came to: its keys were sent; the terminal shows another request or none, so nothing was sent; the
 * adapter cannot give that answer with keys, so nothing was sent; or `hc` failed, and why.
 */
export type AnswerOutcome =
  | { kind: "sent" }
  | { kind: "changed" }
  | { kind: "refused" }
  | { kind: "failed"; reason: string };

/** What the desk reaches outside the process through. */
export type RequestDeskDeps = {
  /** Runs `hc` with the arguments; may reject when it cannot run. */
  hc(args: string[]): Promise<HcAnswer>;
  /** The request adapter of the agent in the terminal; undefined for an agent whose requests the chat cannot read. */
  adapterFor(terminal: string): RequestAdapter | undefined;
  /** Waits the milliseconds between two readings of the screen. */
  sleep(ms: number): Promise<void>;
};

/** How often, and how far apart, the screen is read for what a later step waits for: about two seconds in all. */
const STEP_READS = 20;
const STEP_PAUSE_MS = 100;

export class RequestDesk {
  private readonly deps: RequestDeskDeps;

  constructor(deps: RequestDeskDeps) {
    this.deps = deps;
  }

  /**
   * What the agent of the terminal waits for now.
   *
   * @param {string} terminal - The terminal's address.
   * @param {readonly Turn[]} turns - The conversation's turns, which the adapter reads the open call from.
   * @returns {Promise<AgentRequest | undefined>} The request its screen shows; undefined when it shows none, the screen
   *   cannot be read or the agent has no request adapter. Never rejects.
   */
  async look(terminal: string, turns: readonly Turn[]): Promise<AgentRequest | undefined> {
    const adapter = this.deps.adapterFor(terminal);
    if (adapter === undefined) return undefined;
    const screen = await this.screen(terminal);
    return screen === undefined ? undefined : adapter.read(screen, turns);
  }

  /**
   * Gives the agent the answer, when its screen still shows the request answered.
   *
   * @param {string} terminal - The terminal's address.
   * @param {AgentRequest} request - The request as the card showed it to the person.
   * @param {RequestAnswer} answer - The person's answer.
   * @param {readonly Turn[]} turns - The conversation's turns.
   * @returns {Promise<AnswerOutcome>} Whether the keys went out; never rejects.
   */
  async answer(
    terminal: string,
    request: AgentRequest,
    answer: RequestAnswer,
    turns: readonly Turn[],
  ): Promise<AnswerOutcome> {
    const adapter = this.deps.adapterFor(terminal);
    if (adapter === undefined) return { kind: "refused" };
    const screen = await this.screen(terminal);
    const now = screen === undefined ? undefined : adapter.read(screen, turns);
    if (now === undefined || now.same !== request.same) return { kind: "changed" };
    const steps = adapter.keys(now, answer);
    if (steps === undefined) return { kind: "refused" };
    for (const step of steps) {
      if (step.when !== undefined && !(await this.shows(terminal, adapter, turns, step.when)))
        return { kind: "changed" };
      const failure = await this.press(terminal, step);
      if (failure !== undefined) return { kind: "failed", reason: failure };
    }
    return { kind: "sent" };
  }

  /** Whether the screen comes to show a request the test accepts, read again until it does or the wait is over. */
  private async shows(
    terminal: string,
    adapter: RequestAdapter,
    turns: readonly Turn[],
    accepts: (request: AgentRequest) => boolean,
  ): Promise<boolean> {
    for (let read = 0; read < STEP_READS; read += 1) {
      if (read > 0) await this.deps.sleep(STEP_PAUSE_MS);
      const screen = await this.screen(terminal);
      const now = screen === undefined ? undefined : adapter.read(screen, turns);
      if (now !== undefined && accepts(now)) return true;
    }
    return false;
  }

  /** Presses the step's keys; why it failed, or undefined when they went out. */
  private async press(terminal: string, step: KeyStep): Promise<string | undefined> {
    const sent = await this.ask(["keys", terminal, ...step.keys]);
    if ("failure" in sent) return sent.failure;
    return sent.answer.code === 0
      ? undefined
      : sent.answer.stderr.trim() || sent.answer.stdout.trim() || `hc keys exited with ${sent.answer.code}`;
  }

  /** The terminal's screen as text; undefined when it cannot be read. */
  private async screen(terminal: string): Promise<string | undefined> {
    const read = await this.ask(["read", terminal]);
    return "failure" in read || read.answer.code !== 0 ? undefined : read.answer.stdout;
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
