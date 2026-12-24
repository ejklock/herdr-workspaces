// The two scroll areas of the chat, the main conversation's and a sub-agent's: the kit's handles, kept from one draw to the
// next, what the scroll's watch reads of the one drawn, and the scrolls a draw makes where the program last asked.
import { ScrollHandle } from "gpui-base";
import { AreaWatch } from "#chat-view/scroll.ts";
import type { ChatSession } from "#chat-view/session.ts";
import type { BetweenDraws } from "#ui/conversation/between-draws.ts";
import type { DrawnFrame } from "#ui/conversation/drawn-frame.ts";
import type { ScrollLook, ScrollModel } from "#ui/scroll/model.ts";
import type { SubAgentModel } from "#ui/sub-agent/model.ts";

/** What a look at the areas reads beside their handles. */
export type AreaLookParts = {
  readonly session: Pick<ChatSession, "state" | "recheckDue">;
  readonly frame: Pick<DrawnFrame, "laidOut" | "mainArea" | "model">;
  readonly between: Pick<BetweenDraws, "pending">;
};

/** The scroll areas of one copy of the chat. */
export class ScrollAreas {
  /** The main conversation's area. */
  readonly main = ScrollHandle.new();
  /** The area of the sub-agent shown. */
  readonly subAgent = ScrollHandle.new();
  /** Where the look before found the main area, and which scroll a draw made last. */
  private readonly watch = new AreaWatch();
  /** Where the look before found the sub-agent's view, and which scroll a draw of it made last. */
  private readonly subAgentWatch = new AreaWatch();
  /** Whether the main area is still to be drawn whole since a sub-agent's view stood in its place. */
  private returning = false;

  /**
   * What the tick of the scroll's watch reads of the chat.
   *
   * @param {AreaLookParts} parts - The session, the frame drawn last and the messages not yet shown.
   * @returns {ScrollLook} Each area now, untracked while the chat is not laid out or draws something else in its place,
   *   the messages not yet shown, and whether the session's recheck is due: 30 s on one turn, or 3 s after a send the
   *   conversation does not show yet.
   */
  look({ session, frame, between }: AreaLookParts): ScrollLook {
    const state = session.state();
    const kindAndEpoch = state.kind === "conversation" ? `${state.kind} ${state.epoch}` : state.kind;
    const drawn = frame.laidOut && frame.mainArea;
    const { shown } = frame.model.subAgent;
    const inPlace = frame.laidOut && !frame.mainArea && shown !== undefined && state.kind === "conversation";
    const dueKey = frame.laidOut ? session.recheckDue() : undefined;
    return {
      area: this.watch.look(kindAndEpoch, drawn ? this.main : undefined),
      subAgentArea: this.subAgentWatch.look(`${kindAndEpoch} ${shown}`, inPlace ? this.subAgent : undefined),
      pending: between.pending(),
      recheckDue: dueKey !== undefined,
      dueBefore: this.watch.dueBefore(dueKey),
    };
  }

  /**
   * Takes the main area where the scroll's part last asked, once. It is the only scroll of the main area, and it runs as
   * the area is built, so the layout of the same draw moves it and the index is one of the rows that draw built. A scroll
   * to the newest row asked before the person scrolled up is not made. A conversation that comes back from a sub-agent's
   * lacking blocks is laid out shorter for that draw, which takes the area up: where it stood before is forgotten, so the
   * next look does not take that for the person scrolling up. The same goes for the sub-agent's view, which this draw
   * leaves out.
   *
   * @param {ScrollModel} model - The scroll's part of the model being drawn.
   * @param {number} end - The index of the marker under the rows this draw built, which is how many they are.
   * @param {boolean} whole - Whether the draw holds every block; one that does not leaves the scroll to the next, which
   *   comes right after it with the rows at their heights.
   */
  placeMain({ scrollTo, pinned }: ScrollModel, end: number, whole: boolean): void {
    this.subAgentWatch.forget();
    if (!whole && this.returning) this.watch.forget();
    if (!whole) return;
    this.returning = false;
    const target = this.watch.due(scrollTo);
    if (target === undefined || (target === "newest" && !pinned)) return;
    this.main.scroll_to_item(target === "newest" ? end : target);
  }

  /**
   * Takes a sub-agent's view to its newest row where its part of the program last asked, once. It is the only scroll of
   * that view, and it runs as the view is built, so the index is one of the rows that draw built. One asked before the
   * person scrolled up is not made.
   *
   * @param {SubAgentModel} model - The sub-agent's part of the model being drawn.
   * @param {number} end - The index of the marker under the rows this draw built, which is how many they are.
   * @param {boolean} whole - Whether the draw holds every block, as for the main area.
   */
  placeSubAgent({ scrollTo, following }: SubAgentModel, end: number, whole: boolean): void {
    this.returning = true;
    if (whole && this.subAgentWatch.due(scrollTo) !== undefined && following) this.subAgent.scroll_to_item(end);
  }

  /** Releases the kit's handles. */
  release(): void {
    this.main.release();
    this.subAgent.release();
  }
}
