// The messages a person has just sent from the input card, shown at the end of the conversation until the transcript
// holds them. Each is kept from the press, with the newest time the loaded transcript held then, and lands on the turn
// the agent wrote for it: one led by a person message with the same text that starts after that time. Only the
// transcript's own times are compared, so an agent on another machine, whose clock is not ours, lands its messages too;
// the local clock only ends a message that never lands.
import type { Turn } from "@herdr-ade/agent-port";

/** How long a pending message is kept when the transcript never shows it, by the local clock. */
const EXPIRY_MS = 30_000;

/**
 * How long a pending message that stopped being drawn (after 30 s) stays in the list, hidden, as the message a late
 * person message lands on. A message the agent writes late, such as one queued while it worked, would otherwise land on
 * the next pending message with the same text and take its bubble away early. The wait is bounded so a message that
 * never lands does not claim a person message of the same text that someone types ten minutes later.
 */
const CLAIM_HORIZON_MS = 600_000;

/**
 * How far before the press a turn may have started and still be the message, when the transcript held no time at the
 * press (an empty window). Nothing then says when the agent's clock stood, so the press's own time stands in for it; a
 * turn older than that by more than this slack is an older turn that was loaded, and not the message.
 */
const EMPTY_WINDOW_SLACK_MS = 300_000;

/** What the person sent and when it was sent, as the composer reports it. */
export type PendingInput = {
  /** The draft as typed. */
  text: string;
  /** The names of the files that went with it. */
  files: readonly string[];
  /** The press, by the local clock, in milliseconds. */
  at: number;
  /**
   * Whether it went after a draft the terminal's prompt held (Send anyway): the agent then receives the draft, a line
   * break and the message as one person message. Absent for a message sent alone.
   */
  overDraft?: boolean;
};

/** A message that has been sent and that the transcript does not hold yet. */
export type PendingMessage = PendingInput & {
  /** Stable for as long as the message is pending, and apart from every other message's. */
  id: number;
  /** The newest time (start or end of any loaded turn) the transcript held at the press; undefined for an empty window. */
  baseline: number | undefined;
};

/**
 * What the chat shows of one session: which session it is (a value: `sessionKey`), its loaded turns and `askedAt`, the
 * time by the local clock the helper was asked for the reading that told the chat the terminal is in that session;
 * absent when that is not known.
 */
export type Shown = { session: string; turns: readonly Turn[]; askedAt?: number };

/**
 * Which session a source is, as a value: the chat builds a new source object every time it follows a session again (when
 * the person looks at another terminal and comes back), so the object cannot tell whether the session changed. A
 * terminal is shown one session at a time, so the machine and the transcript tell it.
 *
 * @param {{ target: { machine: string | null }; transcript: string }} source - Where the shown conversation lies.
 * @returns {string} The same string for the same machine and transcript, and another for any other.
 */
export function sessionKey(source: { target: { machine: string | null }; transcript: string }): string {
  return JSON.stringify([source.target.machine, source.transcript]);
}

/**
 * What the messages not yet shown are judged against: the loaded turns, which session they belong to, by its value, and
 * when the copy asked for the reading that told it that session.
 *
 * @param {{ source: Parameters<typeof sessionKey>[0]; turns: readonly Turn[]; askedAt?: number }} conversation - The conversation shown.
 * @returns {Shown} What the shared composer judges them by.
 */
export const shownOf = ({
  source,
  turns,
  askedAt,
}: {
  readonly source: Parameters<typeof sessionKey>[0];
  readonly turns: readonly Turn[];
  readonly askedAt?: number | undefined;
}): Shown => ({ session: sessionKey(source), turns, ...(askedAt === undefined ? {} : { askedAt }) });

/**
 * The newest time the transcript holds in the loaded turns.
 *
 * @param {readonly Turn[]} turns - The conversation's turns.
 * @returns {number | undefined} The latest start or end of any turn, in milliseconds; undefined when no turn has a time.
 */
