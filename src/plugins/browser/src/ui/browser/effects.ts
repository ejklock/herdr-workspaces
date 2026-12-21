// What the pane's commands do to the address bar and the page area's keyboard focus. The handles are the view's, handed in, so
// nothing here imports the kit.
import type { BrowserCommand } from "./model.ts";
import type { HandlePorts } from "./handles.ts";

type CommandOf<Type extends BrowserCommand["type"]> = Extract<BrowserCommand, { readonly type: Type }>;

/**
 * The adapters of the commands that act on the view's own handles.
 *
 * @param {() => HandlePorts | undefined} handles - The handles of the view the commands belong to, once the view made them.
 * @returns {object} The adapters of `setAddress`, `focusViewport` and `focusAddress`.
 */
export function handleAdapters(handles: () => HandlePorts | undefined) {
  return {
    setAddress: (command: CommandOf<"setAddress">): void => {
      handles()?.address?.set(command.text);
    },
    focusViewport: (_command: CommandOf<"focusViewport">): void => {
      handles()?.viewport?.focus();
    },
    focusAddress: (_command: CommandOf<"focusAddress">): void => {
      handles()?.address?.focus();
    },
  };
}
