// What Herdr reports about the panes, the window and the copies' shared values, as the one snapshot the program reads. Herdr's
// own functions are handed in, so nothing here imports Herdr.
import type { HostSnapshot } from "#ui/browser/model.ts";
import type { SharedState } from "./shared-state.ts";

/** Herdr's reads, as far as the pane uses them. */
export type HostReads = {
  readonly panes: () => readonly { readonly pane: string; readonly tab: string; readonly mod?: string | undefined }[];
  readonly spaces: () => readonly {
    readonly active: boolean;
    readonly tabs: readonly { readonly id: string; readonly active: boolean }[];
  }[];
  readonly window: () => { readonly visible: boolean } | null;
  readonly focused: () => { readonly pane: string | null } | null | undefined;
  readonly props: () => unknown;
  readonly shared: SharedState;
};

/** What the snapshot is when Herdr is only checking the mod: nothing is read. */
export const NO_HOST: HostSnapshot = {
  openPanes: [],
  claims: {},
  stamps: {},
  suppliedPane: undefined,
  focusedPane: undefined,
  windowVisible: false,
  tabOfPane: {},
  tabShown: {},
};

/** The pane Herdr supplies to this copy in its props; none when it supplies none or the props cannot be read. */
function suppliedPane(props: () => unknown): string | undefined {
  try {
    const given = props();
    const pane: unknown = typeof given === "object" && given !== null ? Reflect.get(given, "pane") : undefined;
    return typeof pane === "string" && pane !== "" ? pane : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether each tab is shown: its space and the tab itself are the active ones. A tab id that two spaces list takes the first.
 *
 * @param {HostReads["spaces"]} spaces - Herdr's spaces.
 * @returns {Record<string, boolean>} Whether each tab is shown, by tab id.
 */
function tabsShown(spaces: ReturnType<HostReads["spaces"]>): Record<string, boolean> {
  const shown: Record<string, boolean> = {};
  for (const space of spaces) {
    for (const tab of space.tabs) shown[tab.id] ??= space.active && tab.active;
  }
  return shown;
}

/**
 * Looks at Herdr once.
 *
 * @param {HostReads} reads - Herdr's reads.
 * @returns {HostSnapshot} The open browser panes with their tabs, which tabs are shown, whether the window is, the pane Herdr
 *   supplies, the pane it reports as focused and the copies' shared claims and stamps.
 */
export function hostSnapshot(reads: HostReads): HostSnapshot {
  const browserPanes = reads.panes().filter((pane) => pane.mod === "browser");
  const pane = reads.focused()?.pane;
  return {
    openPanes: browserPanes.map((item) => item.pane),
    claims: reads.shared.claims(),
    stamps: reads.shared.stamps(),
    suppliedPane: suppliedPane(reads.props),
    focusedPane: typeof pane === "string" ? pane : undefined,
    windowVisible: reads.window()?.visible === true,
    tabOfPane: Object.fromEntries(browserPanes.map((item) => [item.pane, item.tab])),
    tabShown: tabsShown(reads.spaces()),
  };
}
