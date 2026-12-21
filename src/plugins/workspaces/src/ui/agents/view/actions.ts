// The hover actions on an agent's card: Chat (only where the agents plugin is installed), Terminal and Pin.

import { div, svg, type Element } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { AgentFact, Theme } from "#ui/agents/model.ts";
import type { Dispatch } from "#ui/agents/view/scene.ts";
import { ACTION, chromeIcon, ownIcon } from "#ui/agents/view/tokens.ts";

/** A small icon button on a card; its click does not reach the card's own click. */
function actionButton(t: Theme, id: string, tip: string, iconPath: string, act: () => void): Element {
  return div()
    .id(id)
    .flex_none()
    .p(ACTION.pad)
    .rounded(ACTION.radius)
    .text_color(t.dim)
    .cursor_pointer()
    .hover((s) => s.bg(t.hover).text_color(t.foreground))
    .tooltip(tip)
    .on_click((_e, cx) => {
      cx.stop_propagation();
      act();
    })
    .child(svg(iconPath).size(ACTION.iconSize));
}

/** The button that pins an agent to the top of the list, or unpins it. */
export function pinButton(t: Theme, agent: AgentFact, isPinned: boolean, dispatch: Dispatch): Element {
  return actionButton(
    t,
    `pin-${agent.address}`,
    isPinned ? "Unpin" : "Pin to the top",
    chromeIcon(isPinned ? "pin-off" : "pin"),
    () => dispatch({ type: "togglePin", address: agent.address }),
  );
}

/**
 * The task card's hover actions. An agent shown in its chat (`chat`) has the chat pane as its pane: Chat focuses it, and
 * Terminal turns it back into the terminal.
 *
 * @param {Theme} t - The theme.
 * @param {AgentFact} agent - The agent, whose pane takes the focus.
 * @param {{ chat: boolean, isPinned: boolean }} where - Whether the chat toggle is in the layout, and whether the agent is pinned.
 * @param {Dispatch} dispatch - Sends a message to the program.
 * @returns {Element} The actions.
 */
export function cardActions(
  t: Theme,
  agent: AgentFact,
  { chat, isPinned }: { chat: boolean; isPinned: boolean },
  dispatch: Dispatch,
): Element {
  const pane = agent.pane;
  const inChat = Boolean(agent.chat);
  return h_flex()
    .flex_none()
    .gap(ACTION.gap)
    .items_center()
    .when(chat, (el) =>
      el.child(
        actionButton(t, `chat-${agent.address}`, "Chat", ownIcon("message-square"), () => {
          if (pane !== null) dispatch({ type: "showChat", pane, inChat });
        }),
      ),
    )
    .child(
      actionButton(t, `terminal-${agent.address}`, "Terminal", ownIcon("terminal"), () => {
        if (pane !== null) dispatch({ type: "showTerminal", pane, inChat });
      }),
    )
    .child(pinButton(t, agent, isPinned, dispatch));
}
