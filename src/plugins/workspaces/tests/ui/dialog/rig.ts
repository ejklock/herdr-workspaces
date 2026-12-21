// What the tests of the roles that have a text field share: the stand-in for Herdr that holds the host's state, a role mounted
// whole on the scripted host over the loop's stand-in for the kit, readers of what a role drew and what the host was asked,
// and the person's part at the field: typing, pressing Enter and moving the keyboard.
// Import this file before any module that loads a role: it registers the stand-in those modules resolve against.
import { register } from "node:module";
import { ScriptedHost, findNode, inputStateOf } from "@herdr-ade/view-program/testing";
import type { ElementNode, InputState } from "@herdr-ade/view-program/testing";
import { byId, callArgs, clickContext } from "../switcher/tree.ts";

register("../switcher/herdr-state-hooks.mjs", import.meta.url);

export const stub = await import("../switcher/herdr-state-stub.ts");

/** The store file of the app home the stand-in reports. */
export const STORE_FILE = "/users/me/.config/herdr-app/workspaces/workspaces.json";

export const workspace = (id: string, name: string, extra: object = {}) => ({
  id,
  name,
  icon: "folder",
  color: "ansi2",
  ...extra,
});

export const storeOf = (workspaces: object[], rest: object = {}) => ({ version: 1, workspaces, assign: {}, ...rest });

/** Puts a store in the store file, as another window would have left it. */
export function fileHolds(store: object): void {
  stub.state.files[STORE_FILE] = `${JSON.stringify(store, null, 2)}\n`;
}

/** The store the file holds now. */
export function storeInFile(): Record<string, unknown> {
  return JSON.parse(stub.state.files[STORE_FILE] ?? "null") as Record<string, unknown>;
}

/** What the host was asked to do with that verb, call by call. */
export const called = (verb: string) => stub.calls.filter((call) => call.verb === verb).map((call) => call.args);

/** How many times the store file was written. */
export const writes = () => called("writeTextFile").filter(([path]) => path === STORE_FILE).length;

/** Mounts a role on the scripted host as the mod's entry does, and draws it once. */
export function mountRole(Role: unknown, props: object): ScriptedHost {
  const host = new ScriptedHost(Role as ConstructorParameters<typeof ScriptedHost>[0], props, {}, []);
  host.settle();
  return host;
}

/** The text state the role drew, to type into and to fire events from. */
export function fieldOf(host: ScriptedHost): InputState {
  const state = inputStateOf(host.drawn!);
  if (state === undefined) throw new Error("the role drew no text field");
  return state;
}

/** The field's frame, which carries the border the role draws it with. */
export function fieldFrame(host: ScriptedHost): ElementNode {
  const node = findNode(host.drawn!, (candidate) => candidate.tag === "Input");
  if (node === undefined) throw new Error("the role drew no text field");
  return node;
}

/** The context an event of the field is given: its `notify` asks the host to draw again. */
const eventContext = (host: ScriptedHost) => ({ notify: () => host.invalidate() });

/** A person types `text` in the field; the host has not drawn since. */
export function typeInField(host: ScriptedHost, text: string): void {
  const field = fieldOf(host);
  field.set_value(text);
  field.emit("change", eventContext(host));
}

/** A person presses Enter in the field; the host has not drawn since. */
export function enterInField(host: ScriptedHost): void {
  fieldOf(host).emit("submit", eventContext(host));
}

/** A person types `text` in the field and the host draws. */
export function typeName(host: ScriptedHost, text: string): void {
  typeInField(host, text);
  host.settle();
}

/** A person presses Enter in the field and the host draws. */
export function pressEnter(host: ScriptedHost): void {
  enterInField(host);
  host.settle();
}

/** The field gets or loses the keyboard. */
export function moveKeyboard(host: ScriptedHost, event: "focus" | "blur"): void {
  fieldOf(host).emit(event, eventContext(host));
  host.settle();
}

/** A person presses a key while the role holds the keyboard; gives how many times the role stopped the key's travel. */
export function pressKey(host: ScriptedHost, root: string, key: string): number {
  const frame = byId(host.drawn!, root);
  const handler = callArgs(frame, "on_key_down")?.[0];
  if (typeof handler !== "function") throw new Error(`${root} has no key handler`);
  const { seen, cx } = clickContext();
  handler({ key }, cx);
  return seen.stops;
}
