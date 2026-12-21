// The chat pane's view as the mod ships it, wired to stand-ins for Herdr, the kit and the agent adapters: what a copy
// mounts, and what closing it lets go of first.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { elementTree, findNode } from "@herdr-ade/view-program/testing";
import { CLAUDE_CODE_KEY } from "#adapters/chat-programs.ts";
import { SubAgentWatch } from "#chat-view/subagents.ts";
import {
  afterTest,
  drawnOnce,
  drawnUntil,
  drawnUntilStill,
  files,
  layOut,
  links,
  notices,
  resetBench,
  start,
  TERMINAL,
  waitUntil,
} from "./bench-mounted.ts";
import { events } from "./bench-events.ts";

afterEach(resetBench);

describe("the copy that only looks at the queue", () => {
  it("draws the empty chat-host block and starts no session", () => {
    const { view, cx } = start({ role: "host" });
    const tree = elementTree(view.render(cx));
    assert.ok(
      typeof tree !== "string" && tree.calls.some((call) => call.name === "id" && call.args[0] === "chat-host"),
    );
    assert.deepEqual(links, []);
  });
});

describe("the copy in a chat pane", () => {
  it("draws the chat and listens to one session", () => {
    const { view, cx } = start({ terminal: TERMINAL });
    const tree = elementTree(view.render(cx));
    assert.ok(findNode(tree, (node) => node.calls.some((call) => call.name === "id" && call.args[0] === "chat-root")));
    assert.equal(links.length, 1);
  });

  it("starts its program once, so the session has one loop listening to it", () => {
    const { view, cx } = start({ terminal: TERMINAL });
    view.render(cx);
    assert.equal(links[0]?.listens, 1);
  });

  it("stops listening to the session before it lets go of the screen", () => {
    const { view, cx } = start({ terminal: TERMINAL });
    view.close(cx);
    assert.deepEqual(events.slice(0, 2), ["source stopped", "screen released"]);
  });

  it("draws nothing for a change of the session after it closed, and does for one that is open", async () => {
    const open = start({ terminal: TERMINAL });
    const closed = start({ terminal: TERMINAL });
    closed.view.close(closed.cx);
    // A view that was never drawn has a draw owed already, so it asks for none.
    open.view.render(open.cx);
    const shown = { terminal: TERMINAL, machine: null, local: true, programKey: "claude", turn: 1 };
    const [first, second] = links;
    assert.ok(first !== undefined && second !== undefined);
    await drawnOnce(open.view, open.cx);
    const askedBefore = [open.cx.notifies, closed.cx.notifies];
    // The session reports a change once its terminal is described and bound: the stand-ins answer at once.
    for (const link of [first, second]) {
      link.session.observe({ shown, open: new Set([TERMINAL]) });
    }
    await waitUntil(() => open.cx.notifies > (askedBefore[0] ?? 0));
    // The open copy draws until it is still, so every timer of the closed one has had its chances to ask.
    await drawnUntilStill(open.view, open.cx);
    assert.equal(closed.cx.notifies, askedBefore[1], "a closed view asked for a draw");
    assert.ok(open.cx.notifies > (askedBefore[0] ?? 0), "an open view asked for no draw: the check proves nothing");
  });
});

/** What the chat told the session it sees, each time, while the session still does its own work. */
function observed(link: (typeof links)[number]): { shown: unknown }[] {
  const told: { shown: unknown }[] = [];
  const observe = link.session.observe.bind(link.session);
  link.session.observe = (seen) => {
    told.push({ shown: seen.shown });
    observe(seen);
  };
  return told;
}

describe("what the chat tells the session it sees", () => {
  it("names no terminal before the chat is laid out, and the terminal it shows after", async () => {
    const { view, cx } = start({ terminal: TERMINAL });
    const [link] = links;
    assert.ok(link !== undefined);
    const told = observed(link);
    await drawnUntil(view, cx, () => told.length > 0);
    // Draws go on until the chat is still: it tells the session nothing more while it is not laid out.
    await drawnUntilStill(view, cx);
    assert.deepEqual(told, [{ shown: undefined }]);
    assert.equal(told.length, 1, "the chat showed a terminal before it was laid out");
    layOut(view, cx);
    await drawnUntil(view, cx, () => told.length > 1);
    await drawnUntilStill(view, cx);
    assert.equal(told.length, 2);
    assert.deepEqual(told[1], {
      shown: { terminal: TERMINAL, machine: null, local: true, programKey: CLAUDE_CODE_KEY, turn: 3 },
    });
  });
});

describe("a chat pinned to a sub-agent", () => {
  /** Notes every sub-agent the session's watch is asked to open, until the test ends. */
  function opens(): (string | undefined)[] {
    const asked: (string | undefined)[] = [];
    const original = SubAgentWatch.prototype.open;
    SubAgentWatch.prototype.open = function (callId) {
      asked.push(callId);
      original.call(this, callId);
    };
    afterTest(() => {
      SubAgentWatch.prototype.open = original;
    });
    return asked;
  }

  it("has the session's watch open that sub-agent after the session's first change", async () => {
    const asked = opens();
    const { view, cx } = start({ terminal: TERMINAL, subAgent: "toolu_pinned" });
    layOut(view, cx);
    await drawnUntil(view, cx, () => asked.length > 0);
    await drawnUntilStill(view, cx);
    assert.ok(asked.length > 0, "the watch was never asked to open anything: the check proves nothing");
    assert.deepEqual(new Set(asked), new Set(["toolu_pinned"]));
  });

  it("has a chat that is not pinned open none", async () => {
    const asked = opens();
    const { view, cx } = start({ terminal: TERMINAL });
    layOut(view, cx);
    await drawnUntil(view, cx, () => asked.length > 0);
    await drawnUntilStill(view, cx);
    assert.ok(asked.length > 0, "the watch was never asked to open anything: the check proves nothing");
    assert.deepEqual(new Set(asked), new Set([undefined]));
  });
});

describe("a command of the mounted chat that fails", () => {
  it("is written to logs/agents.log, and the person is shown no notice", async () => {
    const { view, cx } = start({ terminal: TERMINAL });
    const [link] = links;
    assert.ok(link !== undefined);
    link.session.observe = () => {
      throw new Error("the session fell over");
    };
    const waits: number[] = [];
    cx.sleep = (ms) => {
      waits.push(ms);
      return new Promise<void>(() => undefined);
    };
    await drawnUntil(view, cx, () => files.has("/home/app/logs/agents.log"));
    await drawnUntilStill(view, cx);
    assert.deepEqual(notices, []);
    assert.equal(waits.filter((ms) => ms === 5000).length, 1, "the line's deadline waited on the view's sleep");
    assert.match(
      files.get("/home/app/logs/agents.log") ?? "",
      /^\S+ chat-view: The command "observe" failed: Error: the session fell over\n$/,
    );
  });
});
