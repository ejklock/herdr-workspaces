// Test design: the editor pane's adapters against fakes of Herdr's calls and of the kit's objects: what each command does to the
// machine and the shared values, and the message it answers.
//
// | Case                | Scenario                                                                  | Asserts                                                           |
// | loading a file      | a text file, a missing one, twice                                         | the document's facts; the machines asked of herdr-core once       |
// | loading an image    | a local image, one on another machine, one that fails to copy              | the copy under the app home through cp and mv; the fetch for a remote one; no half file left |
// | writing             | a save, a refused write, an overwrite after a conflict                    | the write goes to the real path with the snapshot as the expected text; the facts say what happened |
// | the hand-off        | a saved file, a pane's live text                                          | the terminal opens after the focus, the pane closes; a failure closes nothing |
// | the shared values   | a claim among claims of closed panes, an unsaved entry, a release          | only live claims stay; the map is written only when it changes     |
// | a diagram           | a drawn one, one already on disk, one without the renderer                 | the picture's path, or why there is none                           |
// | a picture's size    | an svg with a viewBox, an absent file                                      | the size, or none                                                  |
// | a failed command    | a load, a write, a hand-off, a drawing, any other                          | the message that shows it; the others fail as tasks                |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LAST_FILES_SHARED, type ExecResult } from "@herdr-ade/kernel";
import { previewName } from "#editor/preview.ts";
import { CLAIMS_KEY } from "#editor/routing.ts";
import { UNSAVED_KEY } from "#kernel/unsaved.ts";
import { commandFailed, editorPaneAdapters, writeUnsaved, type EditorPaneEffects } from "#ui/editor-pane/effects.ts";
import type { EditorPaneCommand, EditorPaneMsg } from "#ui/editor-pane/model.ts";
import type { FieldOptions, PaneHandles } from "#ui/editor-pane/ports.ts";

const ok = (stdout = ""): ExecResult => ({ code: 0, stdout, stderr: "" });
const NOT_OK: ExecResult = { code: 1, stdout: "", stderr: "no space left" };

type ExecCall = { command: string; args: string[]; options: unknown };

/** The fakes of Herdr's calls a test scripts, and what they recorded. */
function world(files: Record<string, string> = {}) {
  const state = {
    files: new Map(Object.entries(files)),
    execs: [] as ExecCall[],
    writes: [] as { path: string; text: string; expected: string | null }[],
    binary: [] as { path: string; text: string }[],
    shared: {} as Record<string, unknown>,
    setShared: [] as { key: string; value: unknown }[],
    runs: [] as { name: string; args: Record<string, unknown> }[],
    overlays: [] as unknown[],
    closed: [] as string[],
    hcCalls: 0,
    machines: '{"machines":[{"name":"local-box","target":"sh -c"}]}',
    panes: ["p1", "p2"],
    spaceOf: {} as Record<string, string>,
    /** Answers one exec; the default is an empty success. */
    answer: (_call: ExecCall): ExecResult | Promise<ExecResult> => ok(),
    writeFails: undefined as Error | undefined,
    failRun: undefined as { name: string; error: Error } | undefined,
  };
  const effects: EditorPaneEffects = {
    exec: async (command, args = [], options) => {
      const call = { command, args, options };
      state.execs.push(call);
      if (command === "realpath") return ok(`${args[0]}\n`);
      if (command === "sh" && args[1]?.startsWith("wc -c")) return ok("20\n");
      return state.answer(call);
    },
    readTextFile: async (path) => state.files.get(path) ?? null,
    writeTextFile: async (path, text, expected) => {
      if (state.writeFails) throw state.writeFails;
      state.writes.push({ path, text, expected });
      state.files.set(path, text);
      return null;
    },
    writeBinaryFile: async (path, bytes) => {
      state.binary.push({ path, text: Buffer.from(bytes).toString("utf8") });
    },
    appHome: () => "/app",
    hc: async () => {
      state.hcCalls += 1;
      return ok(state.machines);
    },
    readPlacement: () => ({ editors: state.panes, claims: {}, focused: "p1", panes: [], spaces: [] }),
    readShared: (key) => state.shared[key],
    setShared: (key, value) => {
      state.setShared.push({ key, value });
      state.shared[key] = value;
    },
    editorPanes: () => state.panes,
    spaceOf: (pane) => state.spaceOf[pane],
    run: (name, args) => {
      if (state.failRun?.name === name) throw state.failRun.error;
      state.runs.push({ name, args });
    },
    openOverlay: (spec) => {
      state.overlays.push(spec);
    },
    closeOverlay: (id) => {
      state.closed.push(id);
    },
  };
  return { state, effects };
}

