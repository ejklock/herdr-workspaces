// Test design: the Edit button in the editor pane's header, through the pane as the mod ships it (mounted on the scripted host over a
// fake Herdr whose machine "far-box" holds the files and answers the remote write) and through `update` as a table of messages.
//
// | Case                    | Level   | Scenario                                                          | Asserts                                                                        |
// | a file on another box   | mounted | a valid text file opened from a machine that is not this one      | Edit and no Save, the reason in the header, the field read-only                |
// | the press               | mounted | Edit, then typing, then Save                                      | Edit goes, the field is editable on the same text, Save shows once the text changes, one remote write of the typed text expecting the opened text, nothing written here |
// | a changed file          | mounted | the file changes on the machine after it was opened, then Save    | the conflict banner shows, Save goes, the machine's file is as the other writer left it |
// | a second press          | mounted | Edit pressed again after it was answered, with text typed         | nothing is asked and the typed text stays                                      |
// | no way in               | mounted | not valid UTF-8, too large, local read-only (also a small valid file whose path cannot be resolved) or editable, missing, loading | never an Edit button |
// | the message             | update  | Edit for each kind of file, and the answer of the unlock          | one unlock for the remote read-only file, none for the others; the answer reopens the field editable once, an older or repeated answer changes nothing |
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
  fieldOf,
  mountPane,
  resetAll,
  seatPane,
  showsUnsaved,
  texts,
  type as typeInto,
  work,
} from "./rig.ts";
import { REMOTE_EDIT_LIMIT, posixCksum } from "#editor/remote-write.ts";
import {
  canSave,
  init,
  type DocFacts,
  type EditorPaneModel,
  type EditorPaneMsg,
  type Placement,
} from "#ui/editor-pane/model.ts";
import { update } from "#ui/editor-pane/update.ts";

const FILE = "/srv/app/a.ts";
const MACHINE = "far-box";
const EDIT = "editor-edit";
const SAVE = "editor-save";
const REASON = "File on another machine · read-only";

type ExecCall = Parameters<NonNullable<typeof fake.world.exec>>[0];

/** What the machine was asked to run for a write: where, the path, the expected checksum and the text the chunks carry. */
type RemoteWrite = { on: unknown; path: string; expected: string; text: string };

let remoteWrites: RemoteWrite[] = [];

beforeEach(() => {
  resetAll();
  seatPane();
  remoteWrites = [];
});

/** Makes the machine answer a write as the real script does: a conflict unless the file holds the expected text, else the file takes the text. */
function serveRemoteWrites(): void {
  fake.world.exec = (call: ExecCall) => {
    const [flag, , , path = "", expected = "", ...chunks] = call.args;
    if (call.command !== "sh" || flag !== "-c" || call.options === undefined)
      return { code: 0, stdout: "", stderr: "" };
    const text = Buffer.from(chunks.join(""), "base64").toString("utf8");
    remoteWrites.push({ on: (call.options as { on?: unknown }).on, path, expected, text });
    const disk = fake.world.files.get(path) ?? null;
    if ((disk === null ? "" : posixCksum(disk)) !== expected) return { code: 75, stdout: "", stderr: "" };
    fake.world.files.set(path, text);
    return { code: 0, stdout: "", stderr: "" };
  };
}

/** Mounts the pane on a file of the machine `far-box` that holds `text`, and lets it load. */
async function openRemote(text = "one\n"): Promise<ScriptedHost> {
  serveRemoteWrites();
  fake.world.files.set(FILE, text);
  return mountPane({ path: FILE, on: MACHINE });
}

/** The labels drawn in the button with this id, or undefined when the header has none. */
function labelOf(host: ScriptedHost, id: string): string[] | undefined {
  const button = byId(drawn(host), id);
  return button === undefined ? undefined : texts(button);
}

