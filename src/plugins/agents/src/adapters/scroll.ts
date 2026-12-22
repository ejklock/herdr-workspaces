// The scroll's commands as the root program reaches the host: the session's earlier page, the times of the messages it
// does not show yet, the draw a due recheck needs and the wait before the turns that arrived enter. No command moves the
// scroll area: the draw does. No adapter throws. It imports nothing from Herdr or the kit, so a node test runs it against
// a session, a screen and a wait that are fakes.
import { ENTER_DELAY_MS } from "@herdr-ade/look";
import type { Adapters } from "@herdr-ade/view-program";
import type { ChatSession } from "#chat-view/session.ts";
import type { Msg } from "#ui/conversation/model.ts";
import type { ScrollCommand, ScrollMsg } from "#ui/scroll/model.ts";

/** What the scroll's commands ask of the screen. */
export type ScrollScreen = {
  /** Asks for the draw a due recheck needs, wherever the area stands. */
  readonly askRecheckDraw: () => void;
};

/** What the scroll's commands need of the host. */
export type ScrollDeps = {
  readonly session: Pick<ChatSession, "loadEarlier" | "awaitSent">;
  readonly screen: ScrollScreen;
  readonly sleep: (ms: number) => Promise<void>;
  /** Where the line about a command that threw is written. */
  readonly report: (message: string) => void;
};

const toScroll = (msg: ScrollMsg): Msg => ({ type: "scroll", msg });

/**
 * The adapters of the scroll's commands. The ask for earlier turns and the wait answer however they went. A failure is
 * written only when its reason is not the one written last for that command.
 *
 * @param {ScrollDeps} deps - The session, the screen, the wait and where a failure is written.
 * @returns {Adapters<ScrollCommand, Msg>} One adapter for each command of the scroll.
 */
export function scrollAdapters(deps: ScrollDeps): Adapters<ScrollCommand, Msg> {
  const { session, screen, sleep, report } = deps;
  const failures = new Map<ScrollCommand["type"], string>();
  const attempt = (command: ScrollCommand["type"], act: () => void): void => {
    try {
      act();
    } catch (error) {
      const reason = String(error);
      if (failures.get(command) !== reason) report(`The command "${command}" failed: ${reason}`);
      failures.set(command, reason);
    }
  };
  return {
    "scroll.loadEarlier": ({ type, anchor }) => {
      attempt(type, () => session.loadEarlier());
      return toScroll({ type: "earlierAsked", anchor });
    },
    "scroll.awaitSent": ({ type, sentAt }) => attempt(type, () => session.awaitSent(sentAt)),
    "scroll.drawRecheck": ({ type }) => attempt(type, () => screen.askRecheckDraw()),
    "scroll.enter": async () => {
      try {
        await sleep(ENTER_DELAY_MS);
      } catch {
        // A wait that fails ends the entrance too: no turn is left drawn at its start.
      }
      return toScroll({ type: "entranceStarted" });
    },
  };
}
