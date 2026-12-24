// Test design: what the Changes list shows while it reads: a place it read before is drawn at once and read anew. The mod's entry is
// mounted on the loop's scripted host over a fake Herdr and a fake git repository whose reads a test can hold; the rules of what is
// kept, and of an answer that comes late, run as tables of `update`.
//
// | Case                  | Level                  | Scenario                                                        | Asserts                                                |
// | a space shown again   | mounted                | the focus goes to another folder and back, the read held        | the first folder's files, not the other's              |
// | a place left behind   | mounted                | the focus moves while the read is held                          | the new place is read at once; the late answer changes nothing |
// | the logs              | update                 | a place shown again                                             | the read is told the logs it need not read             |
// | a read that fails     | update                 | of a place shown again; of the place already shown              | nothing of the earlier visit stays; the files stay     |
// | no repository any more | update                | a place shown again that holds none                             | it is forgotten                                        |
// | how many are kept     | function               | eight, nine, and the oldest read again                          | the one read longest ago goes                          |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { FakeRepo, ROOT, fake, fileRows, focusTerminalIn, mountChanges, work } from "./rig.ts";
import { HERE, START, after, commandsOf, read } from "./loading.ts";
import {
  keeping,
  placeKey,
  type ChangesMsg,
  type Kept,
  type KeptRepositories,
  type Place,
} from "#ui/changes-list/model.ts";

let repo: FakeRepo;

beforeEach(() => {
  fake.resetWorld();
  focusTerminalIn(ROOT);
  repo = new FakeRepo();
  repo.install();
  repo.entries = [{ xy: " M", path: "a.ts", add: 1, del: 0 }];
});

type Host = Awaited<ReturnType<typeof mountChanges>>;

const keys = (host: Host) => fileRows(host).map((row) => row.key);

const A_FILES = ["header:changes", "changes:a.ts"];
const B_FILES = ["header:changes", "changes:b.ts"];

/** Moves the focus to a terminal in another folder and draws. */
async function moveTo(host: Host, folder: string): Promise<void> {
  focusTerminalIn(folder);
  host.invalidate();
  await work(host);
}

describe("another space is shown", () => {
  it("draws a folder shown before at once, with its own files", async () => {
    const host = await mountChanges();
    repo.entries = [{ xy: " M", path: "b.ts", add: 1, del: 0 }];
    await moveTo(host, "/elsewhere");
    assert.deepEqual(keys(host), B_FILES);
    const release = repo.holdReads();
    await moveTo(host, ROOT);
    assert.deepEqual(keys(host), A_FILES);
    release();
  });

  it("reads the new folder at once while a read runs, and drops the answer of the one it left", async () => {
    const releaseFirst = repo.holdReads();
    const host = await mountChanges();
    assert.equal(repo.reads, 1);
    const releaseSecond = repo.holdReads();
    await moveTo(host, "/elsewhere");
    assert.equal(repo.reads, 2);
    releaseFirst();
    await work(host);
    assert.deepEqual(keys(host), ["header:changes", "empty:changes"]);
    releaseSecond();
    await work(host);
    assert.deepEqual(keys(host), A_FILES);
  });
});

/** The messages of a read that asked for no page of the graph, whose section starts folded. */
const foldedGraph = (msgs: readonly ChangesMsg[]): ChangesMsg[] =>
  msgs.map((msg) => (msg.type === "loaded" ? { ...msg, graphPages: 0 } : msg));

describe("a place shown again", () => {
  const FILE = { path: "a.ts", status: "M", add: 1, del: 0 };
  const there: Place = { cwd: "/elsewhere", on: null };
  /** The list back at the first place after a visit to another, its read running. */
  const back = after(START, foldedGraph(read({ changes: [FILE] })), read({ cwd: "/elsewhere" }), {
    type: "placeRead",
    place: HERE,
  });
  const failure = (place: Place) =>
    ({
      type: "commandFailed",
      command: {
        type: "read",
        cwd: place.cwd ?? "",
        on: place.on,
        context: placeKey(place),
        graphPages: 1,
        commitPages: 1,
        known: undefined,
        probe: false,
      },
      error: "unreachable",
    }) as const;

  it("asks for the logs only if its refs moved", () => {
    assert.deepEqual(back.model.repository.changes, [FILE]);
    assert.equal(commandsOf(back.commands, "read").at(-1)?.known, "fingerprint");
  });

  it("shows only the reason when its read fails", () => {
    const { repository, loading } = after(back.model, failure(HERE)).model;
    assert.deepEqual(
      [repository.changes, repository.root, repository.error, loading],
      [[], null, "unreachable", false],
    );
  });

  it("keeps the files of the place already shown when a later read fails", () => {
    const again = after(
      back.model,
      read({ changes: [FILE] }),
      { type: "refreshAsked", place: HERE, shown: true },
      failure(HERE),
    );
    assert.deepEqual(again.model.repository.changes, [FILE]);
  });

  it("goes on reading when the read of the place it left fails", () => {
    assert.equal(after(back.model, failure(there)).model, back.model);
  });

  it("is forgotten once it holds no repository", () => {
    const gone = after(back.model, read({ root: null }));
    assert.deepEqual([...gone.model.kept.keys()], [placeKey(there)]);
  });
});

describe("how many places are kept", () => {
  const one: Kept = { repository: START.repository, known: undefined };
  const eight = Array.from({ length: 8 }, (_, i) => String(i)).reduce<KeptRepositories>(
    (kept, name) => keeping(kept, name, one),
    new Map(),
  );

  it("keeps eight, and drops the one read longest ago for a ninth", () => {
    assert.equal(eight.size, 8);
    assert.deepEqual([...keeping(eight, "8", one).keys()], ["1", "2", "3", "4", "5", "6", "7", "8"]);
  });

  it("counts a place read again as the newest", () => {
    assert.deepEqual([...keeping(keeping(eight, "0", one), "8", one).keys()], ["2", "3", "4", "5", "6", "7", "0", "8"]);
  });
});
