// Test design: the Save button in the editor pane's header, through the pane as the mod ships it (mounted on the scripted host over a
// fake Herdr) and through `update` as a table of messages.
//
// | Case                    | Level   | Scenario                                                     | Asserts                                                                |
// | just opened             | mounted | an editable file, nothing typed                              | no Save button                                                         |
// | one edit                | mounted | one change to the text                                       | Save beside the unsaved mark                                           |
// | the press               | mounted | typing, then Save; the same typing, then the save key       | the same one write, over the same text; the button and the mark go once it settles |
// | a failed write          | mounted | the disk refuses                                             | the error shows and Save stays, to press again                         |
// | not editable            | mounted | a file that is read-only, one that is missing, one loading   | never a Save button                                                    |
// | a changed file          | mounted | the file changes on disk, then a save is asked               | the conflict banner shows, no Save button, a press writes nothing      |
// | pressed twice           | mounted | the button twice and the save key, while the first write is held | one write; no error shows once it settles                           |
// | the message             | update  | the message both send, with and without a changed file       | the placement is read, then one write of the text; none for a changed file |
// | a write in flight       | update  | a save asked and not answered, then a second save, the answer, a failed run | no Save and no second write; Save again after the answer and an edit; a failed run frees the save |
// | a reload in flight      | update  | a save asked, then a reload, its load and an edit, before the old write answers | no Save and no write asked until the old write answers           |
// | a second overwrite      | update  | an overwrite of a changed file asked twice                    | one write                                                              |
// | a failed hand-off       | update  | the hand-off to Fresh asked, then its command fails to run    | the hand-off is not running any more, the error shows, and the next press asks it again; one asked of a load a reload replaced is not running any more either, with no error shown |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { driveUpdate, type ScriptedHost } from "../diff-pane/loop.ts";
import {
  PANE,
  byId,
  callArgs,
  click,
  drawn,
  eventContext,
  fake,
  mountPane,
  resetAll,
  seatPane,
  showsUnsaved,
  texts,
  type as typeInto,
  work,
} from "./rig.ts";
import {
  canSave,
  init,
  type DocFacts,
  type EditorPaneCommand,
  type EditorPaneModel,
  type EditorPaneMsg,
  type Placement,
} from "#ui/editor-pane/model.ts";
import { update } from "#ui/editor-pane/update.ts";

const FILE = "/w/a.ts";
const SAVE = "editor-save";

beforeEach(() => {
  resetAll();
  seatPane();
});

/** Mounts the pane on a file that holds `text`, and lets it load. */
async function open(text = "one\n"): Promise<ScriptedHost> {
  fake.world.files.set(FILE, text);
  return mountPane({ path: FILE, on: null });
}

/** The labels drawn in the Save button, or undefined when the header has none. */
function saveLabel(host: ScriptedHost): string[] | undefined {
  const button = byId(drawn(host), SAVE);
  return button === undefined ? undefined : texts(button);
}

describe("the Save button while the text is unsaved", () => {
  it("is not drawn for a file just opened", async () => {
    const host = await open();
    assert.equal(saveLabel(host), undefined);
    assert.equal(showsUnsaved(host), false);
  });

  it("is drawn beside the unsaved mark after one edit", async () => {
    const host = await open();
    await typeInto(host, "two\n");
    assert.deepEqual(saveLabel(host), ["Save"]);
    assert.equal(showsUnsaved(host), true);
    const shown = texts(drawn(host));
    assert.ok(shown.indexOf("●") < shown.indexOf("Save"), "the mark comes before the button");
  });

  it("is not drawn again once the text is the file's, by an edit back", async () => {
    const host = await open();
    await typeInto(host, "two\n");
    await typeInto(host, "one\n");
    assert.equal(saveLabel(host), undefined);
  });
});

