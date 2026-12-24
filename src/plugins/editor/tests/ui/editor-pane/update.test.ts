// Test design: the editor pane's `update` as tables of messages and what each one does to the model and asks of the host, run
// with no loop and no host through `driveUpdate`.
//
// | Case                  | Scenario                                                                 | Asserts                                                             |
// | a host command        | save with the keyboard in the pane, in another pane, an unknown name      | one write of the pane's text; nothing for a pane out of focus or a name that is none |
// | saving                | the save answers; a conflict; a failure; a write that failed to run       | the entry is cleared once saved, kept on a conflict or a failure, the error shown |
// | overwrite             | with and without a changed file on disk                                   | a write over the changed file; nothing without one                  |
// | a load answers        | an older generation, the current one, an image, a document, a failure     | older dropped, the rest shown as the answer says                    |
// | reloading             | a reload, a pane with no file                                             | a new generation, the field released, the load asked; the message for no file |
// | typing                | edits that change the text, that keep it, that restore the saved text     | the unsaved entry is published once per change of its state          |
// | the pane it owns      | a free pane, a pane claimed for the same file, a held pane, no pane       | the claim is written only for a pane it does not already hold        |
// | the hand-off          | a local pane, a remote one, formatted text, a failed hand-off, no pane    | Fresh opens after the save; a pane that cannot hand off keeps the file |
// | the viewer            | keys, the toolbar, the wheel, a drag, a box size, in the window and in the preview | zoom, pan and fit as the viewer's steps give them               |
// | the diagrams          | two diagrams, one drawn, one edited away, the same text again             | one drawn at a time, the dropped one leaves the queue, none drawn twice |
// | the diagram window    | the props of the window, a key, a close                                   | the one diagram shown, focus and its size asked, the window closed  |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { diagramColors } from "@herdr-ade/look";
import { driveUpdate } from "../diff-pane/loop.ts";
import { diagramNames } from "#editor/mermaid.ts";
import {
  init,
  isDirty,
  viewerKeyOf,
  type DocFacts,
  type EditorPaneCommand,
  type EditorPaneModel,
  type EditorPaneMsg,
  type Placement,
  type ViewerTarget,
} from "#ui/editor-pane/model.ts";
import { update } from "#ui/editor-pane/update.ts";

const TOKEN = "mine";
const PANE = "pane-1";
const PATH = "/w/a.ts";

/** Where the panes are and who holds them: one editor pane in a local tab that this copy holds, the keyboard in it. */
const placement = (over: Partial<Placement> = {}): Placement => ({
  editors: [PANE],
  claims: { [PANE]: { token: TOKEN, path: PATH } },
  focused: PANE,
  panes: [{ pane: PANE, tab: "tab-1" }],
  spaces: [{ machine: null, tabs: [{ id: "tab-1" }] }],
  ...over,
});

const EDITABLE: DocFacts = {
  status: { kind: "editable" },
  snapshot: "one",
  conflict: undefined,
  failure: undefined,
  notice: undefined,
  handOff: true,
  unlockable: false,
};

const THEME = { foreground: "#eeeeee", background: "#101010", raised: "#252525", border: "#2a2a2a", dim: "#777777" };
const TYPOGRAPHY = { sans: "Sans", mono: "Mono" };

/** The model after the messages, and every command asked on the way. */
function after(model: EditorPaneModel, ...msgs: EditorPaneMsg[]) {
  return driveUpdate(update, model, msgs);
}

/** The commands of one type. */
function ofType<Type extends EditorPaneCommand["type"]>(
  commands: readonly EditorPaneCommand[],
  type: Type,
): Extract<EditorPaneCommand, { type: Type }>[] {
  return commands.filter((command): command is Extract<EditorPaneCommand, { type: Type }> => command.type === type);
}

/** A pane that opened `path` with the document `facts`, as a person sees it once the editor is on screen. */
function opened(path = PATH, facts: DocFacts = EDITABLE, around: Placement = placement()): EditorPaneModel {
  const [start] = init({ path, on: null }, TOKEN);
  return after(
    start,
    { type: "themeRead", theme: THEME },
    { type: "typographyRead", typography: TYPOGRAPHY },
    { type: "placementRead", placement: around },
    { type: "fileLoaded", generation: 1, local: new Set(), result: { kind: "document", facts } },
    { type: "fieldOpened", generation: 1 },
  ).model;
}

const hostCommand = (command: string, around: Placement = placement()): EditorPaneMsg => ({
  type: "hostCommand",
  command,
  placement: around,
});

