// The adapters of the sub-agent's commands, over a session, an app and a screen that are fakes: each command acting
// once and ending in a message whether it worked or threw, none of them scrolling the view, and a failure written once for
// each reason.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { subAgentAdapters, type SubAgentDeps } from "#adapters/sub-agent.ts";

/** What a fake of the host throws; undefined while it works. */
type Broken = { reason: string | undefined };

/** The adapters over fakes that record what they were told, with the lines written to the log and what the fakes throw. */
function mounted(over: { terminal?: string | undefined } = {}) {
  const told: unknown[] = [];
  const lines: string[] = [];
  const broken: Broken = { reason: undefined };
  const does = (what: unknown): void => {
    if (broken.reason !== undefined) throw new Error(broken.reason);
    told.push(what);
  };
  const deps: SubAgentDeps = {
    session: {
      openSubAgent: (callId) => does(["open", callId]),
      loadEarlier: () => does(["loadEarlier"]),
    },
    run: (name, args) => does([name, args]),
    screen: {
      terminal: () => ("terminal" in over ? over.terminal : "t1"),
    },
    report: (line) => void lines.push(line),
  };
  return { adapters: subAgentAdapters(deps), told, lines, broken };
}

const answered = (command: string, outcome: string) => ({
  type: "subAgent",
  msg: { type: "answered", command, outcome },
});

type Mounted = ReturnType<typeof mounted>;

const commands: { command: string; run: (made: Mounted) => unknown; told: unknown }[] = [
  {
    command: "subAgent.open",
    run: ({ adapters }) => adapters["subAgent.open"]({ type: "subAgent.open", callId: "a" }),
    told: ["open", "a"],
  },
  {
    command: "subAgent.loadEarlier",
    run: ({ adapters }) => adapters["subAgent.loadEarlier"]({ type: "subAgent.loadEarlier" }),
    told: ["loadEarlier"],
  },
  {
    command: "subAgent.openInPane",
    run: ({ adapters }) => adapters["subAgent.openInPane"]({ type: "subAgent.openInPane", callId: "a" }),
    told: ["pane.split", { direction: "right", mod: "chat-view", props: { terminal: "t1", subAgent: "a" } }],
  },
];

for (const row of commands)
  describe(`the command ${row.command}`, () => {
    it("acts once and answers that it did", async () => {
      const made = mounted();
      assert.deepEqual(await row.run(made), answered(row.command, "done"));
      assert.deepEqual(made.told, [row.told]);
      assert.deepEqual(made.lines, []);
    });

    it("answers that it failed when the host throws, and writes why once for each reason", async () => {
      const made = mounted();
      made.broken.reason = "no terminal";
      assert.deepEqual(await row.run(made), answered(row.command, "failed"));
      assert.deepEqual(await row.run(made), answered(row.command, "failed"));
      assert.deepEqual(made.lines, [`The command "${row.command}" failed: Error: no terminal`]);
      made.broken.reason = "no room";
      await row.run(made);
      assert.deepEqual(made.lines, [
        `The command "${row.command}" failed: Error: no terminal`,
        `The command "${row.command}" failed: Error: no room`,
      ]);
    });
  });

describe("a split for a pane whose props name no terminal", () => {
  it("splits nothing and answers that it was left out", async () => {
    const { adapters, told } = mounted({ terminal: undefined });
    assert.deepEqual(
      await adapters["subAgent.openInPane"]({ type: "subAgent.openInPane", callId: "a" }),
      answered("subAgent.openInPane", "skipped"),
    );
    assert.deepEqual(told, []);
  });
});

describe("the adapters of the sub-agent's commands", () => {
  it("are those that open, load earlier turns and split a pane, none that scrolls the view", () => {
    assert.deepEqual(Object.keys(mounted().adapters).sort(), [
      "subAgent.loadEarlier",
      "subAgent.open",
      "subAgent.openInPane",
    ]);
  });
});