/** The pane's field as a fake: its text and what it was asked to do. */
function fakeHandles() {
  const field = { opened: [] as FieldOptions[], released: 0, text: "", sets: [] as string[] };
  const focus = { ensured: [] as string[], focused: [] as string[] };
  const surface = { bound: 0, copied: [] as string[] };
  const handles: PaneHandles = {
    field: {
      open: (options) => field.opened.push(options),
      release: () => {
        field.released += 1;
      },
      value: () => field.text,
      setValue: (text) => {
        field.sets.push(text);
        field.text = text;
      },
      listen: () => () => undefined,
    },
    focus: { ensure: (key) => focus.ensured.push(key), focus: (key) => focus.focused.push(key) },
    surface: {
      bindSave: () => {
        surface.bound += 1;
      },
      copy: (text) => surface.copied.push(text),
      typography: () => ({ sans: "Sans", mono: "Mono" }),
    },
  };
  return { field, focus, surface, handles };
}

/** The adapters over the fakes; `adapter(type)` runs one. */
function rig(files: Record<string, string> = {}) {
  const fake = world(files);
  const pane = fakeHandles();
  const adapters = editorPaneAdapters(fake.effects, () => pane.handles) as unknown as Record<
    string,
    (command: EditorPaneCommand) => Promise<EditorPaneMsg | undefined> | EditorPaneMsg | undefined
  >;
  const run = async (command: EditorPaneCommand) => adapters[command.type]?.(command);
  return { ...fake, pane, run };
}

const load = (
  path: string,
  over: Partial<Extract<EditorPaneCommand, { type: "loadFile" }>> = {},
): EditorPaneCommand => ({
  type: "loadFile",
  path,
  on: null,
  generation: 1,
  token: "tok",
  ...over,
});

describe("loading a file", () => {
  it("answers the document's facts for an editable file, and asks herdr-core for the machines once", async () => {
    const t = rig({ "/w/a.ts": "one\n" });
    const first = await t.run(load("/w/a.ts"));
    assert.equal(first?.type, "fileLoaded");
    assert.deepEqual(first?.type === "fileLoaded" && first.result, {
      kind: "document",
      facts: {
        status: { kind: "editable" },
        snapshot: "one\n",
        conflict: undefined,
        failure: undefined,
        notice: undefined,
        handOff: true,
        unlockable: false,
      },
    });
    assert.deepEqual(first?.type === "fileLoaded" && [...first.local], ["local-box"]);
    await t.run(load("/w/a.ts", { generation: 2 }));
    assert.equal(t.state.hcCalls, 1);
  });

  it("says why a file is not there", async () => {
    const t = rig();
    const loaded = await t.run(load("/w/gone.ts"));
    assert.equal(
      loaded?.type === "fileLoaded" && loaded.result.kind === "document" && loaded.result.facts.status.kind,
      "unavailable",
    );
  });

  it("takes a machine that cannot be listed as having no local machine", async () => {
    const t = rig({ "/w/a.ts": "one\n" });
    t.state.machines = "not json";
    const loaded = await t.run(load("/w/a.ts"));
    assert.deepEqual(loaded?.type === "fileLoaded" && [...loaded.local], []);
  });
});

