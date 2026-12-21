// Test design: the editor pane as the mod ships it, mounted on the loop's scripted host over a fake Herdr, driven the way a person
// and Herdr drive it: typing into the text field, the commands Herdr sends to the pane the keyboard is in, clicks on the header's
// buttons and on a diagram's controls.
//
// | Case                  | Level                  | Scenario                                                  | Asserts                                                          |
// | opening a file        | mounted, scripted host | a text file, a missing one, no path                        | the field holds the text with the file's language; the reason for a file that is not there |
// | saving                | mounted                | typing, then Herdr's `save` with the keyboard here and away | one write of the typed text over the old; none for another pane; the mark and the unsaved entry follow |
// | a failed write        | mounted                | the disk refuses                                          | the error shows, the mark stays, the unsaved entry stays           |
// | a changed file        | mounted                | the file changes on disk, a save, Overwrite, Reload        | the banner asks first; Overwrite writes over the disk's text; Reload opens the disk's text |
// | closing               | mounted                | typing, then the view closes                              | the unsaved entry is released and the wait for commands ends        |
// | the claim             | mounted                | one editor pane                                           | the pane is claimed with a token of this copy                       |
// | Fresh                 | mounted                | the button, a local pane, a remote one                    | the text is saved, Fresh opens beside, the pane closes; no button for a remote pane |
// | an image              | mounted                | a png                                                     | the image is copied under the app home and drawn from there         |
// | Markdown              | mounted                | a file with a diagram, the renderer slow                  | the text is drawn; the diagram says it is rendering, then is drawn as a picture in a viewer |
// | the pointer           | mounted                | a move over the text and over a diagram with no drag      | nothing is drawn again                                              |
// | the diagram window    | mounted                | the window's props, a key, escape                         | the one diagram is drawn; copy copies the source; escape closes the window |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ScriptedHost } from "../diff-pane/loop.ts";
import {
  CLAIMS_KEY,
  PANE,
  SPACE,
  TAB,
  UNSAVED_KEY,
  allOf,
  byId,
  callArgs,
  click,
  drawn,
  eventContext,
  fake,
  fieldOf,
  mountPane,
  probe,
  resetAll,
  seatPane,
  showsUnsaved,
  surface,
  texts,
  type as typeInto,
  work,
} from "./rig.ts";

const FILE = "/w/a.ts";

/** A promise a test settles by hand: what holds a command of the fake back until the test lets it answer. */
function latch<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  resetAll();
  seatPane();
});

/** Mounts the pane on a file that holds `text`, and lets it load. */
async function open(text = "one\n", path = FILE): Promise<ScriptedHost> {
  fake.world.files.set(path, text);
  return mountPane({ path, on: null });
}

/** Sends a command as Herdr does and lets the pane work. */
async function send(host: ScriptedHost, command: string): Promise<void> {
  fake.sendCommand(command);
  await work(host);
}

