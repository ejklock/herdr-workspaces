// What the file tree's tests share: the tree's entry mounted on the loop's scripted host over the fake Herdr and the loop's kit
// stand-in, the folders and git answers a test scripts, and the reading of the drawn tree.
import { registerHooks } from "node:module";
import { ScriptedHost, findNode, type ElementNode } from "../diff-pane/loop.ts";

// The loop's testing entry, imported above, answers the kit's modules with its stand-in; Herdr's module is the fake.
const HERDR_FAKE = new URL("./herdr-fake.ts", import.meta.url).href;

registerHooks({
  resolve: (specifier, context, nextResolve) =>
    specifier === "herdr" ? { url: HERDR_FAKE, shortCircuit: true } : nextResolve(specifier, context),
});

export const fake = await import("./herdr-fake.ts");

const ENTRY = "../../../src/mods/editor-files/main.ts";

type Mounted = ConstructorParameters<typeof ScriptedHost>[0];

/** The tree as the mod ships it, mounted on a scripted host; the first draw and the work it starts have run. */
export async function mountTree(): Promise<ScriptedHost> {
  const { default: Tree } = (await import(ENTRY)) as { default: Mounted };
  const host = new ScriptedHost(Tree, undefined, {}, []);
  host.settle();
  await host.idle();
  return host;
}

/** The pane that has the focus in a terminal of the tab `tab-1`, in the space whose folder is `folder`. */
export function focusTerminalIn(folder: string): void {
  fake.world.spaces = [{ id: "space-1", active: true, folder, machine: null, tabs: [{ id: "tab-1" }] }];
  fake.world.focused = { space: "space-1", tab: "tab-1", pane: "pane-1", terminal: "term-1", cwd: null };
  fake.world.panes = [{ pane: "pane-1", tab: "tab-1", cwd: null }];
}

/** The pane that has the focus is a mod's, in the space `space`, whose own folder is `folder`; the space has the tab `tab-<space>`. */
export function focusModIn(space: string, folder: string, mod: string): void {
  const tab = `tab-${space}`;
  fake.world.spaces = [{ id: space, active: true, folder, machine: null, tabs: [{ id: tab }] }];
  fake.world.focused = { space, tab, pane: `pane-${space}`, terminal: null, cwd: null };
  fake.world.panes = [{ pane: `pane-${space}`, mod, tab, cwd: null }];
}

/** One entry of a folder as the shell listing prints it: a kind letter and the name, each ended by NUL. */
export const listed = (kind: "d" | "f", name: string): string => `${kind}\0${name}\0`;

/** What the fake machine holds: each folder's listing, by absolute path, as the shell script prints it; a git repository's marks. */
export const machine = {
  folders: new Map<string, string>(),
  /** The `git status --porcelain=v1 -z` output of the repository at `/w`, or none when `/w` is no repository. */
  status: undefined as string | undefined,
  /** The repository's git folder, as git prints its paths from `/w`. */
  gitFolder: ".git",
};

/** Forgets what the fake machine held. */
export function emptyMachine(): void {
  machine.folders = new Map();
  machine.status = undefined;
  machine.gitFolder = ".git";
}

/** What the listing script prints for the folders it is given: each one's entries, then whether it could be listed. */
function listings(paths: readonly string[]): string {
  return paths
    .map((path) => {
      const entries = machine.folders.get(path);
      return entries === undefined ? "=\0gone\0" : `${entries}=\0ok\0`;
    })
    .join("");
}

/** The folders a call of the listing script names: what follows the script and its own name. */
export const foldersOf = (call: { command: string; args: string[] }): string[] =>
  call.command === "sh" ? call.args.slice(3) : [];

/** Makes `exec` answer as the machine does: the listing script for the folders it names, and git by `machine.status`. */
export function answerMachine(): void {
  fake.world.exec = (call) => {
    if (call.command === "sh") return { code: 0, stdout: listings(foldersOf(call)), stderr: "" };
    if (call.args.includes("rev-parse")) {
      return machine.status === undefined
        ? { code: 128, stdout: "", stderr: "not a repository" }
        : { code: 0, stdout: `/w\n${machine.gitFolder}/HEAD\n`, stderr: "" };
    }
    return { code: 0, stdout: machine.status ?? "", stderr: "" };
  };
}

/** The tree the host drew last. */
export function drawn(host: ScriptedHost): ElementNode {
  if (host.drawn === null || typeof host.drawn === "string") throw new Error("the tree drew no element");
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

/** Every element under `tree` with `tag`, in drawing order. */
export function allOf(tree: ElementNode, tag: string): ElementNode[] {
  return [
    ...(tree.tag === tag ? [tree] : []),
    ...tree.children.flatMap((c) => (typeof c === "string" ? [] : allOf(c, tag))),
  ];
}

/** Every piece of text under an element, in drawing order. */
export function texts(node: ElementNode | string): string[] {
  if (typeof node === "string") return [node];
  return node.children.flatMap((child) => texts(child));
}

/** The ids of the rows the tree draws, in order. */
export function rowIds(host: ScriptedHost): string[] {
  const tree = byId(drawn(host), "files-tree");
  if (tree === undefined) throw new Error("the tree draws no list");
  return tree.children.flatMap((child) => {
    if (typeof child === "string") return [];
    const id = callArgs(child, "id")?.[0];
    return typeof id === "string" && id.startsWith("file-") ? [id] : [];
  });
}

/** The icon files a row draws: the chevron of a folder and the icon of its kind. */
export function iconsOf(host: ScriptedHost, path: string): { chevron: unknown; icon: unknown } {
  const row = byId(drawn(host), `file-${path}`);
  if (row === undefined) throw new Error(`no row for ${path}`);
  const chevron = allOf(row, "svg")[0]?.args?.[0];
  const icon = allOf(row, "image")[0]?.args?.[0];
  return { chevron, icon };
}

/** The context the host gives an event handler, as far as the tree uses it: a notify draws the view again. */
const eventContext = (host: ScriptedHost) => ({ notify: () => host.invalidate() });

/** Clicks the row for `path`, as the host does, and lets the host work. */
export async function clickRow(host: ScriptedHost, path: string): Promise<void> {
  const handler = callArgs(byId(drawn(host), `file-${path}`), "on_click")?.[0];
  if (typeof handler !== "function") throw new Error(`${path} has no click handler`);
  handler({}, eventContext(host));
  host.settle();
  await host.idle();
}
