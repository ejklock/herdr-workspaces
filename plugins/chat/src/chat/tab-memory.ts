/** The child of the main stack the window shows: the tab's terminals or the chat. */
export type Child = "main" | "chat";

export type Observation = {
  /** Tabs whose main area shows the chat. */
  chatTabs: ReadonlySet<string>;
  /** The child the window shows now, or undefined when it is not known: the app keeps a stack's child across restarts. */
  shown: Child | undefined;
  /** The selected tab, or undefined when the app reports none. */
  tab: string | undefined;
  /** Every tab id of every space, as listed now. */
  openTabs: readonly string[];
  /** True when the person asked to swap the selected tab. */
  toggle: boolean;
};

export type Decision = {
  chatTabs: ReadonlySet<string>;
  /** The child to select, or undefined when the window already shows what the tab wants. */
  select: Child | undefined;
};

/**
 * Decides which child of the main stack the window must show for the selected tab.
 *
 * The app swaps the stack for the whole window, so each tab's choice is kept here: a tab shows the chat only after
 * it was toggled, and a closed tab is forgotten so its id cannot bring the chat back.
 *
 * @param {Observation} seen - What the window shows, what the tabs remember and what the app reports now.
 * @returns {Decision} The memory after this observation and the child to select, if the window shows another one.
 */
export function decide(seen: Observation): Decision {
  const open = new Set(seen.openTabs);
  const chatTabs = new Set([...seen.chatTabs].filter(tab => open.has(tab)));
  const { tab } = seen;
  if (!tab) return { chatTabs, select: undefined };
  if (seen.toggle) {
    if (!chatTabs.delete(tab)) chatTabs.add(tab);
  }
  const wanted: Child = chatTabs.has(tab) ? "chat" : "main";
  return { chatTabs, select: wanted === seen.shown ? undefined : wanted };
}
