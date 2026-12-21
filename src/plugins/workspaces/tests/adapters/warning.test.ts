// Test design: the warning every role passes to the loop, over the stand-in for Herdr that holds files. A warning is one
// line in the window's log file, read and written back whole through the host verbs; its deadline waits on the sleep of the
// view the role runs in.
//
// | Case                | Scenario                                               | Asserts                                               |
// | first warning       | no log file yet                                        | the file is made with one line: time, role, message   |
// | line cap            | the file holds 200 lines, one more arrives             | the oldest is dropped, the new one is last            |
// | stale write         | another window wrote between the read and the write    | the write is tried again once from a fresh read       |
// | second stale write  | the retry is stale too                                 | the line is dropped and the next warning still lands  |
// | unreadable file     | the read rejects                                       | nothing is thrown, nothing is written                 |
// | two in a row        | two warnings with no wait between them                 | both land, in the order they were given               |
// | one deadline        | a line is read and written at once                     | one sleep of 5000 ms is asked for the line            |
// | deadline over retry | the first write is stale and the line is tried again   | still one sleep for the line, read and write included |
// | read never settles  | the first read gets no answer, the sleep ends          | that line is dropped; the next has its own one sleep  |
// | write never settles | the first write gets no answer, the sleep ends         | that line is dropped; the next has its own one sleep  |
// | too many waiting    | more warnings than the bound arrive while one is held  | the earliest land in order, the newest are dropped    |
// | room again          | the held warnings are done                             | a later warning lands                                 |
// | the view's sleep    | the view's sleep throws                                | the warning is written without a deadline             |
// | no process          | any warning                                            | no program is run on the host to wait                 |
// | every role          | each role is mounted, then a warning is written        | the role's view gave its sleep to the log             |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { ScriptedHost } from "@herdr-ade/view-program/testing";
import type { AsyncContext } from "gpui-kit";

register("../ui/switcher/herdr-state-hooks.mjs", import.meta.url);
const stub = await import("../ui/switcher/herdr-state-stub.ts");
const { roleWarning, startWarningLog } = await import("#adapters/host.ts");

const LOG = "/users/me/.config/herdr-app/logs/workspaces.log";
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z /;

/** Lets every write the stand-in is holding finish: its calls settle in microtasks. */
const settled = () => new Promise<void>((resolve) => setImmediate(resolve));

const linesOf = (text: string | null | undefined): string[] => (text ?? "").split("\n").filter((line) => line !== "");
const logged = () => linesOf(stub.state.files[LOG]);
const withoutTime = (line: string) => line.replace(ISO, "");
/** The host verbs the log's file reads and writes used. */
const fileVerbs = () => stub.calls.map((call) => call.verb);

/** The waits the view's sleep was asked for, and the way to end each one. */
const asked: number[] = [];
const ends: (() => void)[] = [];
const viewSleep = (ms: number): Promise<void> => {
  asked.push(ms);
  return new Promise<void>((resolve) => ends.push(resolve));
};

/** A view's context as far as the log needs it. */
const contextSleeping = (sleep: (ms: number) => Promise<void>) => ({ sleep });

