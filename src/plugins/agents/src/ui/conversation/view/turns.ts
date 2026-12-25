// What the two conversations of the chat are drawn with, the main one and a sub-agent's: one draw's model, theme and column,
// and from them what the drawing of the turns, of the sub-agents and of the pictures asks and sends, and which turns are drawn.
import { div, type Element, type Entity } from "gpui-kit";
import type { Palette } from "@herdr-ade/look";
import type { ImageReference, SubAgent } from "@herdr-ade/agent-port";
import { imageKey } from "#chat-view/images.ts";
import type { TurnRows } from "#chat-view/rows.ts";
import type { ChatState } from "#chat-view/state.ts";
import { MAIN_ENTRY } from "#chat-view/subagent-keys.ts";
import { conversationLook, type ColumnWidth } from "#kernel/options.ts";
import { highlightedIn } from "#ui/composer/list-update.ts";
import type { Model } from "#ui/conversation/model.ts";
import type { NearWindow, WindowPart } from "#ui/conversation/near-window.ts";
import type { AreaItems } from "#ui/conversation/view/areas.ts";
import type { ChromeEnv } from "#ui/conversation/view/chrome.ts";
import { drawTurn, type DrawEnv } from "#ui/conversation/view/draw.ts";
import { SPACE } from "#ui/conversation/view/primitives.ts";
import type { BlockDraw } from "#ui/blocks/slots.ts";
import type { BlockScrolls } from "#ui/blocks/view/block-view.ts";
import type { ChatHandles } from "#ui/conversation/view/handles.ts";
import type { InputAreaParts } from "#ui/conversation/view/input-area.ts";
import type { ImagesMsg } from "#ui/images/model.ts";
import type { ImageEnv } from "#ui/images/view/draw-images.ts";
import type { SubAgentEnv, SubAgentListView } from "#ui/sub-agent/view/draw-subagents.ts";

/** A sub-agent's turns are drawn in place, with no entrance. */
const NOTHING_ENTERS: ReadonlySet<string> = new Set();

/** What the main conversation's turns have that a sub-agent's have not. */
type MainTurns = {
  readonly entering: ReadonlySet<string>;
  readonly near: Pick<NearWindow, "measured"> | undefined;
};

/** One draw of the chat. */
export type ChatDraw = {
  readonly model: Model;
  readonly handles: ChatHandles;
  readonly palette: Palette;
  /** The chat column's largest width. */
  readonly width: ColumnWidth;
  /** The terminal's agent. */
  readonly chat: ChatState;
};

/**
 * What a draw mounts where words move with the clock.
 *
 * @param {ChatHandles["clocks"]} clocks - The small views of this copy.
 * @returns {InputAreaParts["ticking"]} Answers for a place, unique in one draw, its small view once it is made, else the
 *   words now.
 */
const tickingIn =
  (clocks: ChatHandles["clocks"]) =>
  (key: string, read: () => string): Entity | string => {
    const slot = clocks.slot(key, read);
    return typeof slot === "string" ? slot : slot.entity;
  };

/** What a draw mounts for a block of the conversation: its small view, or nothing until it is made. */
const blockIn =
  (blocks: ChatHandles["blocks"]) =>
  (place: string, stamp: string, draw: BlockDraw<Element, BlockScrolls>): Element | Entity | undefined => {
    const slot = blocks.slot(place, stamp, draw);
    return slot !== undefined && "entity" in slot ? slot.entity : slot;
  };

/** What the frame around the content is drawn with. */
export const chromeEnv = ({ palette, handles: { frame } }: ChatDraw): ChromeEnv => ({
  palette,
  send: (msg) => frame.send(msg),
});

/** What the input area is drawn through. */
export const inputParts = ({ handles }: ChatDraw): InputAreaParts => ({
  ...handles,
  ticking: tickingIn(handles.clocks),
});

/** What the drawing of the sub-agents, their list and their rows, asks and does. */
export const subAgentEnv = ({ model: { app }, handles, palette, width }: ChatDraw): SubAgentEnv => ({
  palette,
  width,
  look: conversationLook(app.options),
  mono: app.mono,
  now: Date.now(),
  ticking: tickingIn(handles.clocks),
  live: (callId) => handles.session.subAgentLive(callId),
  choose: (callId) => handles.between.choose(callId),
});

/**
 * How the list of sub-agents stands at this draw: folded, unless the person unfolded it or the keys highlight an entry.
 * Its scroll follows the highlight.
 *
 * @param {ChatDraw} draw - The draw.
 * @param {readonly SubAgent[]} agents - The sub-agents the list holds.
 * @param {string | undefined} chosen - The call id of the sub-agent shown; undefined while the main agent is.
 * @returns {SubAgentListView} What the list is drawn with.
 */
