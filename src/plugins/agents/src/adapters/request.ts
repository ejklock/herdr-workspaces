// The request card as the root program reaches the host: the read of the agent's screen and the answer, each run by the
// desk, and the own-words field, moved by its handle. When the screen is read is decided here: the card asks at every
// tick, and the read is made only once one is due. It imports nothing from Herdr or the kit, so a node
// test runs it against a desk and a field that are fakes.
import type { Adapters } from "@herdr-ade/view-program";
import type { AnswerOutcome, RequestDesk } from "#chat-view/requests.ts";
import type { Msg } from "#ui/conversation/model.ts";
import type { RequestHostCommand, RequestMsg } from "#ui/request/model.ts";

/** The part of the field for the person's own words that the commands act on, as the kit's text state names it. */
export type OwnField = { focus(): void; value(): string; set_value(text: string): void };

/** What the card's commands need of the host. */
export type RequestDeps = {
  readonly desk: Pick<RequestDesk, "look" | "answer">;
  /** The terminal the card acts for now; undefined while it acts for none. */
  readonly terminal: () => string | undefined;
  readonly ownField: OwnField;
  /** The time the reads of the screen are spaced by. */
  readonly now: () => number;
  /** Where the line about a read or an answer that threw is written. */
  readonly report: (message: string) => void;
};

/** How often the screen of an agent that waits for the person is read for its request, in milliseconds. */
const REQUEST_LOOK_MS = 1000;
/** How soon after an answer went out the screen is read again, for the next page or the agent's going on, in milliseconds. */
const REQUEST_AGAIN_MS = 300;

const toRequest = (msg: RequestMsg): Msg => ({ type: "request", msg });

/** What was thrown, as the reason an answer's note gives. */
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * The adapters of the request card's commands. A read is made only when none is on its way and one is due: 1000 ms after
 * the last one began, 300 ms after an answer that was sent, and at once after an answer that was not; a read not made
 * answers nothing. A read that is made and an answer end in a message even when the desk throws, so the card never waits
 * for one that is not coming; an answer that went out also empties the own field as it arrives. A failed read is written
 * only when its reason is not the one written last. The others act on the field at once and answer nothing.
 *
 * @param {RequestDeps} deps - The desk, the terminal, the own-words field, the time and where a failure is written.
 * @returns {Adapters<RequestHostCommand, Msg>} One adapter for each command of the card.
 */
export function requestAdapters(deps: RequestDeps): Adapters<RequestHostCommand, Msg> {
  const { desk, terminal: shownNow, ownField, now, report } = deps;
  const failed = (command: string, error: unknown): void => report(`The command "${command}" failed: ${String(error)}`);
  /** An empty field is left alone. */
  const clearOwn = (): void => {
    if (ownField.value() !== "") ownField.set_value("");
  };
  let reading = false;
  let dueAt = 0;
  let readFailure: string | undefined;
  const answered = (outcome: AnswerOutcome): Msg => {
    dueAt = outcome.kind === "sent" ? now() + REQUEST_AGAIN_MS : now();
    return toRequest({ type: "answered", outcome });
  };
  return {
    "request.look": async ({ type, terminal, turns }) => {
      if (reading || now() < dueAt) return undefined;
      reading = true;
      dueAt = now() + REQUEST_LOOK_MS;
      try {
        const request = await desk.look(terminal, turns);
        return toRequest({ type: "looked", terminal, request, current: shownNow() });
      } catch (error) {
        if (String(error) !== readFailure) failed(type, error);
        readFailure = String(error);
        return toRequest({ type: "lookFailed" });
      } finally {
        reading = false;
      }
    },
    "request.answer": async ({ type, terminal, request, answer, turns }) => {
      try {
        const outcome = await desk.answer(terminal, request, answer, turns);
        // Emptied as the answer arrives: a command runs after a draw, and that draw would show sent words still in the field.
        if (outcome.kind === "sent") clearOwn();
        return answered(outcome);
      } catch (error) {
        failed(type, error);
        return answered({ kind: "failed", reason: reasonOf(error) });
      }
    },
    "request.focusOwn": () => ownField.focus(),
    "request.clearOwn": clearOwn,
  };
}
