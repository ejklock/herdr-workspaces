// A sub-agent's conversation: its header, the prompt the main agent gave it on a card of its own, its turns as the main
// conversation's are drawn, and while it runs a footer that says so. Under it the input card, which still writes to the main
// agent, and the list; a pane opened for the sub-agent has neither.
import { div } from "gpui-kit";
import type { Element } from "gpui-kit";
import { v_flex } from "gpui-base";
import type { SubAgent } from "@herdr-ade/agent-port";
import type { ChatRows } from "#chat-view/rows.ts";
import type { SessionState } from "#chat-view/session.ts";
import type { ListKey } from "#chat-view/subagent-keys.ts";
import { listedSubAgents } from "#chat-view/subagent-lines.ts";
import { subAgentPlace, subAgentViewParts } from "#kernel/options.ts";
import { LIST_ACTIONS, LIST_PANE_CONTEXT } from "#ui/composer/view/card.ts";
import { HEADER_HEIGHT, quietLine, SIDE_PADDING } from "#ui/conversation/view/chrome.ts";
import { drawParts } from "#ui/conversation/view/near-items.ts";
import { drawTurn } from "#ui/conversation/view/draw.ts";
import { inputArea } from "#ui/conversation/view/input-area.ts";
import { EMPTY_CONVERSATION } from "#ui/conversation/view/main-conversation.ts";
import { SPACE } from "#ui/conversation/view/primitives.ts";
import {
  inputParts,
  subAgentEnv,
  subAgentListView,
  turnItems,
  turnsEnv,
  type ChatDraw,
} from "#ui/conversation/view/turns.ts";
import { conversationEndSpacer } from "#ui/pill/running-pill.ts";
import { drawPill } from "#ui/pill/view/draw-pill.ts";
import {
  drawPromptCard,
  drawSubAgentFoot,
  drawSubAgentHeader,
  drawSubAgentList,
  drawWorkingFooter,
} from "#ui/sub-agent/view/draw-subagents.ts";

const FINDING_SUB_AGENT = "Finding the sub-agent…";

/** A sub-agent's turns are drawn in place, with no entrance. */
const NOTHING_ENTERS: ReadonlySet<string> = new Set();

/** The prompt's card among the children of the area. */
const PROMPT = "prompt";

type ViewParts = ReturnType<typeof subAgentViewParts>;

/** The prompt's card and the turns after it, those near the screen. */
function nearRows(draw: ChatDraw, prompt: string | undefined, turns: ChatRows): Element[] {
  const { model, handles } = draw;
  const { areas } = handles;
  const given = turnItems(draw, turns);
  const over = prompt === undefined ? [] : [{ id: PROMPT, of: prompt }];
  const parts = areas.subAgentParts(model.subAgent, {
    ...given,
    items: [...over, ...given.items],
    moves: (index) => given.moves(index - over.length),
  });
  const env = turnsEnv(draw, { entering: NOTHING_ENTERS, near: areas.subAgent.near });
  return drawParts(parts, env.near.ahead, (part) => {
    const turn = turns[part.index - over.length];
    if (turn !== undefined) return drawTurn(env, turn, part);
    if (prompt === undefined) return undefined;
    const card = drawPromptCard(subAgentEnv(draw), prompt);
    return (part.least === undefined ? card : card.min_h(part.least)).on_size_change(({ height }) =>
      areas.subAgent.near.measured(PROMPT, height / model.app.zoom, Date.now()),
    );
  });
}

/** The rows of a sub-agent's conversation: the prompt's card, its turns, a line while it is not read, and its footer. */
function subAgentRows(draw: ChatDraw, agent: SubAgent): Element[] {
  const { prompt, turns, unread } = draw.handles.rows.subAgentContent(agent);
  const content = nearRows(draw, prompt, turns);
  if (unread) content.push(quietLine(draw.palette, agent.state === "running" ? FINDING_SUB_AGENT : EMPTY_CONVERSATION));
  content.push(...drawWorkingFooter(subAgentEnv(draw), agent));
  return content;
}