export function subAgentListView(
  { model, handles: { areas, frame } }: ChatDraw,
  agents: readonly SubAgent[],
  chosen: string | undefined,
): SubAgentListView {
  const entries = [MAIN_ENTRY, ...agents.map((agent) => agent.callId)];
  const highlighted = highlightedIn(model.composer, entries);
  const open = model.subAgent.listOpen || highlighted !== undefined;
  areas.placeList(open ? entries : [], highlighted);
  return {
    chosen,
    highlighted,
    open,
    scroll: areas.list,
    fold: () => frame.send({ type: "subAgent", msg: { type: "list", open: !open } }),
  };
}

/**
 * What the drawing asks about the pictures of the source shown, answered by the pictures' part of the model: drawing one
 * changes nothing, and a press sends the part a message.
 */
function imageEnv({ model, handles: { frame } }: ChatDraw): ImageEnv {
  const { states, open, appeared } = model.images;
  const send = (msg: ImagesMsg): void => frame.send({ type: "images", msg });
  return {
    stateOf: (reference) => states.get(imageKey(reference)) ?? { kind: "loading" },
    retry: (reference) => send({ type: "retry", reference }),
    isOpen: (reference) => open.has(imageKey(reference)),
    toggle: (reference) => send({ type: "toggled", reference }),
    appeared: (reference) => appeared.has(imageKey(reference)),
  };
}

/**
 * What the drawing of the turns needs, for the main conversation and a sub-agent's alike, whose columns are one width.
 *
 * @param {ChatDraw} draw - The draw.
 * @param {MainTurns} [main] - The turns that enter and what takes the height of each; nothing for a sub-agent's, which
 *   are drawn in place and all of them.
 * @returns {DrawEnv} The colors, what is open and measured, and what a press or a measure does.
 */
export function turnsEnv(
  draw: ChatDraw,
  { entering, near }: MainTurns = { entering: NOTHING_ENTERS, near: undefined },
): DrawEnv {
  const { model, handles } = draw;
  const { frame, rows, sizes } = handles;
  const { zoom } = model.app;
  const subAgents = subAgentEnv(draw);
  return {
    palette: subAgents.palette,
    width: subAgents.width,
    look: subAgents.look,
    mono: subAgents.mono,
    disclosure: model.disclosure,
    mounted: rows.mounted,
    heights: sizes.heights,
    entering,
    toggle: (row) => frame.send({ type: "rows", msg: { type: "toggled", row } }),
    measured: (id, height, cx) => {
      if (sizes.tookHeight(id, height, zoom)) cx.notify();
    },
    column: sizes.column,
    turnMeasured: (id, { width, height }, cx) => {
      near?.measured(id, height / zoom, Date.now());
      if (sizes.tookColumn(width, zoom)) cx.notify();
    },
    images: imageEnv(draw),
    subAgents,
    block: blockIn(handles.blocks),
  };
}

/**
 * The children of a conversation's scroll area as its window takes them.
 *
 * @param {ChatDraw} draw - The draw.
 * @param {readonly TurnRows[]} turns - The turns, in order.
 * @returns {AreaItems} One item per turn, what every height depends on, and which turns may change height unasked.
 */
export function turnItems({ model, handles, width }: ChatDraw, turns: readonly TurnRows[]): AreaItems {
  const { app, disclosure, images } = model;
  const loads = (picture: ImageReference): boolean =>
    (images.states.get(imageKey(picture)) ?? { kind: "loading" }).kind === "loading";
  return {
    items: turns.map((turn) => ({ id: turn.id, of: turn })),
    gap: SPACE.section,
    stamp: [handles.sizes.column, width, app.zoom, app.mono, conversationLook(app.options)].join("|"),
    now: Date.now(),
    moves: (index) => {
      const turn = turns[index];
      return turn !== undefined && handles.rows.movesByItself(turn, disclosure, loads);
    },
  };
}

/**
 * Draws the turns near the screen, and a space in place of each run of the others.
 *
 * @param {DrawEnv} env - What the drawing of the turns needs.
 * @param {readonly TurnRows[]} turns - Every turn, in order.
 * @param {readonly WindowPart[]} parts - What the area's window has this draw build.
 * @returns {Element[]} One child of the scroll area per part.
 */
export function drawNearTurns(env: DrawEnv, turns: readonly TurnRows[], parts: readonly WindowPart[]): Element[] {
  return parts.flatMap((part) => {
    if (part.kind === "space") return [div().id(part.id).w_full().h(part.height).flex_shrink_0()];
    const turn = turns[part.index];
    return turn === undefined ? [] : [drawTurn(env, turn, part.least)];
  });
}
