// The browser pane assembled from what the host provides: the program, the adapters of every command it asks for, and the
// browser session. Herdr's own functions are handed in, so the pane can run on a scripted host with no Herdr; the role gives the
// real ones.
import type { Connect, Sleep } from "#kernel/exec.ts";
import type { Exec } from "@herdr-ade/kernel";
import type { AsyncContext } from "gpui-kit";
import { footprintSource, hostCommandsSource, sharedStateAdapters } from "#adapters/commands.ts";
import { framesFolder, framesPort } from "#adapters/frames.ts";
import { NO_HOST } from "#adapters/host-reading.ts";
import { sweepDeadCopies } from "#adapters/leftovers.ts";
import { BrowserSession } from "#adapters/session.ts";
import type { ControllerLike } from "#adapters/session.ts";
import type { SharedState } from "#adapters/shared-state.ts";
import { readThroughExec } from "#kernel/process.ts";
import type { Platform } from "#kernel/process.ts";
import { tokenOfJobKey } from "#pane/claims.ts";
import type { ControllerPorts, StoragePort } from "#pane/controller.ts";
import { browserProgram, initialUrlOf } from "#ui/browser/index.ts";
import type { BrowserHandles, HostSnapshot, Launch, Theme } from "#ui/browser/index.ts";

/** What the pane works through: Herdr's reads and calls, the machine, the browser connection and the controller maker. */
export type BrowserHost = {
  /** This copy's token: it keys the copy's job record and names its frames. */
  readonly token: string;
  /** Epoch milliseconds. */
  readonly now: () => number;
  readonly theme: () => Theme;
  /** Whether Herdr is only checking the mod. */
  readonly checking: () => boolean;
  /** What Herdr gave the mod as its props. */
  readonly props: () => unknown;
  /** One look at what Herdr reports about the panes, the window and the copies' shared values. */
  readonly snapshot: () => HostSnapshot;
  readonly shared: SharedState;
  readonly exec: Exec;
  readonly appHome: () => string;
  /** Herdr's `nextCommand`. */
  readonly nextCommand: () => Promise<string>;
  readonly connect: Connect;
  readonly platform: () => Platform;
  readonly sleep: Sleep;
  /** Makes the browser controller; it starts at once. */
  readonly createController: (ports: ControllerPorts) => ControllerLike;
  /** Makes the address bar and the page area's focus target. */
  readonly makeHandles: (cx: AsyncContext, url: string | undefined) => BrowserHandles;
};

/** Reads what the pane starts from; under a host that only checks the mod, Herdr is asked for nothing else. */
function launchOf(host: BrowserHost): Launch {
  const now = host.now();
  if (host.checking()) return { token: host.token, checking: true, url: undefined, host: NO_HOST, now };
  return { token: host.token, checking: false, url: initialUrlOf(host.props()), host: host.snapshot(), now };
}

/** Where a copy keeps its browser's job record: its own entry of the shared job map. */
function jobStorage(shared: SharedState): StoragePort {
  return {
    set: (key, value) => {
      const token = tokenOfJobKey(key);
      if (token !== undefined) shared.storeJob(token, value);
    },
    remove: (key) => {
      const token = tokenOfJobKey(key);
      if (token !== undefined) shared.storeJob(token, undefined);
    },
  };
}

/**
 * Assembles one copy of the pane.
 *
 * @param {BrowserHost} host - What the pane works through.
 * @returns {object} The program to mount, the adapters of all its commands and the session, whose `finished` the host waits for
 *   when it closes the view.
 */
export function assembleBrowser(host: BrowserHost) {
  const folder = (): string => framesFolder(host.appHome());
  const leftovers = { shared: host.shared, exec: host.exec, folder };
  const session = new BrowserSession({
    ports: () => ({
      exec: host.exec,
      readFile: readThroughExec(host.exec),
      sleep: host.sleep,
      connect: host.connect,
      platform: host.platform(),
      token: host.token,
      storage: jobStorage(host.shared),
      frames: framesPort(folder, host.token),
    }),
    create: host.createController,
    sweep: () => sweepDeadCopies(host.token, leftovers),
  });
  const parts = browserProgram({
    launch: () => launchOf(host),
    host: host.snapshot,
    now: host.now,
    theme: host.theme,
    makeHandles: host.makeHandles,
    browser: (start) => session.source(start),
    footprint: footprintSource(host.token, host.shared),
    hostCommands: hostCommandsSource(host.nextCommand),
  });
  return {
    program: parts.program,
    adapters: { ...sharedStateAdapters(host.token, host.shared, leftovers), ...session.adapters, ...parts.adapters },
    session,
  };
}
