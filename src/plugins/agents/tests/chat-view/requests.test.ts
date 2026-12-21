import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { RequestDesk } from "../../src/chat-view/requests.ts";
import type { HcAnswer } from "../../src/chat-view/composer.ts";
import type { AgentRequest, RequestAdapter } from "../../src/port/request.ts";

// Reading what the agent waits for, and answering it only while the terminal still shows that same request. `hc` and the
// adapter are fakes: the adapter reads a screen whose text is the request's identity ("request:a"), with the agent's
// highlight after an at sign ("request:a@2"), and answers every choice with one key.

const request = (same: string, cursor = 0): AgentRequest => ({
  kind: "permission",
  title: "Bash command",
  detail: undefined,
  subject: ["rm -rf build"],
  question: "Proceed?",
  options: [{ label: "Yes", description: undefined, ticked: undefined, chosen: false }],
  cursor,
  same,
});

/** Reads "request:<same>[@<cursor>]". */
const readFake = (screen: string): AgentRequest | undefined => {
  if (!screen.startsWith("request:")) return undefined;
  const [same = "", cursor = "0"] = screen.slice("request:".length).split("@");
  return request(same, Number(cursor));
};

const adapter: RequestAdapter = {
  read: readFake,
  keys: (_request, answer) => (answer.kind === "choose" ? [{ keys: [String(answer.option + 1)] }] : undefined),
};

/** No wait between readings, so the tests run at once. */
const sleep = async (): Promise<void> => undefined;

/** A fake `hc`: `read` prints the screen given, every call is logged, `keys` answers with the code given. */
function fakeHc(screens: string[], keysCode = 0): { hc: (args: string[]) => Promise<HcAnswer>; calls: string[][] } {
  const calls: string[][] = [];
  const hc = async (args: string[]): Promise<HcAnswer> => {
    calls.push(args);
    if (args[0] === "read") return { code: 0, stdout: screens.shift() ?? "", stderr: "" };
    if (args[0] === "keys") return { code: keysCode, stdout: "", stderr: keysCode === 0 ? "" : "no such terminal" };
    return { code: 1, stdout: "", stderr: "unexpected" };
  };
  return { hc, calls };
}

describe("RequestDesk.look", () => {
  it("reads the request off the terminal's screen through its adapter", async () => {
    const { hc, calls } = fakeHc(["request:a"]);
    const desk = new RequestDesk({ hc, adapterFor: () => adapter, sleep });
    assert.deepEqual(await desk.look("t1", []), request("a"));
    assert.deepEqual(calls, [["read", "t1"]]);
  });

  it("reads nothing for a terminal with no adapter, a screen with no request, or a screen hc cannot read", async () => {
    assert.equal(
      await new RequestDesk({ hc: fakeHc(["request:a"]).hc, adapterFor: () => undefined, sleep }).look("t1", []),
      undefined,
    );
    assert.equal(
      await new RequestDesk({ hc: fakeHc(["a prompt"]).hc, adapterFor: () => adapter, sleep }).look("t1", []),
      undefined,
    );
    const failing = async (): Promise<HcAnswer> => ({ code: 1, stdout: "", stderr: "gone" });
    assert.equal(await new RequestDesk({ hc: failing, adapterFor: () => adapter, sleep }).look("t1", []), undefined);
    const throwing = async (): Promise<HcAnswer> => Promise.reject(new Error("no hc"));
    assert.equal(await new RequestDesk({ hc: throwing, adapterFor: () => adapter, sleep }).look("t1", []), undefined);
  });
});

