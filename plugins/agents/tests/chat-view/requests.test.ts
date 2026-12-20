import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { RequestDesk } from "../../src/chat-view/requests.ts";
import type { HcAnswer } from "../../src/chat-view/composer.ts";
import type { AgentRequest, RequestAdapter } from "../../src/port/request.ts";

// Reading what the agent waits for, and answering it only while the terminal still shows that same request. `hc` and the
// adapter are fakes: the adapter reads a screen whose text is the request's identity, and answers every choice with one key.

const request = (same: string): AgentRequest => ({
  kind: "permission",
  title: "Bash command",
  detail: undefined,
  subject: ["rm -rf build"],
  question: "Proceed?",
  options: [{ label: "Yes", description: undefined, ticked: undefined, chosen: false }],
  cursor: 0,
  same,
});

const adapter: RequestAdapter = {
  read: screen => (screen.startsWith("request:") ? request(screen.slice("request:".length)) : undefined),
  keys: (_request, answer) => (answer.kind === "choose" ? [String(answer.option + 1)] : undefined),
};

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
    const desk = new RequestDesk({ hc, adapterFor: () => adapter });
    assert.deepEqual(await desk.look("t1", []), request("a"));
    assert.deepEqual(calls, [["read", "t1"]]);
  });

  it("reads nothing for a terminal with no adapter, a screen with no request, or a screen hc cannot read", async () => {
    assert.equal(await new RequestDesk({ hc: fakeHc(["request:a"]).hc, adapterFor: () => undefined }).look("t1", []), undefined);
    assert.equal(await new RequestDesk({ hc: fakeHc(["a prompt"]).hc, adapterFor: () => adapter }).look("t1", []), undefined);
    const failing = async (): Promise<HcAnswer> => ({ code: 1, stdout: "", stderr: "gone" });
    assert.equal(await new RequestDesk({ hc: failing, adapterFor: () => adapter }).look("t1", []), undefined);
    const throwing = async (): Promise<HcAnswer> => Promise.reject(new Error("no hc"));
    assert.equal(await new RequestDesk({ hc: throwing, adapterFor: () => adapter }).look("t1", []), undefined);
  });
});

describe("RequestDesk.answer", () => {
  it("sends the answer's keys when the screen still shows the same request", async () => {
    const { hc, calls } = fakeHc(["request:a"]);
    const outcome = await new RequestDesk({ hc, adapterFor: () => adapter }).answer("t1", request("a"), { kind: "choose", option: 0 }, []);
    assert.deepEqual(outcome, { kind: "sent" });
    assert.deepEqual(calls, [["read", "t1"], ["keys", "t1", "1"]]);
  });

  it("sends nothing when the screen shows another request, or none", async () => {
    for (const screen of ["request:b", "a prompt"]) {
      const { hc, calls } = fakeHc([screen]);
      const outcome = await new RequestDesk({ hc, adapterFor: () => adapter }).answer("t1", request("a"), { kind: "choose", option: 0 }, []);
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
    assert.deepEqual(await new RequestDesk({ hc, adapterFor: () => adapter }).answer("t1", request("a"), { kind: "choose", option: 0 }, []), { kind: "changed" });
    assert.deepEqual(calls, [["read", "t1"]]);
  });

  it("refuses an answer the adapter cannot give, and sends nothing", async () => {
    const { hc, calls } = fakeHc(["request:a"]);
    assert.deepEqual(await new RequestDesk({ hc, adapterFor: () => adapter }).answer("t1", request("a"), { kind: "dismiss" }, []), { kind: "refused" });
    assert.deepEqual(calls, [["read", "t1"]]);
  });

  it("says why when hc keys fails", async () => {
    const { hc } = fakeHc(["request:a"], 1);
    assert.deepEqual(await new RequestDesk({ hc, adapterFor: () => adapter }).answer("t1", request("a"), { kind: "choose", option: 0 }, []), { kind: "failed", reason: "no such terminal" });
  });

  it("refuses for a terminal with no adapter", async () => {
    const { hc, calls } = fakeHc(["request:a"]);
    assert.deepEqual(await new RequestDesk({ hc, adapterFor: () => undefined }).answer("t1", request("a"), { kind: "choose", option: 0 }, []), { kind: "refused" });
    assert.deepEqual(calls, []);
  });
});
