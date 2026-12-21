// What a message does to the status bar's model, and the commands it asks for. Pure: no Herdr, no kit.
import type { StatusCommand, StatusModel, StatusMsg } from "./model.ts";

/**
 * The model after one message and the commands it asks for.
 *
 * @param {StatusModel} model - The status bar's model.
 * @param {StatusMsg} msg - The message.
 * @returns {readonly [StatusModel, readonly StatusCommand[]]} The model and the commands.
 */
export function update(model: StatusModel, msg: StatusMsg): readonly [StatusModel, readonly StatusCommand[]] {
  switch (msg.type) {
    case "themeRead":
      return [{ ...model, theme: msg.theme }, []];
    case "platformRead":
      return [{ ...model, platform: msg.platform }, []];
    case "factsRead":
      return [{ ...model, facts: msg.facts }, []];
    case "paletteOpened":
      return [model, [{ type: "run", name: "app.palette" }]];
  }
}
