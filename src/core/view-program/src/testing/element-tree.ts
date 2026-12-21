// The elements the recording stand-in builds, and how a test reads them back.

/** One style or event call recorded on an element, in the order it was made. */
export type RecordedCall = { readonly name: string; readonly args: readonly unknown[] };

/** An element as a test sees it: its tag, the calls made on it and its children in order. */
export type ElementNode = {
  readonly tag: string;
  readonly calls: readonly RecordedCall[];
  readonly children: readonly (ElementNode | string)[];
};

type MutableNode = { tag: string; calls: RecordedCall[]; children: (ElementNode | string)[] };

const NODE = Symbol("recorded element node");

/** Calls that add children instead of being recorded as styles. */
const CHILD_CALLS = new Set(["child", "children"]);

/** The node a recorded element holds, or `undefined` for any other value. */
function nodeOf(value: unknown): ElementNode | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const node: unknown = Reflect.get(value, NODE);
  return typeof node === "object" && node !== null ? (node as ElementNode) : undefined;
}

/** Adds what a view gave to `child` or `children`: text, a recorded element, or a list of them. */
function addChildren(node: MutableNode, given: unknown): void {
  if (Array.isArray(given)) {
    for (const item of given) addChildren(node, item);
    return;
  }
  const element = nodeOf(given);
  if (element !== undefined) node.children.push(element);
  else if (given !== undefined && given !== null && given !== false) node.children.push(String(given));
}

/**
 * Makes an element that records every method called on it. Each call returns the same element, as the kit's chains do;
 * `child` and `children` build the tree and every other call is kept with its arguments.
 *
 * @param {string} tag - What the element is: `div`, `h_flex`, ...
 * @returns {unknown} The element, to be returned from a view.
 */
export function recordedElement(tag: string): unknown {
  const node: MutableNode = { tag, calls: [], children: [] };
  const element: unknown = new Proxy(
    {},
    {
      get(_target, name) {
        if (name === NODE) return node;
        if (typeof name !== "string") return undefined;
        return (...args: unknown[]) => {
          if (CHILD_CALLS.has(name)) addChildren(node, args.length === 1 ? args[0] : args);
          else node.calls.push({ name, args });
          return element;
        };
      },
    },
  );
  return element;
}

/**
 * Reads what a view drew, as plain data a test can compare.
 *
 * @param {unknown} drawn - What a view returned: text or an element from the stand-in kit.
 * @returns {ElementNode | string} The tree, or the text itself.
 * @throws {TypeError} When the value is neither text nor a stand-in element.
 */
export function elementTree(drawn: unknown): ElementNode | string {
  if (typeof drawn === "string") return drawn;
  const node = nodeOf(drawn);
  if (node === undefined)
    throw new TypeError("a view drew something that is neither text nor an element of the stand-in kit");
  return node;
}
