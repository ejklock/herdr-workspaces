// What the chat view's root program draws: the screen it was lent, drawing the state the session last reported. The drawing
// itself is the screen's, so the view needs only the shape of what it was lent.
import type { Element, FocusHandle } from "gpui-kit";
import type { TextareaState } from "gpui-base";
import type { SessionState } from "#chat-view/session.ts";
import type { ClockSlots } from "#ui/clocks/slots.ts";
import type { ClockEntity } from "#ui/clocks/view/clock-text.ts";
import type { ComposerFieldHandle } from "#ui/composer/view/handles.ts";
import type { ComposerModel, ComposerMsg } from "#ui/composer/model.ts";
import type { KeyboardAsks, KeyboardMsg, Model, Msg, RowsModel, RowsMsg } from "#ui/conversation/model.ts";
import type { ImagesModel, ImagesMsg } from "#ui/images/model.ts";
import type { PillMark } from "#ui/pill/model.ts";
import type { RequestModel, RequestMsg } from "#ui/request/model.ts";
import type { ScrollModel, ScrollMsg } from "#ui/scroll/model.ts";
import type { SubAgentModel, SubAgentMsg } from "#ui/sub-agent/model.ts";

/** One child of the program as the screen is lent it: its part of the model and the way to send it a message. */
export type Lent<ChildModel, ChildMsg> = { readonly model: ChildModel; readonly send: (msg: ChildMsg) => void };

/**
 * The places the chat's keyboard can be, made by the view that mounts the program, which releases them as it closes: the
 * input card's field, the handles of the completion menu's wrapper, of a sub-agent's view in place of the pane and of the
 * request card, and the field for the person's own words.
 */
export type KeyboardHandles = {
  readonly field: ComposerFieldHandle;
  readonly menu: FocusHandle;
  readonly pane: FocusHandle;
  readonly request: FocusHandle;
  readonly ownField: TextareaState;
};

/**
 * The parts of the program's model the screen draws besides the session's state: the input card's, the request card's,
 * the sub-agent's, the pictures', the scroll's and the rows', which says the ones open and the column's width, each with
 * the way to send it a message, the running pill's mark, which takes none, and what the drawing shows of the app, with
 * whether the chat's content has entered, the agent programs and the machines that run here, and the way to say the chat
 * was given a size. With them come the keyboard's handles, the asks for the keyboard (a click makes one, and the screen
 * says once a draw is to give it) and the slots of the small views that draw the words that move with the clock.
 */
export type LentParts = {
  readonly keyboard: KeyboardHandles;
  readonly clocks: ClockSlots<ClockEntity>;
  readonly composer: Lent<ComposerModel, ComposerMsg>;
  readonly request: Lent<RequestModel, RequestMsg>;
  readonly pill: PillMark;
  readonly subAgent: Lent<SubAgentModel, SubAgentMsg>;
  readonly images: Lent<ImagesModel, ImagesMsg>;
  readonly scroll: Lent<ScrollModel, ScrollMsg>;
  readonly rows: Lent<RowsModel, RowsMsg>;
  readonly keyboardAsks: Lent<KeyboardAsks, KeyboardMsg>;
  readonly app: Pick<Model, "terminal" | "app" | "branch" | "macOS" | "entered" | "agentPrograms" | "local"> & {
    /** Says the chat was given a size. */
    readonly laidOut: () => void;
  };
};

/**
 * The retained host objects the root program draws through: the screen, which draws a state of the session with those
 * parts, and the keyboard's handles and the slots of the small views it lends the screen at each draw.
 */
export type ScreenHandles = {
  readonly screen: { draw(session: SessionState, parts: LentParts): Element };
  readonly keyboard: KeyboardHandles;
  readonly clocks: ClockSlots<ClockEntity>;
};

/**
 * Draws the conversation the model holds.
 *
 * @param {Model} model - The state the session last reported.
 * @param {ScreenHandles} handles - The screen that draws it.
 * @param {(msg: Msg) => void} dispatch - Sends a message to the program, which the messages of the lent parts travel through.
 * @returns {Element} The chat's root element.
 */
export const conversationView = (model: Model, handles: ScreenHandles, dispatch: (msg: Msg) => void): Element =>
  handles.screen.draw(model.session, {
    keyboard: handles.keyboard,
    clocks: handles.clocks,
    composer: { model: model.composer, send: (msg) => dispatch({ type: "composer", msg }) },
    request: { model: model.request, send: (msg) => dispatch({ type: "request", msg }) },
    pill: model.pill.mark,
    subAgent: { model: model.subAgent, send: (msg) => dispatch({ type: "subAgent", msg }) },
    images: { model: model.images, send: (msg) => dispatch({ type: "images", msg }) },
    scroll: { model: model.scroll, send: (msg) => dispatch({ type: "scroll", msg }) },
    rows: {
      model: { disclosure: model.disclosure, column: model.column },
      send: (msg) => dispatch({ type: "rows", msg }),
    },
    keyboardAsks: { model: model.keyboard, send: (msg) => dispatch({ type: "keyboard", msg }) },
    app: {
      terminal: model.terminal,
      app: model.app,
      branch: model.branch,
      macOS: model.macOS,
      entered: model.entered,
      agentPrograms: model.agentPrograms,
      local: model.local,
      laidOut: () => dispatch({ type: "appEvent", msg: { type: "laidOut" } }),
    },
  });
