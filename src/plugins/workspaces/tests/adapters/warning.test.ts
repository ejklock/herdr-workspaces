// Test design: the warning every role passes to the loop, over the stand-in for Herdr that holds files. A warning is one
// line in the window's log file, read and written back whole through the host verbs.
//
// | Case                | Scenario                                               | Asserts                                               |
// | first warning       | no log file yet                                        | the file is made with one line: time, role, message   |
// | line cap            | the file holds 200 lines, one more arrives             | the oldest is dropped, the new one is last            |
// | stale write         | another window wrote between the read and the write    | the write is tried again once from a fresh read       |
// | second stale write  | the retry is stale too                                 | the line is dropped and the next warning still lands  |
// | unreadable file     | the read rejects                                       | nothing is thrown, nothing is written                 |
// | two in a row        | two warnings with no wait between them                 | both land, in the order they were given               |
// | one deadline        | a line is read and written at once                     | exactly one wait is started for the line              |
// | deadline over retry | the first write is stale and the line is tried again   | still one wait for the line, read and write included  |
// | read never settles  | the first read gets no answer, the wait runs out       | that line is dropped; the next has its own one wait   |
// | write never settles | the first write gets no answer, the wait runs out      | that line is dropped; the next has its own one wait   |
// | too many waiting    | more warnings than the bound arrive while one is held  | the earliest land in order, the newest are dropped    |
// | room again          | the held warnings are done                             | a later warning lands                                 |
// | no wait available   | the program that waits cannot start                    | the warning is written without a deadline             |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("../ui/switcher/herdr-state-hooks.mjs", import.meta.url);
const stub = await import("../ui/switcher/herdr-state-stub.ts");
const { LOG_LINES, LOG_PENDING, roleWarning } = await import("#adapters/host.ts");

const LOG = "/users/me/.config/herdr-app/logs/workspaces.log";
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z /;

/** Lets every write the stand-in is holding finish: its calls settle in microtasks. */
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

const linesOf = (text: string | null | undefined): string[] => (text ?? "").split("\n").filter((line) => line !== "");
const logged = () => linesOf(stub.state.files[LOG]);
const withoutTime = (line: string) => line.replace(ISO, "");
/** The host verbs the log's file reads and writes used, apart from the waits that bound them. */
const fileVerbs = () => stub.calls.map((call) => call.verb).filter((verb) => verb !== "exec");
/** How many waits (`/bin/sleep` programs) were started so far. */
const waitsStarted = () => stub.calls.filter((call) => call.verb === "exec" && call.args[0] === "/bin/sleep").length;

