// The adapters of the commands that act on Herdr's shared state and on the copies that are gone, and the two sources that run
// beside the pane: the host's commands, and the copy's footprint in the shared state.
import type { SourceSub } from "@herdr-ade/view-program";
import type { BrowserCommand, BrowserMsg } from "#ui/browser/model.ts";
import { reapCopies, sweepDeadCopies } from "./leftovers.ts";
import type { LeftoverDeps } from "./leftovers.ts";
import type { SharedState } from "./shared-state.ts";

type CommandOf<Type extends BrowserCommand["type"]> = Extract<BrowserCommand, { readonly type: Type }>;

/**
 * The adapters of the commands that write the claims and stamps and remove what dead copies left.
 *
 * @param {string} token - This copy's token, which the sweep never touches.
 * @param {SharedState} shared - The copies' shared state.
 * @param {LeftoverDeps} leftovers - What removing leftovers works through.
 * @returns {object} The adapters of `writeClaims`, `writeStamp`, `reapCopies` and `sweepLeftovers`.
 */
export function sharedStateAdapters(token: string, shared: SharedState, leftovers: LeftoverDeps) {
  return {
    writeClaims: (command: CommandOf<"writeClaims">): void => {
      shared.writeClaims(command.claims);
    },
    writeStamp: (command: CommandOf<"writeStamp">): void => {
      shared.writeStamp(command.token, command.now);
    },
    reapCopies: (command: CommandOf<"reapCopies">): Promise<void> => reapCopies(command.tokens, leftovers),
    sweepLeftovers: (_command: CommandOf<"sweepLeftovers">): Promise<void> => sweepDeadCopies(token, leftovers),
  };
}

/**
 * The copy's footprint in the shared state: the claim it holds and its liveness stamp. Both are removed when the source stops
 * with the view, so a copy that closes leaves no pane claimed.
 *
 * @param {string} token - This copy's token.
 * @param {SharedState} shared - The copies' shared state.
 * @returns {SourceSub<BrowserMsg>} The subscription to want for as long as the view lives.
 */
export function footprintSource(token: string, shared: SharedState): SourceSub<BrowserMsg> {
  return {
    key: "footprint",
    kind: "source",
    start: () => () => {
      shared.releaseClaim(token);
      shared.removeStamp(token);
    },
  };
}

/**
 * The commands the host sends the mod. `focus` asks the copy to take the keyboard for its page; any other command is not the
 * pane's.
 *
 * @param {() => Promise<string>} nextCommand - Herdr's `nextCommand`, which rejects once the host closes the stream.
 * @returns {SourceSub<BrowserMsg>} The subscription to want for as long as the view lives.
 */
export function hostCommandsSource(nextCommand: () => Promise<string>): SourceSub<BrowserMsg> {
  return {
    key: "host-commands",
    kind: "source",
    start: (send, host) => {
      host.spawn(async () => {
        try {
          for (;;) {
            // oxlint-disable-next-line eslint/no-await-in-loop -- the host hands over one command at a time
            if ((await nextCommand()) === "focus") send({ type: "focusRequested" });
          }
        } catch {
          // The host closes the command stream when the view is unloaded or closed.
        }
      });
      return () => {};
    },
  };
}
