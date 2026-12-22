// The adapters of the sub-agent's commands, over a session, an app, a screen and a clock that are fakes: each command acting
// once and ending in a message whether it worked or threw, the view following its newest row only after its delay, and a
// failure written once for each reason.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ENTER_DELAY_MS } from "@herdr-ade/look";
import { subAgentAdapters, type SubAgentDeps } from "#adapters/sub-agent.ts";

/** A clock the test moves: a sleep ends once the time asked for has passed, and not before. */
function fakeClock() {
  let now = 0;
  const sleeping: { at: number; wake: () => void }[] = [];
  return {
    sleep: (ms: number) => new Promise<void>((wake) => void sleeping.push({ at: now + ms, wake })),
    advance: async (ms: number) => {
      now += ms;
      for (const sleeper of sleeping) if (sleeper.at <= now) sleeper.wake();
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

/** What a fake of the host throws; undefined while it works. */
type Broken = { reason: string | undefined };

/**
 * The adapters over fakes that record what they were told, with the lines written to the log, the clock the test moves and
 * the terminal the pane's props name.
 */
function mounted(over: { terminal?: string | undefined } = {}) {
  const told: unknown[] = [];
  const lines: string[] = [];
  const clock = fakeClock();
  const broken: Broken = { reason: undefined };
  const does = (what: unknown): void => {
    if (broken.reason !== undefined) throw new Error(broken.reason);
    told.push(what);
  };
  const scrolledBy = (name: string) => ({ scroll_to_item: (index: number) => does([name, index]) });
  const scroll = { handle: scrolledBy("scroll") };
  const deps: SubAgentDeps = {
    session: {
      openSubAgent: (callId) => does(["open", callId]),
      loadEarlier: () => does(["loadEarlier"]),
    },
    run: (name, args) => does([name, args]),
    screen: {
      terminal: () => ("terminal" in over ? over.terminal : "t1"),
      scroll: () => scroll.handle,
    },
    sleep: clock.sleep,
    report: (line) => void lines.push(line),
  };
  return { adapters: subAgentAdapters(deps), told, lines, clock, broken, scroll, scrolledBy };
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

const follow = { type: "subAgent.follow", bottom: 7 } as const;

describe("following the newest row", () => {
  it("scrolls once the delay has passed, and not one millisecond before", async () => {
    const { adapters, told, clock } = mounted();
    const followed = adapters["subAgent.follow"](follow);
    await clock.advance(ENTER_DELAY_MS - 1);
    assert.deepEqual(told, []);
    await clock.advance(1);
    assert.deepEqual(told, [["scroll", 7]]);
    assert.deepEqual(await followed, answered("subAgent.follow", "done"));
  });

  it("scrolls the area that was drawn when it was asked, not one made during the delay", async () => {
    const { adapters, told, clock, scroll, scrolledBy } = mounted();
    const followed = adapters["subAgent.follow"](follow);
    scroll.handle = scrolledBy("another");
    await clock.advance(ENTER_DELAY_MS);
    await followed;
    assert.deepEqual(told, [["scroll", 7]]);
  });

  it("answers that it failed when the scroll throws, and writes why", async () => {
    const { adapters, lines, clock, broken } = mounted();
    broken.reason = "released";
    const followed = adapters["subAgent.follow"](follow);
    await clock.advance(ENTER_DELAY_MS);
    assert.deepEqual(await followed, answered("subAgent.follow", "failed"));
    assert.deepEqual(lines, ['The command "subAgent.follow" failed: Error: released']);
  });
});