describe("opening a file", () => {
  it("draws the file's text in the field, with its language and the code font Herdr's settings give", async () => {
    fake.world.settings = { font_family: "Fira Code", font_size: 14 };
    const host = await open("const x = 1;\n", "/w/a.ts");
    const field = fieldOf(host);
    assert.equal(field?.value(), "const x = 1;\n");
    assert.equal(field?.options.language, "js");
    assert.equal(field?.options.readonly, false);
    assert.equal(field?.options.font_family, "Fira Code");
    assert.equal(field?.options.font_size, 14);
    assert.equal(field?.options.syntax["keyword"], "#cc00cc");
    assert.ok(texts(drawn(host)).includes("a.ts"));
    assert.ok(texts(drawn(host)).includes(FILE));
    assert.equal(showsUnsaved(host), false);
  });

  it("says why a file that is not there is not drawn", async () => {
    const host = await mountPane({ path: "/w/gone.ts", on: null });
    assert.equal(fieldOf(host), undefined);
    assert.ok(texts(drawn(host)).includes("File not found"));
  });

  it("says there is no file to open for a pane with no path", async () => {
    const host = await mountPane({});
    assert.ok(texts(drawn(host)).includes("No file to open"));
    assert.equal(fake.execCalls.length, 0);
  });

  it("draws nothing of the file while it is being read", async () => {
    const gate = latch<string | null>();
    fake.world.exec = async (call) => {
      if (call.command === "realpath") {
        await gate.promise;
        return { code: 0, stdout: `${call.args[0]}\n`, stderr: "" };
      }
      return { code: 0, stdout: "20\n", stderr: "" };
    };
    fake.world.files.set(FILE, "one\n");
    const host = await mountPane({ path: FILE, on: null });
    assert.ok(texts(drawn(host)).includes("Loading file…"));
    assert.equal(fieldOf(host), undefined);
    gate.resolve(null);
    await work(host);
    assert.equal(fieldOf(host)?.value(), "one\n");
  });

  it("binds the save key once and claims its pane with a token of its own", async () => {
    await open();
    assert.deepEqual(surface.bound, [{ keystroke: "cmd-s", action: "editor-save", context: "EditorPane" }]);
    const claims = fake.world.shared[CLAIMS_KEY] as Record<string, { token: string; path: string }>;
    assert.equal(claims[PANE]?.path, FILE);
    assert.ok((claims[PANE]?.token.length ?? 0) > 0);
  });
});

describe("saving", () => {
  it("writes the typed text once over the old when Herdr sends save to the pane the keyboard is in, and clears the mark and the entry", async () => {
    const host = await open();
    await typeInto(host, "two\n");
    assert.equal(showsUnsaved(host), true);
    assert.deepEqual(fake.world.shared[UNSAVED_KEY], { [PANE]: { path: FILE, on: null } });

    await send(host, "save");
    assert.deepEqual(fake.writes, [{ path: FILE, text: "two\n", expected: "one\n" }]);
    assert.equal(showsUnsaved(host), false);
    assert.deepEqual(fake.world.shared[UNSAVED_KEY], {});
  });

  it("writes nothing when the keyboard is in another pane", async () => {
    const host = await open();
    await typeInto(host, "two\n");
    fake.world.focused = { space: SPACE, tab: TAB, pane: "pane-9" };
    await send(host, "save");
    assert.deepEqual(fake.writes, []);
    assert.equal(showsUnsaved(host), true);
  });

  it("writes nothing for a text that is the file's, and says nothing is wrong", async () => {
    const host = await open();
    await send(host, "save");
    assert.deepEqual(fake.writes, []);
    assert.equal(showsUnsaved(host), false);
  });

  it("saves from the save key too, after it takes the pane the keyboard is in", async () => {
    const host = await open();
    await typeInto(host, "two\n");
    const handler = callArgs(byId(drawn(host), "editor"), "on_action");
    assert.equal(handler?.[0], "editor-save");
    const action = handler?.[1] as (event: object, cx: object) => void;
    action({}, eventContext(host));
    await work(host);
    assert.deepEqual(fake.writes, [{ path: FILE, text: "two\n", expected: "one\n" }]);
  });

  it("shows the error of a write the disk refuses, and keeps the mark and the unsaved entry", async () => {
    const host = await open();
    await typeInto(host, "two\n");
    fake.world.writeFails = new Error("disk full");
    await send(host, "save");
    assert.ok(texts(drawn(host)).includes("Could not save: disk full"));
    assert.equal(showsUnsaved(host), true);
    assert.deepEqual(fake.world.shared[UNSAVED_KEY], { [PANE]: { path: FILE, on: null } });
  });
});

