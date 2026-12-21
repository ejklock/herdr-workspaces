// The request card as the root program reaches the host: the read of the agent's screen and the answer, each run by the
// desk and answered with a message whatever it comes to, and the keyboard, the own-words field and the draw, each a call
// of the screen. It imports nothing from Herdr or the kit, so a node test runs it against a desk and a screen that are fakes.
import type { AgentRequest } from "@herdr-ade/agent-port";
import type { Adapters } from "@herdr-ade/view-program";
import type { RequestDesk } from "#chat-view/requests.ts";
import type { Msg } from "#ui/conversation/model.ts";
import type { RequestHostCommand, RequestMsg } from "#ui/request/model.ts";

/** What the card's commands ask of the screen. */
export type RequestScreen = {
  /** The terminal the chat shows now; undefined while it shows none. */
  readonly terminal: () => string | undefined;
  /** Gives the keyboard to the card of the request, or back from a card that went, where `request` is undefined. */
  readonly takeKeyboard: (request: AgentRequest | undefined) => void;
  /** Gives the keyboard to the field for the person's own words. */
  readonly focusOwn: () => void;
  /** Empties that field; one already empty is left alone. */
  readonly clearOwn: () => void;
  /** Asks for a draw. */
  readonly redraw: () => void;
};

/** What the card's commands need of the host. */
export type RequestDeps = {
  readonly desk: Pick<RequestDesk, "look" | "answer">;
  readonly screen: RequestScreen;
  /** The time an answer is said to have come to its end at. */
  readonly now: () => number;
  /** Where the line about a read or an answer that threw is written. */
  readonly report: (message: string) => void;
};

const toRequest = (msg: RequestMsg): Msg => ({ type: "request", msg });

/** What was thrown, as the reason an answer's note gives. */
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * The adapters of the request card's commands. A read and an answer end in a message even when the desk throws, so the
 * card never waits for one that is not coming; an answer that went out also empties the own field as it arrives. The
 * others act on the screen at once and answer nothing.
 *
 * @param {RequestDeps} deps - The desk, the screen, the time and where a failure is written.
 * @returns {Adapters<RequestHostCommand, Msg>} One adapter for each command of the card.
 */
export function requestAdapters(deps: RequestDeps): Adapters<RequestHostCommand, Msg> {
  const { desk, screen, now, report } = deps;
  const failed = (command: string, error: unknown): void => report(`The command "${command}" failed: ${String(error)}`);
  return {
    "request.look": async ({ type, terminal, turns }) => {
      try {
        const request = await desk.look(terminal, turns);
        return toRequest({ type: "looked", terminal, request, current: screen.terminal() });
      } catch (error) {
        failed(type, error);
        return toRequest({ type: "lookFailed" });
      }
    },
    "request.answer": async ({ type, terminal, request, answer, turns }) => {
      try {
        const outcome = await desk.answer(terminal, request, answer, turns);
        // Emptied as the answer arrives: a command runs after a draw, and that draw would show sent words still in the field.
        if (outcome.kind === "sent") screen.clearOwn();
        return toRequest({ type: "answered", outcome, now: now() });
      } catch (error) {
        failed(type, error);
        return toRequest({ type: "answered", outcome: { kind: "failed", reason: reasonOf(error) }, now: now() });
      }
    },
    "request.takeKeyboard": ({ request }) => screen.takeKeyboard(request),
    "request.focusOwn": () => screen.focusOwn(),
    "request.clearOwn": () => screen.clearOwn(),
    "request.redraw": () => screen.redraw(),
  };
}
