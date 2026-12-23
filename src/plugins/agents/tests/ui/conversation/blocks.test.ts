// The small views of a mounted chat's blocks, on a bench whose small views ask for draws of their own: they stand while
// nothing changes and end with the chat. `sub-agent-column.test.ts` has one drawn again at a new width.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { elementTree, findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import type { BenchChild } from "./bench-context.ts";
import { layOut, listTerminals, resetBench, transcript } from "./bench-mounted.ts";
import { asksOver, begin, freshTerminal, idOf, openChat, quiet, type Chat } from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";

afterEach(resetBench);

const SETTLE_MS = 400;

const blocks = (chat: Chat): BenchChild[] => chat.cx.children.filter((child) => child.name.startsWith("block-"));

describe("the small views of a mounted chat's blocks", () => {
  it("are left as they are while nothing changes", async () => {
    const chat = await openChat("working");
    await quiet(chat);
    const before = blocks(chat).map((block) => block.cx.notifies);
    assert.ok(before.length > 0, "the conversation holds no block");
    assert.equal(await asksOver(chat, SETTLE_MS), 0);
    assert.deepEqual(
      blocks(chat).map((block) => block.cx.notifies),
      before,
    );
  });

  it("give way to blocks the chat draws itself when Herdr makes none, which it asks for at once", async () => {
    const terminal = freshTerminal();
    listTerminals([terminal], "working");
    transcript.lines = longTranscript(2);
    const chat = begin(terminal);
    const make = chat.cx.new;
    let asks: number | undefined;
    chat.cx.new = (Class, props) => {
      if (props?.name.startsWith("block-") !== true) return make(Class, props);
      const before = chat.cx.notifies;
      // Runs once the task that failed is over, and before any other can ask for a draw.
      queueMicrotask(() => (asks ??= chat.cx.notifies - before));
      throw new Error("no view");
    };
    const render = chat.view.render.bind(chat.view);
    let last: ElementNode | undefined;
    chat.view.render = (cx) => {
      const built = render(cx);
      const tree = elementTree(built);
      last = typeof tree === "string" ? undefined : tree;
      return built;
    };
    layOut(chat.view, chat.cx);
    await asksOver(chat, SETTLE_MS);
    assert.equal(blocks(chat).length, 0);
    assert.equal(asks, 1);
    assert.ok(last !== undefined, "the chat was not drawn");
    const edit = findNode(last, (node) => String(idOf(node)).startsWith("edit-"));
    assert.ok(edit !== undefined, "the chat's newest draw lacks the change to a file");
  });

  it("are each let go of once when the chat closes", async () => {
    const chat = await openChat("working");
    await quiet(chat);
    assert.ok(blocks(chat).length > 0, "the conversation holds no block");
    chat.view.close(chat.cx);
    assert.deepEqual(
      blocks(chat).map((block) => block.releases),
      blocks(chat).map(() => 1),
    );
  });
});
