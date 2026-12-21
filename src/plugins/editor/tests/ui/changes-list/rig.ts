// What the Changes list's tests share: the mod's entry mounted on the loop's scripted host over the fake Herdr and the loop's kit
// stand-in, a fake git repository that answers the reads and applies the writes the list runs, and the reading of the drawn tree.
import { registerHooks } from "node:module";
import { ScriptedHost, elementTree, findNode, type ElementNode } from "../diff-pane/loop.ts";
import { READ_FLAGS } from "#kernel/git.ts";
import type { Seam } from "#ui/changes-list/ports.ts";

// The loop's testing entry, imported above, answers the kit's modules, base components included, with its stand-in; Herdr's module
// is the fake.
const HERDR_FAKE = new URL("./herdr-fake.ts", import.meta.url).href;

registerHooks({
  resolve: (specifier, context, nextResolve) => {
    if (specifier === "herdr") return { url: HERDR_FAKE, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

export const fake = await import("./herdr-fake.ts");

const ENTRY = "../../../src/mods/editor-changes/main.ts";

type Mounted = ConstructorParameters<typeof ScriptedHost>[0];

/** The space the tests focus. */
export const SPACE = "space-1";

/** The repository's folder, as the fake git reports it. */
export const ROOT = "/w";

/** Makes the focus a terminal in a space whose folder is `folder`, with a pane of the tab `tab-1` that has the focus. */
export function focusTerminalIn(folder: string): void {
  fake.world.spaces = [{ id: SPACE, folder, machine: null, active: true, tabs: [{ id: "tab-1" }] }];
  fake.world.focused = { space: SPACE, tab: "tab-1", pane: "pane-1", terminal: "term-1", cwd: folder };
  fake.world.panes = [{ pane: "pane-1", tab: "tab-1", cwd: folder }];
}

/** The list as the mod ships it, mounted on a scripted host; the first draw and the work it starts have run. */
export async function mountChanges(): Promise<ScriptedHost> {
  const { default: Changes } = (await import(ENTRY)) as { default: Mounted };
  const host = new ScriptedHost(Changes, undefined, {}, []);
  await work(host);
  return host;
}

// The entry's sources import the kit, whose types the tests' typecheck does not follow, so each specifier of the entry's modules is a
// variable and the few shapes used are declared.
const load = async <Module>(specifier: string): Promise<Module> => (await import(specifier)) as Module;

type Panel = { start: (cx: unknown) => unknown; press: (press: { key: string; keystroke: string }) => boolean };

/**
 * The list mounted with the seam it lends its column wrapped by `wrap`, so a test can stand in for what takes the list's busy mark
 * between the column's decision and its command. The column is made as the mod's entry makes it.
 */
export async function mountChangesOver(wrap: (seam: Seam) => Seam): Promise<ScriptedHost> {
  const { routerOf, SMART_COMMIT_KEY } = await load<{
    routerOf: (makePanel: (seam: Seam) => Panel) => Mounted;
    SMART_COMMIT_KEY: string;
  }>("#list/main.ts");
  const { changesPanel, commandFailed } = await load<{
    changesPanel: (world: object) => { program: object; adapters: object; press: Panel["press"] };
    commandFailed: unknown;
  }>("#ui/changes-list/index.ts");
  const { makeChangesHandles } = await load<{ makeChangesHandles: () => unknown }>("#ui/changes-list/view/handles.ts");
  const { startProgram } = await load<{
    startProgram: (program: object, options: object, props: undefined, cx: unknown) => unknown;
  }>("@herdr-ade/view-program");
  const { hostExec, runHost } = await load<{ hostExec: unknown; runHost: (command: object) => unknown }>(
    "#adapters/host.ts",
  );
  const { themeHexColors } = await load<{ themeHexColors: (theme: unknown) => unknown }>("@herdr-ade/look");
  const Changes = routerOf((seam) => {
    const {
      program,
      adapters,
      press: pressKey,
    } = changesPanel({
      seam: wrap(seam),
      exec: hostExec,
      readColors: () => themeHexColors(runHost({ verb: "theme" })),
      readAlways: () => runHost({ verb: "shared", key: SMART_COMMIT_KEY }) === true,
      rememberAlways: () => {
        runHost({ verb: "setShared", key: SMART_COMMIT_KEY, value: true });
      },
      readShared: (key: string) => runHost({ verb: "shared", key }),
      setShared: (key: string, value: unknown) => {
        runHost({ verb: "setShared", key, value });
      },
      readFocus: () => runHost({ verb: "focused" }),
      readSpaces: () => runHost({ verb: "spaces" }),
      readPanes: () => runHost({ verb: "panes" }),
      run: (name: string, args: unknown) => {
        runHost({ verb: "run", name, args });
      },
      openOverlay: (spec: unknown) => {
        runHost({ verb: "openOverlay", spec });
      },
      makeHandles: () => makeChangesHandles(),
    });
    return {
      start: (cx) => startProgram(program, { adapters, commandFailed, warn: () => {} }, undefined, cx),
      press: pressKey,
    };
  });
  const host = new ScriptedHost(Changes, undefined, {}, []);
  await work(host);
  return host;
}

/** One changed path as git's porcelain status lists it: its two-letter state and the line counts its diff reports. */
export type Entry = { xy: string; path: string; add?: number; del?: number };

type Reply = { code: number; stdout: string; stderr: string };

const done = (stdout = ""): Reply => ({ code: 0, stdout, stderr: "" });

/** The state a path has after `git add`: staged as it was changed, nothing left in the working tree. */
function staged(xy: string): string {
  return `${xy === "??" ? "A" : xy[1]} `;
}

/** The state a path has after `git reset`: an added path is untracked again, any other keeps its working-tree change. */
function unstaged(xy: string): string {
  if (xy === "A ") return "??";
  return ` ${xy[1] === " " ? xy[0] : xy[1]}`;
}

/**
 * A git repository at `ROOT` that answers the commands the Changes list runs and applies the ones that write: a stage moves a path
 * to the index, an unstage moves it back, a commit empties the index. It records every command that writes and every read of the
 * repository, and can hold a read or a commit until the test lets it go, or refuse a commit.
 */
export class FakeRepo {
  entries: Entry[] = [];
  /** The messages the repository committed, in order. */
  commits: string[] = [];
  /** The git commands that wrote, as their arguments (after `git`), in order. */
  writes: string[][] = [];
  /** How many times the list read the repository: one for each `rev-parse --show-toplevel`. */
  reads = 0;
  /** What a commit is refused with, or none. */
  refuseCommit: string | undefined;
  /** Whether the folder is a repository. */
  isRepository = true;
  private readGate: Promise<void> | undefined;
  private commitGate: Promise<void> | undefined;
  private writeGate: Promise<void> | undefined;

  /** Makes this repository the one the fake machine answers for. */
  install(): void {
    fake.world.exec = (call) => this.answer(call);
  }

  /**
   * Holds the next read of the repository until the returned function is called.
   *
   * @returns {() => void} Lets the held read go on.
   */
  holdReads(): () => void {
    return this.hold(
      () => this.readGate,
      (gate) => {
        this.readGate = gate;
      },
    );
  }

  /**
   * Holds the next commit until the returned function is called.
   *
   * @returns {() => void} Lets the held commit go on.
   */
  holdCommit(): () => void {
    return this.hold(
      () => this.commitGate,
      (gate) => {
        this.commitGate = gate;
      },
    );
  }

  /**
   * Holds every git command that writes, other than a commit, until the returned function is called: the command is recorded
   * when it starts and ends only when it is let go.
   *
   * @returns {() => void} Lets the held commands go on.
   */
  holdWrites(): () => void {
    return this.hold(
      () => this.writeGate,
      (gate) => {
        this.writeGate = gate;
      },
    );
  }

  /** Holds with a new gate; letting it go clears the held gate only while it is still this one, so a later hold stays held. */
  private hold(get: () => Promise<void> | undefined, set: (gate: Promise<void> | undefined) => void): () => void {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    set(gate);
    return () => {
      release();
      if (get() === gate) set(undefined);
    };
  }

  private async answer(call: { command: string; args: string[] }): Promise<Reply> {
    if (call.command === "git") return this.read(call.args.slice(READ_FLAGS.length));
    if (call.command === "env" && call.args[1] === "grep") return done(this.untrackedCounts(call.args));
    if (call.command === "env") return this.write(call.args.slice(3));
    return { code: 1, stdout: "", stderr: "" };
  }

  private async read(args: string[]): Promise<Reply> {
    const [first, second] = args;
    if (first === "rev-parse" && second === "--show-toplevel") {
      this.reads += 1;
      await this.readGate;
      return this.isRepository ? done(`${ROOT}\n`) : { code: 128, stdout: "", stderr: "not a git repository" };
    }
    if (first === "rev-parse" && second === "--verify") return done("abc1234\n");
    if (first === "rev-parse") return done("abc1234\n");
    if (first === "status") return done(this.listing());
    if (first === "diff") return done(this.counts(args.includes("--cached")));
    return done();
  }

  /** The porcelain status listing, NUL separated and in path order as git prints it. */
  private listing(): string {
    const byPath = (a: Entry, b: Entry) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
    return [...this.entries]
      .sort(byPath)
      .map((e) => `${e.xy} ${e.path}\0`)
      .join("");
  }

  /** The `--numstat -z` output of the staged side, or of the working-tree side. */
  private counts(cached: boolean): string {
    return this.entries
      .filter((e) => (cached ? e.xy[0] !== " " && e.xy[0] !== "?" : e.xy[1] !== " " && e.xy !== "??"))
      .map((e) => `${e.add ?? 0}\t${e.del ?? 0}\t${e.path}\0`)
      .join("");
  }

  /** What `grep -c` prints for the untracked paths it is given: one `<path>:<lines>` record each. */
  private untrackedCounts(args: string[]): string {
    const paths = args.slice(args.indexOf("--") + 1);
    return paths.map((path) => `${path}:${this.entries.find((e) => e.path === path)?.add ?? 0}\n`).join("");
  }

  private async write(args: string[]): Promise<Reply> {
    const steps = args[0] === "--literal-pathspecs" ? args.slice(1) : args;
    this.writes.push(args);
    if (steps[0] !== "commit") await this.writeGate;
    if (steps[0] === "add") this.stage(steps.slice(steps.indexOf("--") + 1));
    else if (steps[0] === "reset") this.unstage(steps.slice(steps.indexOf("--") + 1));
    else if (steps[0] === "commit") return this.commit(steps[2] ?? "");
    return done();
  }

  private stage(paths: string[]): void {
    const everything = paths.length === 1 && paths[0] === ".";
    for (const e of this.entries) if ((everything || paths.includes(e.path)) && e.xy[1] !== " ") e.xy = staged(e.xy);
  }

  private unstage(paths: string[]): void {
    for (const e of this.entries)
      if (paths.includes(e.path) && e.xy[0] !== " " && e.xy[0] !== "?") e.xy = unstaged(e.xy);
  }

  private async commit(message: string): Promise<Reply> {
    await this.commitGate;
    if (this.refuseCommit !== undefined) return { code: 1, stdout: "", stderr: this.refuseCommit };
    this.commits.push(message);
    this.entries = this.entries.flatMap((e) => {
      if (e.xy[0] === " " || e.xy[0] === "?") return [e];
      return e.xy[1] === " " ? [] : [{ ...e, xy: ` ${e.xy[1]}` }];
    });
    return done();
  }
}

/** The tree the host drew last. */
export function drawn(host: ScriptedHost): ElementNode {
  if (host.drawn === null || typeof host.drawn === "string") throw new Error("the list drew no element");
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

/** The context the host gives an event handler: a notify draws the view again, and a task starts at once and runs on. */
function eventContext(host: ScriptedHost): Record<string, unknown> {
  const cx: Record<string, unknown> = {
    notify: () => host.invalidate(),
    stop_propagation: () => {},
    spawn: (body: (cx: unknown) => unknown) => {
      void body(cx);
    },
  };
  return cx;
}

/**
 * Lets the host draw what an event changed and the answers of what it started arrive. A read of the repository is a chain of git
 * commands, each answered a few promise turns after the last, so the host is given a whole macrotask in which every answer that
 * is not held arrives, and then draws again.
 */
export async function work(host: ScriptedHost): Promise<void> {
  host.settle();
  await host.idle();
  await new Promise<void>((resume) => setImmediate(resume));
  host.settle();
  await host.idle();
}

/** The list the files column draws. */
function filesList(host: ScriptedHost): ElementNode {
  const list = findNode(drawn(host), (node) => node.tag === "list" && node.args?.[0] === "changes-list");
  if (list === undefined) throw new Error("the list draws no files column");
  return list;
}

/** One row of the files column: the key the list knows it by and the text pieces it draws, in order. */
export type DrawnRow = { key: string; text: string[]; node: ElementNode };

/** Every row of the files column, built, in order. */
export function fileRows(host: ScriptedHost): DrawnRow[] {
  const list = filesList(host);
  const count = list.args?.[1] as number;
  const keyOf = list.args?.[2] as (index: number) => string;
  const build = list.args?.[3] as (index: number) => unknown;
  return Array.from({ length: count }, (_, i) => {
    const node = elementTree(build(i)) as ElementNode;
    return { key: keyOf(i), text: texts(node).filter((piece) => piece !== ""), node };
  });
}

/** The keys of the rows drawn with the selected look, in order. */
export function selectedKeys(host: ScriptedHost): string[] {
  const selected = fake.world.theme["selected"];
  return fileRows(host)
    .filter((row) => row.node.calls.some((call) => call.name === "bg" && call.args[0] === selected))
    .map((row) => row.key);
}

/** Clicks the row of the files column with this key, as the host does, and lets the host work. */
export async function clickRow(host: ScriptedHost, key: string): Promise<void> {
  const handler = callArgs(filesList(host), "on_item_click")?.[0];
  if (typeof handler !== "function") throw new Error("the files column has no item click handler");
  handler(key, eventContext(host));
  await work(host);
}

/** Right-clicks the row of the files column with this key, as the host does, and lets the host work. */
export async function rightClickRow(host: ScriptedHost, key: string): Promise<void> {
  const handler = callArgs(filesList(host), "on_item_secondary_click")?.[0];
  if (typeof handler !== "function") throw new Error("the files column has no right-click handler");
  handler(key, {}, eventContext(host));
  await work(host);
}

/** Presses a key in the list, as the host does: `keystroke` is what the chord reads as, such as `down`, `space` or `escape`. */
export async function press(host: ScriptedHost, keystroke: string): Promise<void> {
  const handler = callArgs(byId(drawn(host), "changes"), "on_key_down")?.[0];
  if (typeof handler !== "function") throw new Error("the list has no key handler");
  handler({ key: keystroke, keystroke }, eventContext(host));
  await work(host);
}

/** Clicks the element with this id, as the host does, and lets the host work. */
export async function click(host: ScriptedHost, id: string): Promise<void> {
  const handler = callArgs(byId(drawn(host), id), "on_click")?.[0];
  if (typeof handler !== "function") throw new Error(`${id} has no click handler`);
  handler({}, eventContext(host));
  await work(host);
}

type Field = {
  value(): string;
  set_value(text: string): void;
  emit(event: "change" | "submit" | "focus" | "blur", cx: unknown): void;
};

/** The commit message field the list draws, the first text field in its tree. */
export function commitField(host: ScriptedHost): Field {
  const frame = findNode(drawn(host), (node) => node.tag === "Input");
  if (frame === undefined) throw new Error("the list draws no text field");
  return frame.args?.[0] as Field;
}

/** Types `text` into the commit box the way a person does: the field changes and reports it. */
export async function type(host: ScriptedHost, text: string): Promise<void> {
  const field = commitField(host);
  field.set_value(text);
  field.emit("change", eventContext(host));
  await work(host);
}

/** Presses Enter in the commit box: the field reports a submit. */
export async function submit(host: ScriptedHost): Promise<void> {
  commitField(host).emit("submit", eventContext(host));
  await work(host);
}

/** Gives the commit box the keyboard, or takes it away, as the host reports. */
export async function focusField(host: ScriptedHost, has: boolean): Promise<void> {
  commitField(host).emit(has ? "focus" : "blur", eventContext(host));
  await work(host);
}

/** Whether the Commit button is drawn as one that can be pressed. */
export function commitEnabled(host: ScriptedHost): boolean {
  const background = callArgs(byId(drawn(host), "commit"), "bg")?.[0];
  return background === fake.world.theme["solid"];
}

/** The text of the Commit button. */
export function commitLabel(host: ScriptedHost): string {
  return texts(byId(drawn(host), "commit") ?? "").join("");
}

/** Every text the list draws, in order. */
export function allTexts(host: ScriptedHost): string[] {
  return texts(drawn(host));
}

/** The diff pane's targets as the list last wrote them, by space, or none before any write. */
export function writtenTargets(key: string): Record<string, unknown>[] {
  return fake.setShares.filter((share) => share.key === key).map((share) => share.value as Record<string, unknown>);
}
