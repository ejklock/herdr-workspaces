// The app's adapters over a computer that is all fakes: the wait before the content's entrance, the agent programs Herdr
// knows and the machines that run on this computer each end in a message however they went, and no adapter throws.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ENTER_DELAY_MS } from "@herdr-ade/look";
import { appAdapters, type AppDeps } from "#adapters/app.ts";
import { backCommand } from "#chat/pane-swap.ts";
import type { AppCommand, Msg } from "#ui/conversation/model.ts";

/** A listing of this computer's core, a container on it and a machine reached over SSH. */
const LISTING = JSON.stringify({
  machines: [
    { name: "core", target: "sh -c" },
    { name: "server", target: "ssh server" },
    { name: "lab", target: "sh -c" },
  ],
});

const ran = async (stdout: string, code = 0) => ({ code, stdout, stderr: "" });

/** A computer where everything succeeds, and what was waited, kept and asked to be drawn on it. */
function computer(over: Partial<AppDeps> = {}) {
  const waited: number[] = [];
  const kept: string[][] = [];
  const runs: string[] = [];
  /** How many listings were kept at each ask for a draw. */
  const draws: number[] = [];
  const deps: AppDeps = {
    askDraw: () => void draws.push(kept.length),
    sleep: async (ms) => void waited.push(ms),
    knownAgents: async () => [{ key: "claude" }, { key: "pi" }],
    hc: async (args) => (args.join(" ") === "machine ls --json" ? ran(LISTING) : ran("", 2)),
    keepLocal: (local) => void kept.push([...local]),
    run: (name) => void runs.push(name),
    ...over,
  };
  return { deps, waited, kept, draws, runs };
}

const run = async (deps: AppDeps, command: AppCommand): Promise<Msg | void> => {
  const adapter = appAdapters(deps)[command.type] as (given: AppCommand) => Promise<Msg | void>;
  return adapter(command);
};

const entered: Msg = { type: "appEvent", msg: { type: "entered" } };
const programs = (keys: readonly string[]): Msg => ({ type: "appEvent", msg: { type: "programs", keys } });
const listed: Msg = { type: "appEvent", msg: { type: "machines" } };

describe("the wait before the content's entrance", () => {
  it("answers once the wait of the entrance ended, and not before", async () => {
    let end: () => void = () => undefined;
    const waits: number[] = [];
    const { deps } = computer({
      sleep: (ms) =>
        new Promise<void>((resolve) => {
          waits.push(ms);
          end = resolve;
        }),
    });
    const answers: (Msg | void)[] = [];
    const asked = run(deps, { type: "app.enter" }).then((msg) => answers.push(msg));
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(answers, []);
    assert.deepEqual(waits, [ENTER_DELAY_MS]);
    end();
    await asked;
    assert.deepEqual(answers, [entered]);
  });

  it("answers also when the wait fails", async () => {
    const { deps } = computer({ sleep: () => Promise.reject(new Error("the copy closed")) });
    assert.deepEqual(await run(deps, { type: "app.enter" }), entered);
  });
});

describe("the agent programs Herdr knows", () => {
  it("are answered by their keys", async () => {
    const { deps } = computer();
    assert.deepEqual(await run(deps, { type: "app.programs" }), programs(["claude", "pi"]));
  });

  it("are none when Herdr does not tell them", async () => {
    const { deps } = computer({ knownAgents: () => Promise.reject(new Error("no table")) });
    assert.deepEqual(await run(deps, { type: "app.programs" }), programs([]));
  });
});

describe("the way back to the terminal", () => {
  it("runs the command the chat toggle reads the terminal from, once, and answers nothing", async () => {
    const { deps, runs } = computer();
    assert.equal(await run(deps, { type: "app.backToTerminal", terminal: "box/t5" }), undefined);
    assert.deepEqual(runs, [backCommand("box/t5")]);
  });

  it("leaves a refusal to the loop, which writes it to the log", async () => {
    const refused = new Error("no such mod");
    const { deps } = computer({
      run: () => {
        throw refused;
      },
    });
    await assert.rejects(run(deps, { type: "app.backToTerminal", terminal: "t1" }), refused);
  });
});

describe("a turn the person looked at", () => {
  it("is written as the label Herdr shares, on the terminal it names", async () => {
    const calls: string[][] = [];
    const { deps } = computer({
      hc: async (args) => {
        calls.push(args);
        return ran("");
      },
    });
    assert.equal(await run(deps, { type: "app.markSeen", terminal: "box/t5", turn: 7 }), undefined);
    assert.deepEqual(calls, [["label", "box/t5", "herdr.seen=7"]]);
  });

  it("leaves a refusal to the loop, which writes it to the log", async () => {
    const { deps } = computer({ hc: async () => ({ code: 1, stdout: "", stderr: "no such terminal\n" }) });
    await assert.rejects(
      run(deps, { type: "app.markSeen", terminal: "t1", turn: 7 }),
      /ended with 1: no such terminal/,
    );
  });
});

describe("the machines that run on this computer", () => {
  it("are kept, from the listing of the machines, and then one draw is asked for them to be read", async () => {
    const { deps, kept, draws } = computer();
    const answer = await run(deps, { type: "app.machines" });
    assert.deepEqual(answer, listed);
    assert.deepEqual(kept, [["core", "lab"]]);
    assert.deepEqual(draws, [1]);
  });

  it("are answered also when the screen cannot be asked for a draw", async () => {
    const { deps, kept } = computer({
      askDraw: () => {
        throw new Error("the copy closed");
      },
    });
    assert.deepEqual(await run(deps, { type: "app.machines" }), listed);
    assert.deepEqual(kept, [["core", "lab"]]);
  });

  const failures: readonly (readonly [string, AppDeps["hc"]])[] = [
    ["the listing exits with a failure", () => ran(LISTING, 1)],
    ["the listing cannot be run", () => Promise.reject(new Error("no hc"))],
    ["the listing is not JSON", () => ran("machines: core")],
  ];
  for (const [name, hc] of failures)
    it(`are none, kept and one draw asked for, when ${name}`, async () => {
      const { deps, kept, draws } = computer({ hc });
      assert.deepEqual(await run(deps, { type: "app.machines" }), listed);
      assert.deepEqual(kept, [[]]);
      assert.deepEqual(draws, [1]);
    });
});
