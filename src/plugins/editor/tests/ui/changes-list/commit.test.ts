// Test design: the Changes list's commit box as the mod ships it, mounted on the loop's scripted host over a fake Herdr and a fake git
// repository that applies the stages and the commit it is asked for, driven the way a person drives it: typing, the Commit button,
// Enter, and the confirmation dialog's answer coming back through the shared value. These pin today's behavior.
//
// | Case                    | Level                  | Scenario                                              | Asserts                                                            |
// | a commit                | mounted, scripted host | a staged file and a typed message, by button and by Enter | one commit with the message; the box emptied; the lists read again |
// | the button              | mounted                | no message, a message of spaces, a message           | drawn as pressable only with a text; a press with none commits nothing |
// | a commit that runs      | mounted                | a second press and the 10 s tick while it runs        | no second commit, no read, and the label reads Committing…         |
// | a refused commit        | mounted                | git refuses                                           | the note "Commit failed: …", the message kept, the files kept      |
// | nothing staged          | mounted                | changed files only; the dialog asked; Stage all; Always; a cut list | the dialog's props and no git write; stage then commit by paths; at once; stage everything |
// | nothing to commit       | mounted                | a clean repository                                    | the note "No changes to commit", no write, no dialog              |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { CONFIRMED_KEY } from "#list/confirm.ts";
import {
  FakeRepo,
  ROOT,
  allTexts,
  click,
  commitEnabled,
  commitField,
  commitLabel,
  fake,
  fileRows,
  focusTerminalIn,
  mountChanges,
  submit,
  type,
  work,
} from "./rig.ts";

let repo: FakeRepo;

beforeEach(() => {
  fake.resetWorld();
  focusTerminalIn(ROOT);
  repo = new FakeRepo();
  repo.install();
});

const STAGED_AND_CHANGED: FakeRepo["entries"] = [
  { xy: "M ", path: "b.ts", add: 1, del: 0 },
  { xy: " M", path: "a.ts", add: 2, del: 0 },
];

describe("a commit of the staged files", () => {
  beforeEach(() => {
    repo.entries = STAGED_AND_CHANGED.map((entry) => ({ ...entry }));
  });

  it("commits the typed message once when Commit is pressed, then lists what is left to commit", async () => {
    const host = await mountChanges();
    await type(host, "fix the parser");
    await click(host, "commit");
    assert.deepEqual(repo.commits, ["fix the parser"]);
    assert.deepEqual(repo.writes, [["commit", "-m", "fix the parser"]]);
    assert.deepEqual(
      fileRows(host).map((row) => row.key),
      ["header:changes", "changes:a.ts"],
    );
  });

  it("empties the box after a commit", async () => {
    const host = await mountChanges();
    await type(host, "fix the parser");
    await click(host, "commit");
    assert.equal(commitField(host).value(), "");
    assert.equal(commitEnabled(host), false);
  });

  it("commits the message without the spaces around it", async () => {
    const host = await mountChanges();
    await type(host, "  fix the parser \n");
    await click(host, "commit");
    assert.deepEqual(repo.commits, ["fix the parser"]);
  });

  it("commits once when Enter is pressed in the box", async () => {
    const host = await mountChanges();
    await type(host, "fix the parser");
    await submit(host);
    assert.deepEqual(repo.commits, ["fix the parser"]);
  });

  it("commits only the index: no file is staged first", async () => {
    const host = await mountChanges();
    await type(host, "fix the parser");
    await click(host, "commit");
    assert.deepEqual(
      repo.writes.map((args) => args[0]),
      ["commit"],
    );
  });

  it("reads the repository again after the commit", async () => {
    const host = await mountChanges();
    const before = repo.reads;
    await type(host, "fix the parser");
    await click(host, "commit");
    assert.equal(repo.reads, before + 1);
  });
});

