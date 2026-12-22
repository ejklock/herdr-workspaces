// The scroll's commands as the root program reaches the host: the follow of the main scroll area, the session's earlier
// page and the wait before the turns that arrived enter. No adapter throws. It imports nothing from Herdr or the kit, so
// a node test runs it against a scroll handle, a session and a wait that are fakes.
import { ENTER_DELAY_MS } from "@herdr-ade/look";
import type { Adapters } from "@herdr-ade/view-program";
import type { ChatSession } from "#chat-view/session.ts";
import type { Msg } from "#ui/conversation/model.ts";
import type { ScrollCommand, ScrollMsg } from "#ui/scroll/model.ts";

/** What the scroll's commands ask of the screen. */
export type ScrollScreen = {
  /** The scroll of the main area; undefined for a screen that has none. */
  readonly handle: () => { scroll_to_item(index: number): void } | undefined;
  /** The index of the newest item of the area now; undefined while there is no conversation. */
  readonly newestItem: () => number | undefined;
  /** Asks for the draw whose layout consumes what the handle was just asked, where one is worth it. */
  readonly askDraw: () => void;
};

/** What the scroll's commands need of the host. */
export type ScrollDeps = {
  readonly session: Pick<ChatSession, "loadEarlier">;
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
    "scroll.toNewest": ({ type }) =>
      attempt(type, () => {
        const newest = screen.newestItem();
        const handle = screen.handle();
        if (newest === undefined || handle === undefined) return;
        handle.scroll_to_item(newest);
        // This command may run after a draw that was owed when the area was looked at, so no draw would consume it.
        screen.askDraw();
      }),
    "scroll.loadEarlier": ({ type, anchor }) => {
      attempt(type, () => session.loadEarlier());
      return toScroll({ type: "earlierAsked", anchor });
    },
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