describe("a host command", () => {
  it("writes the pane's text once, then releases the unsaved entry when the file is saved", () => {
    const typed = after(opened(), { type: "textEdited", text: "two" });
    assert.deepEqual(ofType(typed.commands, "publishUnsaved"), [
      { type: "publishUnsaved", pane: PANE, entry: { path: PATH, on: null } },
    ]);

    const saving = after(typed.model, hostCommand("save"));
    assert.deepEqual(saving.commands, [{ type: "write", mode: "save", text: "two", generation: 1 }]);

    const saved = after(saving.model, {
      type: "written",
      generation: 1,
      sent: "two",
      written: "two",
      facts: { ...EDITABLE, snapshot: "two" },
    });
    assert.deepEqual(saved.commands, [{ type: "publishUnsaved", pane: PANE, entry: undefined }]);
    assert.equal(isDirty(saved.model), false);
  });

  it("writes nothing when the keyboard is in another pane, or for a command that is none", () => {
    const typed = after(opened(), { type: "textEdited", text: "two" }).model;
    assert.deepEqual(after(typed, hostCommand("save", placement({ focused: "pane-9" }))).commands, []);
    assert.deepEqual(after(typed, hostCommand("save", placement({ focused: undefined }))).commands, []);
    assert.deepEqual(after(typed, hostCommand("bogus")).commands, []);
    assert.deepEqual(after(typed, hostCommand("toString")).commands, []);
  });

  it("writes the text the keyboard's pane shows when the save key is pressed, after taking the pane the keyboard is in", () => {
    const typed = after(opened(), { type: "textEdited", text: "two" }).model;
    const pressed = after(typed, { type: "saveKeyPressed" });
    assert.deepEqual(pressed.commands, [{ type: "readPlacement", adopt: "save" }]);
    const read = after(pressed.model, { type: "placementRead", placement: placement(), adopt: "save" });
    assert.deepEqual(ofType(read.commands, "write"), [{ type: "write", mode: "save", text: "two", generation: 1 }]);
  });
});

describe("a write answers", () => {
  const conflict = { disk: "elsewhere" };

  it("keeps the unsaved entry and shows the error when the write failed", () => {
    const typed = after(opened(), { type: "textEdited", text: "two" }).model;
    const failed = after(typed, {
      type: "written",
      generation: 1,
      sent: "two",
      written: undefined,
      facts: { ...EDITABLE, failure: "Could not save: disk full" },
    });
    assert.equal(failed.model.doc.failure, "Could not save: disk full");
    assert.equal(isDirty(failed.model), true);
    assert.deepEqual(failed.commands, []);
  });

  it("shows the error of a write that could not run, with no throw", () => {
    const typed = after(opened(), { type: "textEdited", text: "two" }).model;
    const write: EditorPaneCommand = { type: "write", mode: "save", text: "two", generation: 1 };
    const failed = after(typed, { type: "commandFailed", command: write, error: new Error("boom") });
    assert.equal(failed.model.doc.failure, "Could not save: boom");
    assert.equal(isDirty(failed.model), true);
    assert.deepEqual(failed.commands, []);
  });

  it("asks before writing over a file that changed on disk, and writes over it on overwrite", () => {
    const typed = after(opened(), { type: "textEdited", text: "two" }).model;
    const refused = after(typed, hostCommand("save"), {
      type: "written",
      generation: 1,
      sent: "two",
      written: undefined,
      facts: { ...EDITABLE, conflict },
    });
    assert.deepEqual(refused.model.doc.conflict, conflict);
    assert.equal(isDirty(refused.model), true);
    assert.deepEqual(after(refused.model, hostCommand("save")).commands, []);

    const over = after(refused.model, hostCommand("overwrite"));
    assert.deepEqual(over.commands, [{ type: "write", mode: "overwrite", text: "two", generation: 1 }]);
    assert.deepEqual(after(refused.model, { type: "overwritePressed" }).commands, over.commands);
  });

  it("overwrites nothing while the file is as it was opened", () => {
    const typed = after(opened(), { type: "textEdited", text: "two" }).model;
    assert.deepEqual(after(typed, hostCommand("overwrite")).commands, []);
    assert.deepEqual(after(typed, { type: "overwritePressed" }).commands, []);
  });

  it("drops the answer of a write made before a reload", () => {
    const typed = after(opened(), { type: "textEdited", text: "two" }).model;
    const reloaded = after(typed, hostCommand("reload")).model;
    const late = after(reloaded, {
      type: "written",
      generation: 1,
      sent: "two",
      written: "two",
      facts: { ...EDITABLE, snapshot: "two" },
    });
    assert.equal(late.model, reloaded);
    assert.deepEqual(late.commands, []);
  });

  it("puts the formatted text in the pane only when it was not edited since the write was sent", () => {
    const typed = after(opened(), { type: "textEdited", text: "two" }).model;
    const formatted: EditorPaneMsg = {
      type: "written",
      generation: 1,
      sent: "two",
      written: "TWO",
      facts: { ...EDITABLE, snapshot: "TWO" },
    };
    const shown = after(typed, formatted);
    assert.equal(shown.model.text, "TWO");
    assert.deepEqual(ofType(shown.commands, "setText"), [{ type: "setText", text: "TWO" }]);

    const edited = after(typed, { type: "textEdited", text: "two!" }, formatted);
    assert.equal(edited.model.text, "two!");
    assert.deepEqual(ofType(edited.commands, "setText"), []);
    assert.equal(isDirty(edited.model), true);
  });
});