describe("a file that changed on disk", () => {
  /** A pane with typed text whose file then changes on disk, and a save the pane asks. */
  async function changedOnDisk(): Promise<ScriptedHost> {
    const host = await open();
    await typeInto(host, "two\n");
    fake.world.files.set(FILE, "elsewhere\n");
    await send(host, "save");
    return host;
  }

  it("asks before it writes over the file, and writes nothing yet", async () => {
    const host = await changedOnDisk();
    assert.ok(texts(drawn(host)).includes("This file changed on disk since you opened it."));
    assert.deepEqual(fake.writes, []);
    assert.equal(showsUnsaved(host), true);
    await send(host, "save");
    assert.deepEqual(fake.writes, []);
  });

  it("writes over the disk's text when Overwrite is clicked", async () => {
    const host = await changedOnDisk();
    await click(host, "editor-overwrite");
    assert.deepEqual(fake.writes, [{ path: FILE, text: "two\n", expected: "elsewhere\n" }]);
    assert.equal(byId(drawn(host), "editor-overwrite"), undefined);
    assert.equal(showsUnsaved(host), false);
  });

  it("opens the disk's text again when Reload is clicked", async () => {
    const host = await changedOnDisk();
    const before = fieldOf(host);
    await click(host, "editor-reload");
    assert.equal(before?.released, true);
    assert.equal(fieldOf(host)?.value(), "elsewhere\n");
    assert.equal(showsUnsaved(host), false);
    assert.deepEqual(fake.world.shared[UNSAVED_KEY], {});
  });

  it("opens the disk's text again when Herdr sends reload", async () => {
    const host = await open();
    fake.world.files.set(FILE, "newer\n");
    await send(host, "reload");
    assert.equal(fieldOf(host)?.value(), "newer\n");
  });
});

describe("closing", () => {
  it("releases the unsaved entry, ends the wait for Herdr's commands, and acts on none sent after", async () => {
    const host = await open();
    await typeInto(host, "two\n");
    assert.deepEqual(fake.world.shared[UNSAVED_KEY], { [PANE]: { path: FILE, on: null } });
    assert.equal(fake.listeners(), 1);
    assert.ok(probe(host).activeTasks > 0);

    host.close();
    host.settle();
    assert.deepEqual(fake.world.shared[UNSAVED_KEY], {});
    assert.equal(probe(host).activeTasks, 0);

    fake.sendCommand("save");
    await work(host);
    assert.deepEqual(fake.writes, []);
  });

  it("leaves another pane's unsaved entry alone", async () => {
    fake.world.shared[UNSAVED_KEY] = { "pane-2": { path: "/w/b.ts", on: null } };
    fake.world.panes = [...fake.world.panes, { pane: "pane-2", mod: "editor", tab: TAB }];
    const host = await open();
    await typeInto(host, "two\n");
    host.close();
    host.settle();
    assert.deepEqual(fake.world.shared[UNSAVED_KEY], { "pane-2": { path: "/w/b.ts", on: null } });
  });
});

describe("Open in Fresh", () => {
  it("saves the text, opens Fresh to the right in the file's folder, and closes the pane", async () => {
    const host = await open();
    await typeInto(host, "two\n");
    await click(host, "editor-fresh");
    assert.deepEqual(fake.writes, [{ path: FILE, text: "two\n", expected: "one\n" }]);
    assert.deepEqual(fake.runs, [
      { name: "pane.focus", args: { pane: PANE } },
      { name: "terminal.open", args: { argv: ["fresh", FILE], folder: "/w", place: "right" } },
      { name: "pane.close", args: { pane: PANE } },
    ]);
  });

  it("opens nothing when the save was refused, and says why Fresh did not open when it could not", async () => {
    const host = await open();
    await typeInto(host, "two\n");
    fake.world.writeFails = new Error("disk full");
    await click(host, "editor-fresh");
    assert.equal(fake.runs.length, 0);

    fake.world.writeFails = undefined;
    fake.world.failRun = { name: "terminal.open", error: new Error("no terminal") };
    await click(host, "editor-fresh");
    assert.ok(texts(drawn(host)).includes("Could not open Fresh: no terminal"));
    assert.deepEqual(
      fake.runs.map((run) => run.name),
      ["pane.focus"],
    );
  });

  it("opens Fresh again after a hand-off whose pane could not be closed", async () => {
    const host = await open();
    await typeInto(host, "two\n");
    fake.world.failRun = { name: "pane.close", error: new Error("pane is gone") };
    await click(host, "editor-fresh");
    assert.deepEqual(
      fake.runs.map((run) => run.name),
      ["pane.focus", "terminal.open"],
    );
    assert.equal(
      texts(drawn(host)).some((line) => line.startsWith("Could not")),
      false,
    );

    fake.world.failRun = undefined;
    await click(host, "editor-fresh");
    assert.deepEqual(
      fake.runs.map((run) => run.name),
      ["pane.focus", "terminal.open", "pane.focus", "terminal.open", "pane.close"],
    );
  });

  it("offers no button in a pane on another machine, and does nothing for the command", async () => {
    fake.world.spaces = [{ id: SPACE, machine: "far-box", tabs: [{ id: TAB }] }];
    const host = await open();
    assert.equal(byId(drawn(host), "editor-fresh"), undefined);
    await send(host, "fresh");
    assert.equal(fake.runs.length, 0);
  });

  it("opens Fresh for the command Herdr sends", async () => {
    const host = await open();
    await send(host, "fresh");
    assert.deepEqual(
      fake.runs.map((run) => run.name),
      ["pane.focus", "terminal.open", "pane.close"],
    );
  });
});

