// The scroll's `update`: what each look at the main scroll area, a press of the button back and the answers of its
// commands make of the model, and what a state the session says does to the turns that enter and to the place kept. A
// look that changes neither whether the area follows nor whether the button shows gives back the same model, so nothing
// is drawn for it. The scrolls a state or a press asks are held in the model for the draw to make; only the scroll of a
// look is a command. Pure: it imports no Herdr and no kit.
import { subAgentsOf, type Turn } from "@herdr-ade/agent-port";
import type { SessionState } from "#chat-view/session.ts";
import type {
  AreaLook,
  ScrollCommand,
  ScrollIntent,
  ScrollLook,
  ScrollModel,
  ScrollMsg,
  ScrollStep,
  SeenTurns,
} from "#ui/scroll/model.ts";
import type { SubAgentModel } from "#ui/sub-agent/model.ts";

/** What the rest of the program says when the scroll takes a message. */
export type ScrollAround = {
  readonly laidOut: boolean;
  readonly session: SessionState;
  readonly subAgent: Pick<SubAgentModel, "pinned" | "shown">;
};

/** A view within this many pixels of the end is at the end, as the handle's own rule says. */
const END_TOLERANCE = 1;

/** A move up of less than this is the layout settling, not the person scrolling. */
const MOVE_TOLERANCE = 0.5;

/** The top is reached within this many pixels of it. */
const TOP_REACH = 8;

const NO_TURNS: ReadonlySet<string> = new Set();

type Conversation = Extract<SessionState, { kind: "conversation" }>;

/** What one sample of the area decides. */
type Followed = {
  /** Whether the area follows the newest row from now on. */
  readonly pinned: boolean;
  /** Whether the button back to the newest row shows. */
  readonly jump: boolean;
  /** The content grew under a pinned area: scroll to the newest row again. */
  readonly scrollToBottom: boolean;
  /** The top was reached: ask for earlier turns. */
  readonly askEarlier: boolean;
};

/** An area that grew taller (the input card shrank) is moved up by the layout, not by the person. */
const movedUp = ({ offset, viewport, before }: Pick<AreaLook, "offset" | "viewport" | "before">): boolean =>
  before !== undefined && offset < before.offset - MOVE_TOLERANCE && viewport <= before.viewport + MOVE_TOLERANCE;

/**
 * @param {boolean} pinned - Whether the area followed the newest row until now.
 * @param {Pick<AreaLook, "offset" | "viewport" | "content" | "before">} area - Where the area is, and where it was at
 *   the sample before.
 * @param {boolean} earlierAvailable - Whether earlier turns can be asked for now.
 * @returns {Followed} An area with no size yet decides nothing. A move up unpins; reaching the end pins again; an area
 *   that grew while pinned is scrolled to the newest row; the first sample of a conversation never asks for earlier
 *   turns, for the area has not been scrolled to the end yet.
 */
function followArea(
  pinned: boolean,
  area: Pick<AreaLook, "offset" | "viewport" | "content" | "before">,
  earlierAvailable: boolean,
): Followed {
  const { offset, viewport, content, before } = area;
  if (viewport <= 0) return { pinned, jump: !pinned, scrollToBottom: false, askEarlier: false };
  const atEnd = offset + viewport >= content - END_TOLERANCE;
  const follows = atEnd || (pinned && !movedUp(area));
  return {
    pinned: follows,
    jump: !follows,
    scrollToBottom: follows && !atEnd,
    askEarlier: earlierAvailable && before !== undefined && offset <= TOP_REACH,
  };
}

/**
 * Which turns have arrived and not yet made their entrance. The turns a conversation opens with, the turns an earlier
 * page puts in front and a conversation that a reset or another session replaces all appear at once, never as arrivals.
 *
 * @param {SeenTurns} arrivals - The turns seen until now.
 * @param {ReadonlySet<string>} entering - The turns still waiting for their entrance.
 * @param {{ ids: readonly string[]; epoch: number }} now - The ids of the conversation's turns, and the session's epoch,
 *   which changes whenever the turns are not simply the old ones plus new ones.
 * @returns {{ arrivals: SeenTurns; entering: ReadonlySet<string> }} Both as they are when no id is new.
 */
function observeArrivals(
  arrivals: SeenTurns,
  entering: ReadonlySet<string>,
  { ids, epoch }: { readonly ids: readonly string[]; readonly epoch: number },
): { readonly arrivals: SeenTurns; readonly entering: ReadonlySet<string> } {
  if (epoch !== arrivals.epoch) return { arrivals: { epoch, seen: new Set(ids) }, entering: NO_TURNS };
  const fresh = ids.filter((id) => !arrivals.seen.has(id));
  if (fresh.length === 0) return { arrivals, entering };
  return {
    arrivals: { epoch, seen: new Set([...arrivals.seen, ...fresh]) },
    entering: new Set([...entering, ...fresh]),
  };
}

