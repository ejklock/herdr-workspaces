// The pane a copy of the chat view holds, as the root program reaches the host: what a tick's look reads of the focus, the
// panes, the shared claims and the panes the chat toggle shares with their terminals, the claim written to the claims'
// shared value and dropped from it as the copy closes, and the source of the host's "focus" commands. Nothing here throws.
// It imports nothing from Herdr or the kit, so a node test runs it against a shared value, a list of panes and a command
// stream that are fakes.
import { CHAT_PANES_SHARED, parseChatPanePairs } from "@herdr-ade/kernel";
import type { Adapters, SourceSub } from "@herdr-ade/view-program";
import type { FocusWatch } from "#chat-view/scroll.ts";
import type { Msg } from "#ui/conversation/model.ts";
import type { HostFocus, OwnPaneCommand, OwnPaneMsg, PaneClaims, PaneLook } from "#ui/own-pane/model.ts";
import { claimsOf, claimsWith, namedPanes, sameClaims } from "#ui/own-pane/update.ts";

/** The shared value in which each copy of the chat view claims its pane. */
const PANE_CLAIMS = "chat-view-panes";

/** The key of the source that carries the host's commands, the same for every model, so one wait stands at a time. */
const FOCUS_SOURCE = "focusCommands";

/** What a look reads of the host. */
export type PaneHost = {
  readonly focused: () => HostFocus | null | undefined;
  readonly panes: () => readonly { readonly pane: string; readonly tab: string; readonly mod?: string }[];
  readonly spaces: () => readonly {
    readonly active: boolean;
    readonly tabs: readonly { readonly id: string; readonly active: boolean }[];
  }[];
  readonly window: () => { readonly visible: boolean } | null;
  readonly shared: (key: string) => unknown;
  readonly now: () => number;
};

/** What the commands of the pane's part need of the host. */
export type PaneDeps = {
  readonly shared: (key: string) => unknown;
  readonly setShared: (key: string, value: unknown) => unknown;
  /** Where the line about a command that threw is written. */
  readonly report: (message: string) => void;
};

/**
 * How long a copy may go without reading the claims, which it does at every look, before its claims count for nothing. It
 * is less than a click or a first draw counts as proof of a pane, so a copy made after a dead one can take its pane on it.
 */
const GONE_AFTER_MS = 1000;

/** When each copy of the chat made in this load of the mod last read the claims, by its token. */
export type ClaimReads = Map<string, number>;

/**
 * The shared values as one copy reads them, without the claims of copies that are gone. A mods reload may end a copy with
 * no closing, and the claims outlive the app, so a claim may name a copy that will never let its pane go. A copy of this
 * load is gone once it stopped reading the claims. Of a token no copy of this load has, only the time tells: one that
 * this copy finds at its first read is taken as gone until it is seen to go, and one that comes later was written by a copy
 * that runs.
 *
 * @param {Pick<PaneHost, "shared" | "now">} host - The shared values and the time.
 * @param {string} token - This copy's token.
 * @param {ClaimReads} reads - The reads of every copy of this load, which this one adds its own to.
 * @returns {(key: string) => unknown} Reads a shared value; a value other than the claims as it is.
 */
export function withoutGoneClaims(
  { shared, now }: Pick<PaneHost, "shared" | "now">,
  token: string,
  reads: ClaimReads,
): (key: string) => unknown {
  let foundFirst: ReadonlySet<string> | undefined;
  return (key) => {
    const value = shared(key);
    if (key !== PANE_CLAIMS) return value;
    const at = now();
    const claims = Object.entries(claimsOf(value));
    reads.set(token, at);
    const holders = new Set(claims.map(([, holder]) => holder));
    const left = foundFirst === undefined ? holders : new Set([...foundFirst].filter((holder) => holders.has(holder)));
    foundFirst = left;
    const isGone = (holder: string): boolean => {
      const read = reads.get(holder);
      return read === undefined ? left.has(holder) : at - read >= GONE_AFTER_MS;
    };
    return Object.fromEntries(claims.filter(([, holder]) => !isGone(holder)));
  };
}

const toPane = (msg: OwnPaneMsg): Msg => ({ type: "pane", msg });

/** The terminal that has the focus in no pane; a terminal pane's terminal comes with its pane. */
function terminalInNoPaneOf(focus: ReturnType<PaneHost["focused"]>): string | undefined {
  return typeof focus?.pane === "string" ? undefined : (focus?.terminal ?? undefined);
}

/** Whether a tab is the one shown: the active one of the active space. A tab no space lists counts as shown. */
function tabShown(tab: string | undefined, spaces: ReturnType<PaneHost["spaces"]>): boolean {
  for (const space of spaces) {
    const listed = space.tabs.find(({ id }) => id === tab);
    if (listed !== undefined) return space.active && listed.active;
  }
  return true;
}

/**
 * Whether the pane a copy claims is on screen: Herdr's window is shown, and so is the pane's tab. The pane with the focus
 * is on screen, so only a pane without it has the spaces read. A copy that claims no pane counts as on screen.
 */
function claimedOnScreen(
  { window, spaces }: Pick<PaneHost, "window" | "spaces">,
  token: string,
  seen: { readonly claims: PaneClaims; readonly focused: string | undefined; readonly panes: PaneHost["panes"] },
): boolean {
  if (window()?.visible === false) return false;
  const own = Object.keys(seen.claims).find((pane) => seen.claims[pane] === token);
  if (own === undefined || own === seen.focused) return true;
  return tabShown(seen.panes().find(({ pane }) => pane === own)?.tab, spaces());
}