describe("an image", () => {
  it("copies the image under the app home and draws it from there", async () => {
    const host = await mountPane({ path: "/w/pic.png", on: null });
    const picture = findNode(drawn(host), (node) => node.tag === "image");
    const name = picture?.args?.[0] as string;
    assert.match(name, /^editor-preview\/[0-9a-f]{16}\.png$/);
    const [mkdir, copy, move] = fake.execCalls.filter((call) => ["mkdir", "cp", "mv"].includes(call.command));
    assert.deepEqual(mkdir?.args, ["-p", "--", "/app/editor-preview"]);
    assert.equal(copy?.args[1], "/w/pic.png");
    assert.equal(move?.args.at(-1), `/app/${name}`);
    assert.equal(fieldOf(host), undefined);
  });

  it("says why an image could not be copied", async () => {
    fake.world.exec = (call) => ({ code: call.command === "cp" ? 1 : 0, stdout: "", stderr: "no space left" });
    const host = await mountPane({ path: "/w/pic.png", on: null });
    assert.ok(texts(drawn(host)).includes("Could not copy the image: no space left"));
  });
});

const ONE = "graph TD\n  A-->B\n";
const MARKDOWN = `# Title\n\nSome text.\n\n\`\`\`mermaid\n${ONE}\`\`\`\n`;
const PICTURE = '<svg viewBox="0 0 400 200"></svg>';

/** The exec of a machine that has `mmdc`: it draws when the gate opens, and the picture is then in the app home. */
function drawsWith(gate: Promise<unknown>): void {
  fake.world.exec = async (call) => {
    if (call.command === "realpath") return { code: 0, stdout: `${call.args[0]}\n`, stderr: "" };
    if (call.command === "sh" && call.args[1]?.startsWith("wc -c")) return { code: 0, stdout: "20\n", stderr: "" };
    if (call.command === "test") return { code: 1, stdout: "", stderr: "" };
    if (call.command === "mmdc") {
      await gate;
      return { code: 0, stdout: "", stderr: "" };
    }
    if (call.command === "mv" && call.args.at(-1)?.endsWith(".svg"))
      fake.world.files.set(call.args.at(-1) ?? "", PICTURE);
    return { code: 0, stdout: "", stderr: "" };
  };
}