describe("the role warning", () => {
  beforeEach(() => {
    stub.reset();
    stub.state.checkExpected = true;
    asked.length = 0;
    ends.length = 0;
    startWarningLog(contextSleeping(viewSleep));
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

  it("asks the view's sleep for one wait of 5000 ms for a line that is read and written at once", async () => {
    roleWarning("chrome")("one line");
    await settled();
    assert.equal(logged().length, 1);
    assert.deepEqual(asked, [5000]);
  });

  it("runs no program on the host to wait", async () => {
    roleWarning("chrome")("one line");
    await settled();
    assert.equal(
      stub.calls.some((call) => call.verb === "exec"),
      false,
    );
  });

  it("keeps one line for a message that spans lines", async () => {
    roleWarning("status")("first\nsecond");
    await settled();
    assert.deepEqual(logged().map(withoutTime), ["status: first second"]);
  });

  it("drops the oldest line when the 201st arrives", async () => {
    const earlier = Array.from({ length: 200 }, (_, i) => `2026-01-01T00:00:00.000Z old: line ${i}`);
    stub.state.files[LOG] = `${earlier.join("\n")}\n`;
    roleWarning("spaces")("newest");
    await settled();
    const lines = logged();
    assert.equal(lines.length, 200);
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
    assert.deepEqual(asked, [5000], "the retry shares the line's one sleep");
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

  it("drops a line whose read never settles once the sleep ends, and the next warning still lands", async () => {
    stub.state.readHangs = 1;
    const warn = roleWarning("agents");
    warn("lost");
    warn("kept");
    await settled();
    assert.deepEqual(logged(), [], "nothing moves while the read has no answer");
    assert.deepEqual(asked, [5000], "the read has a deadline that bounds it");
    ends[0]!();
    await settled();
    assert.deepEqual(logged().map(withoutTime), ["agents: kept"]);
    assert.deepEqual(asked, [5000, 5000], "the next line has its own single sleep");
  });

  it("drops a line whose write never settles once the sleep ends, and the next warning still lands", async () => {
    stub.state.writeHangs = 1;
    const warn = roleWarning("agents");
    warn("lost");
    warn("kept");
    await settled();
    assert.deepEqual(logged(), [], "nothing moves while the write has no answer");
    assert.deepEqual(asked, [5000], "the read and the write share one sleep");
    ends[0]!();
    await settled();
    assert.deepEqual(logged().map(withoutTime), ["agents: kept"]);
    assert.deepEqual(asked, [5000, 5000], "the next line has its own single sleep");
  });

  it("drops the newest warnings beyond the bound while one is held, and writes the earlier ones in order", async () => {
    let release = () => {};
    stub.state.readGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const warn = roleWarning("spaces");
    const given = Array.from({ length: 12 }, (_, i) => `line ${i}`);
    for (const message of given) warn(message);
    release();
    await settled();
    assert.deepEqual(
      logged().map(withoutTime),
      given.slice(0, 8).map((message) => `spaces: ${message}`),
    );
    warn("later");
    await settled();
    assert.equal(withoutTime(logged().at(-1)!), "spaces: later", "room is free again once the held ones are done");
  });

  it("writes the warning with no deadline when the view's sleep throws, as a closed view's does", async () => {
    startWarningLog(
      contextSleeping(() => {
        throw new Error("the view is closed");
      }),
    );
    roleWarning("chrome")("still logged");
    await settled();
    assert.deepEqual(logged().map(withoutTime), ["chrome: still logged"]);
  });
});

describe("a role mounted whole", () => {
  // The agents and menu roles read more of Herdr than this stand-in holds; their own files in this folder mount them.
  const ROLES = ["chrome", "dialog", "folder-chooser", "group-dialog", "spaces", "status", "switcher"] as const;

  beforeEach(() => {
    stub.reset();
    asked.length = 0;
    ends.length = 0;
    startWarningLog(
      contextSleeping(() => {
        throw new Error("the log has no sleep yet");
      }),
    );
  });

  for (const role of ROLES) {
    it(`gives the log the sleep of the ${role} view when it starts`, async () => {
      const { default: Role } = await import(`#roles/${role}.ts`);
      const Probe = class extends (Role as new () => { init(props: unknown, cx: AsyncContext): void }) {
        override init(props: unknown, cx: AsyncContext): void {
          super.init(props, Object.assign(Object.create(cx) as AsyncContext, { sleep: viewSleep }));
        }
      };
      const host = new ScriptedHost(Probe as never, {}, {}, []);
      host.settle();
      roleWarning(role)("written after the view started");
      await settled();
      assert.deepEqual(asked, [5000]);
      assert.equal(
        logged().some((line) => line.includes("written after the view started")),
        true,
      );
    });
  }
});