/** The rows in their scroll area, which its part of the program takes to the newest one. */
function rowsArea(draw: ChatDraw, agent: SubAgent): Element {
  const { model, handles } = draw;
  const content = subAgentRows(draw, agent);
  handles.frame.area = "subAgent";
  handles.areas.placeSubAgent(model.subAgent, content.length, handles.blocks.whole);
  // Part of the marker, not a padding of the area, as in the main conversation: showing the marker is then the end.
  const marker = conversationEndSpacer(SPACE.section) + SPACE.medium;
  return handles.areas.subAgent.drawn({
    id: "chat-sub-agent-scroll",
    whole: handles.blocks.whole,
    rows: content,
    column: (shown) =>
      v_flex()
        .items_center()
        .px(SIDE_PADDING)
        .pt(SPACE.large)
        .gap(SPACE.section)
        .children([...shown])
        .child(div().id("chat-sub-agent-bottom").w_full().h(marker).flex_shrink_0()),
  });
}

/** The sub-agent's header, with the way back to the main agent and the button that opens it in a pane, where they apply. */
function header(draw: ChatDraw, agent: SubAgent, openInPane: boolean): Element {
  const { model, handles } = draw;
  const { frame, between } = handles;
  return drawSubAgentHeader(
    subAgentEnv(draw),
    {
      back: model.subAgent.pinned === undefined ? () => between.choose(undefined) : undefined,
      openInPane: openInPane
        ? () => frame.send({ type: "subAgent", msg: { type: "paneButton", callId: agent.callId } })
        : undefined,
    },
    agent,
    HEADER_HEIGHT,
  );
}

/** What stands under the sub-agent's rows: the input card and the list, or the list alone at the foot, or nothing. */
function under(draw: ChatDraw, view: Conversation, agent: SubAgent, { card, list }: ViewParts): Element[] {
  const { model, palette, width } = draw;
  const listed = listedSubAgents(view.turns);
  const drawn = card ? inputArea(inputParts(draw), model, view, { palette, width }) : [];
  if (list === "none") return drawn;
  const drawList = list === "foot" ? drawSubAgentFoot : drawSubAgentList;
  drawn.push(...drawList(subAgentEnv(draw), listed, subAgentListView(draw, listed, agent.callId)));
  return drawn;
}

/** In place of the pane no field is drawn, so the view holds the keyboard and takes the list's keys itself. */
function keyed(shown: Element, { frame, keyboard, presses }: ChatDraw["handles"]): Element {
  frame.attach("pane");
  const view = shown.id("chat-sub-agent-pane").track_focus(keyboard.pane).key_context(LIST_PANE_CONTEXT);
  for (const key of Object.keys(LIST_ACTIONS) as ListKey[])
    view.on_action(LIST_ACTIONS[key], () => presses.paneListKey(key));
  return view;
}

type Conversation = Extract<SessionState, { kind: "conversation" }>;

/**
 * Draws a sub-agent's conversation.
 *
 * @param {ChatDraw} draw - The draw.
 * @param {Conversation} view - The main conversation, which names the sub-agent.
 * @param {SubAgent} agent - The sub-agent shown.
 * @returns {Element} The header, the conversation and what stands under it.
 */
export function drawSubAgentConversation(draw: ChatDraw, view: Conversation, agent: SubAgent): Element {
  const { model, handles, palette, width } = draw;
  const area = rowsArea(draw, agent);
  const parts = subAgentViewParts({
    place: subAgentPlace(model.app.options),
    pinned: model.subAgent.pinned !== undefined,
    terminalKnown: model.terminal !== undefined,
  });
  const shown = v_flex()
    .size_full()
    .child(header(draw, agent, parts.openInPane))
    .child(
      v_flex()
        .relative()
        .flex_1()
        .min_h(0)
        .child(area)
        // As in the main conversation: what came near the screen is in the very next frame.
        .on_scroll_wheel((_event, cx) => {
          if (handles.areas.nearDue(handles.frame)) cx.notify();
        })
        .children(drawPill(palette, model.pill.mark, { column: width, sidePadding: SIDE_PADDING })),
    )
    .children(under(draw, view, agent, parts));
  return parts.keys === "view" ? keyed(shown, handles) : shown;
}
