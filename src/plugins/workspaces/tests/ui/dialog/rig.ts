// What the tests of the two dialogs share: the kit as the dialogs see it (with a text field), the stand-in for Herdr that holds
// the host's state, a role mounted whole on the scripted host, and readers of what the dialog drew and what the host was asked.
// Import this file before any module that loads a dialog: it registers the stand-ins those modules resolve against.
import { register, registerHooks } from "node:module";
import { ScriptedHost, findNode } from "@herdr-ade/view-program/testing";
import type { ElementNode } from "@herdr-ade/view-program/testing";
import { byId, callArgs, clickContext } from "../switcher/tree.ts";
import type { FieldState } from "./input-kit.ts";

const INPUT_KIT = new URL("./input-kit.ts", import.meta.url).href;

// Registered after the loop's own hook, so it answers first: `gpui-base` gets the stand-in with a text field, and every other
// name goes on to the loop's stand-ins.
registerHooks({
  resolve: (specifier, context, nextResolve) =>
    specifier === "gpui-base" ? { url: INPUT_KIT, shortCircuit: true } : nextResolve(specifier, context),
});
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

/**
 * Mounts a role on the scripted host as the mod's entry does, and draws it once. The scripted host's context has no focus
 * handles yet, so the role is given one that makes them.
 */
export function mountRole(Role: unknown, props: object): ScriptedHost {
  const Base = Role as new () => { init: (props: unknown, cx: unknown) => void };
  class WithFocusHandles extends Base {
    override init(given: unknown, cx: unknown): void {
      const held = new Proxy(cx as object, {
        get: (target, name) => (name === "focus_handle" ? () => ({}) : Reflect.get(target, name)),
      });
      super.init(given, held);
    }
  }
  const host = new ScriptedHost(WithFocusHandles as never, props, {}, []);
  host.settle();
  return host;
}

/** The text field the dialog drew, to type into and to fire events from. */
export function fieldOf(host: ScriptedHost): FieldState {
  const node = findNode(host.drawn!, (candidate) => candidate.calls.some((call) => call.name === "input_state"));
  const state = callArgs(node, "input_state")?.[0];
  if (state === undefined) throw new Error("the dialog drew no text field");
  return state as FieldState;
}

/** The field's frame, which carries the border the dialog draws it with. */
export function fieldFrame(host: ScriptedHost): ElementNode {
  const node = findNode(host.drawn!, (candidate) => candidate.calls.some((call) => call.name === "input_state"));
  if (node === undefined) throw new Error("the dialog drew no text field");
  return node;
}

/** The context an event of the field is given: its `notify` asks the host to draw again. */
const eventContext = (host: ScriptedHost) => ({ notify: () => host.invalidate() });

/** A person types `text` in the field. */
export function typeName(host: ScriptedHost, text: string): void {
  fieldOf(host).type(text, eventContext(host));
  host.settle();
}

/** A person presses Enter in the field. */
export function pressEnter(host: ScriptedHost): void {
  fieldOf(host).emit("submit", eventContext(host));
  host.settle();
}

/** The field gets or loses the keyboard. */
export function moveKeyboard(host: ScriptedHost, event: "focus" | "blur"): void {
  fieldOf(host).emit(event, eventContext(host));
  host.settle();
}

/** A person presses a key while the dialog holds the keyboard; gives how many times the dialog stopped the key's travel. */
export function pressKey(host: ScriptedHost, root: string, key: string): number {
  const frame = byId(host.drawn!, root);
  const handler = callArgs(frame, "on_key_down")?.[0];
  if (typeof handler !== "function") throw new Error(`${root} has no key handler`);
  const { seen, cx } = clickContext();
  handler({ key }, cx);
  return seen.stops;
}
