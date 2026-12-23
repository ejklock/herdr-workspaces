// Which of the chat's handles holds the keyboard, decided from the program's model alone. It imports no Herdr and no kit.
import { subAgentPlace } from "#kernel/options.ts";
import type { Model } from "#ui/conversation/model.ts";

/**
 * The handle that takes the keyboard: the request card's; the one of what stands in place of the pane with no field, a
 * sub-agent's view or the message of a chat with no conversation to show; or the field's.
 */
export type KeyboardHolder = "request" | "pane" | "field";

/** What of the model says where the keyboard goes. */
export type KeyboardReading = {
  readonly session: Pick<Model["session"], "kind">;
  readonly request: Pick<Model["request"], "shown">;
  readonly subAgent: Pick<Model["subAgent"], "shown" | "pinned">;
  readonly app: Pick<Model["app"], "options">;
};

/**
 * What takes the keyboard now.
 *
 * @param {KeyboardReading} model - The session's state, the request card's part, the sub-agent's and the layout's options.
 * @returns {KeyboardHolder} What stands in place of the pane while there is no conversation; else the request card while a
 *   request shows; else the sub-agent's view while one is shown in place of the pane, which draws no field; else the
 *   field. A pane opened for a sub-agent has no such place: it takes no keys of its own.
 */
export function keyboardHolder({ session, request, subAgent, app }: KeyboardReading): KeyboardHolder {
  const { shown, pinned } = subAgent;
  if (session.kind !== "conversation" && pinned === undefined) return "pane";
  if (request.shown !== undefined) return "request";
  return shown !== undefined && pinned === undefined && subAgentPlace(app.options) === "pane" ? "pane" : "field";
}
