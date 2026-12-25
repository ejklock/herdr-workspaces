// The scroll areas of the chat, the main conversation's, a sub-agent's and the sub-agents' list's: the kit's handles, kept from one draw to the
// next, what the scroll's watch reads of the one drawn, and the scrolls a draw makes where the program last asked.
import { ScrollHandle } from "gpui-base";
import { AreaWatch } from "#chat-view/scroll.ts";
import type { ChatSession } from "#chat-view/session.ts";
import type { BetweenDraws } from "#ui/conversation/between-draws.ts";
import type { DrawnFrame } from "#ui/conversation/drawn-frame.ts";
import {
  NearWindow,
  type Around,
  type WindowDraw,
  type WindowItem,
  type WindowPart,
} from "#ui/conversation/near-window.ts";
import type { ScrollLook, ScrollModel } from "#ui/scroll/model.ts";
import type { SubAgentModel } from "#ui/sub-agent/model.ts";

/** What a look at the areas reads beside their handles. */
export type AreaLookParts = {
  readonly session: Pick<ChatSession, "state" | "recheckDue">;
  readonly frame: Pick<DrawnFrame, "laidOut" | "mainArea" | "model">;
  readonly between: Pick<BetweenDraws, "pending">;
};

/** The children of an area, and what their heights depend on. */
export type AreaItems = Pick<WindowDraw, "gap" | "stamp" | "now" | "moves"> & { readonly items: readonly WindowItem[] };

/** The scroll areas of one copy of the chat. */
export class ScrollAreas {
  /** The main conversation's area. */
  readonly main = ScrollHandle.new();
  /** The area of the sub-agent shown. */
  readonly subAgent = ScrollHandle.new();
  /** The entries of the list of sub-agents. */
  readonly list = ScrollHandle.new();
  /** Which turns a draw of the main area builds. */
  readonly mainNear = new NearWindow();
  /** Where the look before found the main area, and which scroll a draw made last. */
  private readonly watch = new AreaWatch();
  /** Where the look before found the sub-agent's view, and which scroll a draw of it made last. */
  private readonly subAgentWatch = new AreaWatch();
  /** Whether the main area is still to be drawn whole since a sub-agent's view stood in its place. */
  private returning = false;
  /** The key of the entry highlighted at the last draw, empty while none was; undefined while the list was folded. */
  private listAt: string | undefined;

  /**
   * What the tick of the scroll's watch reads of the chat.
   *
   * @param {AreaLookParts} parts - The session, the frame drawn last and the messages not yet shown.
   * @returns {ScrollLook} Each area now, untracked while the chat is not laid out or draws something else in its place,
   *   the messages not yet shown, whether the session's recheck is due (30 s on one turn, or 3 s after a send the
   *   conversation does not show yet), and whether the main area, on screen, is to build other turns.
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
      nearDue: this.nearDue(frame),
      pending: between.pending(),
      recheckDue: dueKey !== undefined,
      dueBefore: this.watch.dueBefore(dueKey),
    };
  }

  /**
   * Where the area drawn stands, for the glance between two looks.
   *
   * @param {Pick<DrawnFrame, "laidOut" | "mainArea">} frame - The last frame.
   * @returns {readonly number[]} The offset and the heights of the area in the pane; empty before the chat is laid out.
   */
  stands({ laidOut, mainArea }: Pick<DrawnFrame, "laidOut" | "mainArea">): readonly number[] {
    if (!laidOut) return [];
    const area = mainArea ? this.main : this.subAgent;
    return [area.offset().y, area.viewport_size().height, area.content_size().height];
  }

  /**
   * Whether the main area, where it stands now, is to be drawn again for other turns to be built.
   *
   * @param {AreaLookParts["frame"]} frame - The last frame.
   * @returns {boolean} False while the chat is off screen or drew something else in the area's place.
   */
  nearDue({ laidOut, mainArea, model }: AreaLookParts["frame"]): boolean {
    if (!laidOut || !mainArea || !model.onScreen) return false;
    const { main } = this;
    return this.mainNear.due({ offset: main.offset().y, viewport: main.viewport_size().height }, Date.now());
  }

  /**
   * What a draw of the main area builds: the turns around where it takes the area, or around where the area stands.
   *
   * @param {ScrollModel} model - The scroll's part of the model being drawn.
   * @param {AreaItems} given - The turns.
   * @returns {readonly WindowPart[]} The turns to build and the spaces in place of the others.
   */
  mainParts({ scrollTo, pinned }: ScrollModel, given: AreaItems): readonly WindowPart[] {
    const target = this.watch.asked(scrollTo);
    const follows: Around = pinned ? "end" : { offset: this.main.offset().y };
    const around = typeof target === "number" ? { item: target } : follows;
    return this.mainNear.draw(given.items, { ...given, around, viewport: this.main.viewport_size().height });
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
    const child = target === "newest" ? end : this.mainNear.childOf(target);
    if (child !== undefined) this.main.scroll_to_item(child);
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

  /**
   * Takes the list of sub-agents where the person looks: to its newest entry as it unfolds, and to the highlighted one
   * each time the highlight moves. In between it stays where the person scrolled it.
   *
   * @param {readonly string[]} entries - The keys of the entries this draw shows, in order; none while the list is folded.
   * @param {string | undefined} highlighted - The highlighted entry's key; undefined while none is.
   */
  placeList(entries: readonly string[], highlighted: string | undefined): void {
    const before = this.listAt;
    this.listAt = entries.length === 0 ? undefined : (highlighted ?? "");
    if (this.listAt === undefined || this.listAt === before) return;
    if (highlighted !== undefined) this.list.scroll_to_item(entries.indexOf(highlighted));
    else if (before === undefined) this.list.scroll_to_item(entries.length - 1);
  }

  /** Releases the kit's handles. */
  release(): void {
    this.main.release();
    this.subAgent.release();
    this.list.release();
  }
}
