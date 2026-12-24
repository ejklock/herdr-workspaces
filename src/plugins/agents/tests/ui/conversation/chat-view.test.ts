// The chat pane's view as the mod ships it, wired to stand-ins for Herdr, the kit and the agent adapters: what a copy
// mounts, and what closing it lets go of, in order.
import { afterEach, describe, it, mock } from "node:test";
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
  focus,
  layOut,
  layout,
  links,
  listedPanes,
  listTerminals,
  looks,
  notices,
  resetBench,
  start,
  subAgentTranscript,
  TERMINAL,
  transcript,
  waitUntil,
} from "./bench-mounted.ts";
import { events } from "./bench-events.ts";
import { sharedValues } from "./bench-herdr.ts";
import { begin, freshTerminal, opened, quiet } from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";
import { transcriptWithSubAgent } from "./sub-agent-transcript.ts";

const { ScrollHandle, TextareaState } = await import("./bench-base.ts");

afterEach(() => {
  mock.restoreAll();
  resetBench();
});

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

/** The shared value in which the copies of the chat claim their panes. */
const CLAIMS = "chat-view-panes";

/** Has every field made from now on note its release among the events, beside what the stand-ins note there themselves. */
function notedFields(): void {
  const make = TextareaState.new;
  mock.method(TextareaState, "new", (options?: { placeholder?: string }) => {
    const state = make(options);
    const release = () => {
      events.push("keyboard handle released");
      return state.release();
    };
    return { ...state, release };
  });
}

/** Has `what` noted among the events each time the object's `release` is called, before it does its work. */
function notedRelease(held: { release(): unknown }, what: string): void {
  const release = held.release.bind(held);
  held.release = () => {
    events.push(what);
    return release();
  };
}

/** How many times each scroll area made from now on was released, in the order they were made. */
function notedAreas(): number[] {
  const releases: number[] = [];
  const make = ScrollHandle.new;
  mock.method(ScrollHandle, "new", () => {
    const area = make();
    const at = releases.push(0) - 1;
    const release = area.release;
    area.release = () => {
      releases[at] = (releases[at] ?? 0) + 1;
      return release();
    };
    return area;
  });
  return releases;
}

describe("closing a chat pane", () => {
  it("lets go of the sources, the claims, the look at the queues, the small views, the session with its scroll areas, then the keyboard", async () => {
    notedFields();
    const areaReleases = notedAreas();
    layout.options = { subagents_view: "chat" };
    const terminal = freshTerminal();
    listTerminals([terminal], "working");
    listedPanes.push({ pane: "p1", terminal: null, tab: "tab", mod: "chat-view", branch: null });
    focus.pane = "p1";
    transcript.lines = transcriptWithSubAgent(2, 2);
    subAgentTranscript.lines = longTranscript(1);
    const chat = await opened(begin(terminal));
    const claimed = () => Object.keys((sharedValues.get(CLAIMS) ?? {}) as object);
    await drawnUntil(chat.view, chat.cx, () => claimed().length > 0);
    await quiet(chat);
    assert.deepEqual(claimed(), ["p1"]);

    const [link] = links;
    const [look] = looks;
    assert.ok(link !== undefined && look !== undefined);
    const hide = link.session.hide.bind(link.session);
    mock.method(link.session, "hide", () => {
      events.push("session hidden");
      hide();
    });
    mock.method(sharedValues, "set", (key: string, value: unknown) => {
      if (key === CLAIMS) events.push("claims dropped");
      return Map.prototype.set.call(sharedValues, key, value);
    });
    // The bench keeps one entry on this list for each cancel of the look, so the entry's arrival is the cancel.
    const cancels = look.cancels as (readonly string[])[];
    cancels.push = (...entries) => {
      events.push("look cancelled");
      return Array.prototype.push.apply(cancels, entries);
    };
    const smallViews = chat.cx.children.filter((child) => child.releases === 0);
    const isBlock = ({ name }: { name: string }): boolean => name.startsWith("block-");
    assert.ok(smallViews.length > 1, `the chat keeps ${smallViews.length} small views`);
    for (const child of smallViews) notedRelease(child.entity, "small view released");
    for (const handle of chat.cx.focusHandles as unknown as { release(): boolean }[])
      notedRelease(handle, "keyboard handle released");
    events.length = 0;

    chat.view.close(chat.cx);

    assert.deepEqual(events, [
      "source stopped",
      "claims dropped",
      "look cancelled",
      // The elapsed times' views, then the blocks', each with the two places its call's input and output were scrolled to.
      ...smallViews.filter((child) => !isBlock(child)).map(() => "small view released"),
      ...smallViews.filter(isBlock).flatMap(() => ["small view released", "screen released", "screen released"]),
      "session hidden",
      // The scroll areas of the conversation, of a sub-agent's view and of the sub-agents' list.
      "screen released",
      "screen released",
      "screen released",
      // The card's field, the menu's, the sub-agent view's and the request card's handles, and the own-words field.
      ...Array.from({ length: 5 }, () => "keyboard handle released"),
    ]);
    assert.deepEqual([...new Set(areaReleases)], [1]);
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
