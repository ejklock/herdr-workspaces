// What the mark at the chat pane's bottom right shows about the agent now: Working, Needs you, or Done for a few seconds
// after the chat saw the turn end, whether Herdr then reports it done or idle. The view draws only the kind's mark; the
// words, the turn's time, the sub-agents and the key hint stay in this answer and its tests. An idle agent whose turn the
// chat did not see end, or a turn already ended when the chat opened, draws no pill. Pure: the pill's update passes in the
// status and the clock, and keeps the mark of what this answers.
import type { Status } from "#chat-view/state.ts";
import type { PillMark } from "#ui/pill/model.ts";

/** How long the pill keeps saying Done after the chat saw the turn end, in milliseconds; then it fades out. */
export const DONE_SHOWN_MS = 5000;

/** What the view knows when it draws the pill. */
export type PillInput = {
  /** The agent's status; undefined when it reports none. */
  status: Status | undefined;
  /** When the newest turn started, in milliseconds; null when no line of it says. */
  startedAt: number | null;
  /** When the newest turn's last line was written, in milliseconds; null when no line says. */
  endedAt: number | null;
  /** This computer's clock, in milliseconds. */
  now: number;
  /** When the chat saw the status turn to done or idle from working or needs you; undefined when it has not seen that. */
  doneSince: number | undefined;
  /** How many sub-agents run now. */
  running: number;
  /** Whether the next Esc would interrupt the agent (see `#ui/composer/escape-key.ts`). */
  escInterrupts: boolean;
};

/**
 * The pill to draw: nothing, or its kind (whose mark the view draws), its words, the turn's time, the running
 * sub-agents, the key hint ("Esc interrupt" while the next Esc would interrupt the working agent) and whether it shows.
 */
export type PillView =
  | { kind: "hidden" }
  | {
      kind: "working" | "blocked" | "done";
      label: string;
      time: string | undefined;
      subAgents: string | undefined;
      hint: string | undefined;
      visible: boolean;
    };

/** The key hint the card's status line shows while the next Esc would interrupt the agent. */
export const ESC_HINT = "Esc interrupt";

/** The status change the chat sees between two draws, and the stamp it holds. */
export type DoneSeen = { before: Status | undefined; now: Status | undefined; at: number; since: number | undefined };

const SECOND = 1000;
const MINUTE = 60;
const HOUR = 3600;

/**
 * A turn's time as the pill writes it: "42s", "1m 12s", "1h 5m". A negative span, from an agent's clock that runs
 * ahead of this computer's, reads as nothing.
 *
 * @param {number} milliseconds - The span to write.
 * @returns {string} The span in seconds, minutes and seconds, or hours and minutes.
 */
export function turnTime(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / SECOND));
  if (seconds < MINUTE) return `${seconds}s`;
  if (seconds < HOUR) return `${Math.floor(seconds / MINUTE)}m ${seconds % MINUTE}s`;
  return `${Math.floor(seconds / HOUR)}h ${Math.floor((seconds % HOUR) / MINUTE)}m`;
}

/**
 * The running sub-agents as the pill names them.
 *
 * @param {number} running - How many sub-agents run now.
 * @returns {string | undefined} "1 sub-agent" or "N sub-agents"; undefined while none runs.
 */
function subAgentsLabel(running: number): string | undefined {
  if (running <= 0) return undefined;
  return running === 1 ? "1 sub-agent" : `${running} sub-agents`;
}

/**
 * The turn's time as the input card writes it while the agent works.
 *
 * @param {number} startedAt - When the turn started.
 * @param {number} now - The time now.
 * @returns {string} The time after a dot, such as "· 42s".
 */
export const cardElapsed = (startedAt: number, now: number): string => `· ${turnTime(now - startedAt)}`;

/**
 * The time since the turn started, while it runs.
 *
 * @param {PillInput} input - What the view knows.
 * @returns {string | undefined} The time; undefined when no line says when the turn started.
 */