describe("loading an image", () => {
  const PNG = "/w/pic.png";

  it("copies a local image into the app home through a staged name, then renames it into place", async () => {
    const t = rig();
    const loaded = await t.run(load(PNG));
    const name = previewName(PNG, null);
    assert.deepEqual(loaded?.type === "fileLoaded" && loaded.result, { kind: "image", picture: name });
    const staged = `/app/${name}.tok.1.tmp`;
    assert.deepEqual(
      t.state.execs.map((call) => [call.command, ...call.args]),
      [
        ["mkdir", "-p", "--", "/app/editor-preview"],
        ["cp", "--", PNG, staged],
        ["mv", "-f", "--", staged, `/app/${name}`],
      ],
    );
  });

  it("fetches an image on another machine through one exec there, writes its bytes, and renames the copy into place", async () => {
    const t = rig();
    t.state.answer = (call) => (call.command === "sh" ? ok(`4\n${Buffer.from("abcd").toString("base64")}\n`) : ok());
    const loaded = await t.run(load(PNG, { on: "far-box", generation: 3 }));
    const name = previewName(PNG, "far-box");
    assert.deepEqual(loaded?.type === "fileLoaded" && loaded.result, { kind: "image", picture: name });
    const staged = `/app/${name}.tok.3.tmp`;
    assert.deepEqual(t.state.binary, [{ path: staged, text: "abcd" }]);
    const fetch = t.state.execs.find((call) => call.command === "sh");
    assert.deepEqual(fetch?.options, { on: "far-box", timeout: 120_000 });
    assert.deepEqual(t.state.execs.at(-1), {
      command: "mv",
      args: ["-f", "--", staged, `/app/${name}`],
      options: undefined,
    });
  });

  it("reads an image on a machine that runs on this computer as a local one", async () => {
    const t = rig();
    const loaded = await t.run(load(PNG, { on: "local-box" }));
    assert.equal(
      loaded?.type === "fileLoaded" && loaded.result.kind === "image" && loaded.result.picture,
      previewName(PNG, null),
    );
    assert.equal(
      t.state.execs.some((call) => call.command === "cp"),
      true,
    );
  });

  it("says why an image could not be copied and leaves no staged file behind", async () => {
    const t = rig();
    t.state.answer = (call) => (call.command === "cp" ? NOT_OK : ok());
    const loaded = await t.run(load(PNG));
    assert.deepEqual(loaded?.type === "fileLoaded" && loaded.result, {
      kind: "imageFailed",
      notice: "Could not copy the image: no space left",
    });
    const staged = `/app/${previewName(PNG, null)}.tok.1.tmp`;
    assert.deepEqual(t.state.execs.at(-1), { command: "rm", args: ["-f", "--", staged], options: undefined });
  });
});

/** A pane that has loaded `/w/a.ts` holding `text`. */
async function opened(text = "one\n") {
  const t = rig({ "/w/a.ts": text });
  await t.run(load("/w/a.ts"));
  return t;
}

describe("writing", () => {
  it("writes the text to the file's real path over the snapshot, and answers what it wrote", async () => {
    const t = await opened();
    const answer = await t.run({ type: "write", mode: "save", text: "two\n", generation: 1 });
    assert.deepEqual(t.state.writes, [{ path: "/w/a.ts", text: "two\n", expected: "one\n" }]);
    assert.equal(answer?.type, "written");
    assert.deepEqual(
      answer?.type === "written" && { sent: answer.sent, written: answer.written, snapshot: answer.facts.snapshot },
      {
        sent: "two\n",
        written: "two\n",
        snapshot: "two\n",
      },
    );
  });

  it("writes nothing for a text the file already holds, and says so", async () => {
    const t = await opened();
    const answer = await t.run({ type: "write", mode: "save", text: "one\n", generation: 1 });
    assert.deepEqual(t.state.writes, []);
    assert.equal(answer?.type === "written" && answer.written, undefined);
  });

  it("answers the error of a write that is refused, and keeps the snapshot", async () => {
    const t = await opened();
    t.state.writeFails = new Error("disk full");
    const answer = await t.run({ type: "write", mode: "save", text: "two\n", generation: 1 });
    assert.equal(answer?.type === "written" && answer.written, undefined);
    assert.equal(answer?.type === "written" && answer.facts.failure, "Could not save: disk full");
    assert.equal(answer?.type === "written" && answer.facts.snapshot, "one\n");
  });

  it("asks before writing over a file that changed on disk, and overwrites it on request", async () => {
    const t = await opened();
    t.state.files.set("/w/a.ts", "elsewhere\n");
    t.state.writeFails = new Error("stale");
    const refused = await t.run({ type: "write", mode: "save", text: "two\n", generation: 1 });
    assert.deepEqual(refused?.type === "written" && refused.facts.conflict, { disk: "elsewhere\n" });
    t.state.writeFails = undefined;
    const again = await t.run({ type: "write", mode: "save", text: "two\n", generation: 1 });
    assert.equal(again?.type === "written" && again.written, undefined);
    const over = await t.run({ type: "write", mode: "overwrite", text: "two\n", generation: 1 });
    assert.deepEqual(t.state.writes, [{ path: "/w/a.ts", text: "two\n", expected: "elsewhere\n" }]);
    assert.equal(over?.type === "written" && over.facts.conflict, undefined);
  });
});

