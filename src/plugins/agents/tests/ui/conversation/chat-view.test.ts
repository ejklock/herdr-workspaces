// The chat pane's view as the mod ships it, wired to stand-ins for Herdr, the kit and the agent adapters: what a copy
// mounts, and what closing it lets go of first.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { elementTree, findNode } from "@herdr-ade/view-program/testing";
import { CLAUDE_CODE_KEY } from "#adapters/chat-programs.ts";
import { SubAgentWatch } from "#chat-view/subagents.ts";
import { makeContext } from "./bench-context.ts";
import { events } from "./bench-events.ts";

const STANDINS: Record<string, string> = {
  herdr: new URL("./bench-herdr.ts", import.meta.url).href,
  "gpui-base": new URL("./bench-base.ts", import.meta.url).href,
};
const REGISTRY = new URL("./bench-registry.ts", import.meta.url).href;
const SESSION_LINK = new URL("./bench-session-link.ts", import.meta.url).href;

registerHooks({
  resolve: (specifier, context, nextResolve) => {
    const standin = STANDINS[specifier];
    if (standin !== undefined) return { url: standin, shortCircuit: true };
    const resolved = nextResolve(specifier, context);
    if (resolved.url.endsWith("/src/adapters/registry.ts")) return { url: REGISTRY, shortCircuit: true };
    return resolved.url.endsWith("/src/adapters/session.ts") ? { url: SESSION_LINK, shortCircuit: true } : resolved;
  },
});

// The entry's specifier is a variable so the test typecheck, which has no Herdr types, does not follow it.
const ENTRY = "#mods/chat-view/main.ts";
const { default: ChatView } = (await import(ENTRY)) as {
  default: new () => {
    init(props: unknown, cx: unknown): void;
    render(cx: unknown): unknown;
    close(cx: unknown): void;
  };
};
const { world, TERMINAL, files, notices } = await import("./bench-herdr.ts");
const { links } = await import("./bench-session-link.ts");

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  for (const link of links) link.session.hide();
  events.length = 0;
  links.length = 0;
  files.clear();
  notices.length = 0;
  world.props = { terminal: TERMINAL };
});

/** Lets the promises and the immediate callbacks that are ready run, which the stand-ins' answers need. */
async function turns(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn must finish before the next
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** Starts a chat view with the props Herdr gives it, with a context whose timers are cancelled after the test. */
function start(props: Record<string, unknown>) {
  world.props = props;
  const cx = makeContext();
  cleanups.push(() => cx.cancelAll());
  const view = new ChatView();
  view.init({}, cx);
  return { view, cx };
}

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
    await turns();
    const askedBefore = [open.cx.notifies, closed.cx.notifies];
    // The session reports a change once its terminal is described and bound: the stand-ins answer at once.
    for (const link of [first, second]) {
      link.session.observe({ shown, open: new Set([TERMINAL]) });
    }
    await turns();
    assert.equal(closed.cx.notifies, askedBefore[1], "a closed view asked for a draw");
    assert.ok(open.cx.notifies > (askedBefore[0] ?? 0), "an open view asked for no draw: the check proves nothing");
  });
});

type View = ReturnType<typeof start>["view"];
type Cx = ReturnType<typeof start>["cx"];

/** Draws the chat and answers its layout, as Herdr does once the root element has a size. */
function layOut(view: View, cx: Cx): void {
  const tree = elementTree(view.render(cx));
  assert.ok(typeof tree !== "string");
  const root = findNode(tree, (node) => node.calls.some((call) => call.name === "id" && call.args[0] === "chat-root"));
  const onSize = root?.calls.find((call) => call.name === "on_size_change")?.args[0];
  assert.equal(typeof onSize, "function", "the chat's root takes no layout event");
  (onSize as (size: unknown, cx: unknown) => void)({ width: 800, height: 600 }, cx);
}

/**
 * Draws the chat the way Herdr does as things change, until `done` holds or a second has passed: a reading of the app
 * taken at one draw reaches the program as a message, and its command runs after the next, with the answers of the
 * stand-ins in between. What `done` waits for is asserted by the caller.
 */
async function drawnUntil(view: View, cx: Cx, done: () => boolean, most = 200): Promise<void> {
  for (let draw = 0; draw < most && !done(); draw += 1) {
    view.render(cx);
    // oxlint-disable-next-line eslint/no-await-in-loop -- each draw must settle before the next
    await turns();
    // oxlint-disable-next-line eslint/no-await-in-loop -- a stand-in's answer may wait for a timer
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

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
    assert.deepEqual(told, [{ shown: undefined }]);
    // A few more draws change nothing the session was not told: the chat is still not laid out.
    await drawnUntil(view, cx, () => told.length > 1, 10);
    assert.equal(told.length, 1, "the chat showed a terminal before it was laid out");
    layOut(view, cx);
    await drawnUntil(view, cx, () => told.length > 1);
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
    cleanups.push(() => {
      SubAgentWatch.prototype.open = original;
    });
    return asked;
  }

  it("has the session's watch open that sub-agent after the session's first change", async () => {
    const asked = opens();
    const { view, cx } = start({ terminal: TERMINAL, subAgent: "toolu_pinned" });
    layOut(view, cx);
    await drawnUntil(view, cx, () => asked.length > 0);
    assert.ok(asked.length > 0, "the watch was never asked to open anything: the check proves nothing");
    assert.deepEqual(new Set(asked), new Set(["toolu_pinned"]));
  });

  it("has a chat that is not pinned open none", async () => {
    const asked = opens();
    const { view, cx } = start({ terminal: TERMINAL });
    layOut(view, cx);
    await drawnUntil(view, cx, () => asked.length > 0);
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
    await drawnUntil(view, cx, () => files.has("/home/app/logs/agents.log"));
    assert.deepEqual(notices, []);
    assert.match(
      files.get("/home/app/logs/agents.log") ?? "",
      /^\S+ chat-view: The command "observe" failed: Error: the session fell over\n$/,
    );
  });
});