describe("the role warning", () => {
  beforeEach(() => {
    stub.reset();
    stub.state.checkExpected = true;
    stub.state.holdSleeps = true;
  });

  it("makes the log file with one line when it is the first warning: the time, the role and the message", async () => {
    roleWarning("chrome")("1 command(s) reached the host during a render; they run after it");
    await settled();
    const lines = logged();
    assert.equal(lines.length, 1);
    assert.match(lines[0]!, ISO);
    assert.equal(withoutTime(lines[0]!), "chrome: 1 command(s) reached the host during a render; they run after it");
    assert.ok(stub.state.files[LOG]!.endsWith("\n"), "the file ends with a newline");
    assert.deepEqual(fileVerbs(), ["readTextFile", "writeTextFile"]);
    const write = stub.calls.find((call) => call.verb === "writeTextFile");
    assert.deepEqual(write?.args.slice(2), [null], "the file was absent, so the write expects no file");
  });

  it("starts exactly one wait for a line that is read and written at once", async () => {
    roleWarning("chrome")("one line");
    await settled();
    assert.equal(logged().length, 1);
    assert.equal(waitsStarted(), 1);
  });

  it("keeps one line for a message that spans lines", async () => {
    roleWarning("status")("first\nsecond");
    await settled();
    assert.deepEqual(logged().map(withoutTime), ["status: first second"]);
  });

  it("drops the oldest line when the 201st arrives", async () => {
    const earlier = Array.from({ length: LOG_LINES }, (_, i) => `2026-01-01T00:00:00.000Z old: line ${i}`);
    stub.state.files[LOG] = `${earlier.join("\n")}\n`;
    roleWarning("spaces")("newest");
    await settled();
    const lines = logged();
    assert.equal(lines.length, LOG_LINES);
    assert.equal(lines[0], earlier[1], "the oldest line is gone");
    assert.equal(withoutTime(lines.at(-1)!), "spaces: newest");
  });

  it("tries a write another window made stale once more, from a fresh read", async () => {
    let raced = false;
    stub.state.afterRead = (path) => {
      if (raced) return;
      raced = true;
      stub.state.files[path] = "2026-01-01T00:00:00.000Z other: from another window\n";
    };
    roleWarning("agents")("mine");
    await settled();
    assert.deepEqual(logged().map(withoutTime), ["other: from another window", "agents: mine"]);
    assert.deepEqual(fileVerbs(), ["readTextFile", "writeTextFile", "readTextFile", "writeTextFile"]);
    assert.equal(waitsStarted(), 1, "the retry shares the line's one wait");
  });

  it("drops the line when the second write is stale too, and the next warning is still written", async () => {
    let races = 2;
    stub.state.afterRead = (path) => {
      if (races === 0) return;
      races -= 1;
      stub.state.files[path] = `${stub.state.files[path] ?? ""}x\n`;
    };
    roleWarning("agents")("lost");
    await settled();
    assert.deepEqual(
      fileVerbs(),
      ["readTextFile", "writeTextFile", "readTextFile", "writeTextFile"],
      "tried twice and no more",
    );
    assert.equal(
      logged().some((line) => line.includes("lost")),
      false,
    );
    roleWarning("agents")("kept");
    await settled();
    assert.equal(withoutTime(logged().at(-1)!), "agents: kept");
  });

  it("throws nothing and writes nothing when the file cannot be read", async () => {
    stub.state.readFails = true;
    roleWarning("chrome")("unseen");
    await settled();
    assert.deepEqual(stub.state.files[LOG], undefined);
    assert.equal(
      stub.calls.some((call) => call.verb === "writeTextFile"),
      false,
    );
  });

  it("writes two warnings given with no wait between them, both, in order", async () => {
    const warn = roleWarning("switcher");
    warn("one");
    warn("two");
    warn("three");
    await settled();
    assert.deepEqual(logged().map(withoutTime), ["switcher: one", "switcher: two", "switcher: three"]);
  });

  it("drops a line whose read never settles once the wait runs out, and the next warning still lands", async () => {
    stub.state.readHangs = 1;
    const warn = roleWarning("agents");
    warn("lost");
    warn("kept");
    await settled();
    assert.deepEqual(logged(), [], "nothing moves while the read has no answer");
    assert.equal(waitsStarted(), 1, "the read has a wait that bounds it");
    stub.state.sleeps[0]!();
    await settled();
    assert.deepEqual(logged().map(withoutTime), ["agents: kept"]);
    assert.equal(waitsStarted(), 2, "the next line has its own single wait");
  });

  it("drops a line whose write never settles once the wait runs out, and the next warning still lands", async () => {
    stub.state.writeHangs = 1;
    const warn = roleWarning("agents");
    warn("lost");
    warn("kept");
    await settled();
    assert.deepEqual(logged(), [], "nothing moves while the write has no answer");
    assert.equal(waitsStarted(), 1, "the read and the write share one wait");
    stub.state.sleeps[0]!();
    await settled();
    assert.deepEqual(logged().map(withoutTime), ["agents: kept"]);
    assert.equal(waitsStarted(), 2, "the next line has its own single wait");
  });

  it("drops the newest warnings beyond the bound while one is held, and writes the earlier ones in order", async () => {
    let release = () => {};
    stub.state.readGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const warn = roleWarning("spaces");
    const given = Array.from({ length: LOG_PENDING + 4 }, (_, i) => `line ${i}`);
    for (const message of given) warn(message);
    release();
    await settled();
    assert.deepEqual(
      logged().map(withoutTime),
      given.slice(0, LOG_PENDING).map((message) => `spaces: ${message}`),
    );
    warn("later");
    await settled();
    assert.equal(withoutTime(logged().at(-1)!), "spaces: later", "room is free again once the held ones are done");
  });

  it("writes the warning with no deadline when the program that waits cannot be started", async () => {
    stub.state.holdSleeps = false;
    stub.state.execAnswer = () => {
      throw new Error("not installed");
    };
    roleWarning("chrome")("still logged");
    await settled();
    assert.deepEqual(logged().map(withoutTime), ["chrome: still logged"]);
  });
});
