// Which of the chat's handles holds the keyboard, decided from the program's model alone. It imports no Herdr and no kit.
import { subAgentPlace } from "#kernel/options.ts";
import type { Model } from "#ui/conversation/model.ts";

/** The handle that takes the keyboard: the request card's, the sub-agent's view's in place of the pane, or the field's. */
export type KeyboardHolder = "request" | "pane" | "field";

/** What of the model says where the keyboard goes. */
export type KeyboardReading = {
  readonly request: Pick<Model["request"], "shown">;
  readonly subAgent: Pick<Model["subAgent"], "shown" | "pinned">;
  readonly app: Pick<Model["app"], "options">;
};

/**
 * What takes the keyboard now.
 *
 * @param {KeyboardReading} model - The request card's part, the sub-agent's and the layout's options.
 * @returns {KeyboardHolder} The request card while a request shows; else the sub-agent's view while one is shown in place
 *   of the pane, which draws no field, and the pane was not opened for it; else the field.
 */
export function keyboardHolder({ request, subAgent, app }: KeyboardReading): KeyboardHolder {
  if (request.shown !== undefined) return "request";
  const { shown, pinned } = subAgent;
  return shown !== undefined && pinned === undefined && subAgentPlace(app.options) === "pane" ? "pane" : "field";
}
