// The switcher's stand-in for the "herdr" module, with the one reading the menu role needs that it lacks: the key bindings.
// Both are one module instance, so the state and the recorded calls are the switcher stand-in's own.
export * from "../switcher/herdr-state-stub.ts";

/** The key bindings the host lists, as `keys()` gives them. */
export const bindings: { section: string; keys: string; action: string }[] = [];

export const keys = () => bindings;
