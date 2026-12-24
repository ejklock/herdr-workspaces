// Whether a view of the editor is on screen, from what Herdr holds of the window: a view that was shown once lives on, its
// clock and its folder watch included, while another view of its stack or another tab is shown in its place. Pure.

/** A node of the shown layout, as far as this reads it. */
export type LayoutNode = {
  readonly id?: string;
  readonly type?: string;
  readonly hidden?: boolean;
  /** The child a stack shows. */
  readonly active?: string;
  readonly children?: readonly LayoutNode[];
  readonly content?: { readonly mod?: string };
};

/** What decides whether a view is on screen. */
export type Screen = {
  readonly layout: LayoutNode | undefined;
  readonly panes: readonly { readonly mod?: string; readonly tab: string }[];
  /** The tab the window shows; none while Herdr names no focus. */
  readonly tab: string | undefined;
};

/** The children of a node that are drawn: of a stack only the one it shows, as Herdr picks it. */
function drawnChildren({ type, active, children = [] }: LayoutNode): readonly LayoutNode[] {
  const visible = children.filter((child) => child.hidden !== true);
  if (type !== "stack") return visible;
  const shown = visible.find((child) => child.id === active) ?? visible[0];
  return shown === undefined ? [] : [shown];
}

/** Whether a mod has a block under a node, going down by `childrenOf`. */
const holds = (node: LayoutNode, mod: string, childrenOf: (node: LayoutNode) => readonly LayoutNode[]): boolean =>
  node.content?.mod === mod || childrenOf(node).some((child) => holds(child, mod, childrenOf));

/**
 * Whether any copy of a mod is on screen. It reads each node of the layout at most twice and each pane once.
 *
 * @param {Screen} screen - The shown layout, every pane and the shown tab.
 * @param {string} mod - The mod's name.
 * @returns {boolean} False only when the mod's every block and pane is known and none is drawn; a copy found nowhere counts as drawn.
 */
export function inView({ layout, panes, tab }: Screen, mod: string): boolean {
  if (layout !== undefined && layout.hidden !== true && holds(layout, mod, drawnChildren)) return true;
  const copies = panes.filter((pane) => pane.mod === mod);
  if (copies.some((pane) => tab === undefined || pane.tab === tab)) return true;
  return copies.length === 0 && !(layout !== undefined && holds(layout, mod, (node) => node.children ?? []));
}
