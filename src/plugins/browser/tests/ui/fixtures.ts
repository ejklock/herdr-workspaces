// What the update tables share: a reading of Herdr as a test sets it, and the browser pane's model as it is at the start.
import type { BrowserModel, HostSnapshot, Launch } from "../../src/ui/browser/model.ts";
import { start } from "../../src/ui/browser/update.ts";

/** The time the pane starts at, in epoch milliseconds. */
export const T0 = 1_700_000_000_000;

/** What Herdr reports with one open browser pane `p1` in a shown tab, a visible window, no claims and no focus. */
export function host(overrides: Partial<HostSnapshot> = {}): HostSnapshot {
  return {
    openPanes: ["p1"],
    claims: {},
    stamps: {},
    suppliedPane: undefined,
    focusedPane: undefined,
    windowVisible: true,
    tabOfPane: { p1: "t1", p2: "t1" },
    tabShown: { t1: true },
    ...overrides,
  };
}

/** What the pane is started with: the copy `me`, in a host that is running the mod, at `T0`. */
export function launch(overrides: Partial<Launch> = {}): Launch {
  return { token: "me", checking: false, url: undefined, host: host(), now: T0, ...overrides };
}

/** The model the pane starts with, and what it asked for. */
export function started(overrides: Partial<Launch> = {}) {
  return start(launch(overrides));
}

/** The model of a copy that holds pane `p1` and was stamped at `T0`. */
export function holding(): BrowserModel {
  const [model] = started();
  return model;
}

/** The model of a copy that holds no pane: two panes are open and it has no proof of either. */
export function holdingNone(): BrowserModel {
  const [model] = started({ host: host({ openPanes: ["p1", "p2"] }) });
  return model;
}
