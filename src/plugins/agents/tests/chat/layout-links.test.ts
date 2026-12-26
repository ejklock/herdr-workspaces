// What a chat pane no pair names is tied to, read from the layout a core holds. Pure: no Herdr and no kit.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { foundAgain, layoutLinks, strayChats } from "../../src/chat/layout-links.ts";
import type { PaneRow } from "../../src/chat/pane-swap.ts";

const block = (id: string, content: unknown) => ({ id, type: "block", content });
const chat = (id: string, props: unknown) => block(id, { mod: "chat-view", props });
const row = (id: string, ...children: unknown[]) => ({ id, type: "row", children });
/** The core's answer to `doc.get`, for tabs with these roots in one space. */
const answer = (...roots: unknown[]): string =>
  `${JSON.stringify({ id: 1, jsonrpc: "2.0", result: { value: { spaces: [{ id: "s", tabs: roots.map((root) => ({ root })) }] }, version: 7 } })}\n`;

describe("the layout a core holds", () => {
  it("names the terminal of each chat pane, at any depth and in any tab, by its bare id", () => {
    const text = answer(
      row("a", block("p1", { terminal: "t1" }), row("b", chat("c1", { terminal: "dev/t2" }))),
      row("d", chat("c2", { terminal: "t3" })),
    );
    assert.deepEqual(
      [...layoutLinks(text)],
      [
        ["c2", { terminal: "t3" }],
        ["c1", { terminal: "t2" }],
      ],
    );
  });

  it("names no terminal for a sub-agent's pane or a chat pane with no terminal", () => {
    const text = answer(
      row("a", chat("s1", { terminal: "t1", subAgent: "call" }), chat("c1", {}), chat("c2", { terminal: 7 })),
    );
    assert.deepEqual(Object.fromEntries(layoutLinks(text)), { s1: {}, c1: {}, c2: {} });
  });

  for (const [name, text] of [
    ["a layout never written", '{"id":1,"result":{"value":null,"version":0}}'],
    ["a layout of another shape", '{"id":1,"result":{"value":{"spaces":[{"tabs":[{"root":[]},7]},null]}}}'],
  ] as const)
    it(`names nothing for ${name}`, () => assert.equal(layoutLinks(text).size, 0));

  for (const [name, text, why] of [
    ["an error", '{"error":{"code":-32000,"message":"unavailable"},"id":1}', /unavailable/],
    ["no answer", "", /did not answer/],
    ["text that is not JSON", "hc: broken", /did not answer/],
  ] as const)
    it(`throws for ${name}`, () => assert.throws(() => layoutLinks(text), why));
});

const terminalPane = (pane: string, terminal: string): PaneRow => ({ pane, tab: "A", terminal });
const chatPane = (pane: string): PaneRow => ({ pane, tab: "A", terminal: null, mod: "chat-view" });

describe("the chat panes no pair names", () => {
  it("are the listed panes of the chat that are not known", () => {
    const panes = [terminalPane("p1", "t1"), chatPane("c1"), chatPane("c2"), { ...chatPane("e1"), mod: "editor" }];
    assert.deepEqual(strayChats(panes, new Map([["c1", "t2"]])), ["c2"]);
  });
});

describe("the pairs found again", () => {
  const links = new Map([
    ["dev/c1", { terminal: "dev/t1" }],
    ["dev/c2", { terminal: "dev/t1" }],
    ["dev/s1", {}],
  ]);
  const found = (strays: readonly string[], panes: readonly PaneRow[] = [], chats = new Map<string, string>()) =>
    foundAgain(strays, { panes, chats, links });

  it("tie a chat pane to the terminal the layout names", () => {
    assert.deepEqual(found(["dev/c1"]), [["dev/c1", "dev/t1"]]);
  });
  it("tie one chat pane to a terminal, the first listed", () => {
    assert.deepEqual(found(["dev/c2", "dev/c1"]), [["dev/c2", "dev/t1"]]);
  });
  for (const [name, args] of [
    ["the terminal has a pane", [["dev/c1"], [terminalPane("dev/p1", "dev/t1")]]],
    ["another chat pane stands in for the terminal", [["dev/c1"], [], new Map([["dev/c9", "dev/t1"]])]],
    ["the pane is a sub-agent's", [["dev/s1"]]],
    ["the layout was not read", [["dev/c3"]]],
  ] as const)
    it(`are none when ${name}`, () => assert.deepEqual(found(...(args as unknown as Parameters<typeof found>)), []));
});