describe("pressing Save", () => {
  it("asks the write the save key asks, of the same text over the same file, and the button goes once it is saved", async () => {
    const byKey = await open();
    await typeInto(byKey, "two\n");
    const action = callArgs(byId(drawn(byKey), "editor"), "on_action")?.[1] as (event: object, cx: object) => void;
    action({}, eventContext(byKey));
    await work(byKey);
    const keyWrites = [...fake.writes];
    assert.equal(keyWrites.length, 1);

    resetAll();
    seatPane();
    const byButton = await open();
    await typeInto(byButton, "two\n");
    assert.deepEqual(saveLabel(byButton), ["Save"]);
    await click(byButton, SAVE);
    assert.deepEqual(fake.writes, keyWrites);
    assert.deepEqual(fake.writes, [{ path: FILE, text: "two\n", expected: "one\n" }]);
    assert.equal(saveLabel(byButton), undefined);
    assert.equal(showsUnsaved(byButton), false);
  });

  it("asks one write when it is pressed twice, and the save key after it, while the first write is in flight", async () => {
    const host = await open();
    await typeInto(host, "two\n");
    const press = callArgs(byId(drawn(host), SAVE), "on_click")?.[0] as (event: object, cx: object) => void;
    const action = callArgs(byId(drawn(host), "editor"), "on_action")?.[1] as (event: object, cx: object) => void;
    let release: () => void = () => undefined;
    fake.world.writeHeld = new Promise<void>((resolve) => {
      release = resolve;
    });
    press({}, eventContext(host));
    await work(host);
    press({}, eventContext(host));
    action({}, eventContext(host));
    await work(host);
    assert.equal(saveLabel(host), undefined);
    release();
    await work(host);
    assert.deepEqual(fake.writes, [{ path: FILE, text: "two\n", expected: "one\n" }]);
    assert.equal(saveLabel(host), undefined);
    assert.equal(showsUnsaved(host), false);
    assert.deepEqual(
      texts(drawn(host)).filter((text) => text.startsWith("Could not")),
      [],
    );
  });

  it("keeps the button, with the error, when the disk refuses, and writes again when it is pressed again", async () => {
    const host = await open();
    await typeInto(host, "two\n");
    fake.world.writeFails = new Error("disk full");
    await click(host, SAVE);
    assert.ok(texts(drawn(host)).includes("Could not save: disk full"));
    assert.deepEqual(saveLabel(host), ["Save"]);
    fake.world.writeFails = undefined;
    await click(host, SAVE);
    assert.deepEqual(fake.writes, [{ path: FILE, text: "two\n", expected: "one\n" }]);
    assert.equal(saveLabel(host), undefined);
  });
});

describe("a file that cannot be saved", () => {
  it("never shows Save for a read-only file", async () => {
    const host = await open("not \uFFFD valid\n");
    assert.ok(texts(drawn(host)).includes("Not valid UTF-8 · read-only"));
    assert.equal(saveLabel(host), undefined);
  });

  it("never shows Save for a file that is not there", async () => {
    const host = await mountPane({ path: FILE, on: null });
    assert.ok(texts(drawn(host)).includes("File not found"));
    assert.equal(saveLabel(host), undefined);
  });

  it("never shows Save while the file is being read", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    fake.world.exec = async (call) => {
      if (call.command === "realpath") await gate;
      return { code: 0, stdout: call.command === "realpath" ? `${call.args[0]}\n` : "20\n", stderr: "" };
    };
    fake.world.files.set(FILE, "one\n");
    const host = await mountPane({ path: FILE, on: null });
    assert.ok(texts(drawn(host)).includes("Loading file…"));
    assert.equal(saveLabel(host), undefined);
    release();
    await work(host);
    assert.equal(saveLabel(host), undefined);
  });

  it("shows the conflict banner and no Save for a file that changed on disk, and writes nothing", async () => {
    const host = await open();
    await typeInto(host, "two\n");
    assert.deepEqual(saveLabel(host), ["Save"]);
    fake.world.files.set(FILE, "elsewhere\n");
    await click(host, SAVE);
    assert.ok(texts(drawn(host)).includes("This file changed on disk since you opened it."));
    assert.equal(saveLabel(host), undefined);
    assert.equal(showsUnsaved(host), true);
    assert.deepEqual(fake.writes, []);
  });
});

