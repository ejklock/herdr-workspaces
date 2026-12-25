// The scroll's `update`: what each look at the main scroll area, the rows of the messages not yet shown, a press of the
// button back and the answers of its commands make of the model, and what a state the session says does to the turns that
// enter and to the place kept. A look that changes neither the rows, whether the area follows nor whether the button shows
// gives back the same model, so nothing is drawn for it. Every scroll of the area is held in the model for a draw to make:
// those a state or a press asks, a change of the rows while the area is followed, and a look that finds a followed area
// short of its end. No command moves the area. Pure: it imports no Herdr and no kit.
import { subAgentsOf, type Turn } from "@herdr-ade/agent-port";
import { landings } from "#chat-view/pending.ts";
import type { SessionState } from "#chat-view/session.ts";
import { sentRowKey } from "#ui/scroll/model.ts";
import type {
  AreaLook,
  AreaStanding,
  FollowAsks,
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
  /** The area is followed and stands short of its end: it is to be taken to the newest row. */
  readonly scrollToBottom: boolean;
  /** The top was reached: ask for earlier turns. */
  readonly askEarlier: boolean;
};

/** Whether the part of an area on screen reaches the end of its content. */
const atEnd = ({ offset, viewport, content }: AreaStanding): boolean => offset + viewport >= content - END_TOLERANCE;

/** An area that grew taller (the input card shrank) is moved up by the layout, not by the person. */
const movedUp = ({ offset, viewport, before }: Pick<AreaLook, "offset" | "viewport" | "before">): boolean =>
  before !== undefined && offset < before.offset - MOVE_TOLERANCE && viewport <= before.viewport + MOVE_TOLERANCE;

/**
 * What a look at an area decides, the main one or a sub-agent's.
 *
 * @param {boolean} pinned - Whether the area followed the newest row until now.
 * @param {Pick<AreaLook, "offset" | "viewport" | "content" | "before">} area - Where the area is, and where it was at
 *   the sample before.
 * @param {boolean} earlierAvailable - Whether earlier turns can be asked for now.
 * @returns {Followed} An area with no size yet decides nothing. A move up unpins; reaching the end pins again; an area
 *   that grew while pinned is scrolled to the newest row; the first sample of a conversation never asks for earlier
 *   turns, for the area has not been scrolled to the end yet.
 */
export function followArea(
  pinned: boolean,
  area: Pick<AreaLook, "offset" | "viewport" | "content" | "before">,
  earlierAvailable: boolean,
): Followed {
  const { offset, viewport, before } = area;
  if (viewport <= 0) return { pinned, jump: !pinned, scrollToBottom: false, askEarlier: false };
  const ends = atEnd(area);
  const follows = ends || (pinned && !movedUp(area));
  return {
    pinned: follows,
    jump: !follows,
    scrollToBottom: follows && !ends,
    askEarlier: earlierAvailable && before !== undefined && offset <= TOP_REACH,
  };
}

/**
 * Which turns have arrived and not yet made their entrance. The turns a conversation opens with, the turns an earlier
 * page puts in front and a conversation that a reset or another session replaces all appear at once, never as arrivals. A
 * turn that takes the place of the row of a message just sent is seen but does not enter: that row did.
 *
 * @param {SeenTurns} arrivals - The turns seen until now.
 * @param {ReadonlySet<string>} entering - The turns still waiting for their entrance.
 * @param {{ ids: readonly string[]; epoch: number; inPlace: ReadonlySet<string> }} now - The ids of the conversation's
 *   turns, the session's epoch, which changes whenever the turns are not simply the old ones plus new ones, and the turns
 *   that take the place of a sent message's row.
 * @returns {{ arrivals: SeenTurns; entering: ReadonlySet<string> }} Both as they are when no id is new.
 */
function observeArrivals(
  arrivals: SeenTurns,
  entering: ReadonlySet<string>,
  {
    ids,
    epoch,
    inPlace,
  }: {
    readonly ids: readonly string[];
    readonly epoch: number;
    readonly inPlace: ReadonlySet<string>;
  },
): { readonly arrivals: SeenTurns; readonly entering: ReadonlySet<string> } {
  if (epoch !== arrivals.epoch) return { arrivals: { epoch, seen: new Set(ids) }, entering: NO_TURNS };
  const fresh = ids.filter((id) => !arrivals.seen.has(id));
  if (fresh.length === 0) return { arrivals, entering };
  return {
    arrivals: { epoch, seen: new Set([...arrivals.seen, ...fresh]) },
    entering: new Set([...entering, ...fresh.filter((id) => !inPlace.has(id))]),
  };
}

/** The turns the messages just sent landed on, which are drawn from now on where their rows were. */
function landedOn(pending: ScrollModel["pending"], turns: readonly Turn[]): ReadonlySet<string> {
  if (pending.length === 0) return NO_TURNS;
  const items = new Set(landings(pending, turns, NO_TURNS).values());
  return new Set(turns.filter(({ items: [first] }) => first !== undefined && items.has(first.id)).map(({ id }) => id));
}

/**
 * The scroll that follows the last one asked, to this target.
 *
 * @param {ScrollIntent | undefined} last - The last scroll asked of an area; undefined before the first.
 * @param {ScrollIntent["target"]} target - Where the next draw is to take the area.
 * @returns {ScrollIntent} The scroll to ask, with the next number.
 */