describe("RequestDesk.answer", () => {
  it("sends the answer's keys when the screen still shows the same request", async () => {
    const { hc, calls } = fakeHc(["request:a"]);
    const outcome = await new RequestDesk({ hc, adapterFor: () => adapter, sleep }).answer(
      "t1",
      request("a"),
      { kind: "choose", option: 0 },
      [],
    );
    assert.deepEqual(outcome, { kind: "sent" });
    assert.deepEqual(calls, [
      ["read", "t1"],
      ["keys", "t1", "1"],
    ]);
  });

  it("sends nothing when the screen shows another request, or none", async () => {
    for (const screen of ["request:b", "a prompt"]) {
      const { hc, calls } = fakeHc([screen]);
      const outcome = await new RequestDesk({ hc, adapterFor: () => adapter, sleep }).answer(
        "t1",
        request("a"),
        { kind: "choose", option: 0 },
        [],
      );
      assert.deepEqual(outcome, { kind: "changed" }, screen);
      assert.deepEqual(calls, [["read", "t1"]], screen);
    }
  });

  it("sends nothing when the screen cannot be read", async () => {
    const calls: string[][] = [];
    const hc = async (args: string[]): Promise<HcAnswer> => {
      calls.push(args);
      return { code: 1, stdout: "", stderr: "gone" };
    };
    assert.deepEqual(
      await new RequestDesk({ hc, adapterFor: () => adapter, sleep }).answer(
        "t1",
        request("a"),
        { kind: "choose", option: 0 },
        [],
      ),
      { kind: "changed" },
    );
    assert.deepEqual(calls, [["read", "t1"]]);
  });

  it("refuses an answer the adapter cannot give, and sends nothing", async () => {
    const { hc, calls } = fakeHc(["request:a"]);
    assert.deepEqual(
      await new RequestDesk({ hc, adapterFor: () => adapter, sleep }).answer(
        "t1",
        request("a"),
        { kind: "dismiss" },
        [],
      ),
      { kind: "refused" },
    );
    assert.deepEqual(calls, [["read", "t1"]]);
  });

  it("says why when hc keys fails", async () => {
    const { hc } = fakeHc(["request:a"], 1);
    assert.deepEqual(
      await new RequestDesk({ hc, adapterFor: () => adapter, sleep }).answer(
        "t1",
        request("a"),
        { kind: "choose", option: 0 },
        [],
      ),
      { kind: "failed", reason: "no such terminal" },
    );
  });

  it("takes the keys from the screen read just before, not from the card's copy of the request", async () => {
    const { hc, calls } = fakeHc(["request:a@2"]);
    const fromHighlight: RequestAdapter = { read: readFake, keys: (now) => [{ keys: [`from-${String(now.cursor)}`] }] };
    const outcome = await new RequestDesk({ hc, adapterFor: () => fromHighlight, sleep }).answer(
      "t1",
      request("a", 0),
      { kind: "choose", option: 0 },
      [],
    );
    assert.deepEqual(outcome, { kind: "sent" });
    assert.deepEqual(calls, [
      ["read", "t1"],
      ["keys", "t1", "from-2"],
    ]);
  });

  /** Opens the own-words field with "4", then types once the screen shows the highlight on it (at 3). */
  const ownWords: RequestAdapter = {
    read: readFake,
    keys: () => [{ keys: ["4"] }, { keys: ["3", "space", "d", "enter"], when: (now) => now.cursor === 3 }],
  };

  it("sends a later step only once the screen shows what it waits for", async () => {
    const { hc, calls } = fakeHc(["request:a", "request:a", "request:a@3"]);
    const outcome = await new RequestDesk({ hc, adapterFor: () => ownWords, sleep }).answer(
      "t1",
      request("a"),
      { kind: "own", text: "3 d" },
      [],
    );
    assert.deepEqual(outcome, { kind: "sent" });
    assert.deepEqual(calls, [
      ["read", "t1"],
      ["keys", "t1", "4"],
      ["read", "t1"],
      ["read", "t1"],
      ["keys", "t1", "3", "space", "d", "enter"],
    ]);
  });

  it("sends nothing more, and says the request changed, when the screen never shows what a step waits for", async () => {
    const calls: string[][] = [];
    const hc = async (args: string[]): Promise<HcAnswer> => {
      calls.push(args);
      return { code: 0, stdout: args[0] === "read" ? "request:a" : "", stderr: "" };
    };
    const outcome = await new RequestDesk({ hc, adapterFor: () => ownWords, sleep }).answer(
      "t1",
      request("a"),
      { kind: "own", text: "3 d" },
      [],
    );
    assert.deepEqual(outcome, { kind: "changed" });
    assert.deepEqual(
      calls.filter((call) => call[0] === "keys"),
      [["keys", "t1", "4"]],
    );
    assert.ok(calls.length < 60, "the wait is bounded");
  });

  it("refuses for a terminal with no adapter", async () => {
    const { hc, calls } = fakeHc(["request:a"]);
    assert.deepEqual(
      await new RequestDesk({ hc, adapterFor: () => undefined, sleep }).answer(
        "t1",
        request("a"),
        { kind: "choose", option: 0 },
        [],
      ),
      { kind: "refused" },
    );
    assert.deepEqual(calls, []);
  });

  it("gives the dialog its Escape while the screen shows the own-words field open, empty or holding words", async () => {
    const escaping: RequestAdapter = {
      read: readFake,
      keys: (_now, answer) => (answer.kind === "dismiss" ? [{ keys: ["escape"] }] : undefined),
    };
    for (const screen of ["request:a@3", "request:a"]) {
      const { hc, calls } = fakeHc([screen]);
      const outcome = await new RequestDesk({ hc, adapterFor: () => escaping, sleep }).answer(
        "t1",
        request("a", 3),
        { kind: "dismiss" },
        [],
      );
      assert.deepEqual(outcome, { kind: "sent" }, screen);
      assert.deepEqual(
        calls,
        [
          ["read", "t1"],
          ["keys", "t1", "escape"],
        ],
        screen,
      );
    }
  });
});