/** The scroll that follows the last one asked, to this target. */
const scrollAfter = (last: ScrollIntent | undefined, target: ScrollIntent["target"]): ScrollIntent => ({
  target,
  seq: (last?.seq ?? 0) + 1,
});

/** A sub-agent's view stands where the main area is: of the pane's own sub-agent, or of one the conversation names. */
function subAgentStands({ pinned, shown }: ScrollAround["subAgent"], turns: readonly Turn[]): boolean {
  return pinned !== undefined || (shown !== undefined && subAgentsOf(turns).some((agent) => agent.callId === shown));
}

function looked(model: ScrollModel, { area }: ScrollLook, { laidOut, session, subAgent }: ScrollAround): ScrollStep {
  if (!laidOut || session.kind !== "conversation" || !area.tracked || subAgentStands(subAgent, session.turns))
    return [model, []];
  const { pinned, jump, scrollToBottom, askEarlier } = followArea(model.pinned, area, session.earlier === "available");
  const commands: ScrollCommand[] = [];
  if (scrollToBottom) commands.push({ type: "scroll.toNewest" });
  if (askEarlier) commands.push({ type: "scroll.loadEarlier", anchor: session.turns.length });
  const same = pinned === model.pinned && jump === model.jump;
  return [same ? model : { ...model, pinned, jump }, commands];
}

/**
 * The state after a message, and what the host is to do.
 *
 * @param {ScrollModel} model - The state now.
 * @param {ScrollMsg} msg - What happened.
 * @param {ScrollAround} around - Whether the chat is laid out, the session's state and the sub-agent shown.
 * @returns {ScrollStep} The state that follows and the commands in order; a look or an ask that changes nothing gives
 *   back the same model.
 */
export function updateScroll(model: ScrollModel, msg: ScrollMsg, around: ScrollAround): ScrollStep {
  switch (msg.type) {
    case "look":
      return looked(model, msg.look, around);
    case "latest":
      return [{ ...model, pinned: true, jump: false, scrollTo: scrollAfter(model.scrollTo, "newest") }, []];
    case "earlierAsked":
      return [model.anchor === msg.anchor ? model : { ...model, anchor: msg.anchor }, []];
    case "entranceStarted":
      return [{ ...model, entering: NO_TURNS, entranceWaiting: false }, []];
  }
}

/** The place to keep as a conversation's state arrives, and where the draw is to take the area to keep it. */
function placeKept(
  { pinned, epoch, anchor }: ScrollModel,
  state: Conversation,
): {
  readonly place: Pick<ScrollModel, "pinned" | "epoch" | "anchor">;
  readonly target: ScrollIntent["target"] | undefined;
} {
  const renewed = state.epoch !== epoch;
  const follows = pinned || (renewed && anchor === undefined);
  const kept = renewed || state.earlier !== "loading" ? undefined : anchor;
  const place = { pinned: follows, epoch: state.epoch, anchor: kept };
  if (follows) return { place, target: "newest" };
  if (!renewed || anchor === undefined) return { place, target: undefined };
  return { place, target: Math.max(0, state.turns.length - anchor) };
}

/**
 * What a state the session says does to the scroll: the turns that arrived wait for one entrance, and the area is kept at
 * the newest row when it follows it, or at the turn the person was at when earlier turns came in. A state with no
 * conversation has the area follow again, with no button.
 *
 * @param {ScrollModel} scroll - The state before.
 * @param {SessionState} state - What the session says now.
 * @param {boolean} laidOut - Whether the chat is laid out; before that no scroll and no command is asked.
 * @returns {ScrollStep} The state that follows and the commands in order.
 */
export function arrived(scroll: ScrollModel, state: SessionState, laidOut: boolean): ScrollStep {
  if (state.kind !== "conversation") return [{ ...scroll, pinned: true, jump: false }, []];
  const ids = state.turns.map((turn) => turn.id);
  const turns = observeArrivals(scroll.arrivals, scroll.entering, { ids, epoch: state.epoch });
  const enters = laidOut && turns.entering.size > 0 && !scroll.entranceWaiting;
  const { place, target } = placeKept(scroll, state);
  const scrollTo = laidOut && target !== undefined ? scrollAfter(scroll.scrollTo, target) : scroll.scrollTo;
  const entranceWaiting = scroll.entranceWaiting || enters;
  return [{ ...scroll, ...place, ...turns, scrollTo, entranceWaiting }, enters ? [{ type: "scroll.enter" }] : []];
}
