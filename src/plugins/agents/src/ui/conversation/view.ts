// What the chat view's root program draws: the conversation of the sub-agent chosen, the main conversation, or what the chat
// says when it has none, inside the chat's root. The frame takes the model first, for the code that runs until the next draw.
import type { Element } from "gpui-kit";
import { Palette } from "@herdr-ade/look";
import type { SessionState } from "#chat-view/session.ts";
import { chatStateOf } from "#chat-view/state.ts";
import { chatWidth, columnWidth, conversationLook } from "#kernel/options.ts";
import type { Model, Msg } from "#ui/conversation/model.ts";
import { drawMessage, drawRoot, type RootEvents } from "#ui/conversation/view/chrome.ts";
import type { ChatHandles } from "#ui/conversation/view/handles.ts";
import { drawMainConversation } from "#ui/conversation/view/main-conversation.ts";
import { drawSubAgentConversation } from "#ui/conversation/view/sub-agent-conversation.ts";
import { chromeEnv, type ChatDraw } from "#ui/conversation/view/turns.ts";
import { pinnedStep, SUB_AGENT_MISSING } from "#ui/sub-agent/pinned.ts";

/** What a pane opened for a sub-agent says while the main conversation does not name it. */
const unnamed = (view: Extract<SessionState, { kind: "conversation" }>): SessionState =>
  pinnedStep(false, view.earlier).show === "missing"
    ? { kind: "stopped", text: SUB_AGENT_MISSING.headline, hint: SUB_AGENT_MISSING.hint }
    : { kind: "finding" };

/**
 * What the chat draws inside its root. A pane opened for a sub-agent shows that sub-agent alone, says it is finding it while
 * earlier pages of the main conversation are read, and says it is not there once the start is read without it.
 */
function content(draw: ChatDraw): Element {
  const { model, handles, width, chat } = draw;
  const view = model.session;
  const message = (said: SessionState): Element => {
    const drawn = drawMessage(chromeEnv(draw), width, said, chat);
    if (model.subAgent.pinned !== undefined) return drawn;
    // With no field drawn the message holds the keyboard, or the kit takes it from the chat and no draw can tell whose it was.
    handles.frame.attach("pane");
    return drawn.id("chat-message").track_focus(handles.keyboard.pane);
  };
  if (view.kind !== "conversation") return message(view);
  const agent = handles.rows.agentOf(model.subAgent.shown);
  if (agent !== undefined) return drawSubAgentConversation(draw, view, agent);
  return model.subAgent.pinned === undefined ? drawMainConversation(draw, view) : message(unnamed(view));
}

/** What the root tells: the chat's sizes, Esc, and a click anywhere in it. */
const rootEvents = ({ frame, focusWatch, presses }: ChatHandles): RootEvents => ({
  // From the first size on the chat follows its terminal. The program is told of each and takes the first, after which the
  // content, drawn at its start, moves to its place.
  sized: () => {
    if (!frame.laidOut) {
      frame.laidOut = true;
      // The pane focused at the first draw is likely this copy's: Herdr focuses a pane it just split.
      focusWatch.noteLikely(Date.now());
    }
    frame.send({ type: "appEvent", msg: { type: "laidOut" } });
  },
  keyDown: (keystroke) => {
    if (keystroke === "escape") presses.escape();
  },
  // A click anywhere in the chat asks for the keyboard, so Esc then reaches the chat; the pane it lands on is likely this copy's.
  clicked: () => {
    frame.send({ type: "keyboard", msg: { type: "asked" } });
    focusWatch.noteLikely(Date.now());
  },
});

/**
 * Draws the conversation the model holds. It calls nothing of the session that starts work.
 *
 * @param {Model} model - What is drawn.
 * @param {ChatHandles} handles - What it is drawn through; the frame takes the model.
 * @param {(msg: Msg) => void} dispatch - Sends a message to the program, which the presses of the frame travel through.
 * @returns {Element} The chat's root element.
 */
export function conversationView(model: Model, handles: ChatHandles, dispatch: (msg: Msg) => void): Element {
  handles.frame.begin(model, dispatch, handles.keyboard.pane.is_focused());
  const { terminal, app, agentPrograms } = model;
  const palette = new Palette(app.theme);
  const chat = chatStateOf({
    terminal,
    agents: app.agent === undefined ? [] : [app.agent],
    terminals: app.row === undefined ? [] : [app.row],
    agentPrograms: new Set(agentPrograms),
  });
  handles.clocks.begin();
  handles.blocks.begin(JSON.stringify([app.theme, app.mono, conversationLook(app.options)]));
  const drawn = content({ model, handles, palette, width: columnWidth(chatWidth(app.options)), chat });
  handles.clocks.end();
  return drawRoot(palette, model, drawn, rootEvents(handles));
}
