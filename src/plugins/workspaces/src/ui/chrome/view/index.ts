// The window chrome drawn: the block the layout asked this copy for.
import type { ViewCtx } from "@herdr-ade/view-program";
import type { ChromeModel, ChromeMsg } from "../model.ts";
import { brand } from "./brand.ts";
import { footer } from "./footer.ts";
import { header } from "./header.ts";

/**
 * Draws the header, the footer or the brand row, by the model's variant.
 *
 * @param {ChromeModel} model - The chrome's model.
 * @param {ViewCtx<ChromeMsg, unknown>} ctx - Sends the message of each click.
 * @returns {ReturnType<typeof header>} The block's element.
 */
export function view(model: ChromeModel, ctx: ViewCtx<ChromeMsg, unknown>) {
  switch (model.variant) {
    case "header":
      return header(model, ctx.dispatch);
    case "footer":
      return footer(model, ctx.dispatch);
    case "brand":
      return brand(model, ctx.dispatch);
  }
}