describe("the Edit button of a file on another machine", () => {
  it("shows Edit and no Save, says why the file is read-only, and holds the field read-only", async () => {
    const host = await openRemote();
    assert.deepEqual(labelOf(host, EDIT), ["Edit"]);
    assert.equal(labelOf(host, SAVE), undefined);
    assert.ok(texts(drawn(host)).includes(REASON));
    assert.equal(fieldOf(host)?.options.readonly, true);
  });

  it("makes the field editable on the same text when it is pressed, and Edit goes", async () => {
    const host = await openRemote("one\n");
    await click(host, EDIT);
    assert.equal(labelOf(host, EDIT), undefined);
    assert.equal(texts(drawn(host)).includes(REASON), false);
    assert.equal(fieldOf(host)?.options.readonly, false);
    assert.equal(fieldOf(host)?.options.value, "one\n");
    assert.equal(labelOf(host, SAVE), undefined);
    assert.equal(showsUnsaved(host), false);
  });

  it("shows Save once the text is typed, and Save writes the typed text on that machine expecting the opened text", async () => {
    const host = await openRemote("one\n");
    await click(host, EDIT);
    await typeInto(host, "two\n");
    assert.deepEqual(labelOf(host, SAVE), ["Save"]);
    assert.equal(showsUnsaved(host), true);
    await click(host, SAVE);
    assert.deepEqual(remoteWrites, [{ on: MACHINE, path: FILE, expected: posixCksum("one\n"), text: "two\n" }]);
    assert.equal(fake.world.files.get(FILE), "two\n");
    assert.deepEqual(fake.writes, []);
    assert.equal(labelOf(host, SAVE), undefined);
    assert.equal(showsUnsaved(host), false);
  });

  it("shows the conflict banner and writes nothing when the file changed on that machine after it was opened", async () => {
    const host = await openRemote("one\n");
    await click(host, EDIT);
    await typeInto(host, "two\n");
    fake.world.files.set(FILE, "elsewhere\n");
    await click(host, SAVE);
    assert.ok(texts(drawn(host)).includes("This file changed on disk since you opened it."));
    assert.equal(labelOf(host, SAVE), undefined);
    assert.equal(showsUnsaved(host), true);
    assert.equal(fake.world.files.get(FILE), "elsewhere\n");
    assert.deepEqual(fake.writes, []);
  });

  it("asks nothing when Edit is pressed again after it was answered, and keeps the typed text", async () => {
    const host = await openRemote("one\n");
    const press = callArgs(byId(drawn(host), EDIT), "on_click")?.[0] as (event: object, cx: object) => void;
    press({}, eventContext(host));
    await work(host);
    await typeInto(host, "two\n");
    const field = fieldOf(host);
    const asked = fake.execCalls.length;
    press({}, eventContext(host));
    await work(host);
    assert.equal(fake.execCalls.length, asked);
    assert.equal(fieldOf(host), field);
    assert.equal(fieldOf(host)?.value(), "two\n");
    assert.deepEqual(labelOf(host, SAVE), ["Save"]);
  });
});

describe("a file that gets no Edit button", () => {
  it("is not offered for a file on another machine that is not valid UTF-8", async () => {
    const host = await openRemote("not \uFFFD valid\n");
    assert.ok(texts(drawn(host)).includes("Not valid UTF-8 · read-only"));
    assert.equal(labelOf(host, EDIT), undefined);
  });

  it("is not offered for a file on another machine that is too large", async () => {
    const host = await openRemote("a".repeat(REMOTE_EDIT_LIMIT + 1));
    assert.ok(texts(drawn(host)).includes("File too large to edit on another machine · read-only"));
    assert.equal(labelOf(host, EDIT), undefined);
  });

  it("is not offered for a read-only file on this machine", async () => {
    fake.world.files.set("/w/a.ts", "not \uFFFD valid\n");
    const host = await mountPane({ path: "/w/a.ts", on: null });
    assert.ok(texts(drawn(host)).includes("Not valid UTF-8 · read-only"));
    assert.equal(labelOf(host, EDIT), undefined);
  });

  it("is not offered for a small valid text file on this machine whose path cannot be resolved", async () => {
    fake.world.exec = (call: ExecCall) => ({ code: call.command === "realpath" ? 1 : 0, stdout: "", stderr: "" });
    fake.world.files.set("/w/a.ts", "one\n");
    const host = await mountPane({ path: "/w/a.ts", on: null });
    assert.ok(texts(drawn(host)).includes("Could not resolve the file path · read-only"));
    assert.equal(fieldOf(host)?.options.readonly, true);
    assert.equal(labelOf(host, EDIT), undefined);
  });

  it("is not offered for an editable file on this machine", async () => {
    fake.world.files.set("/w/a.ts", "one\n");
    const host = await mountPane({ path: "/w/a.ts", on: null });
    assert.equal(fieldOf(host)?.options.readonly, false);
    assert.equal(labelOf(host, EDIT), undefined);
  });

  it("is not offered for a file on another machine that is not there", async () => {
    serveRemoteWrites();
    const host = await mountPane({ path: FILE, on: MACHINE });
    assert.ok(texts(drawn(host)).includes("File not found"));
    assert.equal(labelOf(host, EDIT), undefined);
  });

  it("is not offered while the file is being read, and is once it is read", async () => {
    let release: () => void = () => undefined;
    fake.world.readHeld = new Promise<void>((resolve) => {
      release = resolve;
    });
    const host = await openRemote("one\n");
    assert.ok(texts(drawn(host)).includes("Loading file…"));
    assert.equal(labelOf(host, EDIT), undefined);
    release();
    await work(host);
    assert.deepEqual(labelOf(host, EDIT), ["Edit"]);
  });
});

