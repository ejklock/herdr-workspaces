// The chrome program over a scripted host: the state its readings see, how it is mounted, and the commands messages ask for.
import { driveUpdate, mountOnScriptedHost } from "@herdr-ade/view-program/testing";
import { THEME, noFailureExpected, recordingAdapters } from "../switcher/rig.ts";

const { chromeProgram } = await import("#ui/chrome/index.ts");

export const RAIL = {
  views: [
    { id: "sidebar-spaces", label: "Spaces", icon: "layers" },
    { id: "files", label: "Files", icon: "files" },
    { id: "changes", label: "Changes", icon: "git-compare" },
  ],
  shown: "files",
};

export const workspace = (id: string, name: string, color = "ansi2") => ({ id, name, icon: "folder", color });
export const storeOf = (...workspaces: object[]) => ({ version: 1, workspaces, assign: {} });

export const HOMES = { userHome: "/users/me", appHome: "/users/me/.config/herdr-app", sharedHome: undefined };

/** What the host says about the project in focus and the two blocks that follow it. */
type FocusState = {
  project: { id: string; name: string; color: string | undefined } | undefined;
  headerPx: number | undefined;
  agentsPx: number | undefined;
};

/** What the host holds, as the program's readings see it. */
export function hostState() {
  return {
    theme: THEME as Record<string, string>,
    platform: "linux" as string | null,
    layout: { sidebarPx: 268 as number | undefined, rail: RAIL },
    updateReady: false,
    activeId: undefined as unknown,
    openRequest: undefined as unknown,
    windowSpace: undefined as string | undefined,
    panels: [] as unknown,
    storeCache: undefined as unknown,
    focus: { project: undefined, headerPx: undefined, agentsPx: undefined } as FocusState,
    /** Gives the header the next key command; set while it waits for one. */
    press: undefined as ((name: string) => void) | undefined,
    places: [] as object[],
    needs: undefined as { count: number; place: string; space: string; pane: string | null } | undefined,
    homes: HOMES as typeof HOMES & { sharedHome: unknown },
  };
}

export type Followed = { paths: { dir: string; file: string }; previous: unknown; onStore: (store: unknown) => void };

/** A chrome program over a scripted host state and a file follower that records how it was started and stopped. */
export function chromeOver(state = hostState()) {
  const followed: Followed[] = [];
  const stopped: number[] = [];
  const reads = {
    theme: () => state.theme,
    platform: () => state.platform,
    layout: () => state.layout,
    updateReady: () => state.updateReady,
    activeId: () => state.activeId,
    openRequest: () => state.openRequest,
    windowSpace: () => state.windowSpace,
    panels: () => state.panels,
    storeCache: () => state.storeCache,
    focus: () => state.focus,
    places: () => state.places,
    needs: () => state.needs,
    nextCommand: () =>
      new Promise<string>((resolve) => {
        state.press = resolve;
      }),
    homes: () => state.homes,
  };
  const source = (paths: Followed["paths"], previous: unknown, onStore: Followed["onStore"]) => {
    followed.push({ paths, previous, onStore });
    return () => {
      stopped.push(followed.length);
    };
  };
  return { state, followed, stopped, program: chromeProgram(reads as never, source as never) };
}

export function mountChrome(props: object, state = hostState()) {
  const over = chromeOver(state);
  const seen: unknown[] = [];
  const host = mountOnScriptedHost(
    over.program,
    { adapters: recordingAdapters(seen), commandFailed: noFailureExpected },
    {},
    props,
  );
  host.settle();
  return { ...over, seen, host };
}

/** The commands a list of messages asked for, from a chrome model that read the given host state first. */
export function commandsOf(props: object, msgs: object[]) {
  const { program } = chromeOver();
  const [model] = program.init(props);
  return driveUpdate(program.update as never, model, msgs).commands;
}