describe("the commit button", () => {
  beforeEach(() => {
    repo.entries = STAGED_AND_CHANGED.map((entry) => ({ ...entry }));
  });

  it("is drawn as one that cannot be pressed while the box holds no text, and as one that can once it does", async () => {
    const host = await mountChanges();
    assert.equal(commitEnabled(host), false);
    await type(host, "x");
    assert.equal(commitEnabled(host), true);
    await type(host, "");
    assert.equal(commitEnabled(host), false);
  });

  it("commits nothing for an empty message", async () => {
    const host = await mountChanges();
    await click(host, "commit");
    await submit(host);
    assert.deepEqual(repo.writes, []);
    assert.equal(fake.overlays.length, 0);
  });

  it("commits nothing for a message of spaces and line breaks", async () => {
    const host = await mountChanges();
    await type(host, "  \n \t ");
    assert.equal(commitEnabled(host), false);
    await click(host, "commit");
    await submit(host);
    assert.deepEqual(repo.writes, []);
  });
});

describe("a commit that is running", () => {
  beforeEach(() => {
    repo.entries = STAGED_AND_CHANGED.map((entry) => ({ ...entry }));
  });

  it("reads Committing… and commits nothing more for a second press or Enter", async () => {
    const host = await mountChanges();
    await type(host, "fix the parser");
    const release = repo.holdCommit();
    await click(host, "commit");
    assert.equal(commitLabel(host), "Committing…");
    assert.equal(commitEnabled(host), false);
    await click(host, "commit");
    await submit(host);
    release();
    await work(host);
    assert.deepEqual(repo.commits, ["fix the parser"]);
    assert.equal(commitLabel(host), "Commit");
  });

  it("reads the repository again only once the commit ends, whatever the ten-second tick does meanwhile", async () => {
    const host = await mountChanges();
    await type(host, "fix the parser");
    const release = repo.holdCommit();
    await click(host, "commit");
    const reads = repo.reads;
    host.advance(10000);
    await work(host);
    assert.equal(repo.reads, reads);
    release();
    await work(host);
    assert.equal(repo.reads, reads + 1);
  });
});

describe("a commit git refuses", () => {
  beforeEach(() => {
    repo.entries = STAGED_AND_CHANGED.map((entry) => ({ ...entry }));
    repo.refuseCommit = "Aborting commit: empty ident name";
  });

  it("shows git's reason as the note, keeps the typed message and lists the same files", async () => {
    const host = await mountChanges();
    await type(host, "fix the parser");
    await click(host, "commit");
    assert.ok(allTexts(host).includes("Commit failed: Error: Aborting commit: empty ident name"));
    assert.equal(commitField(host).value(), "fix the parser");
    assert.equal(commitEnabled(host), true);
    assert.deepEqual(
      fileRows(host).map((row) => row.key),
      ["header:staged", "staged:b.ts", "header:changes", "changes:a.ts"],
    );
    assert.deepEqual(repo.commits, []);
  });

  it("commits once the cause is gone, by pressing Commit again", async () => {
    const host = await mountChanges();
    await type(host, "fix the parser");
    await click(host, "commit");
    repo.refuseCommit = undefined;
    await click(host, "commit");
    assert.deepEqual(repo.commits, ["fix the parser"]);
    assert.ok(!allTexts(host).some((text) => text.startsWith("Commit failed")));
  });
});

/** The confirmation the dialog the list opened stores when the person answers it: the dialog's own button action. */
async function confirm(host: Awaited<ReturnType<typeof mountChanges>>, which: "confirm" | "extra", seq = 1) {
  const props = fake.overlays.at(-1)?.spec["props"] as {
    action: unknown;
    extra?: { action: unknown };
  };
  fake.world.shared[CONFIRMED_KEY] = { seq, action: which === "confirm" ? props.action : props.extra?.action };
  host.invalidate();
  await work(host);
}