describe("a load answers", () => {
  it("drops the answer of an older generation", () => {
    const reloaded = after(opened(), hostCommand("reload")).model;
    const late = after(reloaded, {
      type: "fileLoaded",
      generation: 1,
      local: new Set(),
      result: { kind: "document", facts: EDITABLE },
    });
    assert.equal(late.model, reloaded);
    assert.deepEqual(late.commands, []);
  });

  it("opens the text field for an editable or a read-only file, with the colors and font read from Herdr", () => {
    const [start] = init({ path: "/w/a.ts", on: null }, TOKEN);
    const ready = after(
      start,
      { type: "themeRead", theme: { ...THEME, ansi5: "#cc00cc" } },
      { type: "fontRead", font: { family: "Fira Code", size: 14 } },
    ).model;
    const loaded = after(ready, {
      type: "fileLoaded",
      generation: 1,
      local: new Set(),
      result: { kind: "document", facts: { ...EDITABLE, status: { kind: "readonly", message: "read-only" } } },
    });
    const [open] = ofType(loaded.commands, "openField");
    assert.equal(open?.generation, 1);
    assert.equal(open?.options.value, "one");
    assert.equal(open?.options.readonly, true);
    assert.equal(open?.options.language, "js");
    assert.equal(open?.options.fontFamily, "Fira Code");
    assert.equal(open?.options.fontSize, 14);
    assert.equal(open?.options.syntax["keyword"], "#cc00cc");
  });

  it("opens no text field for a file that cannot be shown, and keeps the reason", () => {
    const [start] = init({ path: "/w/a.ts", on: null }, TOKEN);
    const missing: DocFacts = {
      ...EDITABLE,
      status: { kind: "unavailable", message: "File not found" },
      snapshot: "",
      handOff: false,
    };
    const loaded = after(start, {
      type: "fileLoaded",
      generation: 1,
      local: new Set(),
      result: { kind: "document", facts: missing },
    });
    assert.deepEqual(ofType(loaded.commands, "openField"), []);
    assert.deepEqual(loaded.model.doc.status, { kind: "unavailable", message: "File not found" });
    assert.deepEqual(ofType(loaded.commands, "forgetFile"), [{ type: "forgetFile", path: PATH, on: null }]);
  });

  it("shows an image's copy, or why it could not be copied", () => {
    const [start] = init({ path: "/w/pic.png", on: null }, TOKEN);
    const shown = after(start, {
      type: "fileLoaded",
      generation: 1,
      local: new Set(),
      result: { kind: "image", picture: "editor-preview/abc.png" },
    });
    assert.equal(shown.model.picture, "editor-preview/abc.png");
    assert.deepEqual(shown.commands, []);

    const failed = after(start, {
      type: "fileLoaded",
      generation: 1,
      local: new Set(),
      result: { kind: "imageFailed", notice: "Could not copy the image: no space" },
    });
    assert.equal(failed.model.picture, undefined);
    assert.equal(failed.model.pictureNotice, "Could not copy the image: no space");
  });

  it("shows why a file could not be opened when its load failed to run", () => {
    const [start] = init({ path: PATH, on: null }, TOKEN);
    const load: EditorPaneCommand = { type: "loadFile", path: PATH, on: null, generation: 1, token: TOKEN };
    const failed = after(start, { type: "commandFailed", command: load, error: new Error("refused") });
    assert.deepEqual(failed.model.doc.status, { kind: "unavailable", message: "Could not open the file: refused" });
  });
});

describe("starting and reloading", () => {
  it("asks for the file to be loaded and the save key to be bound", () => {
    const [start, commands] = init({ path: PATH, on: "box" }, TOKEN);
    assert.equal(start.generation, 1);
    assert.deepEqual(commands, [
      { type: "bindSave" },
      { type: "loadFile", path: PATH, on: "box", generation: 1, token: TOKEN },
    ]);
    assert.equal(start.view, "source");
  });

  it("opens Markdown in its preview", () => {
    assert.equal(init({ path: "/w/a.md", on: null }, TOKEN)[0].view, "preview");
  });

  it("says there is no file to open, and loads nothing, for a pane with no path", () => {
    const [start, commands] = init({}, TOKEN);
    assert.deepEqual(commands, [{ type: "bindSave" }]);
    assert.deepEqual(start.doc.status, { kind: "unavailable", message: "No file to open" });
  });

  it("releases the field and loads again under a new generation on a reload, the file's notices gone", () => {
    const failed: DocFacts = { ...EDITABLE, failure: "Could not save: x", notice: "n" };
    const model = opened(PATH, failed);
    const reloaded = after(model, hostCommand("reload"));
    assert.equal(reloaded.model.generation, 2);
    assert.deepEqual(reloaded.commands, [
      { type: "releaseField" },
      { type: "loadFile", path: PATH, on: null, generation: 2, token: TOKEN },
    ]);
    assert.deepEqual(reloaded.model.doc.status, { kind: "loading" });
    assert.equal(reloaded.model.doc.failure, undefined);
    assert.equal(reloaded.model.editing, false);
    assert.equal(reloaded.model.text, "");
    assert.deepEqual(after(model, { type: "reloadPressed" }).commands, reloaded.commands);
  });
});