describe("unlocking a file on another machine", () => {
  const remote = (generation = 1) => load("/srv/a.ts", { on: "far-box", generation });

  it("says a valid file on another machine can be unlocked, and answers it editable on the text it was read with", async () => {
    const t = rig({ "/srv/a.ts": "one\n" });
    const read = await t.run(remote());
    assert.equal(read?.type === "fileLoaded" && read.result.kind === "document" && read.result.facts.unlockable, true);
    const answer = await t.run({ type: "unlock", generation: 1 });
    assert.deepEqual(answer, {
      type: "unlocked",
      generation: 1,
      facts: {
        status: { kind: "editable" },
        snapshot: "one\n",
        conflict: undefined,
        failure: undefined,
        notice: undefined,
        handOff: false,
        unlockable: false,
      },
    });
  });

  it("says no file that cannot be unlocked can be, and answers nothing for it", async () => {
    const t = rig({ "/srv/a.ts": "not \uFFFD valid\n", "/w/a.ts": "one\n" });
    const invalid = await t.run(remote());
    assert.equal(
      invalid?.type === "fileLoaded" && invalid.result.kind === "document" && invalid.result.facts.unlockable,
      false,
    );
    assert.equal(await t.run({ type: "unlock", generation: 1 }), undefined);
    const local = await t.run(load("/w/a.ts", { generation: 2 }));
    assert.equal(
      local?.type === "fileLoaded" && local.result.kind === "document" && local.result.facts.unlockable,
      false,
    );
    assert.equal(await t.run({ type: "unlock", generation: 2 }), undefined);
  });

  it("answers nothing when a newer load began, and nothing when no file is open", async () => {
    const none = rig();
    assert.equal(await none.run({ type: "unlock", generation: 1 }), undefined);
    const t = rig({ "/srv/a.ts": "one\n" });
    await t.run(remote(1));
    const newer = t.run(remote(2));
    assert.equal(await t.run({ type: "unlock", generation: 1 }), undefined);
    await newer;
  });
});

describe("the hand-off", () => {
  it("saves the pane's text, and answers whether the disk holds it and the text the pane should show", async () => {
    const t = await opened();
    t.pane.field.text = "two\n";
    const answer = await t.run({ type: "handOff", text: "two\n", generation: 1 });
    assert.deepEqual(t.state.writes, [{ path: "/w/a.ts", text: "two\n", expected: "one\n" }]);
    assert.deepEqual(answer?.type === "handedOff" && { open: answer.open, shown: answer.shown }, {
      open: true,
      shown: undefined,
    });
  });

  it("keeps the file in the pane when the pane was edited while the save ran", async () => {
    const t = await opened();
    t.pane.field.text = "two and more\n";
    const answer = await t.run({ type: "handOff", text: "two\n", generation: 1 });
    assert.equal(answer?.type === "handedOff" && answer.open, false);
  });

  it("focuses the pane, opens Fresh to its right in the file's folder, then closes the pane", async () => {
    const t = rig();
    const answer = await t.run({ type: "openInFresh", pane: "p1", path: "/w/src/a.ts" });
    assert.deepEqual(answer, { type: "freshOpened" });
    assert.deepEqual(t.state.runs, [
      { name: "pane.focus", args: { pane: "p1" } },
      { name: "terminal.open", args: { argv: ["fresh", "/w/src/a.ts"], folder: "/w/src", place: "right" } },
      { name: "pane.close", args: { pane: "p1" } },
    ]);
  });

  it("answers that Fresh opened when the pane could not be closed, so the hand-off ends", async () => {
    const t = rig();
    t.state.failRun = { name: "pane.close", error: new Error("pane is gone") };
    const answer = await t
      .run({ type: "openInFresh", pane: "p1", path: "/w/src/a.ts" })
      .catch((error: unknown) => error);
    assert.deepEqual(answer, { type: "freshOpened" });
    assert.deepEqual(
      t.state.runs.map((run) => run.name),
      ["pane.focus", "terminal.open"],
    );
  });

  it("opens Fresh in the root folder for a file there, and closes nothing when Fresh did not open", async () => {
    const t = rig();
    t.state.failRun = { name: "terminal.open", error: new Error("no terminal") };
    const answer = await t.run({ type: "openInFresh", pane: "p1", path: "/a.ts" });
    assert.deepEqual(answer, { type: "freshFailed", message: "no terminal" });
    assert.deepEqual(t.state.runs, [{ name: "pane.focus", args: { pane: "p1" } }]);
  });
});