describe("a commit with nothing staged", () => {
  beforeEach(() => {
    repo.entries = [
      { xy: " M", path: "a.ts", add: 2, del: 0 },
      { xy: "??", path: "n.ts", add: 4 },
    ];
  });

  it("asks before staging: it opens the dialog with the message and runs no git command", async () => {
    const host = await mountChanges();
    await type(host, "fix the parser");
    await click(host, "commit");
    assert.deepEqual(repo.writes, []);
    assert.equal(fake.overlays.length, 1);
    assert.deepEqual(fake.overlays[0]?.spec, {
      mod: "editor-changes",
      kind: "dialog",
      modal: true,
      width: 420,
      height: 170,
      props: {
        role: "confirm",
        title: "Stage all and commit?",
        body: "There are no staged changes. Stage all your changes and commit them?",
        confirm: "Stage all and commit",
        tone: "solid",
        action: { kind: "commit-all", root: ROOT, on: null, message: "fix the parser", remember: false },
        extra: {
          label: "Always",
          action: { kind: "commit-all", root: ROOT, on: null, message: "fix the parser", remember: true },
        },
      },
    });
  });

  it("stages the listed files by path and then commits when the dialog is confirmed", async () => {
    const host = await mountChanges({ acceptNotifyInRender: true });
    await type(host, "fix the parser");
    await click(host, "commit");
    await confirm(host, "confirm");
    assert.deepEqual(repo.writes, [
      ["--literal-pathspecs", "add", "-A", "--", "a.ts", "n.ts"],
      ["commit", "-m", "fix the parser"],
    ]);
    assert.deepEqual(repo.commits, ["fix the parser"]);
    assert.equal(commitField(host).value(), "");
  });

  it("runs a confirmation once, however often the list is drawn after it", async () => {
    const host = await mountChanges({ acceptNotifyInRender: true });
    await type(host, "fix the parser");
    await click(host, "commit");
    await confirm(host, "confirm");
    host.invalidate();
    await work(host);
    assert.equal(repo.commits.length, 1);
  });

  it("commits without asking from then on when the dialog's Always was chosen", async () => {
    const host = await mountChanges({ acceptNotifyInRender: true });
    await type(host, "first");
    await click(host, "commit");
    await confirm(host, "extra");
    assert.deepEqual(repo.commits, ["first"]);
    repo.entries = [{ xy: " M", path: "c.ts", add: 1, del: 0 }];
    host.advance(10000);
    await work(host);
    await type(host, "second");
    await click(host, "commit");
    assert.equal(fake.overlays.length, 1, "no second dialog opens");
    assert.deepEqual(repo.commits, ["first", "second"]);
    assert.deepEqual(repo.writes.at(-2), ["--literal-pathspecs", "add", "-A", "--", "c.ts"]);
  });

  it("commits nothing when the confirmed files are gone by the time the dialog answers", async () => {
    const host = await mountChanges({ acceptNotifyInRender: true });
    await type(host, "fix the parser");
    await click(host, "commit");
    repo.entries = [];
    host.advance(10000);
    await work(host);
    await confirm(host, "confirm");
    assert.deepEqual(repo.writes, []);
    assert.ok(allTexts(host).includes("No changes to commit"));
  });

  it("never commits after a refused stage, shows the refusal and keeps the typed message", async () => {
    const host = await mountChanges({ acceptNotifyInRender: true });
    const original = fake.world.exec;
    fake.world.exec = async (call) =>
      call.command === "env" && call.args.includes("add")
        ? { code: 1, stdout: "", stderr: "add refused" }
        : original(call);
    await type(host, "fix the parser");
    await click(host, "commit");
    await confirm(host, "confirm");
    assert.deepEqual(repo.commits, []);
    assert.ok(allTexts(host).includes("Commit failed: Error: add refused"));
    assert.equal(commitField(host).value(), "fix the parser");
  });
});

describe("a commit with nothing staged and a cut list", () => {
  it("stages everything with one command when the changes listed are only the first ones and none is conflicted", async () => {
    repo.entries = Array.from({ length: 1001 }, (_, i) => ({ xy: " M", path: `f${i}.ts`, add: 1, del: 0 }));
    const host = await mountChanges({ acceptNotifyInRender: true });
    assert.ok(allTexts(host).includes("Showing the first 1,000 changed files"));
    await type(host, "fix the parser");
    await click(host, "commit");
    await confirm(host, "confirm");
    assert.deepEqual(repo.writes, [
      ["add", "-A", "--", "."],
      ["commit", "-m", "fix the parser"],
    ]);
  });
});

describe("a commit with nothing to commit", () => {
  it("shows a note and runs nothing", async () => {
    const host = await mountChanges();
    await type(host, "fix the parser");
    await click(host, "commit");
    assert.ok(allTexts(host).includes("No changes to commit"));
    assert.deepEqual(repo.writes, []);
    assert.equal(fake.overlays.length, 0);
    assert.equal(commitField(host).value(), "fix the parser");
  });
});
