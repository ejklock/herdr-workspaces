// What the diff pane's tests share: the pane's entry mounted on the loop's scripted host over the fake Herdr and the loop's kit
// stand-in, the git answers a test scripts, and the reading of the drawn tree.
import { registerHooks } from "node:module";
import { ScriptedHost, elementTree, findNode, type ElementNode } from "./loop.ts";
import type { ViewTarget } from "#changes/rows.ts";

// The loop's testing entry, imported above, answers the kit's modules with its stand-in; Herdr's module is the fake.
const HERDR_FAKE = new URL("./herdr-fake.ts", import.meta.url).href;

registerHooks({
  resolve: (specifier, context, nextResolve) =>
    specifier === "herdr" ? { url: HERDR_FAKE, shortCircuit: true } : nextResolve(specifier, context),
});

export const fake = await import("./herdr-fake.ts");
const { TARGETS_KEY, WRAP_KEY } = await import("#changes/rows.ts");
export { TARGETS_KEY, WRAP_KEY };

/** The shared key under which the editor records which pane shows which file. */
export const CLAIMS_KEY = "editor.claims";

const ENTRY = "../../../src/mods/editor-diff/main.ts";

type Mounted = ConstructorParameters<typeof ScriptedHost>[0];

/** The pane as the mod ships it, mounted on a scripted host; the first draw and the work it starts have run. */
export async function mountPane(props?: unknown): Promise<ScriptedHost> {
  const { default: Pane } = (await import(ENTRY)) as { default: Mounted };
  const host = new ScriptedHost(Pane, props, {}, []);
  host.settle();
  await host.idle();
  return host;
}

/** The spaces the tests focus: the pane shows the target the shared map holds for the focused space. */
export const SPACE = "space-1";

/** Puts a target in the shared slot of the focused space, with the focus on that space, as the Changes list does. */
export function showTarget(target: Record<string, unknown>): void {
  fake.world.focused = { space: SPACE, tab: "tab-1", pane: "pane-1" };
  fake.world.shared[TARGETS_KEY] = { ...(fake.world.shared[TARGETS_KEY] as object), [SPACE]: target };
}

/** A working-tree diff target of `path` in the repository `/w`; a new `seq` makes it a target to load again. */
export const diffTarget = (path: string, seq = 1, extra: Record<string, unknown> = {}): ViewTarget =>
  ({ root: "/w", path, on: null, seq, ...extra }) as ViewTarget;

type Reply = { code: number; stdout: string; stderr: string };

/**
 * The unified diff git prints for a file of `total` lines in which each line named in `changes` has the new text.
 *
 * @param {Record<number, string>} changes - New text by 1-based line number.
 * @param {number} total - Lines in the file.
 * @returns {string} The diff text with the whole file as context.
 */
export function diffText(changes: Record<number, string>, total = 30): string {
  const lines = Array.from({ length: total }, (_, i) => {
    const n = i + 1;
    const next = changes[n];
    return next === undefined ? ` line ${n}` : `-line ${n}\n+${next}`;
  });
  return `diff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -1,${total} +1,${total} @@\n${lines.join("\n")}\n`;
}

/** The answer of a successful git command that printed `stdout`. */
export const ok = (stdout: string): Reply => ({ code: 0, stdout, stderr: "" });

/**
 * Makes `exec` answer as git does: `rev-parse` finds a HEAD and `diff` answers by the path it names last.
 *
 * @param {Record<string, Reply | Promise<Reply>>} byPath - The answer to the diff of each path.
 * @returns {void} Nothing.
 */
export function answerGit(byPath: Record<string, Reply | Promise<Reply>>): void {
  fake.world.exec = (call) => {
    if (call.args.includes("rev-parse")) return ok("abc123\n");
    return byPath[call.args.at(-1) ?? ""] ?? { code: 1, stdout: "", stderr: `no answer for ${call.args.at(-1)}` };
  };
}