describe("typing", () => {
  it("publishes the unsaved entry once per change of its state", () => {
    const first = after(opened(), { type: "textEdited", text: "two" });
    assert.deepEqual(first.commands, [{ type: "publishUnsaved", pane: PANE, entry: { path: PATH, on: null } }]);
    assert.equal(isDirty(first.model), true);

    const more = after(first.model, { type: "textEdited", text: "three" });
    assert.deepEqual(more.commands, []);

    const back = after(more.model, { type: "textEdited", text: "one" });
    assert.deepEqual(back.commands, [{ type: "publishUnsaved", pane: PANE, entry: undefined }]);
    assert.equal(isDirty(back.model), false);
  });

  it("changes nothing for text the pane already shows", () => {
    const model = opened();
    assert.equal(after(model, { type: "textEdited", text: "one" }).model, model);
  });

  it("publishes no entry for a read-only file, or before the pane is known", () => {
    const readonly = opened(PATH, { ...EDITABLE, status: { kind: "readonly", message: "read-only" } });
    assert.deepEqual(after(readonly, { type: "textEdited", text: "two" }).commands, []);

    const [start] = init({ path: PATH, on: null }, TOKEN);
    assert.deepEqual(after(start, { type: "textEdited", text: "two" }).commands, []);
  });

  it("wants a source that releases the pane's entry for as long as an entry may be held", () => {
    const model = opened();
    assert.equal(model.published?.pane, PANE);
  });
});

describe("the pane it owns", () => {
  const start = init({ path: PATH, on: null }, TOKEN)[0];
  const claim = (pane: string) => ({ type: "claimPane", pane, token: TOKEN, path: PATH, on: null });

  it("takes the one pane no other copy holds and writes its claim", () => {
    const around = placement({
      editors: ["p1", "p2"],
      claims: { p1: { token: "other", path: "/w/b.ts" } },
      focused: undefined,
    });
    const routed = after(start, { type: "placementRead", placement: around });
    assert.equal(routed.model.pane, "p2");
    assert.deepEqual(routed.commands, [claim("p2"), { type: "publishUnsaved", pane: "p2", entry: undefined }]);
  });

  it("takes over the pane another copy claims for the same file", () => {
    const around = placement({ editors: ["p1"], claims: { p1: { token: "other", path: PATH } } });
    const routed = after(start, { type: "placementRead", placement: around });
    assert.equal(routed.model.pane, "p1");
    assert.deepEqual(ofType(routed.commands, "claimPane"), [claim("p1")]);
  });

  it("writes no claim for a pane it already holds", () => {
    const around = placement({ editors: ["p1"], claims: { p1: { token: TOKEN, path: PATH } } });
    const routed = after(start, { type: "placementRead", placement: around });
    assert.equal(routed.model.pane, "p1");
    assert.deepEqual(ofType(routed.commands, "claimPane"), []);
  });

  it("has no pane while every pane is held for another file, and claims nothing", () => {
    const around = placement({
      editors: ["p1", "p2"],
      claims: { p1: { token: "x", path: "/w/b.ts" }, p2: { token: "y", path: "/w/c.ts" } },
    });
    const routed = after(start, { type: "placementRead", placement: around });
    assert.equal(routed.model.pane, undefined);
    assert.deepEqual(routed.commands, []);
  });

  it("takes the pane the keyboard is in when a focus proves it, even beside a claim for the same file", () => {
    const around = placement({
      editors: ["p1", "p2"],
      claims: { p1: { token: "x", path: "/w/b.ts" }, p2: { token: "y", path: "/w/c.ts" } },
      focused: undefined,
    });
    const crowded = after(start, { type: "placementRead", placement: around }).model;
    assert.equal(crowded.pane, undefined);
    const freed = placement({ editors: ["p1", "p2"], claims: { p1: { token: "x", path: "/w/b.ts" } }, focused: "p2" });
    const adopted = after(crowded, { type: "placementRead", placement: freed, adopt: "focus" });
    assert.equal(adopted.model.pane, "p2");
    assert.deepEqual(ofType(adopted.commands, "claimPane"), [claim("p2")]);
  });
});

