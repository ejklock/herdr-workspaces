// The elements the recording stand-in builds, and how a test reads them back.

/** One style or event call recorded on an element, in the order it was made. */
export type RecordedCall = { readonly name: string; readonly args: readonly unknown[] };

/**
 * An element as a test sees it: its tag, the calls made on it and its children in order. A builder that takes arguments
 * (`svg(path)`, `image(path)`, `list(...)`) also keeps them in `args`; an element built with none has no `args`.
 */
export type ElementNode = {
  readonly tag: string;
  readonly args?: readonly unknown[];
  readonly calls: readonly RecordedCall[];
  readonly children: readonly (ElementNode | string)[];
};

type MutableNode = {
  tag: string;
  args?: readonly unknown[];
  calls: RecordedCall[];
  children: (ElementNode | string)[];
};

const NODE = Symbol("recorded element node");

/** Calls that add children instead of being recorded as styles. */
const CHILD_CALLS = new Set(["child", "children"]);

/** Calls that take a callback declaring styles on a detached element, as the kit's `hover` and its siblings do. */
const STYLE_CALLS = new Set([
  "hover",
  "active",
  "focus",
  "range_style",
  "cell_style",
  "cell_active_style",
  "caret_style",
]);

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
 * Makes an element that records every method called on it. Each call returns the same element, as the kit's chains do,
 * except `map(transform)`, which records nothing and returns what `transform` returns when given the element.
 * `child` and `children` build the tree; `when(condition, branch)` returns what `branch` returns when given the element
 * if the condition is truthy, and returns the element without running `branch` otherwise; a style call such as `hover(declare)` runs `declare` on a fresh element and
 * records `{ name, args: [that element's node] }`; every other call is kept with its arguments.
 *
 * @param {string} tag - What the element is: `div`, `h_flex`, ...
 * @param {readonly unknown[]} args - What the builder was given, as `svg(path)` is; kept on the node when there are any.
 * @returns {unknown} The element, to be returned from a view.
 */
export function recordedElement(tag: string, args: readonly unknown[] = []): unknown {
  const node: MutableNode =
    args.length === 0 ? { tag, calls: [], children: [] } : { tag, args, calls: [], children: [] };
  const element: unknown = new Proxy(
    {},
    {
      get(_target, name) {
        if (name === NODE) return node;
        if (typeof name !== "string") return undefined;
        return (...given: unknown[]) => (name === "map" ? runMap(element, given) : record(element, node, name, given));
      },
    },
  );
  return element;
}

/** Runs the transform of a `map` on the element it was called on and gives what it returns. */
function runMap(element: unknown, given: readonly unknown[]): unknown {
  return (given[0] as (el: unknown) => unknown)(element);
}

/** Applies one call that is not a `map` to the element's node and gives the element back, or what a `when` branch returns. */
function record(element: unknown, node: MutableNode, name: string, given: unknown[]): unknown {
  if (name === "when") return runBranch(element, given);
  if (CHILD_CALLS.has(name)) addChildren(node, given.length === 1 ? given[0] : given);
  else if (STYLE_CALLS.has(name)) node.calls.push({ name, args: [recordStyle(name, given)] });
  else node.calls.push({ name, args: given });
  return element;
}

/** Gives what the branch of a `when` returns for the element when the condition is truthy, and the element otherwise. */
function runBranch(element: unknown, given: readonly unknown[]): unknown {
  const [condition, branch] = given;
  return condition ? (branch as (el: unknown) => unknown)(element) : element;
}

/** Runs a style callback on a fresh element and gives the node it filled. */
function recordStyle(name: string, given: readonly unknown[]): ElementNode | undefined {
  const style = recordedElement(name);
  (given[0] as (el: unknown) => unknown)(style);
  return nodeOf(style);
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

/**
 * Finds the first element, depth first and in drawing order, that a predicate accepts. It looks through the children, so
 * what a true `when` added is found; the style elements held in `hover` and its siblings are read from the call.
 *
 * @param {ElementNode | string} tree - What `elementTree` returned.
 * @param {(node: ElementNode) => boolean} accepts - Tells whether an element is the one wanted.
 * @returns {ElementNode | undefined} The element, or `undefined` when none is accepted.
 */
export function findNode(tree: ElementNode | string, accepts: (node: ElementNode) => boolean): ElementNode | undefined {
  if (typeof tree === "string") return undefined;
  if (accepts(tree)) return tree;
  for (const child of tree.children) {
    const found = findNode(child, accepts);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** What on an element keeps Herdr from fading it in the drawn window: it paints more than the one box or icon that fades. */
const PAINTED_BESIDE = ["border_color", "shadow"];
const CHANGES_WITH = ["hover", "active", "focus", "transition", "spring", "frames"];

/** Whether the one loop of an element fades what Herdr can fade in the window it has drawn. */
function fadesInPlace({ tag, calls, children }: ElementNode): boolean {
  const has = (name: string): boolean => calls.some((made) => made.name === name);
  const loops = calls.filter((made) => made.name === "loop");
  if (loops.length !== 1 || loops[0]?.args[0] !== "opacity" || PAINTED_BESIDE.some(has)) return false;
  if (tag === "svg") return !has("bg");
  return tag === "div" && children.length === 0 && has("bg") && !CHANGES_WITH.some(has);
}

/**
 * Finds the elements whose loop has Herdr build their whole view again thirty times a second. Herdr after 0.1.21 (its commits
 * 8d9b03b7 and 31788417) changes only the opacity in the window it has drawn, for an icon with nothing else painted and for a
 * box with a background and nothing in it; 0.1.21 itself builds the view again for every loop. One such element on screen
 * costs the same as many, so a view gains only when it has none.
 *
 * @param {ElementNode | string} tree - What `elementTree` returned.
 * @returns {ElementNode[]} The elements, in drawing order; none when every loop is one Herdr can change in place.
 */
export function redrawingLoops(tree: ElementNode | string): ElementNode[] {
  if (typeof tree === "string") return [];
  const own = tree.calls.some((made) => made.name === "loop") && !fadesInPlace(tree) ? [tree] : [];
  return [...own, ...tree.children.flatMap(redrawingLoops)];
}