/** A promise a test settles by hand, so it controls which answer arrives first. */
export function later<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** The tree the host drew last. */
export function drawn(host: ScriptedHost): ElementNode {
  if (host.drawn === null || typeof host.drawn === "string") throw new Error("the pane drew no element");
  return host.drawn;
}

/** The first element built with `.id(id)`, or undefined. */
export function byId(tree: ElementNode, id: string): ElementNode | undefined {
  return findNode(tree, (node) => node.calls.some((call) => call.name === "id" && call.args[0] === id));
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

/** Every element under `tree` with `tag`, in drawing order. */
export function allOf(tree: ElementNode, tag: string): ElementNode[] {
  return [
    ...(tree.tag === tag ? [tree] : []),
    ...tree.children.flatMap((c) => (typeof c === "string" ? [] : allOf(c, tag))),
  ];
}

/** The context the host gives an event handler, as far as the pane uses it: a notify draws the view again. */
const eventContext = (host: ScriptedHost) => ({ notify: () => host.invalidate() });

/** Clicks the element with this id, as the host does, and lets the host work. */
export async function click(host: ScriptedHost, id: string): Promise<void> {
  const handler = callArgs(byId(drawn(host), id), "on_click")?.[0];
  if (typeof handler !== "function") throw new Error(`${id} has no click handler`);
  handler({}, eventContext(host));
  host.settle();
  await host.idle();
}

/** Reports a click on a list item to the list's handler, as the host does, and lets the host work. */
export async function clickItem(host: ScriptedHost, key: string): Promise<void> {
  const rows = findNode(
    drawn(host),
    (node) => node.tag === "v_virtual_list" || callArgs(node, "on_item_click") !== undefined,
  );
  const handler = callArgs(rows, "on_item_click")?.[0];
  if (typeof handler !== "function") throw new Error("the list has no item click handler");
  handler(key, eventContext(host));
  host.settle();
  await host.idle();
}

/** Tells the pane the size its body measured, as the host does after a layout. */
export async function resizeBody(host: ScriptedHost, height: number): Promise<void> {
  const handler = callArgs(byId(drawn(host), "diff-body"), "on_size_change")?.[0];
  if (typeof handler !== "function") throw new Error("the body does not report its size");
  handler({ width: 800, height }, eventContext(host));
  host.settle();
  await host.idle();
}

/** The list the pane draws its rows in: the virtual list, or the wrapped list. */
export function rowList(host: ScriptedHost): ElementNode | undefined {
  return findNode(drawn(host), (node) => node.tag === "v_virtual_list" || node.tag === "list");
}

/** Every row the list draws, built, in order: all the rows of the wrapped list, and the whole range of the virtual list. */
export function builtRows(host: ScriptedHost): ElementNode[] {
  const list = rowList(host);
  if (!list?.args) throw new Error("the pane draws no rows");
  const count = list.args[1] as number;
  if (list.tag === "list") {
    const build = list.args[3] as (index: number) => unknown;
    return Array.from({ length: count }, (_, i) => elementTree(build(i)) as ElementNode);
  }
  const build = list.args[4] as (range: { start: number; end: number }) => unknown[];
  return build({ start: 0, end: count }).map((row) => elementTree(row) as ElementNode);
}

/** The colour of the first piece of text in the rows that reads exactly `text`; undefined when no row draws it. */
export function colourOf(host: ScriptedHost, text: string): unknown {
  for (const row of builtRows(host)) {
    const piece = findNode(
      row,
      (node) => node.children.length === 1 && node.children[0] === text && callArgs(node, "text_color") !== undefined,
    );
    if (piece) return callArgs(piece, "text_color")?.[0];
  }
  return undefined;
}

/** The header's position text: `3 changes`, `1/3`. */
export function position(host: ScriptedHost): string | undefined {
  return texts(drawn(host)).find((text) => /^\d+ changes?$|^\d+\/\d+$/.test(text));
}