describe("Markdown", () => {
  it("draws the text as Markdown and the diagram as waiting, then as a picture in a viewer once the renderer answers", async () => {
    const gate = latch<void>();
    drawsWith(gate.promise);
    const host = await open(MARKDOWN, "/w/a.md");
    assert.equal(fieldOf(host), undefined);
    const text = allOf(drawn(host), "TextView");
    assert.equal(text[0]?.args?.[1], "# Title\n\nSome text.\n\n");
    assert.ok(texts(drawn(host)).includes("Rendering diagram…"));

    gate.resolve();
    await work(host);
    const picture = findNode(drawn(host), (node) => node.tag === "image");
    assert.match(picture?.args?.[0] as string, /^editor-preview\/mermaid-[0-9a-f]{64}\.svg$/);
    assert.deepEqual(callArgs(picture, "w"), [400]);
    assert.deepEqual(callArgs(picture, "h"), [200]);
    assert.ok(texts(drawn(host)).includes("Copy"));
    assert.equal(texts(drawn(host)).includes("Rendering diagram…"), false);
  });

  it("makes the drawn diagram a tab stop, so the keyboard can reach it", async () => {
    const gate = latch<void>();
    drawsWith(gate.promise);
    gate.resolve();
    const host = await open(MARKDOWN, "/w/a.md");
    const block = findNode(drawn(host), (node) => node.calls.some((call) => call.name === "track_focus"));
    assert.deepEqual(callArgs(block, "tab_index"), [0]);
    assert.equal(probe(host).focusHandles.length, 1);
  });

  it("says the renderer is missing, with the diagram's source, when mmdc does not run", async () => {
    fake.world.exec = async (call) => {
      if (call.command === "realpath") return { code: 0, stdout: `${call.args[0]}\n`, stderr: "" };
      if (call.command === "sh") return { code: 0, stdout: "20\n", stderr: "" };
      if (call.command === "test") return { code: 1, stdout: "", stderr: "" };
      if (call.command === "mmdc") throw new Error("spawn mmdc ENOENT");
      return { code: 0, stdout: "", stderr: "" };
    };
    const host = await open(MARKDOWN, "/w/a.md");
    assert.ok(texts(drawn(host)).includes("Install @mermaid-js/mermaid-cli (mmdc) to draw this diagram"));
    assert.ok(texts(drawn(host)).includes("graph TD"));
  });

  it("switches between the preview and the source with the buttons", async () => {
    const gate = latch<void>();
    drawsWith(gate.promise);
    const host = await open(MARKDOWN, "/w/a.md");
    await click(host, "editor-view-source");
    assert.equal(fieldOf(host)?.value(), MARKDOWN);
    await click(host, "editor-view-preview");
    assert.equal(fieldOf(host), undefined);
    assert.equal(allOf(drawn(host), "TextView").length > 0, true);
  });

  it("draws no preview for a file that is not Markdown, and no switch", async () => {
    const host = await open("# not markdown\n", "/w/a.txt");
    assert.equal(byId(drawn(host), "editor-view-source"), undefined);
    assert.equal(fieldOf(host)?.value(), "# not markdown\n");
  });
});

describe("the pointer", () => {
  it("redraws nothing for a move over the text, which takes no pointer events, or over a diagram with no drag", async () => {
    const plain = await open();
    assert.equal(
      findNode(drawn(plain), (node) => callArgs(node, "on_mouse_move") !== undefined),
      undefined,
    );

    const gate = latch<void>();
    drawsWith(gate.promise);
    gate.resolve();
    const host = await open(MARKDOWN, "/w/a.md");
    const box = findNode(drawn(host), (node) => callArgs(node, "on_mouse_move") !== undefined);
    const move = callArgs(box, "on_mouse_move")?.[0] as (event: object, cx: object) => void;
    const before = host.renders;
    move({ position: { x: 5, y: 5 } }, eventContext(host));
    await work(host);
    assert.equal(host.renders, before);
  });

  it("pans the picture with a drag, and the box follows", async () => {
    const gate = latch<void>();
    drawsWith(gate.promise);
    gate.resolve();
    const host = await open(MARKDOWN, "/w/a.md");
    const box = () => findNode(drawn(host), (node) => callArgs(node, "on_mouse_move") !== undefined);
    const press = callArgs(box(), "on_mouse_down")?.[1] as (event: object, cx: object) => void;
    press({ position: { x: 100, y: 100 } }, eventContext(host));
    await work(host);
    const move = callArgs(box(), "on_mouse_move")?.[0] as (event: object, cx: object) => void;
    move({ position: { x: 120, y: 100 } }, eventContext(host));
    await work(host);
    const picture = findNode(drawn(host), (node) => node.tag === "image");
    assert.deepEqual(callArgs(picture, "left"), [20]);
    const release = callArgs(box(), "on_mouse_up")?.[1] as (event: object, cx: object) => void;
    release({}, eventContext(host));
    await work(host);
    assert.deepEqual(
      callArgs(
        findNode(drawn(host), (node) => node.tag === "image"),
        "left",
      ),
      [20],
    );
  });
});

