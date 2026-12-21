// Reads what a view drew on the recording stand-in for the kit: the elements by id, their text, and the handlers on them.
// The stand-in applies a `when` branch itself when its condition holds, so the tree already holds what the branches drew.
import type { ElementNode, RecordedCall } from "@herdr-ade/view-program/testing";

export type { ElementNode, RecordedCall };

/** Every text in the tree, depth first. */
export function texts(node: ElementNode | string): string[] {
  if (typeof node === "string") return [node];
  return node.children.flatMap(texts);
}

/** The element that was given the id, anywhere in the tree. */
export function byId(node: ElementNode | string, id: string): ElementNode | undefined {
  if (typeof node === "string") return undefined;
  if (node.calls.some((call) => call.name === "id" && call.args[0] === id)) return node;
  for (const child of node.children) {
    const found = byId(child, id);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** The ids of every element that has one, in tree order. */
export function ids(node: ElementNode | string): string[] {
  if (typeof node === "string") return [];
  const own = node.calls.filter((call) => call.name === "id").map((call) => String(call.args[0]));
  return [...own, ...node.children.flatMap(ids)];
}

/** The arguments of the first call of that name on the element. */
export function callArgs(node: ElementNode | string | undefined, name: string): readonly unknown[] | undefined {
  if (node === undefined) return undefined;
  return typeof node === "string" ? undefined : node.calls.find((call) => call.name === name)?.args;
}

/** The style calls an element's `hover` declares, in the order the view made them; none when it has no hover style. */
export function hoverStyle(node: ElementNode | string | undefined): readonly RecordedCall[] | undefined {
  const declared = callArgs(node, "hover")?.[0];
  return typeof declared === "object" && declared !== null ? (declared as ElementNode).calls : undefined;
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