export function newestTime(turns: readonly Turn[]): number | undefined {
  let newest: number | undefined;
  for (const turn of turns) {
    for (const time of [turn.startedAt, turn.endedAt])
      if (time !== null && (newest === undefined || time > newest)) newest = time;
  }
  return newest;
}

const normalized = (text: string): string => text.replace(/\r\n/g, "\n").trim();

/**
 * What a turn's person message says; undefined when the turn has no person message, and when any part of it was left out
 * by the reader helper: the text that is there is then not all of the message, so it cannot be compared with what was
 * sent (it would let "ok" land on a long message that starts with "ok", and let a message with files and no text land
 * on a body that is nothing but left-out parts).
 */
function personText(turn: Turn): string | undefined {
  const first = turn.items[0];
  if (first?.kind !== "person") return undefined;
  let text = "";
  for (const part of first.body) {
    if (part.kind !== "text") return undefined;
    text += part.text;
  }
  return normalized(text);
}

/**
 * The texts a person message offers as the message: the whole of it, and for a message sent over a draft also what
 * follows each line break, since the message starts on a line of its own after the draft.
 */
function candidates(message: PendingMessage, text: string): string[] {
  if (message.overDraft !== true) return [text];
  const after: string[] = [text];
  for (let at = text.indexOf("\n"); at !== -1; at = text.indexOf("\n", at + 1))
    after.push(normalized(text.slice(at + 1)));
  return after;
}

/** Whether the turn can be the message: it started after the baseline, and says what the message said. */
function lands(message: PendingMessage, turn: Turn, text: string): boolean {
  if (turn.startedAt === null) return false;
  if (
    message.baseline === undefined
      ? turn.startedAt < message.at - EMPTY_WINDOW_SLACK_MS
      : turn.startedAt <= message.baseline
  )
    return false;
  const draft = normalized(message.text);
  const says = (candidate: string): boolean =>
    message.files.length === 0 ? candidate === draft : candidate !== "" && candidate.startsWith(draft);
  return candidates(message, text).some(says);
}

/**
 * Which pending messages have landed in the turns, and on which person message. Pure: it changes nothing it is given and
 * answers the same for the same arguments. The messages are taken oldest first, and each person message lands at most
 * one of them, so two equal messages need two person messages.
 *
 * @param {readonly PendingMessage[]} messages - The pending messages, oldest first.
 * @param {readonly Turn[]} turns - The conversation's loaded turns.
 * @param {ReadonlySet<string>} claimed - The ids of the person messages that already landed a message.
 * @returns {Map<number, string>} The id of each landed message, with the id of the person message it landed on.
 */
export function landings(
  messages: readonly PendingMessage[],
  turns: readonly Turn[],
  claimed: ReadonlySet<string>,
): Map<number, string> {
  const landed = new Map<number, string>();
  const taken = new Set(claimed);
  for (const message of messages) {
    for (const turn of turns) {
      const first = turn.items[0];
      const text = personText(turn);
      if (first === undefined || text === undefined || taken.has(first.id) || !lands(message, turn, text)) continue;
      taken.add(first.id);
      landed.set(message.id, first.id);
      break;
    }
  }
  return landed;
}

/** One terminal's messages, oldest first (the ones past 30 s hidden); the session they were sent in; the person messages that landed one. */
type Waiting = { session: string; messages: PendingMessage[]; claimed: Set<string> };

/** The pending messages of each terminal, in the order sent. */
export class PendingMessages {
  private readonly waiting = new Map<string, Waiting>();
  private ids = 0;