describe("the message the Edit button sends", () => {
  const TOKEN = "[MASKED by secret-mask: original value hidden for security]";
  const REMOTE: DocFacts = {
    status: { kind: "readonly", message: REASON },
    snapshot: "one\n",
    conflict: undefined,
    failure: undefined,
    notice: undefined,
    handOff: false,
    unlockable: true,
  };
  const UNLOCKED: DocFacts = { ...REMOTE, status: { kind: "editable" }, unlockable: false };
  const placement: Placement = {
    editors: [PANE],
    claims: { [PANE]: { token: TOKEN, path: FILE } },
    focused: PANE,
    panes: [{ pane: PANE, tab: "tab-1" }],
    spaces: [{ machine: MACHINE, tabs: [{ id: "tab-1" }] }],
  };
  const THEME = { foreground: "#eeeeee", background: "#101010", raised: "#252525", border: "#2a2a2a", dim: "#777777" };

  const run = (model: EditorPaneModel, ...msgs: EditorPaneMsg[]) => driveUpdate(update, model, msgs);

  /** A pane whose first load answered with `facts`, its field open. */
  function loaded(facts: DocFacts): EditorPaneModel {
    const [start] = init({ path: FILE, on: MACHINE }, TOKEN);
    return run(
      start,
      { type: "themeRead", theme: THEME },
      { type: "placementRead", placement },
      { type: "fileLoaded", generation: 1, local: new Set(), result: { kind: "document", facts } },
      { type: "fieldOpened", generation: 1 },
    ).model;
  }

  it("asks one unlock of the open generation for a file on another machine that is read-only for that reason", () => {
    const press = run(loaded(REMOTE), { type: "editPressed" });
    assert.deepEqual(press.commands, [{ type: "unlock", generation: 1 }]);
  });

  const others: readonly [string, DocFacts][] = [
    [
      "a file that cannot travel",
      { ...REMOTE, status: { kind: "readonly", message: "Not valid UTF-8 · read-only" }, unlockable: false },
    ],
    [
      "a read-only file here",
      {
        ...REMOTE,
        status: { kind: "readonly", message: "File too large to edit safely · read-only" },
        unlockable: false,
      },
    ],
    ["an editable file", { ...REMOTE, status: { kind: "editable" }, unlockable: false }],
    ["a missing file", { ...REMOTE, status: { kind: "unavailable", message: "File not found" }, unlockable: false }],
    ["a file being read", { ...REMOTE, status: { kind: "loading" }, unlockable: false }],
  ];
  for (const [name, facts] of others) {
    it(`asks nothing and changes nothing for ${name}`, () => {
      const model = loaded(facts);
      const press = run(model, { type: "editPressed" });
      assert.deepEqual(press.commands, []);
      assert.equal(press.model, model);
    });
  }

  it("asks nothing for a pane that has not loaded its file", () => {
    const [start] = init({ path: FILE, on: MACHINE }, TOKEN);
    const press = run(start, { type: "editPressed" });
    assert.deepEqual(press.commands, []);
    assert.equal(press.model, start);
  });

  it("reopens the field editable on the same text when the unlock is answered", () => {
    const done = run(loaded(REMOTE), { type: "unlocked", generation: 1, facts: UNLOCKED });
    assert.deepEqual(done.model.doc, UNLOCKED);
    assert.equal(done.model.text, "one\n");
    const opened = done.commands.flatMap((command) => (command.type === "openField" ? [command] : []));
    assert.equal(opened.length, 1);
    assert.equal(opened[0]?.generation, 1);
    assert.equal(opened[0]?.options.readonly, false);
    assert.equal(opened[0]?.options.value, "one\n");
  });

  it("shows no unsaved changes right after the unlock, and Save once the text changes", () => {
    const unlocked = run(loaded(REMOTE), { type: "unlocked", generation: 1, facts: UNLOCKED }).model;
    assert.equal(canSave(unlocked), false);
    assert.equal(canSave(run(unlocked, { type: "textEdited", text: "two\n" }).model), true);
  });

  it("asks nothing for a second press once the unlock was answered", () => {
    const unlocked = run(loaded(REMOTE), { type: "unlocked", generation: 1, facts: UNLOCKED }).model;
    assert.deepEqual(run(unlocked, { type: "editPressed" }).commands, []);
  });

  it("ignores the answer of an unlock of an older load", () => {
    const reloaded = run(loaded(REMOTE), { type: "reloadPressed" }).model;
    const late = run(reloaded, { type: "unlocked", generation: 1, facts: UNLOCKED });
    assert.deepEqual(late.commands, []);
    assert.equal(late.model, reloaded);
  });

  it("ignores a second answer, so the text typed since is not replaced", () => {
    const unlocked = run(loaded(REMOTE), { type: "unlocked", generation: 1, facts: UNLOCKED }).model;
    const typed = run(unlocked, { type: "fieldOpened", generation: 1 }, { type: "textEdited", text: "two\n" }).model;
    const again = run(typed, { type: "unlocked", generation: 1, facts: UNLOCKED });
    assert.deepEqual(again.commands, []);
    assert.equal(again.model, typed);
  });
});
