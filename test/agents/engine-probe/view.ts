// The one view both loops draw: twelve cards, each a row with a title, a status line and two actions. It is a function of the
// model; a click sends a message through `send` with the click's own context.
import type { Context, Element } from "gpui-kit";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { TICKING_CARD } from "./program.ts";
import type { Agent, Model, Msg } from "./program.ts";

export type Send = (msg: Msg, cx: Context) => void;

export type ViewHooks = {
  send: Send;
  /** Called each time the root reports its size; the first call stands in for the first paint. */
  laidOut: () => void;
};

/** The status line of a card: its status, its seconds when it is the ticking one, and whether it is pinned or focused. */
function statusLine(agent: Agent, model: Model): string {
  const parts: string[] = [agent.status];
  if (agent.id === TICKING_CARD) parts.push(`${model.seconds}s`);
  if (model.pinned.includes(agent.id)) parts.push("pinned");
  if (model.focused === agent.id) parts.push("focused");
  return parts.join(" · ");
}

/** One action button of a card. */
function action(card: string, label: string, msg: Msg, send: Send): Element {
  return div()
    .id(`${card}-${label.toLowerCase()}`)
    .px(6)
    .py(2)
    .rounded(4)
    .text_size(11)
    .cursor_pointer()
    .on_click((_event, cx) => send(msg, cx))
    .child(label);
}

/** One card: the agent's title over its status line, and the two actions on the right. */
function card(agent: Agent, model: Model, send: Send): Element {
  const id = `card-${agent.id}`;
  return h_flex()
    .id(id)
    .gap(8)
    .px(8)
    .py(6)
    .child(
      v_flex()
        .flex_1()
        .child(div().text_size(12).child(agent.title))
        .child(div().text_size(10).child(statusLine(agent, model))),
    )
    .child(action(id, "Focus", { type: "focus", id: agent.id }, send))
    .child(action(id, "Pin", { type: "pin", id: agent.id }, send));
}

/**
 * Draws the list.
 *
 * @param {Model} model - What to draw.
 * @param {ViewHooks} hooks - Where a click goes, and what to tell when the root is laid out.
 * @returns {Element} The root element of this render pass.
 */
export function agentsView(model: Model, hooks: ViewHooks): Element {
  return v_flex()
    .id("engine-probe-list")
    .size_full()
    .overflow_y_scroll()
    .on_size_change(() => hooks.laidOut())
    .children(model.agents.map((agent) => card(agent, model, hooks.send)));
}
