// The browser pane's model, its messages, its commands and what it starts from. Pure: no Herdr, no kit.
import { normalizeUrl } from "#kernel/cdp.ts";
import type { BrowserState } from "#pane/controller.ts";
import type { GpuiKeyAction, GpuiMouseEvent } from "#pane/input-map.ts";

/** The theme's named colors, as the host gives them. */
export type Theme = Readonly<Record<string, string>>;

/** A width and a height in logical pixels. */
export type Size = { readonly width: number; readonly height: number };

/** How long the page area's size must stay the same before the browser is resized to it, in milliseconds. */
export const RESIZE_QUIET_MS = 120;

/** How often the pane looks at the window, its tab and the claims again, in milliseconds. */
export const VISIBILITY_POLL_MS = 500;

/** How often the pane checks whether its liveness stamp is due, in milliseconds. */
export const STAMP_CHECK_MS = 1_000;

/** How often the pane keeps its claim, beats its browser and sweeps what dead copies left, in milliseconds. */
export const BEAT_MS = 60_000;

/** What Herdr reports about the panes, the window and the values the copies share, at one look. */
export type HostSnapshot = {
  /** The open browser panes. */
  readonly openPanes: readonly string[];
  /** Which copy holds each pane, by pane. */
  readonly claims: Readonly<Record<string, string>>;
  /** When each copy last stamped itself, in epoch milliseconds, by token. */
  readonly stamps: Readonly<Record<string, number>>;
  /** The pane Herdr supplies to this copy, when it does. */
  readonly suppliedPane: string | undefined;
  /** The pane Herdr reports as focused, when one is. */
  readonly focusedPane: string | undefined;
  /** Whether the window is shown; false when there is no window. */
  readonly windowVisible: boolean;
  /** The tab of each open browser pane. */
  readonly tabOfPane: Readonly<Record<string, string>>;
  /** Whether each tab is shown: its space and the tab itself are the active ones. */
  readonly tabShown: Readonly<Record<string, boolean>>;
};

/** What the pane starts from: who this copy is, what Herdr reports now, the page to open and the time. */
export type Launch = {
  readonly token: string;
  /** Whether the host is only checking the mod. */
  readonly checking: boolean;
  /** The page the pane was opened on, when it was. */
  readonly url: string | undefined;
  readonly host: HostSnapshot;
  /** Epoch milliseconds. */
  readonly now: number;
};

/** The pane this copy holds, if any, and the facts its claim rests on. */
export type Claim = {
  /** The pane this copy proved it renders in; none while it has no proof. */
  readonly paneId: string | undefined;
  /** Whether another copy took this copy's pane: such a copy never takes a pane without proof. */
  readonly displaced: boolean;
  /** Whether this copy's own focus is waiting to be proven against what Herdr reports as focused. */
  readonly pendingProof: boolean;
  /** When this copy last stamped itself since it took its pane, in epoch milliseconds. */
  readonly lastStampAt: number | undefined;
};

/** The size change waiting for its quiet period. */
export type ResizeWait = {
  /** The size to resize the browser to once the wait ends; none when nothing waits. */
  readonly waiting: Size | undefined;
  /** The number of the newest size change; the wait of an older one answers nothing. */
  readonly request: number;
};

/** What the browser pane knows. */
export type BrowserModel = {
  /** This copy's token: it keys the copy's job record and names its frames. */
  readonly token: string;
  /** Whether the host is only checking the mod: nothing starts. */
  readonly checking: boolean;
  readonly theme: Theme;
  /** What the browser session last reported. */
  readonly state: BrowserState;
  /** Whether the address bar has the keyboard. */
  readonly addressFocused: boolean;
  /** The text the pane last put in the address bar; what a person typed since is the bar's own. */
  readonly addressText: string;
  readonly claim: Claim;
  /** Whether the pane is on screen: the browser sends frames only while it is. */
  readonly visible: boolean;
  /** The size of the page area, as the view last drew it. */
  readonly drawn: Size;
  readonly resize: ResizeWait;
};

/** A move through the page's history, or a reload. */
export type HistoryStep = "back" | "forward" | "reload";

/** What happens to the pane: Herdr or a timer was read, the browser reported, or a person used the pane. */
export type BrowserMsg =
  | { readonly type: "themeRead"; readonly theme: Theme }
  | { readonly type: "hostRead"; readonly host: HostSnapshot; readonly now: number }
  | { readonly type: "stampTicked"; readonly now: number }
  | { readonly type: "beatTicked"; readonly host: HostSnapshot; readonly now: number }
  | { readonly type: "focusRequested" }
  | { readonly type: "stateChanged"; readonly state: BrowserState }
  | { readonly type: "addressFocusChanged"; readonly focused: boolean }
  | { readonly type: "addressSubmitted"; readonly text: string }
  | { readonly type: "addressClicked" }
  | { readonly type: "navigated" }
  | { readonly type: "viewportResized"; readonly size: Size }
  | { readonly type: "resizeWaited"; readonly request: number }
  | { readonly type: "historyPressed"; readonly step: HistoryStep }
  | { readonly type: "pointerUsed"; readonly input: GpuiMouseEvent }
  | { readonly type: "keyUsed"; readonly input: GpuiKeyAction };

/** What the pane asks of Herdr, the browser and its address bar; the adapters run each. */
export type BrowserCommand =
  | { readonly type: "writeClaims"; readonly claims: Readonly<Record<string, string>> }
  | { readonly type: "writeStamp"; readonly token: string; readonly now: number }
  | { readonly type: "reapCopies"; readonly tokens: readonly string[] }
  | { readonly type: "sweepLeftovers" }
  | { readonly type: "beatBrowser" }
  | { readonly type: "navigate"; readonly url: string }
  | { readonly type: "stepHistory"; readonly step: HistoryStep }
  | { readonly type: "resizeBrowser"; readonly width: number; readonly height: number }
  | { readonly type: "showBrowser"; readonly visible: boolean }
  | { readonly type: "sendMouse"; readonly input: GpuiMouseEvent; readonly drawn: Size }
  | { readonly type: "sendKey"; readonly input: GpuiKeyAction }
  | { readonly type: "focusViewport" }
  | { readonly type: "focusAddress" }
  | { readonly type: "setAddress"; readonly text: string };

/**
 * The page the pane was opened on.
 *
 * @param {unknown} given - What Herdr gave the mod as its props.
 * @returns {string | undefined} The trimmed `url` prop; none when it is missing, empty or not text.
 */
export function initialUrlOf(given: unknown): string | undefined {
  if (typeof given !== "object" || given === null) return undefined;
  const url: unknown = Reflect.get(given, "url");
  return typeof url === "string" && url.trim() !== "" ? url.trim() : undefined;
}

/**
 * What the browser session reports before it has reported anything: starting, on the page the pane was opened on.
 *
 * @param {string | undefined} url - The page the pane was opened on.
 * @returns {BrowserState} The starting state, with the address the browser will load.
 */
export function startingState(url: string | undefined): BrowserState {
  return { phase: "starting", url: url === undefined ? "" : normalizeUrl(url) };
}