describe("the message the Save button and the save key send", () => {
  const TOKEN = "token-1";
  const EDITABLE: DocFacts = {
    status: { kind: "editable" },
    snapshot: "one",
    conflict: undefined,
    failure: undefined,
    notice: undefined,
    handOff: true,
    unlockable: false,
  };
  const placement: Placement = {
    editors: [PANE],
    claims: { [PANE]: { token: TOKEN, path: FILE } },
    focused: PANE,
    panes: [{ pane: PANE, tab: "tab-1" }],
    spaces: [{ machine: null, tabs: [{ id: "tab-1" }] }],
  };
  const THEME = { foreground: "#eeeeee", background: "#101010", raised: "#252525", border: "#2a2a2a", dim: "#777777" };

  const run = (model: EditorPaneModel, ...msgs: EditorPaneMsg[]) => driveUpdate(update, model, msgs);

  /** A pane with typed text over an editable file. */
  function typed(text = "two"): EditorPaneModel {
    const [start] = init({ path: FILE, on: null }, TOKEN);
    return run(
      start,
      { type: "themeRead", theme: THEME },
      { type: "typographyRead", typography: { sans: "Sans", mono: "Mono" } },
      { type: "placementRead", placement },
      { type: "fileLoaded", generation: 1, local: new Set(), result: { kind: "document", facts: EDITABLE } },
      { type: "fieldOpened", generation: 1 },
      { type: "textEdited", text },
    ).model;
  }

  /** The answer of the load of `generation`, and the open field after it, for the file as it is. */
  const loaded = (generation: number): EditorPaneMsg => ({
    type: "fileLoaded",
    generation,
    local: new Set(),
    result: { kind: "document", facts: EDITABLE },
  });

  const writes = (commands: readonly EditorPaneCommand[]) => commands.filter((command) => command.type === "write");

  it("asks the placement to be read, then one write of the typed text of the open generation", () => {
    const press = run(typed(), { type: "saveKeyPressed" });
    assert.deepEqual(press.commands, [{ type: "readPlacement", adopt: "save" }]);
    const read = run(press.model, { type: "placementRead", placement, adopt: "save" });
    assert.deepEqual(writes(read.commands), [{ type: "write", mode: "save", text: "two", generation: 1 }]);
  });

  it("asks no write for a file that changed on disk", () => {
    const conflicted = run(typed(), {
      type: "written",
      generation: 1,
      sent: "two",
      written: undefined,
      facts: { ...EDITABLE, conflict: { disk: "elsewhere" } },
    }).model;
    const press = run(conflicted, { type: "saveKeyPressed" });
    const read = run(press.model, { type: "placementRead", placement, adopt: "save" });
    assert.deepEqual(writes(read.commands), []);
  });

  /** The model once a save was asked and Herdr's placement read, with the write not yet answered. */
  function saving(model: EditorPaneModel = typed()): EditorPaneModel {
    return run(run(model, { type: "saveKeyPressed" }).model, { type: "placementRead", placement, adopt: "save" }).model;
  }

  const SAVED_FACTS: DocFacts = { ...EDITABLE, snapshot: "two" };
  const answered = (generation = 1): EditorPaneMsg => ({
    type: "written",
    generation,
    sent: "two",
    written: "two",
    facts: SAVED_FACTS,
  });
  const asksSave = (model: EditorPaneModel): readonly EditorPaneCommand[] =>
    writes(
      run(run(model, { type: "saveKeyPressed" }).model, { type: "placementRead", placement, adopt: "save" }).commands,
    );

  describe("while a write is in flight", () => {
    it("shows no Save and asks no second write for a second save", () => {
      const inFlight = saving();
      assert.equal(canSave(inFlight), false);
      assert.deepEqual(asksSave(inFlight), []);
    });

    it("shows Save again after the answer once the text is edited, and a press writes", () => {
      const settled = run(saving(), answered()).model;
      assert.equal(canSave(settled), false);
      const edited = run(settled, { type: "textEdited", text: "three" }).model;
      assert.equal(canSave(edited), true);
      assert.deepEqual(asksSave(edited), [{ type: "write", mode: "save", text: "three", generation: 1 }]);
    });

    it("lets a press write again after the write failed to run", () => {
      const write: EditorPaneCommand = { type: "write", mode: "save", text: "two", generation: 1 };
      const failed = run(saving(), { type: "commandFailed", command: write, error: new Error("boom") }).model;
      assert.equal(canSave(failed), true);
      assert.deepEqual(asksSave(failed), [write]);
    });

    it("lets a press write again after a write of an older generation failed to run", () => {
      const write: EditorPaneCommand = { type: "write", mode: "save", text: "two", generation: 1 };
      const reloaded = run(
        saving(),
        { type: "reloadPressed" },
        loaded(2),
        { type: "fieldOpened", generation: 2 },
        { type: "textEdited", text: "three" },
      ).model;
      const failed = run(reloaded, { type: "commandFailed", command: write, error: new Error("boom") }).model;
      assert.equal(canSave(failed), true);
    });

    it("lets a press write once the answer of a write the reload outran has arrived", () => {
      const reloaded = run(
        saving(),
        { type: "reloadPressed" },
        loaded(2),
        { type: "fieldOpened", generation: 2 },
        { type: "textEdited", text: "three" },
      ).model;
      const settled = run(reloaded, answered(1)).model;
      assert.equal(canSave(settled), true);
      assert.deepEqual(asksSave(settled), [{ type: "write", mode: "save", text: "three", generation: 2 }]);
    });

    it("refuses a second save after a reload, its load and an edit, before the old write answers", () => {
      const reloaded = run(
        saving(),
        { type: "reloadPressed" },
        loaded(2),
        { type: "fieldOpened", generation: 2 },
        { type: "textEdited", text: "three" },
      ).model;
      assert.equal(canSave(reloaded), false);
      assert.deepEqual(asksSave(reloaded), []);
    });

    it("refuses a second overwrite of a file that changed on disk", () => {
      const conflicted = run(typed(), {
        type: "written",
        generation: 1,
        sent: "two",
        written: undefined,
        facts: { ...EDITABLE, conflict: { disk: "elsewhere" } },
      }).model;
      const overwriting = run(conflicted, { type: "overwritePressed" });
      assert.deepEqual(writes(overwriting.commands), [
        { type: "write", mode: "overwrite", text: "two", generation: 1 },
      ]);
      assert.deepEqual(writes(run(overwriting.model, { type: "overwritePressed" }).commands), []);
    });
  });

  describe("a hand-off whose command fails to run", () => {
    const asksHandOff = (model: EditorPaneModel): readonly EditorPaneCommand[] =>
      run(run(model, { type: "freshPressed" }).model, {
        type: "placementRead",
        placement,
        adopt: "fresh",
      }).commands.filter((command) => command.type === "handOff");

    it("is not running any more, shows the error, and is asked again by the next press", () => {
      const handing = run(run(typed(), { type: "freshPressed" }).model, {
        type: "placementRead",
        placement,
        adopt: "fresh",
      });
      const command: EditorPaneCommand = { type: "handOff", text: "two", generation: 1 };
      assert.deepEqual(
        handing.commands.filter((asked) => asked.type === "handOff"),
        [command],
      );
      assert.equal(handing.model.handingOff, true);
      assert.deepEqual(asksHandOff(handing.model), []);

      const failed = run(handing.model, { type: "commandFailed", command, error: new Error("boom") }).model;
      assert.equal(failed.handingOff, false);
      assert.equal(failed.doc.failure, "Could not save: boom");
      assert.deepEqual(asksHandOff(failed), [command]);
    });

    it("is not running any more and shows no error when it was asked of a load a reload has since replaced", () => {
      const command: EditorPaneCommand = { type: "handOff", text: "two", generation: 1 };
      const handing = run(run(typed(), { type: "freshPressed" }).model, {
        type: "placementRead",
        placement,
        adopt: "fresh",
      }).model;
      const reloaded = run(handing, { type: "reloadPressed" }, loaded(2), { type: "fieldOpened", generation: 2 }).model;
      assert.equal(reloaded.handingOff, true);

      const failed = run(reloaded, { type: "commandFailed", command, error: new Error("boom") }).model;
      assert.equal(failed.handingOff, false);
      assert.equal(failed.doc.failure, undefined);
      assert.equal(asksHandOff(failed).length, 1);
    });
  });
});