/**
 * The reading of whether the pane a copy claims is on screen, for a copy that is not looking at anything else.
 *
 * @param {Omit<PaneHost, "now">} host - The focus, the panes, the spaces, the window and the shared values.
 * @param {string} token - This copy's token in the claims.
 * @returns {() => boolean} Reads the host once: false while the window is hidden or another tab is shown.
 */
export function onScreenReading(host: Omit<PaneHost, "now">, token: string): () => boolean {
  return () =>
    claimedOnScreen(host, token, {
      claims: claimsOf(host.shared(PANE_CLAIMS)),
      focused: host.focused()?.pane ?? undefined,
      panes: host.panes,
    });
}

/**
 * The reading of the host that a tick's look carries to the pane's part.
 *
 * @param {PaneHost} host - The focus, the panes, the spaces, the window, the shared values and the time.
 * @param {string} token - This copy's token in the claims.
 * @param {Pick<FocusWatch, "look">} watch - What the copy keeps between looks.
 * @param {string | undefined} terminal - The terminal the copy's pane is for; undefined for a copy no pair can name.
 * @returns {() => PaneLook} Reads the host once: the focused pane, or the terminal that has the focus in no pane, the
 *   panes of the chat view, the claims, the panes the chat toggle's pairs name for the terminal and for others, and
 *   whether the pane claimed is on screen.
 */
export function paneReading(
  host: PaneHost,
  token: string,
  watch: Pick<FocusWatch, "look">,
  terminal: string | undefined,
): () => PaneLook {
  return () => {
    const focused = host.focused();
    const focus = watch.look(focused?.pane ?? undefined);
    const panes = host.panes();
    const chatPanes = panes.filter((row) => row.mod === "chat-view").map((row) => row.pane);
    const claims = claimsOf(host.shared(PANE_CLAIMS));
    return {
      token,
      ...focus,
      terminalInNoPane: terminalInNoPaneOf(focused),
      chatPanes,
      claims,
      onScreen: claimedOnScreen(host, token, { claims, focused: focus.focused, panes: () => panes }),
      ...namedPanes(parseChatPanePairs(host.shared(CHAT_PANES_SHARED)), chatPanes, terminal),
      now: host.now(),
    };
  };
}

/**
 * The adapters of the pane's commands. A claim carries one copy's change: the claims are read afresh and written only when
 * that change alters them, in one synchronous turn, so a claim another copy wrote since the look stays, also on a pane
 * opened since, and on the same pane unless this claim takes it over. Of the claims of panes no longer listed, only the
 * ones the look saw are dropped. A failure is written only when its reason is not the one written last for that command.
 *
 * @param {PaneDeps} deps - The shared values and where a failure is written.
 * @returns {Adapters<OwnPaneCommand, Msg>} The adapter of the claim, which answers whether the shared value could be read
 *   and, where needed, written, and then whether the copy holds the pane in it.
 */
export function paneAdapters(deps: PaneDeps): Adapters<OwnPaneCommand, Msg> {
  const { shared, setShared, report } = deps;
  const failures = new Map<OwnPaneCommand["type"], string>();
  const attempt = (command: OwnPaneCommand["type"], act: () => void): boolean => {
    try {
      act();
      return true;
    } catch (error) {
      const reason = String(error);
      if (failures.get(command) !== reason) report(`The command "${command}" failed: ${reason}`);
      failures.set(command, reason);
      return false;
    }
  };
  return {
    "pane.claim": ({ type, token, own, closed, takes }) => {
      let held = false;
      const ok = attempt(type, () => {
        const claims = claimsOf(shared(PANE_CLAIMS));
        const holder = own === undefined ? undefined : claims[own];
        const kept = takes || holder === undefined || holder === token ? own : undefined;
        const listed = Object.keys(claims).filter((pane) => !closed.includes(pane));
        const next = claimsWith(claims, token, kept, listed);
        if (!sameClaims(claims, next)) setShared(PANE_CLAIMS, next);
        held = kept !== undefined;
      });
      return toPane(ok ? { type: "claimed", ok, pane: own, held } : { type: "claimed", ok });
    },
  };
}

/**
 * Drops what a copy that closes still claims, since its claim on another copy's pane would keep that copy from it for as
 * long as the pane is listed. A shared value that cannot be read or written is reported and stops nothing of the closing.
 *
 * @param {PaneDeps} deps - The shared values and where a failure is written.
 * @param {string} token - The closing copy's token in the claims.
 */
export function dropClaims({ shared, setShared, report }: PaneDeps, token: string): void {
  try {
    const claims = claimsOf(shared(PANE_CLAIMS));
    const others = claimsWith(claims, token, undefined, Object.keys(claims));
    if (!sameClaims(claims, others)) setShared(PANE_CLAIMS, others);
  } catch (error) {
    report(`The claims of a closed chat pane were not dropped: ${String(error)}`);
  }
}

/**
 * The host's commands as a source of the program: each "focus" command, which the host sends when pane.go moves onto the
 * copy's pane or a popup over it closes, is one message. Any other command is not the chat's.
 *
 * @param {() => PromiseLike<string>} nextCommand - Herdr's `nextCommand`, which rejects once the host ends the stream.
 * @param {() => number} now - The time a command arrived is read from.
 * @returns {SourceSub<Msg>} The subscription to want for as long as the view lives.
 */
export function focusSource(nextCommand: () => PromiseLike<string>, now: () => number): SourceSub<Msg> {
  return {
    key: FOCUS_SOURCE,
    kind: "source",
    start: (send, host) => {
      host.spawn(async () => {
        try {
          for (;;) {
            // oxlint-disable-next-line eslint/no-await-in-loop -- the host hands over one command at a time
            if ((await nextCommand()) === "focus") send(toPane({ type: "focusCommanded", at: now() }));
          }
        } catch {
          // The host ends the stream when this copy closes.
        }
      });
      return () => undefined;
    },
  };
}
