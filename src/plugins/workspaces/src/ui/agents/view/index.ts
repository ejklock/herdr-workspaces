// What the agents list draws for a model: the section, or the menu of its sort and card style.

import type { Drawn } from "@herdr-ade/view-program";
import type { Model } from "#ui/agents/model.ts";
import { sortMenu } from "#ui/agents/view/menu.ts";
import { sceneOf, type Dispatch } from "#ui/agents/view/scene.ts";
import { agentsSection } from "#ui/agents/view/section.ts";

/**
 * Draws the model.
 *
 * @param {Model} model - The model.
 * @param {Dispatch} dispatch - Sends a message to the program.
 * @returns {Drawn} The section or the menu; nothing until the model has read what the drawing needs.
 */
export function agentsView(model: Model, dispatch: Dispatch): Drawn {
  if (model.mode === "menu") return sortMenu(model, dispatch);
  const scene = sceneOf(model, dispatch);
  return scene === undefined ? "" : agentsSection(scene);
}