describe("the hand-off to Fresh", () => {
  const typed = (): EditorPaneModel => after(opened(), { type: "textEdited", text: "two" }).model;
  const handedOff = (over: Partial<Extract<EditorPaneMsg, { type: "handedOff" }>> = {}): EditorPaneMsg => ({
    type: "handedOff",
    generation: 1,
    open: true,
    shown: undefined,
    facts: { ...EDITABLE, snapshot: "two" },
    ...over,
  });

  it("saves the pane's text first, once, and opens Fresh in the pane's place only when the disk holds it", () => {
    const asked = after(typed(), hostCommand("fresh"));
    assert.deepEqual(asked.commands, [{ type: "handOff", text: "two", generation: 1 }]);
    assert.equal(after(asked.model, hostCommand("fresh")).commands.length, 0);

    const done = after(asked.model, handedOff());
    assert.deepEqual(ofType(done.commands, "openInFresh"), [{ type: "openInFresh", pane: PANE, path: PATH }]);
    assert.equal(after(done.model, { type: "freshOpened" }).model.handingOff, false);

    const kept = after(asked.model, handedOff({ open: false }));
    assert.deepEqual(ofType(kept.commands, "openInFresh"), []);
    assert.equal(kept.model.handingOff, false);
  });

  it("puts the formatted text in the pane, and asks for the button the same way", () => {
    const done = after(
      typed(),
      { type: "freshPressed" },
      { type: "placementRead", placement: placement(), adopt: "fresh" },
    );
    assert.deepEqual(ofType(done.commands, "handOff"), [{ type: "handOff", text: "two", generation: 1 }]);
    const shown = after(done.model, handedOff({ shown: "TWO", facts: { ...EDITABLE, snapshot: "TWO" } }));
    assert.equal(shown.model.text, "TWO");
    assert.deepEqual(ofType(shown.commands, "setText"), [{ type: "setText", text: "TWO" }]);
  });

  it("shows why Fresh did not open, and allows another try", () => {
    const asked = after(typed(), hostCommand("fresh"));
    const done = after(asked.model, handedOff(), { type: "freshFailed", message: "no terminal" });
    assert.equal(done.model.doc.failure, "Could not open Fresh: no terminal");
    assert.equal(done.model.handingOff, false);
  });

  it("keeps the file in a pane that cannot hand it off: a pane on another machine, a file that cannot be read, no pane", () => {
    const remote = placement({ spaces: [{ machine: "box", tabs: [{ id: "tab-1" }] }] });
    const onBox = opened(PATH, EDITABLE, remote);
    assert.deepEqual(after(onBox, hostCommand("fresh", remote)).commands, []);

    const unreadable = opened(PATH, { ...EDITABLE, handOff: false });
    assert.deepEqual(after(unreadable, hostCommand("fresh")).commands, []);

    const [start] = init({ path: PATH, on: null }, TOKEN);
    assert.deepEqual(after(start, { type: "freshPressed" }).commands, [{ type: "readPlacement", adopt: "fresh" }]);
  });

  it("treats a machine that runs on this computer as local once the machines are known", () => {
    const viaLocalMachine = placement({ spaces: [{ machine: "box", tabs: [{ id: "tab-1" }] }] });
    const [start] = init({ path: PATH, on: "box" }, TOKEN);
    const model = after(
      start,
      { type: "placementRead", placement: viaLocalMachine },
      { type: "fileLoaded", generation: 1, local: new Set(["box"]), result: { kind: "document", facts: EDITABLE } },
      { type: "fieldOpened", generation: 1 },
    ).model;
    assert.equal(after(model, hostCommand("fresh", viaLocalMachine)).commands.length, 1);
  });
});

/** A diagram's picture: the viewer's size is read from this file. */
const SVG = "editor-preview/d.svg";
const WINDOW = {
  role: "diagram",
  path: SVG,
  source: "graph TD\n  A-->B\n",
  label: "Mermaid flowchart diagram",
  overlay: "ov-1",
};
const FULL: ViewerTarget = { index: 0, path: SVG, source: WINDOW.source, label: WINDOW.label, full: true };
const INLINE: ViewerTarget = { ...FULL, index: 1, full: false };
const NATURAL = { width: 400, height: 200 };

/** The diagram window with its picture's size read. */
function windowed(): EditorPaneModel {
  const [start] = init(WINDOW, TOKEN);
  return after(start, { type: "pictureSized", path: SVG, size: NATURAL }).model;
}

/** The viewer of `target` as the model holds it. */
const viewerAt = (model: EditorPaneModel, target: ViewerTarget) => model.viewers.get(viewerKeyOf(target));

describe("the diagram window", () => {
  it("shows the one diagram it was opened for, asks for focus and its size, and nothing for the file", () => {
    const [start, commands] = init(WINDOW, TOKEN);
    assert.deepEqual(start.window, { path: SVG, source: WINDOW.source, label: WINDOW.label, overlay: "ov-1" });
    assert.deepEqual(commands, [
      { type: "viewerFocus", key: viewerKeyOf(FULL), take: true },
      { type: "readPictureSize", path: SVG },
    ]);
  });

  it("closes itself on escape and on the full screen key, and copies the source on c", () => {
    const model = windowed();
    assert.deepEqual(after(model, { type: "viewerKeyed", target: FULL, keystroke: "escape" }).commands, [
      { type: "closeWindow", id: "ov-1" },
    ]);
    assert.deepEqual(after(model, { type: "viewerKeyed", target: FULL, keystroke: "f" }).commands, [
      { type: "closeWindow", id: "ov-1" },
    ]);
    assert.deepEqual(after(model, { type: "windowClosePressed" }).commands, [{ type: "closeWindow", id: "ov-1" }]);
    assert.deepEqual(after(model, { type: "viewerKeyed", target: FULL, keystroke: "c" }).commands, [
      { type: "copyText", text: WINDOW.source },
    ]);
  });
});

