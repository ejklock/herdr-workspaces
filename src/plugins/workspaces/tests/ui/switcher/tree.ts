// Reads what a view drew on the recording stand-in for the kit: the elements by id, their text, and the handlers on them.
// The stand-in records `when` without applying it, so `applied` applies the branches whose condition holds, as the kit does.
import { elementTree, type ElementNode } from "@herdr-ade/view-program/testing";

const kit = await import("gpui-kit");

export type { ElementNode };

type Branch = (element: unknown) => unknown;

/** The tree with each `when` branch whose condition holds applied to a fresh element and merged into its parent. */
export function applied(node: ElementNode | string): ElementNode | string {
  if (typeof node === "string") return node;
  const calls = node.calls.filter((call) => call.name !== "when");
  const children = node.children.map(applied);
  for (const call of node.calls) {
    if (call.name !== "when" || !call.args[0]) continue;
    const branch = elementTree((call.args[1] as Branch)(kit.div()));
    if (typeof branch === "string") continue;
    calls.push(...branch.calls);
    children.push(...branch.children.map(applied));
  }
  return { tag: node.tag, calls, children };
}

/** Every text in the tree, depth first. */
export function texts(node: ElementNode | string): string[] {
  const tree = applied(node);
  if (typeof tree === "string") return [tree];
  return tree.children.flatMap(texts);
}

/** The element that was given the id, anywhere in the tree. */
export function byId(node: ElementNode | string, id: string): ElementNode | undefined {
  const tree = applied(node);
  if (typeof tree === "string") return undefined;
  if (tree.calls.some((call) => call.name === "id" && call.args[0] === id)) return tree;
  for (const child of tree.children) {
    const found = byId(child, id);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The ids of every element that has one, in tree order. */
export function ids(node: ElementNode | string): string[] {
  const tree = applied(node);
  if (typeof tree === "string") return [];
  const own = tree.calls.filter((call) => call.name === "id").map((call) => String(call.args[0]));
  return [...own, ...tree.children.flatMap(ids)];
}

/** The arguments of the first call of that name on the element, with its `when` branches applied. */
export function callArgs(node: ElementNode | string | undefined, name: string): readonly unknown[] | undefined {
  if (node === undefined) return undefined;
  const tree = applied(node);
  return typeof tree === "string" ? undefined : tree.calls.find((call) => call.name === name)?.args;
}

/** What a click handler is given for the event's context: it counts the stops of propagation. */
export function clickContext() {
  const seen = { stops: 0 };
  return {
    seen,
    cx: {
      stop_propagation: () => {
        seen.stops += 1;
      },
    },
  };
}

/** Runs the element's click handler, as the host does when it is clicked. */
export function click(node: ElementNode | undefined, cx: unknown = clickContext().cx): void {
  if (node === undefined) throw new Error("no such element to click");
  const handler = callArgs(node, "on_click")?.[0];
  if (typeof handler !== "function") throw new Error("the element has no click handler");
  handler({}, cx);
}
