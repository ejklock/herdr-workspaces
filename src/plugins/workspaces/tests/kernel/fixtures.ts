export const workspace = (id, name) => ({ id, name, icon: "layers", color: "accent" });

export const storeOf = (workspaces, assign = {}) => ({ version: 1, workspaces, assign });

export const space = (id, machine = null) => ({ id, machine });

// BASE and Planet Argon each name a herdr-core machine; abby-stg is an SSH machine no workspace names.
export const base = { ...workspace("base", "BASE"), machine: "base-digital" };

export const argon = { ...workspace("argon", "Planet Argon"), machine: "planet-argon" };

export const loose = workspace("loose", "Loose");

export const core = storeOf([base, argon, loose], {
  "base-digital/1": "base",
  local1: "base",
  "planet-argon/1": "base",
  "abby-stg/1": "base",
  "abby-stg/2": "base",
  "abby-stg/3": "argon",
  "abby-stg/4": "loose",
  local2: "loose",
});

export const everySpace = [
  space("local1"),
  space("local2"),
  space("local3"),
  space("base-digital/1", "base-digital"),
  space("base-digital/2", "base-digital"),
  space("planet-argon/1", "planet-argon"),
  space("abby-stg/1", "abby-stg"),
  space("abby-stg/2", "abby-stg"),
  space("abby-stg/3", "abby-stg"),
  space("abby-stg/4", "abby-stg"),
  space("abby-stg/5", "abby-stg"),
];

export const groupedStore = (groups, grouped = {}, workspaces = core.workspaces) => ({
  ...storeOf(workspaces, core.assign),
  groups,
  grouped,
});

export const grp = (id, name, workspaceId) => ({ id, name, ...(workspaceId ? { workspace: workspaceId } : {}) });

export const gitOf = (repo, linked) => ({ repo, linked });

export const entry = (id, g) => ({ w: space(id), i: 0, g });

export const listed = [
  entry("a", null),
  entry("main", gitOf("r", false)),
  entry("wt", gitOf("r", true)),
  entry("wt2", gitOf("r", true)),
  entry("b", null),
];

export const term = (address, labels, extra = {}) => ({ address, state: "live", labels, ...extra });

export const hostSpace = (id, machine = null, folder = "") => ({ id, machine, folder, name: id });

export const cores = storeOf([
  { ...workspace("base", "Base"), machine: "base-digital" },
  { ...workspace("argon", "Argon"), machine: "planet-argon" },
  workspace("free", "Free"),
]);

export const shown = (id, machine = null) => ({ ...hostSpace(id, machine), active: true });