describe("the viewer", () => {
  it("shows a picture wider than its box at the box's width, so + and - start from there", () => {
    const [start] = init(WINDOW, TOKEN);
    const wide = after(start, { type: "pictureSized", path: SVG, size: { width: 1600, height: 800 } }).model;
    const zoomed = after(wide, { type: "viewerKeyed", target: FULL, keystroke: "+" }).model;
    assert.equal(viewerAt(zoomed, FULL)?.state.zoom, 0.5);
  });

  it("zooms around the center of the window on + and -, and pans on the arrows", () => {
    const zoomedIn = after(windowed(), { type: "viewerKeyed", target: FULL, keystroke: "+" }).model;
    assert.deepEqual(viewerAt(zoomedIn, FULL)?.state, { zoom: 1.25, x: -80, y: 0, drag: undefined });

    const zoomedOut = after(windowed(), { type: "viewerKeyed", target: FULL, keystroke: "-" }).model;
    assert.deepEqual(viewerAt(zoomedOut, FULL)?.state, { zoom: 0.8, x: 64, y: 0, drag: undefined });

    const panned = after(zoomedIn, { type: "viewerKeyed", target: FULL, keystroke: "left" }).model;
    assert.deepEqual(viewerAt(panned, FULL)?.state, { zoom: 1.25, x: -40, y: 0, drag: undefined });

    const fitted = after(panned, { type: "viewerKeyed", target: FULL, keystroke: "0" }).model;
    assert.deepEqual(viewerAt(fitted, FULL)?.state, { zoom: 1, x: 0, y: 0, drag: undefined });
  });

  it("zooms a diagram in the preview with the box it ends in, so the picture sits at its top", () => {
    const [start] = init({ path: "/w/a.md", on: null }, TOKEN);
    const sized = after(start, { type: "pictureSized", path: SVG, size: NATURAL }).model;
    const zoomed = after(sized, { type: "viewerKeyed", target: INLINE, keystroke: "+" }).model;
    assert.deepEqual(viewerAt(zoomed, INLINE)?.state, { zoom: 1.25, x: -80, y: 0, drag: undefined });
  });

  it("does nothing for a key that is none, and stops no one for it", () => {
    const model = windowed();
    const same = after(model, { type: "viewerKeyed", target: FULL, keystroke: "x" });
    assert.equal(same.model, model);
    assert.deepEqual(same.commands, []);
  });

  it("opens the full screen window from the preview with the diagram's source and label", () => {
    const [start] = init({ path: "/w/a.md", on: null }, TOKEN);
    const asked = after(start, { type: "viewerKeyed", target: INLINE, keystroke: "f" });
    assert.deepEqual(asked.commands, [{ type: "openWindow", path: SVG, source: WINDOW.source, label: WINDOW.label }]);
    assert.deepEqual(
      after(start, { type: "viewerToolbarPressed", target: INLINE, key: { kind: "fullScreen" } }).commands,
      asked.commands,
    );
    assert.deepEqual(after(start, { type: "viewerToolbarPressed", target: INLINE, key: { kind: "copy" } }).commands, [
      { type: "copyText", text: WINDOW.source },
    ]);
  });

  it("zooms one step for each 50 px of a control-wheel, keeping the part of a step that is left", () => {
    const small = after(windowed(), { type: "viewerWheeled", target: FULL, dx: 0, dy: 25, zoom: true }).model;
    assert.equal(viewerAt(small, FULL)?.state.zoom, 1);
    const whole = after(small, { type: "viewerWheeled", target: FULL, dx: 0, dy: 25, zoom: true }).model;
    assert.equal(viewerAt(whole, FULL)?.state.zoom, 1.25);
    const out = after(windowed(), { type: "viewerWheeled", target: FULL, dx: 0, dy: -50, zoom: true }).model;
    assert.equal(viewerAt(out, FULL)?.state.zoom, 0.8);
  });

  it("pans the window's picture on a plain wheel", () => {
    const panned = after(windowed(), { type: "viewerWheeled", target: FULL, dx: 10, dy: 20, zoom: false }).model;
    assert.deepEqual(viewerAt(panned, FULL)?.state, { zoom: 1, x: 10, y: 20, drag: undefined });
  });

  it("drags the picture with the pointer, takes the keyboard on a press, and lets go", () => {
    const pressed = after(windowed(), { type: "viewerPressed", target: FULL, at: { x: 100, y: 100 } });
    assert.deepEqual(pressed.commands, [{ type: "viewerFocus", key: viewerKeyOf(FULL), take: true }]);
    const dragged = after(pressed.model, { type: "viewerDragged", target: FULL, at: { x: 110, y: 130 } });
    assert.deepEqual(viewerAt(dragged.model, FULL)?.state, { zoom: 1, x: 10, y: 30, drag: { x: 110, y: 130 } });
    const released = after(dragged.model, { type: "viewerReleased", target: FULL });
    assert.deepEqual(viewerAt(released.model, FULL)?.state, { zoom: 1, x: 10, y: 30, drag: undefined });
  });

  it("changes nothing for a drag that is not running", () => {
    const model = windowed();
    assert.equal(after(model, { type: "viewerDragged", target: FULL, at: { x: 5, y: 5 } }).model, model);
    assert.equal(viewerAt(after(model, { type: "viewerReleased", target: FULL }).model, FULL)?.state.drag, undefined);
  });

  it("fits to the box the first time it is measured, and asks nothing for the size it already has", () => {
    const [start] = init(WINDOW, TOKEN);
    const big = after(start, { type: "pictureSized", path: SVG, size: { width: 1600, height: 800 } }).model;
    const first = after(big, { type: "viewerBoxSized", target: FULL, size: { width: 800, height: 600 } }).model;
    assert.equal(viewerAt(first, FULL)?.state.zoom, 0.5);
    const again = after(first, { type: "viewerBoxSized", target: FULL, size: { width: 800, height: 600 } }).model;
    assert.equal(again, first);
  });

  it("keeps a picture whose size could not be read at the box's width", () => {
    const [start] = init(WINDOW, TOKEN);
    const unknown = after(start, { type: "pictureSized", path: SVG, size: undefined }).model;
    assert.equal(unknown.sizes.get(SVG), undefined);
    assert.equal(viewerAt(unknown, FULL), undefined);
  });

  it("counts a focus that was taken, so the border is drawn again", () => {
    const model = windowed();
    const focused = after(model, { type: "viewerFocused" }).model;
    assert.notEqual(focused, model);
    assert.deepEqual(after(model, { type: "viewerBlockPressed", target: FULL }).commands, [
      { type: "viewerFocus", key: viewerKeyOf(FULL), take: true },
    ]);
  });
});