export function runningTime(input: Pick<PillInput, "startedAt" | "now">): string | undefined {
  return input.startedAt === null ? undefined : turnTime(input.now - input.startedAt);
}

/**
 * What the pill shows for the agent's status and the newest turn.
 *
 * @param {PillInput} input - What the view knows.
 * @returns {PillView} The pill: hidden while the agent is idle with no ended turn seen, says nothing, or ended its turn
 *   before the chat looked;
 *   otherwise its kind and words, shown, or kept while it fades once Done has shown for five seconds.
 */
export function pillView(input: PillInput): PillView {
  const { status } = input;
  if (status === "working") {
    const hint = input.escInterrupts ? ESC_HINT : undefined;
    return {
      kind: "working",
      label: "Working",
      time: runningTime(input),
      subAgents: subAgentsLabel(input.running),
      hint,
      visible: true,
    };
  }
  if (status === "blocked")
    return {
      kind: "blocked",
      label: "Needs you",
      time: runningTime(input),
      subAgents: undefined,
      hint: undefined,
      visible: true,
    };
  if (!turnEnded(status) || input.doneSince === undefined) return { kind: "hidden" };
  const time =
    input.startedAt === null || input.endedAt === null ? undefined : turnTime(input.endedAt - input.startedAt);
  return {
    kind: "done",
    label: "Done",
    time,
    subAgents: undefined,
    hint: undefined,
    visible: input.now - input.doneSince < DONE_SHOWN_MS,
  };
}

/**
 * Whether the status is one an ended turn leaves: done while nobody looked at the agent, or idle, which Herdr reports for
 * a turn that ends while the person looks at it.
 *
 * @param {Status | undefined} status - The agent's status.
 * @returns {boolean} True for done and idle.
 */
function turnEnded(status: Status | undefined): boolean {
  return status === "done" || status === "idle";
}

/**
 * The moment the chat saw the turn end: stamped when the status turns to done or idle from working or needs you, kept
 * while it stays done or idle, and cleared on any other status. An ended turn the chat finds when it first looks is not
 * stamped, so opening the chat on an old turn shows no Done.
 *
 * @param {DoneSeen} seen - The status at the last draw, the status now, the clock and the stamp held.
 * @returns {number | undefined} The stamp to hold; undefined while the status is not an end of turn the chat saw arrive.
 */
export function doneSeenAt(seen: DoneSeen): number | undefined {
  if (!turnEnded(seen.now)) return undefined;
  if (turnEnded(seen.before)) return seen.since;
  return seen.before === "working" || seen.before === "blocked" ? seen.at : undefined;
}

/** Where the pill sits: its distance from the conversation area's bottom and right edges, and its height, in pixels. */
export const PILL_BOX = { inset: 14, height: 30 } as const;

/** The space between the conversation's last row and the pill's top edge, in pixels. */
const PILL_GAP = 10;

/**
 * The height of the spacer that ends the conversation. The chat scrolls that spacer into view to follow the newest turn,
 * which brings its bottom edge to the area's bottom edge, so the spacer and the gap above it keep the last row above the
 * pill at every chat width. It keeps its height while the pill is hidden, so the conversation does not move when the pill
 * shows or fades.
 *
 * @param {number} gapAbove - The space the conversation puts between its last row and the spacer, in pixels.
 * @returns {number} The spacer's height in pixels, at least 1.
 */
export function conversationEndSpacer(gapAbove: number): number {
  return Math.max(1, PILL_BOX.inset + PILL_BOX.height + PILL_GAP - gapAbove);
}

/**
 * What the pill draws, as one word: its kind and whether it shows. The pill draws only its mark, so its words and time
 * are left out, and a tick that moves only the clock gives the same word; the chat draws itself again only when it changes.
 *
 * @param {PillMark} view - The pill now, or its mark alone.
 * @returns {string} "hidden", or the kind and "shown" or "fading": "working:shown", "done:fading".
 */
export function pillShape(view: PillMark): string {
  return view.kind === "hidden" ? "hidden" : `${view.kind}:${view.visible ? "shown" : "fading"}`;
}
