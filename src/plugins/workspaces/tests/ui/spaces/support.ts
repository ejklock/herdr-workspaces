// What the spaces list's tests share: builders for the host's facts, a model built through `init`, and the stores the
// flows run against.
import type { Store } from "#kernel/store.ts";
import { initModel } from "#ui/spaces/init.ts";
import type { LiveFacts, MachineLayout, Model, PaneFacts, Seed, SpaceFacts, Theme } from "#ui/spaces/model.ts";

export const THEME: Theme = {
  chrome: "#101010",
  dim: "#202020",
  hover: "#303030",
  selected: "#404040",
  raised: "#505050",
  accent: "#606060",
  foreground: "#707070",
  muted: "#808080",
  unknown: "#909090",
  working: "#a0a0a0",
  blocked: "#b0b0b0",
  done: "#c0c0c0",
  idle: "#d0d0d0",
  ansi1: "#e1e1e1",
  ansi2: "#e2e2e2",
  ansi3: "#e3e3e3",
  ansi4: "#e4e4e4",
  ansi5: "#e5e5e5",
  ansi6: "#e6e6e6",
};

/** The path the workspace store file has under an app home. */
export const STORE_FILE = "/home/app/workspaces/workspaces.json";

/** The shared key the badge colors are kept under. */
export const COLORS_KEY = "space.colors";

/** The shared key a freshly opened window sets so its sidebar focuses the first listed space. */
export const FOCUS_KEY = "workspaces.focus-first";

export const space = (id: string, extra: Partial<SpaceFacts> = {}): SpaceFacts => ({
  id,
  name: id,
  machine: null,
  folder: `/work/${id}`,
  active: false,
  status: null,
  tabs: [{ id: `${id}-tab` }],
  ...extra,
});

export const pane = (spaceId: string, extra: Partial<PaneFacts> = {}): PaneFacts => ({
  pane: `${spaceId}-pane`,
  terminal: `${spaceId}-term`,
  tab: `${spaceId}-tab`,
  cwd: null,
  status: null,
  shell: true,
  agent: false,
  ...extra,
});

export const layout = (name: string | null, state: string): MachineLayout => ({ name, layout: state });

export const emptyStore: Store = { version: 1, workspaces: [], assign: {} };

/** A store with an `acme` workspace on the machine `acme-core`, a `solo` workspace with no core, and two groups of acme. */
export const store: Store = {
  version: 1,
  workspaces: [
    { id: "acme", name: "Acme", icon: "layers", color: "ansi6", machine: "acme-core" },
    { id: "solo", name: "Solo", icon: "layers", color: "ansi6" },
  ],
  assign: {},
  groups: [
    { id: "g1", name: "Frontend", workspace: "acme" },
    { id: "g2", name: "Backend", workspace: "acme" },
  ],
  grouped: {},
};

export const seed = (extra: Partial<Seed> = {}): Seed => ({
  theme: THEME,
  narrow: false,
  spaces: [],
  panes: [],
  terminals: [],
  chatPanes: undefined,
  layouts: [layout(null, "ready")],
  active: undefined,
  home: { shared: undefined, app: "/home/app" },
  sharedColors: {},
  focusFlag: null,
  handledFolderSeq: 0,
  foldedMachines: [],
  foldedGroups: [],
  ...extra,
});

/** A model as `init` makes it once the colors it gave out are written to the shared key, with the fields a test sets on top. */
export function modelOf(extra: Partial<Seed> = {}, over: Partial<Model> = {}): Model {
  const [model] = initModel(seed(extra));
  return { ...model, sharedColors: model.colors, colorsPending: false, ...over };
}

export const live = (extra: Partial<LiveFacts> = {}): LiveFacts => ({
  spaces: [],
  panes: [],
  layouts: [layout(null, "ready")],
  windowActive: false,
  active: undefined,
  focusFlag: null,
  ...extra,
});

export const ids = (set: ReadonlySet<string>): string[] => [...set].toSorted();
