// What the two conversations of the chat are drawn with, the main one and a sub-agent's: one draw's model, theme and column,
// and from them what the drawing of the turns, of the sub-agents and of the pictures asks and sends.
import type { Element, Entity } from "gpui-kit";
import type { Palette } from "@herdr-ade/look";
import type { SubAgent } from "@herdr-ade/agent-port";
import { imageKey } from "#chat-view/images.ts";
import type { ChatState } from "#chat-view/state.ts";
import { MAIN_ENTRY } from "#chat-view/subagent-keys.ts";
import { conversationLook, type ColumnWidth } from "#kernel/options.ts";
import { highlightedIn } from "#ui/composer/list-update.ts";
import type { Model } from "#ui/conversation/model.ts";
import type { ChromeEnv } from "#ui/conversation/view/chrome.ts";
import type { DrawEnv } from "#ui/conversation/view/draw.ts";
import type { BlockDraw } from "#ui/blocks/slots.ts";
import type { BlockScrolls } from "#ui/blocks/view/block-view.ts";
import type { ChatHandles } from "#ui/conversation/view/handles.ts";
import type { InputAreaParts } from "#ui/conversation/view/input-area.ts";
import type { ImagesMsg } from "#ui/images/model.ts";
import type { ImageEnv } from "#ui/images/view/draw-images.ts";
import type { SubAgentEnv, SubAgentListView } from "#ui/sub-agent/view/draw-subagents.ts";

/** A sub-agent's turns are drawn in place, with no entrance. */
const NOTHING_ENTERS: ReadonlySet<string> = new Set();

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
 * @param {ReadonlySet<string>} [entering] - The turns that enter; none by default, as a sub-agent's are drawn in place.
 * @returns {DrawEnv} The colors, what is open and measured, and what a press or a measure does.
 */
export function turnsEnv(draw: ChatDraw, entering: ReadonlySet<string> = NOTHING_ENTERS): DrawEnv {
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
    columnMeasured: (width, cx) => {
      if (sizes.tookColumn(width, zoom)) cx.notify();
    },
    images: imageEnv(draw),
    subAgents,
    block: blockIn(handles.blocks),
  };
}
