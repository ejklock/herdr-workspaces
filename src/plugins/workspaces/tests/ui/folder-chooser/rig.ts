// What the folder chooser's tests share: a theme, a machine whose folder listings a test answers by hand, the path field as a
// test can type into it, and the chooser mounted on a scripted host with its host commands recorded.
import { inputStateOf, mountOnScriptedHost } from "@herdr-ade/view-program/testing";

const { div } = await import("gpui-kit");
const { folderChooser } = await import("#ui/folder-chooser/index.ts");
const { makeFieldHandles } = await import("#ui/field/view/handles.ts");
const { START_FOLDER } = await import("#ui/folder-chooser/model.ts");

/** The theme colors the chooser reads, as hex, each its own so a test can tell which token was used. */
export const THEME = {
  foreground: "#eeeeee",
  muted: "#999999",
  dim: "#666666",
  hover: "#222222",
  selected: "#333333",
  border: "#202020",
  accent: "#4488ff",
  popover: "#181818",
  background: "#0a0a0a",
  input: "#444444",
  raised: "#555555",
  solid: "#6600cc",
  solid_foreground: "#fafafa",
  ansi1: "#ff3333",
};

/** The program's mount options when no command is expected to fail. */
export function noFailureExpected(command: { type: string }, error: unknown): never {
  throw new Error(`the command ${command.type} failed: ${String(error)}`);
}

/** What the listing script writes for a folder: the folder, then each child, `g` before the ones that hold `.git`. */
export function listing(folder: string, ...children: string[]): string {
  const records = children.map((name) => (name.startsWith("git:") ? `g${name.slice(4)}` : `-${name}`));
  return [folder, ...records].map((record) => `${record}\0`).join("");
}

/** What `exec` gives for a listing that succeeded. */
export const listed = (folder: string, ...children: string[]) => ({
  code: 0,
  stdout: listing(folder, ...children),
  stderr: "",
});

type Exec = { command: string; args: string[]; options: unknown };
type Waiting = { resolve: (answer: unknown) => void; reject: (error: unknown) => void };

/** A machine that answers each `exec` only when the test says so, so a test controls which answer arrives first. */
export class FakeMachine {
  readonly calls: Exec[] = [];
  private readonly waiting: Waiting[] = [];

  readonly exec = (command: string, args: string[], options: unknown): Promise<unknown> =>
    new Promise((resolve, reject) => {
      this.calls.push({ command, args, options });
      this.waiting.push({ resolve, reject });
    });

  /** The folder the nth listing was asked for (`$1` of the script). */
  askedFor(index: number): string | undefined {
    return this.calls[index]?.args[3];
  }

  /** Whether the nth listing asked for the dot folders too. */
  askedHidden(index: number): boolean {
    return this.calls[index]?.args[4] === "1";
  }

  answer(index: number, result: unknown): void {
    this.waiting[index]?.resolve(result);
  }

  fail(index: number, error: unknown): void {
    this.waiting[index]?.reject(error);
  }
}

type Events = { changed: (text: string) => void; submitted: () => void; focused: (focused: boolean) => void };

/** The path field as the program sees it: it keeps what was set, and a test types into it as a person would. */
export class FakeField {
  value = "~";
  focuses = 0;
  stops = 0;
  private events: Events | undefined;

  set = (text: string): void => {
    this.value = text;
    this.events?.changed(text);
  };

  focus = (): void => {
    this.focuses += 1;
  };

  listen = (events: Events): (() => void) => {
    this.events = events;
    return () => {
      this.events = undefined;
      this.stops += 1;
    };
  };

  element = (): unknown => div();

  /** The person types: the field holds the text and says it changed. */
  type(text: string): void {
    this.value = text;
    this.events?.changed(text);
  }

  /** The person presses Enter in the field. */
  enter(): void {
    this.events?.submitted();
  }

  /** The field gains or loses the keyboard. */
  focusMoved(focused: boolean): void {
    this.events?.focused(focused);
  }
}

/** The props Herdr gives the dialog when a new space is made on a remote machine. */
export const PROPS = {
  role: "folder-chooser",
  overlay: "ov1",
  machine: "acme-core",
  create: { machine: "acme-core", name: "App" },
};

/**
 * Mounts the chooser on a scripted host with a machine and a field of its own; the host commands (`run`, `closeOverlay`) are
 * recorded in `seen` and draw nothing.
 *
 * @param {object} [options] - What to change from the defaults.
 * @param {Record<string, string>} [options.theme] - What the theme reading gives.
 * @returns {object} The host, the machine, the field and the recorded host commands.
 */
export function mountChooser(options: { theme?: Record<string, string> } = {}) {
  const machine = new FakeMachine();
  const field = new FakeField();
  const seen: unknown[] = [];
  const { program, adapters } = folderChooser({
    theme: () => options.theme ?? THEME,
    exec: machine.exec,
    makeHandles: () => ({ frame: {} as never, field }),
  });
  const record = (command: unknown): void => {
    seen.push(command);
  };
  const host = mountOnScriptedHost(
    program,
    { adapters: { run: record, closeOverlay: record, ...adapters } as never, commandFailed: noFailureExpected },
    {},
    PROPS,
  );
  host.settle();
  return { host, machine, field, seen };
}

/**
 * Mounts the chooser with the real path field on the kit side of the field port (the loop's stand-in for the kit's text
 * state), and records every message that reaches `update`; the host commands are recorded in `seen` as in `mountChooser`.
 *
 * @returns {object} The host, the machine, the field's text state, the messages `update` was given and the host commands.
 */
export function mountChooserOnKit() {
  const machine = new FakeMachine();
  const received: { type: string }[] = [];
  const { program, adapters } = folderChooser({
    theme: () => THEME,
    exec: machine.exec,
    makeHandles: (cx) => makeFieldHandles(cx, START_FOLDER),
  });
  const seen: unknown[] = [];
  const record = (command: unknown): void => {
    seen.push(command);
  };
  const host = mountOnScriptedHost(
    {
      ...program,
      update: (model, msg) => {
        received.push(msg);
        return program.update(model, msg);
      },
    },
    { adapters: { run: record, closeOverlay: record, ...adapters } as never, commandFailed: noFailureExpected },
    {},
    PROPS,
  );
  host.settle();
  const state = inputStateOf(host.drawn!);
  if (state === undefined) throw new Error("the chooser drew no text field");
  received.length = 0;
  return { host, machine, state, received, seen };
}