describe("the shared values", () => {
  it("writes the claim beside the claims of panes that are still open, and drops those that are closed", async () => {
    const t = rig();
    t.state.shared[CLAIMS_KEY] = {
      p1: { token: "x", path: "/w/b.ts" },
      gone: { token: "y", path: "/w/c.ts" },
    };
    await t.run({ type: "claimPane", pane: "p2", token: "tok", path: "/w/a.ts", on: null });
    assert.deepEqual(t.state.setShared, [
      {
        key: CLAIMS_KEY,
        value: { p1: { token: "x", path: "/w/b.ts" }, p2: { token: "tok", path: "/w/a.ts" } },
      },
    ]);
  });

  it("shares the file as the last one its pane's space opened, and forgets it once it does not open", async () => {
    const t = rig();
    t.state.spaceOf = { p2: "s1" };
    const file = { path: "/w/a.ts", on: "box" };
    await t.run({ type: "claimPane", pane: "p2", token: "one", ...file });
    assert.deepEqual(t.state.shared[LAST_FILES_SHARED], { s1: { ...file, pane: "p2" } });
    await t.run({ type: "forgetFile", path: "/w/b.ts", on: null });
    assert.deepEqual(t.state.shared[LAST_FILES_SHARED], { s1: { ...file, pane: "p2" } });
    await t.run({ type: "forgetFile", ...file });
    assert.deepEqual(t.state.shared[LAST_FILES_SHARED], {});
  });

  it("publishes an unsaved entry and releases it, writing only when the map changes", async () => {
    const t = rig();
    await t.run({ type: "publishUnsaved", pane: "p1", entry: { path: "/w/a.ts", on: null } });
    assert.deepEqual(t.state.shared[UNSAVED_KEY], { p1: { path: "/w/a.ts", on: null } });
    await t.run({ type: "publishUnsaved", pane: "p1", entry: { path: "/w/a.ts", on: null } });
    assert.equal(t.state.setShared.length, 1);
    writeUnsaved(t.effects, "p1", undefined);
    assert.deepEqual(t.state.shared[UNSAVED_KEY], {});
    writeUnsaved(t.effects, "p1", undefined);
    assert.equal(t.state.setShared.length, 2);
  });

  it("answers where the panes are and where the keyboard is, and why it was asked", async () => {
    const t = rig();
    const answer = await t.run({ type: "readPlacement", adopt: "save" });
    assert.deepEqual(answer, {
      type: "placementRead",
      placement: { editors: ["p1", "p2"], claims: {}, focused: "p1", panes: [], spaces: [] },
      adopt: "save",
    });
  });
});

describe("the field and the window", () => {
  it("opens, fills and releases the field, and answers which load the field belongs to", async () => {
    const t = rig();
    const options: FieldOptions = {
      language: "js",
      value: "x",
      readonly: false,
      fontFamily: "",
      fontSize: 12,
      syntax: {},
    };
    assert.deepEqual(await t.run({ type: "openField", generation: 4, options }), {
      type: "fieldOpened",
      generation: 4,
    });
    await t.run({ type: "setText", text: "y" });
    await t.run({ type: "releaseField" });
    assert.deepEqual([t.pane.field.opened, t.pane.field.sets, t.pane.field.released], [[options], ["y"], 1]);
  });

  it("makes a viewer's focus target, with or without taking the keyboard, and answers that focus moved", async () => {
    const t = rig();
    assert.deepEqual(await t.run({ type: "viewerFocus", key: "a", take: false }), { type: "viewerFocused" });
    assert.deepEqual(await t.run({ type: "viewerFocus", key: "b", take: true }), { type: "viewerFocused" });
    assert.deepEqual([t.pane.focus.ensured, t.pane.focus.focused], [["a"], ["b"]]);
  });

  it("binds the save key, copies text, and opens and closes the full screen window", async () => {
    const t = rig();
    await t.run({ type: "bindSave" });
    await t.run({ type: "copyText", text: "graph TD" });
    await t.run({ type: "openWindow", path: "editor-preview/d.svg", source: "graph TD\n", label: "Mermaid" });
    await t.run({ type: "closeWindow", id: "ov-1" });
    assert.deepEqual([t.pane.surface.bound, t.pane.surface.copied], [1, ["graph TD"]]);
    assert.deepEqual(t.state.overlays, [
      {
        mod: "editor",
        kind: "window",
        width: 0.8,
        height: 0.8,
        props: { role: "diagram", path: "editor-preview/d.svg", source: "graph TD\n", label: "Mermaid" },
      },
    ]);
    assert.deepEqual(t.state.closed, ["ov-1"]);
  });
});