export const scrollAfter = (last: ScrollIntent | undefined, target: ScrollIntent["target"]): ScrollIntent => ({
  target,
  seq: (last?.seq ?? 0) + 1,
});

/**
 * The state with the next draw asked to take the area to its newest row.
 *
 * @param {Held} model - The state now.
 * @returns {Held} The state that asks it.
 */
export const newestAsked = <Held extends FollowAsks>(model: Held): Held => ({
  ...model,
  scrollTo: scrollAfter(model.scrollTo, "newest"),
});

/**
 * A draw is asked to follow once for where the area stands: one that leaves the area there is not asked for again at each
 * look. An area that the look before found at its end has changed since, so it is asked for even where it stands as it
 * did at the last ask, as after it grew, shrank back and grew to the same height.
 *
 * @param {Held} model - The state now.
 * @param {AreaLook} area - A followed area short of its end, and where the look before found it.
 * @returns {Held} The same state while a draw was already asked for this standing; else one that asks it.
 */
export function followAsked<Held extends FollowAsks>(
  model: Held,
  { offset, viewport, content, before }: AreaLook,
): Held {
  const asked = model.followedAt;
  const rested = before !== undefined && atEnd(before);
  if (!rested && asked?.offset === offset && asked.viewport === viewport && asked.content === content) return model;
  return newestAsked({ ...model, followedAt: { offset, viewport, content } });
}

/** A sub-agent's view stands where the main area is: of the pane's own sub-agent, or of one the conversation names. */
function subAgentStands({ pinned, shown }: ScrollAround["subAgent"], turns: readonly Turn[]): boolean {
  return pinned !== undefined || (shown !== undefined && subAgentsOf(turns).some((agent) => agent.callId === shown));
}

/**
 * @param {ScrollModel} model - The state now.
 * @param {ScrollModel["pending"]} pending - The messages not yet shown, as just read.
 * @param {boolean} laidOut - Whether the chat is laid out; before that no scroll is asked.
 * @returns {ScrollStep} The same state while they are the ones held, by their ids; else the state that holds them, which
 *   asks the draw to follow them while the area is followed, with the times they were sent for the session to hear. A row
 *   that is new enters as a turn that arrived does.
 */
function withRows(model: ScrollModel, pending: ScrollModel["pending"], laidOut: boolean): ScrollStep {
  const held = model.pending;
  if (held.length === pending.length && held.every((message, at) => message.id === pending[at]?.id)) return [model, []];
  const sentAt = pending.map((message) => message.at);
  const told: ScrollCommand = { type: "scroll.awaitSent", sentAt };
  const fresh = laidOut ? pending.filter((message) => !held.some(({ id }) => id === message.id)) : [];
  const enters = fresh.length > 0 && !model.entranceWaiting;
  const next: ScrollModel = {
    ...model,
    pending,
    entering: fresh.length === 0 ? model.entering : new Set([...model.entering, ...fresh.map(sentRowKey)]),
    entranceWaiting: model.entranceWaiting || enters,
  };
  return [laidOut && model.pinned ? newestAsked(next) : next, enters ? [told, { type: "scroll.enter" }] : [told]];
}

function followed(model: ScrollModel, { area }: ScrollLook, { laidOut, session, subAgent }: ScrollAround): ScrollStep {
  if (!laidOut || session.kind !== "conversation" || !area.tracked || subAgentStands(subAgent, session.turns))
    return [model, []];
  const { pinned, jump, scrollToBottom, askEarlier } = followArea(model.pinned, area, session.earlier === "available");
  const commands: ScrollCommand[] = [];
  if (askEarlier) commands.push({ type: "scroll.loadEarlier", anchor: session.turns.length });
  const same = pinned === model.pinned && jump === model.jump;
  const held = same ? model : { ...model, pinned, jump };
  return [scrollToBottom ? followAsked(held, area) : held, commands];
}

/**
 * A tick's look: the rows are taken, a recheck newly due and rows newly near the screen ask for their draw, whatever the
 * chat draws, then the area is followed.
 */
function looked(model: ScrollModel, look: ScrollLook, around: ScrollAround): ScrollStep {
  const [rows, told] = withRows(model, look.pending, around.laidOut);
  const due: ScrollStep[1] = look.recheckDue && !look.dueBefore ? [{ type: "scroll.drawRecheck" }] : [];
  const [next, commands] = followed(rows, look, around);
  const near: ScrollStep[1] = look.nearDue ? [{ type: "scroll.drawNear" }] : [];
  return [next, [...told, ...due, ...near, ...commands]];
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
    case "pending":
      return withRows(model, msg.pending, around.laidOut);
    case "latest":
      return [newestAsked({ ...model, pinned: true, jump: false }), []];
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
  const inPlace = landedOn(scroll.pending, state.turns);
  const turns = observeArrivals(scroll.arrivals, scroll.entering, { ids, epoch: state.epoch, inPlace });
  const enters = laidOut && turns.entering.size > 0 && !scroll.entranceWaiting;
  const { place, target } = placeKept(scroll, state);
  const scrollTo = laidOut && target !== undefined ? scrollAfter(scroll.scrollTo, target) : scroll.scrollTo;
  const entranceWaiting = scroll.entranceWaiting || enters;
  return [{ ...scroll, ...place, ...turns, scrollTo, entranceWaiting }, enters ? [{ type: "scroll.enter" }] : []];
}
