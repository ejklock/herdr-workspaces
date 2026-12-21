export type Binding = { section: string; keys: string; action: string };

/** The action a keys.json line names to reach this mod's toggle: `<mod>.<command>`. */
const TOGGLE_COMMAND = "chat.toggle";

/**
 * The text a chat button shows on hover: its purpose and the keys the person bound to the toggle.
 *
 * @param {readonly Binding[]} bindings - Every key binding the app lists.
 * @param {string} purpose - What the button does, such as "Show chat"; "Toggle chat" when not given.
 * @returns {string} The purpose, followed by the bound keys in parentheses when there are any.
 */
export function tooltipOf(bindings: readonly Binding[], purpose = "Toggle chat"): string {
  const keys = bindings.filter((binding) => binding.action === TOGGLE_COMMAND).map((binding) => binding.keys);
  return keys.length === 0 ? purpose : `${purpose} (${keys.join(", ")})`;
}