describe("the diagrams", () => {
  const ONE = "graph TD\n  A-->B\n";
  const TWO = "flowchart LR\n  C-->D\n";
  const fence = (source: string) => `\`\`\`mermaid\n${source}\`\`\`\n`;
  const text = (...sources: string[]) => `# title\n\n${sources.map(fence).join("\ntext\n\n")}`;
  const keyOf = (source: string) => diagramNames(source, diagramColors(THEME), TYPOGRAPHY.sans).svg;
  const around = placement({ claims: { [PANE]: { token: TOKEN, path: "/w/a.md" } } });
  const previewOf = (body: string): ReturnType<typeof after> => {
    const [start] = init({ path: "/w/a.md", on: null }, TOKEN);
    return after(
      start,
      { type: "themeRead", theme: THEME },
      { type: "typographyRead", typography: TYPOGRAPHY },
      { type: "placementRead", placement: around },
      {
        type: "fileLoaded",
        generation: 1,
        local: new Set(),
        result: { kind: "document", facts: { ...EDITABLE, snapshot: body } },
      },
      { type: "fieldOpened", generation: 1 },
    );
  };

  it("draws one diagram at a time, the second after the first answers", () => {
    const opened = previewOf(text(ONE, TWO));
    const drawn = ofType(opened.commands, "drawDiagram");
    assert.equal(drawn.length, 1);
    assert.equal(drawn[0]?.job.source, ONE);
    assert.equal(drawn[0]?.job.key, keyOf(ONE));
    assert.equal(drawn[0]?.job.fontFamily, "Sans");
    assert.equal(opened.model.diagrams.get(keyOf(TWO))?.kind, "pending");

    const first = after(opened.model, { type: "diagramDrawn", key: keyOf(ONE), result: { kind: "svg", path: SVG } });
    assert.deepEqual(
      ofType(first.commands, "drawDiagram").map((c) => c.job.key),
      [keyOf(TWO)],
    );
    assert.deepEqual(ofType(first.commands, "readPictureSize"), [{ type: "readPictureSize", path: SVG }]);
    assert.deepEqual(
      ofType(first.commands, "viewerFocus").map((c) => c.key),
      [viewerKeyOf({ ...INLINE, index: 1 })],
    );
    assert.equal(first.model.diagrams.get(keyOf(ONE))?.kind, "svg");

    const second = after(first.model, { type: "diagramDrawn", key: keyOf(TWO), result: { kind: "missing" } });
    assert.deepEqual(ofType(second.commands, "drawDiagram"), []);
    assert.equal(second.model.drawing, undefined);
  });

  it("marks a diagram failed when the renderer fails on it, and draws the next one", () => {
    const opened = previewOf(text(ONE, TWO));
    const [asked] = ofType(opened.commands, "drawDiagram");
    assert.equal(asked?.job.key, keyOf(ONE));
    const failed = after(opened.model, {
      type: "commandFailed",
      command: asked ?? assert.fail("the first diagram was not asked"),
      error: new Error("renderer crashed"),
    });
    assert.deepEqual(failed.model.diagrams.get(keyOf(ONE)), { kind: "failed", message: "renderer crashed" });
    assert.deepEqual(
      ofType(failed.commands, "drawDiagram").map((c) => c.job.key),
      [keyOf(TWO)],
    );
    assert.equal(failed.model.drawing, keyOf(TWO));
  });

  it("asks for no diagram when the one that failed is no longer in the preview", () => {
    const opened = previewOf(text(ONE));
    const [asked] = ofType(opened.commands, "drawDiagram");
    const edited = after(opened.model, { type: "textEdited", text: "# title\n\nno diagram left\n" });
    const failed = after(edited.model, {
      type: "commandFailed",
      command: asked ?? assert.fail("the diagram was not asked"),
      error: new Error("renderer crashed"),
    });
    assert.deepEqual(failed.commands, []);
    assert.equal(failed.model.drawing, undefined);
    assert.deepEqual(failed.model.drawQueue, []);
  });

  it("drops a diagram that is edited away from the queue, and draws none twice", () => {
    const opened = previewOf(text(ONE, TWO));
    const edited = after(opened.model, { type: "textEdited", text: text(ONE) });
    assert.deepEqual(ofType(edited.commands, "drawDiagram"), []);
    assert.equal(edited.model.diagrams.has(keyOf(TWO)), false);

    const first = after(edited.model, { type: "diagramDrawn", key: keyOf(ONE), result: { kind: "svg", path: SVG } });
    assert.deepEqual(ofType(first.commands, "drawDiagram"), []);

    const again = after(first.model, { type: "textEdited", text: `${text(ONE)}\nmore\n` });
    assert.deepEqual(ofType(again.commands, "drawDiagram"), []);
    const back = after(again.model, { type: "textEdited", text: text(ONE, TWO) });
    assert.deepEqual(
      ofType(back.commands, "drawDiagram").map((c) => c.job.key),
      [keyOf(TWO)],
    );
  });

  it("draws the diagrams of a file only while its preview is shown, and draws a new one at once", () => {
    const opened = previewOf(text(ONE));
    const drawn = after(opened.model, { type: "diagramDrawn", key: keyOf(ONE), result: { kind: "svg", path: SVG } });
    const toSource = after(drawn.model, { type: "viewChosen", view: "source" });
    const typedIn = after(toSource.model, { type: "textEdited", text: text(ONE, TWO) });
    assert.deepEqual(ofType(typedIn.commands, "drawDiagram"), []);
    const back = after(typedIn.model, { type: "viewChosen", view: "preview" });
    assert.deepEqual(
      ofType(back.commands, "drawDiagram").map((c) => c.job.key),
      [keyOf(TWO)],
    );
  });

  it("forgets the diagrams that are not drawn on a reload, so each is tried again", () => {
    const opened = previewOf(text(ONE, TWO));
    const failed = after(opened.model, {
      type: "diagramDrawn",
      key: keyOf(ONE),
      result: { kind: "failed", message: "no" },
    });
    const reloaded = after(failed.model, hostCommand("reload", around));
    assert.equal(reloaded.model.generation, 2);
    assert.equal(reloaded.model.diagrams.has(keyOf(ONE)), false);
    assert.equal(reloaded.model.diagrams.get(keyOf(TWO))?.kind, "pending");
    assert.equal(reloaded.model.drawing, keyOf(TWO));
    assert.deepEqual(reloaded.model.drawQueue, []);

    const queued = after(opened.model, hostCommand("reload", around));
    assert.equal(queued.model.diagrams.get(keyOf(ONE))?.kind, "pending");
    assert.equal(queued.model.diagrams.has(keyOf(TWO)), false);
    assert.deepEqual(queued.model.drawQueue, []);
  });

  it("waits for the typography Herdr holds before it draws", () => {
    const [start] = init({ path: "/w/a.md", on: null }, TOKEN);
    const waiting = after(
      start,
      { type: "themeRead", theme: THEME },
      {
        type: "fileLoaded",
        generation: 1,
        local: new Set(),
        result: { kind: "document", facts: { ...EDITABLE, snapshot: text(ONE) } },
      },
      { type: "fieldOpened", generation: 1 },
    );
    assert.deepEqual(ofType(waiting.commands, "drawDiagram"), []);
    const read = after(waiting.model, { type: "typographyRead", typography: TYPOGRAPHY });
    assert.equal(ofType(read.commands, "drawDiagram").length, 1);
  });
});
