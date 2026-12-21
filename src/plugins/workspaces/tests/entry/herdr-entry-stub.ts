// The "herdr" module for a test that mounts the mod's entry with every real role: the state-holding stand-in the roles' tests
// share, and the names only some roles read (`props`, `settings`, `focused`, `keys`), none of which the host answers here.
export * from "../ui/switcher/herdr-state-stub.ts";

export const props = (): undefined => undefined;
export const settings = (): Record<string, unknown> => ({ font_family: "" });
export const focused = (): undefined => undefined;
export const keys = (): readonly { section: string; action: string; keys: string[] }[] => [];