  /**
   * Keeps a message at the press, after those still pending.
   *
   * @param {string} terminal - The terminal's address.
   * @param {PendingInput} message - What is being sent.
   * @param {Shown} shown - What the chat shows at the press.
   * @returns {number} The message's id, to withdraw it if the send fails.
   */
  record(terminal: string, message: PendingInput, shown: Shown): number {
    this.ids += 1;
    const kept: PendingMessage = { ...message, id: this.ids, baseline: newestTime(shown.turns) };
    const waiting = this.waiting.get(terminal);
    if (waiting === undefined || waiting.session !== shown.session) {
      this.waiting.set(terminal, { session: shown.session, messages: [kept], claimed: new Set() });
    } else {
      waiting.messages.push(kept);
    }
    return kept.id;
  }

  /**
   * Takes back a message whose send or file copy failed.
   *
   * @param {string} terminal - The terminal's address.
   * @param {number} id - What `record` answered.
   */
  withdraw(terminal: string, id: number): void {
    const waiting = this.waiting.get(terminal);
    if (waiting === undefined) return;
    waiting.messages = waiting.messages.filter((message) => message.id !== id);
    if (waiting.messages.length === 0) this.waiting.delete(terminal);
  }

  /**
   * Forgets and claims against what the draw of the conversation shows; `rows` is the read. A message that landed is
   * forgotten and never comes back, the person message it landed on is claimed while the terminal still has a message in
   * the list, so a later look cannot land another on it, and one older than `CLAIM_HORIZON_MS` is forgotten.
   *
   * A list sent in another session than the one shown is forgotten only when the copy learned its session
   * (`shown.askedAt`) strictly after the list's newest send: each copy of the chat learns on its own which session the
   * terminal is in, so one that learned it earlier may still show a session that was left. A tie or an unknown time keeps
   * the list. A kept list is not shown for that session, and stays until a copy that learned another session later draws,
   * a message is recorded in another session or the terminal closes. A message sent from a copy that still shows a left
   * session replaces the list, as `record` does for any other session.
   *
   * @param {string} terminal - The terminal's address.
   * @param {Shown} shown - What the drawing copy shows.
   * @param {number} now - The local time, in milliseconds, by which a message's age is judged.
   */
  forgetAndClaim(terminal: string, shown: Shown, now: number): void {
    const waiting = this.waiting.get(terminal);
    if (waiting === undefined) return;
    if (waiting.session !== shown.session) {
      const { askedAt } = shown;
      if (askedAt !== undefined && waiting.messages.every((message) => askedAt > message.at))
        this.waiting.delete(terminal);
      return;
    }
    const landed = landings(waiting.messages, shown.turns, waiting.claimed);
    for (const item of landed.values()) waiting.claimed.add(item);
    waiting.messages = waiting.messages.filter(
      (message) => !landed.has(message.id) && now - message.at < CLAIM_HORIZON_MS,
    );
    if (waiting.messages.length === 0) this.waiting.delete(terminal);
  }

  /**
   * The messages to draw at the end of the terminal's conversation, oldest first: the ones of the session shown that have
   * not landed and are not yet 30 s old. It forgets and claims none, so a copy of the chat that shows another
   * conversation of the terminal takes nothing from the copy the messages were sent in.
   *
   * @param {string} terminal - The terminal's address.
   * @param {Shown} shown - What the copy that reads shows.
   * @param {number} now - The local time, in milliseconds, by which a message's age is judged.
   * @returns {PendingMessage[]} The messages; none when they were sent in another session than the one shown.
   */
  rows(terminal: string, shown: Shown, now: number): PendingMessage[] {
    const waiting = this.waiting.get(terminal);
    if (waiting?.session !== shown.session) return [];
    const landed = landings(waiting.messages, shown.turns, waiting.claimed);
    return waiting.messages.filter((message) => !landed.has(message.id) && now - message.at < EXPIRY_MS);
  }

  /** @param {ReadonlySet<string>} open - The addresses of every terminal that exists; the others' messages are dropped. */
  forgetClosed(open: ReadonlySet<string>): void {
    for (const terminal of this.waiting.keys()) if (!open.has(terminal)) this.waiting.delete(terminal);
  }
}
