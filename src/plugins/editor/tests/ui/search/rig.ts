// What the search's mounted tests share: the search's entry mounted on the loop's scripted host over the fake Herdr and the loop's
// kit stand-in (with the button and toggle the search draws), a fake machine for rg, and the reading of the drawn tree.
import { registerHooks } from "node:module";
import { ScriptedHost, elementTree, findNode, type ElementNode } from "../diff-pane/loop.ts";
import { FakeRg } from "./fake-rg.ts";

// The loop's testing entry, imported above, answers the kit's modules with its stand-in; the search's own stand-in for the base
// components goes first, and Herdr's module is the fake.
const HERDR_FAKE = new URL("./herdr-fake.ts", import.meta.url).href;
const BASE_STANDIN = new URL("./base-standin.ts", import.meta.url).href;

registerHooks({
  resolve: (specifier, context, nextResolve) => {
    if (specifier === "herdr") return { url: HERDR_FAKE, shortCircuit: true };
    if (specifier === "gpui-base") return { url: BASE_STANDIN, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

export const fake = await import("./herdr-fake.ts");

const ENTRY = "../../../src/mods/editor-search/main.ts";

type Mounted = ConstructorParameters<typeof ScriptedHost>[0];

/** The space the tests focus. */
export const SPACE = "space-1";

/** Makes the space the focused one, with `folder` as its folder on `machine` (null for this computer). */
export function focusSpace(folder: string, on: string | null = null, id = SPACE): void {
  fake.world.spaces = [{ id, folder, machine: on, active: true, tabs: [{ id: "tab-1" }] }];
  fake.world.focused = { space: id, tab: "tab-1", pane: "pane-1" };
}

/** A fake machine that answers the fake Herdr's `exec`; rg's runs are in its `runs`. */
export function machine(): FakeRg {
  const rg = new FakeRg();
  fake.world.exec = (call) => rg.exec(call.command, call.args, call.options as never);
  return rg;
}

/** The panel as the mod ships it, mounted on a scripted host; the first draw and the work it starts have run. */
export async function mountSearch(): Promise<ScriptedHost> {
  const { default: Search } = (await import(ENTRY)) as { default: Mounted };
  const host = new ScriptedHost(Search, undefined, {}, []);
  host.settle();
  await host.idle();
  return host;
}

/** What the tasks the host ran rejected with since the last call; the loop's declared shape of a host leaves it out. */
export function taskErrors(host: ScriptedHost): readonly unknown[] {
  return (host as unknown as { takeTaskErrors(): readonly unknown[] }).takeTaskErrors();
}

/** Moves the clock on and lets the answers of what that started arrive. */
export async function elapse(host: ScriptedHost, ms: number): Promise<void> {
  host.advance(ms);
  await host.idle();
}

/** The tree the host drew last. */
export function drawn(host: ScriptedHost): ElementNode {
  if (host.drawn === null || typeof host.drawn === "string") throw new Error("the panel drew no element");
  return host.drawn;
}

/** The first element built with `.id(id)`, or undefined. */
export function byId(tree: ElementNode, id: string): ElementNode | undefined {
  return findNode(tree, (node) => node.calls.some((call) => call.name === "id" && call.args[0] === id));
}

/** The first element of `tree` made with `id` as the argument of its builder, as a button or a toggle is. */
export function madeWith(tree: ElementNode, id: string): ElementNode | undefined {
  return findNode(tree, (node) => node.args?.[0] === id);
}

/** The arguments of the first call named `name` on an element. */
export function callArgs(node: ElementNode | undefined, name: string): readonly unknown[] | undefined {
  return node?.calls.find((call) => call.name === name)?.args;
}

/** Every piece of text under an element, in drawing order. */
export function texts(node: ElementNode | string): string[] {
  if (typeof node === "string") return [node];
  return node.children.flatMap((child) => texts(child));
}

/** The retained text state a field draws, as far as the tests drive it. */
type FieldState = { value(): string; set_value(text: string): void; emit(event: string, cx: unknown): void };

/** The text state of the field in the box with this id. */
function fieldIn(host: ScriptedHost, id: string): FieldState {
  const box = byId(drawn(host), id);
  const input = box && findNode(box, (node) => node.tag === "Input");
  const state = input?.args?.[0];
  if (state === undefined) throw new Error(`${id} holds no field`);
  return state as FieldState;
}

/** Types `text` in the field of the box with this id, as a person does: the text changes and the host is told. */
export function type(host: ScriptedHost, id: string, text: string): void {
  const state = fieldIn(host, id);
  state.set_value(text);
  state.emit("change", {});
  host.settle();
}

/** Presses Enter in the field of the box with this id. */
export function submit(host: ScriptedHost, id: string): void {
  fieldIn(host, id).emit("submit", {});
  host.settle();
}

/** The context the host gives an event handler, as far as the panel uses it. */
const eventContext = (host: ScriptedHost) => ({ notify: () => host.invalidate(), stop_propagation: () => {} });

/** Presses the button with this id, as the host does, and lets the host work. */
export async function press(host: ScriptedHost, id: string): Promise<void> {
  const handler = callArgs(madeWith(drawn(host), id), "on_click")?.[0];
  if (typeof handler !== "function") throw new Error(`${id} has no click handler`);
  handler({}, eventContext(host));
  host.settle();
  await host.idle();
}

/** Sets the toggle with this id to `on`, as a press on it does, and lets the host work. */
export function flip(host: ScriptedHost, id: string, on: boolean): void {
  const handler = callArgs(madeWith(drawn(host), id), "on_change")?.[0];
  if (typeof handler !== "function") throw new Error(`${id} has no change handler`);
  handler(on, eventContext(host));
  host.settle();
}

/** The results list the panel draws. */
function resultsList(host: ScriptedHost): ElementNode {
  const list = findNode(drawn(host), (node) => node.tag === "list");
  if (!list?.args) throw new Error("the panel draws no results list");
  return list;
}

/** The text of every row of the results, in order: a file row is its path and count, a match row its line and the pieces of its preview. */
export function resultRows(host: ScriptedHost): string[][] {
  const list = resultsList(host);
  const build = list.args?.[3] as (index: number) => unknown;
  return Array.from({ length: list.args?.[1] as number }, (_, i) => texts(elementTree(build(i))));
}

/** The keys of the rows of the results, in order. */
export function rowKeys(host: ScriptedHost): string[] {
  const list = resultsList(host);
  const keyOf = list.args?.[2] as (index: number) => string;
  return Array.from({ length: list.args?.[1] as number }, (_, i) => keyOf(i));
}

/** Reports a click, or a right click, on the row with this key to the list's handler, as the host does. */
export async function clickRow(host: ScriptedHost, key: string, secondary = false): Promise<void> {
  const handler = callArgs(resultsList(host), secondary ? "on_item_secondary_click" : "on_item_click")?.[0];
  if (typeof handler !== "function") throw new Error("the list has no item click handler");
  if (secondary) handler(key, {}, eventContext(host));
  else handler(key, eventContext(host));
  host.settle();
  await host.idle();
}

/** The line under the fields: what the search is doing or came to, or the note. */
export function summaryLine(host: ScriptedHost): string | undefined {
  const line = byId(drawn(host), "search-summary")?.children[0];
  return typeof line === "string" ? line : undefined;
}

/** Every element of the drawn tree that has a call named `name`. */
export function withCall(host: ScriptedHost, name: string): ElementNode[] {
  const found: ElementNode[] = [];
  const walk = (node: ElementNode | string): void => {
    if (typeof node === "string") return;
    if (node.calls.some((call) => call.name === name)) found.push(node);
    for (const child of node.children) walk(child);
  };
  walk(drawn(host));
  return found;
}
