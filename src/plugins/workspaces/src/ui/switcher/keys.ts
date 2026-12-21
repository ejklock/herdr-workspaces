// The shared keys the workspace header and the workspace popup read and write. Shared state is how two mod copies talk.

/** Holds the id of the workspace this window shows; null (or no value) is Default. */
export const ACTIVE_KEY = "workspaces.active";

/** Holds the request a popup leaves for the header to open a workspace in a new window: `{ id, seq }`. */
export const OPEN_REQUEST_KEY = "workspaces.open-request";

/** Holds the last store read from the file, so a first frame draws the workspaces before the file is read. */
export const STORE_CACHE_KEY = "workspaces.store";
