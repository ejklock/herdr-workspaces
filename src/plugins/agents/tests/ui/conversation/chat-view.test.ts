// The chat pane's view as the mod ships it, wired to stand-ins for Herdr, the kit and the agent adapters: what a copy
// mounts, and what closing it lets go of first.
// The test typecheck lists no Herdr types; the loop's sources it reaches name the kit, so this file brings its declarations in.
// oxlint-disable-next-line typescript/triple-slash-reference -- an ambient declaration file has no import form
/// <reference path="../../../../../../types/gpui-kit.d.ts" />
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { elementTree, findNode } from "@herdr-ade/view-program/testing";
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
const { world, TERMINAL } = await import("./bench-herdr.ts");
const { links } = await import("./bench-session-link.ts");

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  for (const link of links) link.session.hide();
  events.length = 0;
  links.length = 0;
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