describe("the diagram window", () => {
  const WINDOW = {
    role: "diagram",
    path: "editor-preview/mermaid-x.svg",
    source: ONE,
    label: "Mermaid flowchart diagram",
    overlay: "ov-9",
  };

  /** The block that has the keyboard in the window, and its key handler. */
  const keyHandler = (host: ScriptedHost) => {
    const block = findNode(drawn(host), (node) => callArgs(node, "on_key_down") !== undefined);
    return callArgs(block, "on_key_down")?.[0] as (event: object, cx: object) => void;
  };

  beforeEach(() => {
    fake.world.files.set("/app/editor-preview/mermaid-x.svg", PICTURE);
  });

  it("draws the one diagram it was opened for, takes the keyboard, and fits it to the window", async () => {
    const host = await mountPane(WINDOW);
    assert.ok(byId(drawn(host), "editor-diagram-window"));
    const picture = findNode(drawn(host), (node) => node.tag === "image");
    assert.equal(picture?.args?.[0], WINDOW.path);
    assert.equal(probe(host).focusHandles[0]?.focusCalls, 1);
    assert.equal(byId(drawn(host), "editor"), undefined);
    assert.equal(fake.listeners(), 0);
    assert.deepEqual(callArgs(picture, "w"), [400]);
  });

  it("copies the diagram's source on c and closes the window on escape and on f", async () => {
    const host = await mountPane(WINDOW);
    keyHandler(host)({ keystroke: "c" }, eventContext(host));
    await work(host);
    assert.deepEqual(surface.copied, [ONE]);

    keyHandler(host)({ keystroke: "escape" }, eventContext(host));
    await work(host);
    keyHandler(host)({ keystroke: "f" }, eventContext(host));
    await work(host);
    assert.deepEqual(fake.closedOverlays, ["ov-9", "ov-9"]);
  });

  it("zooms with a key, and leaves a key it does not know alone", async () => {
    const host = await mountPane(WINDOW);
    const before = host.renders;
    keyHandler(host)({ keystroke: "x" }, eventContext(host));
    await work(host);
    assert.equal(host.renders, before);
    keyHandler(host)({ keystroke: "+" }, eventContext(host));
    await work(host);
    const picture = findNode(drawn(host), (node) => node.tag === "image");
    assert.deepEqual(callArgs(picture, "w"), [500]);
  });

  it("opens this window from a diagram in the preview", async () => {
    const gate = latch<void>();
    drawsWith(gate.promise);
    gate.resolve();
    const host = await open(MARKDOWN, "/w/a.md");
    const block = findNode(drawn(host), (node) => callArgs(node, "on_key_down") !== undefined);
    const keyed = callArgs(block, "on_key_down")?.[0] as (event: object, cx: object) => void;
    keyed({ keystroke: "f" }, eventContext(host));
    await work(host);
    assert.equal((fake.overlays[0] as { mod: string; kind: string }).mod, "editor");
    assert.deepEqual((fake.overlays[0] as { props: unknown }).props, {
      role: "diagram",
      path: findNode(drawn(host), (node) => node.tag === "image")?.args?.[0] as string,
      source: ONE,
      label: "Mermaid flowchart diagram",
    });
  });
});
