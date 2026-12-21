// What the editor pane's tests share: the pane's entry mounted on the loop's scripted host over the fake Herdr and the loop's kit
// stand-in (with the few names the editor draws that the stand-in lacks), a scripted terminal and disk, and the reading of the
// drawn tree.
import { registerHooks } from "node:module";
import { ScriptedHost, elementTree, findNode, type ElementNode } from "../diff-pane/loop.ts";

// The loop's testing entry, imported above, answers the kit's modules with its stand-in; Herdr's module is the fake, and
// `gpui-base` is the stand-in with the editor's extra names, which itself reads the loop's stand-in through the same name.
const HERDR_FAKE = new URL("./herdr-fake.ts", import.meta.url).href;
const KIT_EXTRAS = new URL("./kit-extras.mjs", import.meta.url).href;

registerHooks({
  resolve: (specifier, context, nextResolve) => {
    if (specifier === "herdr") return { url: HERDR_FAKE, shortCircuit: true };
    if (specifier === "gpui-base" && context.parentURL !== KIT_EXTRAS) return { url: KIT_EXTRAS, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

export const fake = await import("./herdr-fake.ts");
const { CLAIMS_KEY } = await import("#editor/routing.ts");
const { UNSAVED_KEY } = await import("#kernel/unsaved.ts");
export { CLAIMS_KEY, UNSAVED_KEY };

const ENTRY = "../../../src/mods/editor/main.ts";

type Mounted = ConstructorParameters<typeof ScriptedHost>[0];

/** What the window the pane is drawn in was asked: the keys it bound and the text it copied. */
export const surface = { bound: [] as unknown[], copied: [] as string[] };

/** The pane the keyboard is in, and the tab and space it sits in. */
export const PANE = "pane-1";
export const TAB = "tab-1";
export const SPACE = "space-1";

/** An editor pane in a tab on this computer, with the keyboard in it: the state a pane mounts into. */
export function seatPane(): void {
  fake.world.panes = [{ pane: PANE, mod: "editor", tab: TAB }];
  fake.world.focused = { space: SPACE, tab: TAB, pane: PANE };
  fake.world.spaces = [{ id: SPACE, machine: null, tabs: [{ id: TAB }] }];
}

/**
 * The pane as the mod ships it, mounted on a scripted host; the first draw and the work it starts have run. The context the
 * scripted host gives lacks what only the real kit's context has (the theme's faces, the keymap, the clipboard), so the view's
 * `init` is given those beside it.
 *
 * @param {unknown} props - What Herdr gives the view.
 * @returns {Promise<ScriptedHost>} The mounted view, settled.
 */
export async function mountPane(props?: unknown): Promise<ScriptedHost> {
  fake.world.props = props;
  const { default: Pane } = (await import(ENTRY)) as { default: new () => { init(props: unknown, cx: object): void } };
  class WithContext extends Pane {
    override init(given: unknown, cx: object): void {
      super.init(
        given,
        Object.assign(cx, {
          theme: () => ({ typography: { sans: "Sans", mono: "Mono" } }),
          bind_keys: (bindings: unknown[]) => surface.bound.push(...bindings),
          write_to_clipboard: (text: string) => surface.copied.push(text),
          stop_propagation: () => undefined,
        }),
      );
    }
  }
  const host = new ScriptedHost(WithContext as unknown as Mounted, props, {}, []);
  await work(host);
  return host;
}

/** What the scripted host also holds that the loop's declared shape leaves out: the tasks it runs and the focus targets it made. */
export type Probed = ScriptedHost & {
  readonly activeTasks: number;
  readonly focusHandles: readonly { readonly focusCalls: number }[];
};

/**
 * The host with the extra readings the scripted host has.
 *
 * @param {ScriptedHost} host - The mounted view.
 * @returns {Probed} The same host, typed with those readings.
 */
export const probe = (host: ScriptedHost): Probed => host as Probed;

/** Puts the fake Herdr and what the window recorded back as they were before any test. */
export function resetAll(): void {
  fake.resetWorld();
  surface.bound.length = 0;
  surface.copied.length = 0;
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
export const eventContext = (host: ScriptedHost) => ({
  notify: () => host.invalidate(),
  stop_propagation: () => undefined,
});

/**
 * Lets the host work until nothing it started is waiting on the fake: what is invalidated is drawn, what a command answers arrives,
 * and the commands that answer starts run in turn. The pane's wait for Herdr's next command never ends, so the rounds are counted.
 *
 * @param {ScriptedHost} host - The mounted view.
 * @returns {Promise<void>} Resolves once the rounds have run.
 */
export async function work(host: ScriptedHost): Promise<void> {
  for (let round = 0; round < 8; round++) {
    host.settle();
    await host.idle();
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

/** Clicks the element with this id, as the host does, and lets the host work. */
export async function click(host: ScriptedHost, id: string): Promise<void> {
  const handler = callArgs(byId(drawn(host), id), "on_click")?.[0];
  if (typeof handler !== "function") throw new Error(`${id} has no click handler`);
  handler({}, eventContext(host));
  await work(host);
}

/** The retained state of the text field the pane draws, for a test to type into. */
export type FieldState = {
  value(): string;
  set_value(text: string): void;
  emit(event: "change" | "focus", cx: object): void;
  options: {
    language: string;
    readonly: boolean;
    value: string;
    font_family: string;
    font_size: number;
    syntax: Record<string, string>;
  };
  released: boolean;
};

/** The text field of the first editor the pane drew. */
export function fieldOf(host: ScriptedHost): FieldState | undefined {
  return findNode(drawn(host), (node) => node.tag === "Editor")?.args?.[0] as FieldState | undefined;
}

/** Types into the field as a person does: the text changes and the field reports it. */
export async function type(host: ScriptedHost, text: string): Promise<void> {
  const field = fieldOf(host);
  if (!field) throw new Error("the pane draws no text field");
  field.set_value(text);
  field.emit("change", eventContext(host));
  await work(host);
}

/** Whether the header shows the mark of unsaved changes. */
export const showsUnsaved = (host: ScriptedHost): boolean => texts(drawn(host)).includes("●");

export { elementTree };