describe("a diagram", () => {
  const job = {
    key: "editor-preview/mermaid-x.svg",
    source: "graph TD\n",
    palette: { raised: "#111111" },
    fontFamily: "Sans",
  };

  it("answers the picture's path once mmdc drew it and the picture was moved into place", async () => {
    const t = rig();
    t.state.answer = (call) => (call.command === "test" ? NOT_OK : ok());
    const answer = await t.run({ type: "drawDiagram", job });
    assert.equal(answer?.type === "diagramDrawn" && answer.key, job.key);
    assert.equal(answer?.type === "diagramDrawn" && answer.result.kind, "svg");
    assert.equal(
      t.state.execs.some((call) => call.command === "mmdc"),
      true,
    );
    assert.equal(t.state.writes.length, 2);
  });

  it("reuses a picture already on disk without running mmdc", async () => {
    const t = rig();
    const answer = await t.run({ type: "drawDiagram", job });
    assert.equal(answer?.type === "diagramDrawn" && answer.result.kind, "svg");
    assert.equal(
      t.state.execs.some((call) => call.command === "mmdc"),
      false,
    );
  });

  it("says mmdc is missing when it does not run", async () => {
    const t = rig();
    t.state.answer = (call) => {
      if (call.command === "test") return NOT_OK;
      if (call.command === "mmdc") throw new Error("spawn mmdc ENOENT");
      return ok();
    };
    const answer = await t.run({ type: "drawDiagram", job });
    assert.deepEqual(answer?.type === "diagramDrawn" && answer.result, { kind: "missing" });
  });
});

describe("a picture's size", () => {
  it("reads it from the svg's viewBox in the app home", async () => {
    const t = rig({ "/app/editor-preview/d.svg": '<svg viewBox="0 0 400 200"></svg>' });
    assert.deepEqual(await t.run({ type: "readPictureSize", path: "editor-preview/d.svg" }), {
      type: "pictureSized",
      path: "editor-preview/d.svg",
      size: { width: 400, height: 200 },
    });
  });

  it("answers no size for a file that is not there or says none", async () => {
    const t = rig({ "/app/editor-preview/e.svg": "<svg></svg>" });
    const absent = await t.run({ type: "readPictureSize", path: "editor-preview/d.svg" });
    const bare = await t.run({ type: "readPictureSize", path: "editor-preview/e.svg" });
    assert.equal(absent?.type === "pictureSized" && absent.size, undefined);
    assert.equal(bare?.type === "pictureSized" && bare.size, undefined);
  });
});

describe("a failed command", () => {
  const boom = new Error("boom");

  it("is a message for a load, a write, a hand-off and a drawing", () => {
    for (const command of [
      load("/w/a.ts"),
      { type: "write", mode: "save", text: "", generation: 1 },
      { type: "handOff", text: "", generation: 1 },
      { type: "drawDiagram", job: { key: "k", source: "", palette: {}, fontFamily: "" } },
    ] satisfies EditorPaneCommand[]) {
      assert.deepEqual(commandFailed(command, boom), { type: "commandFailed", command, error: boom });
    }
  });

  it("fails as the command's task for any other, so a defect is not hidden", () => {
    assert.throws(() => commandFailed({ type: "releaseField" }, boom), boom);
  });
});
