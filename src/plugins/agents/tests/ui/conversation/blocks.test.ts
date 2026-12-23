// The small views of a mounted chat's blocks, on a bench whose small views ask for draws of their own: they stand while
// nothing changes and end with the chat. `sub-agent-column.test.ts` has one drawn again at a new width.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { BenchChild } from "./bench-context.ts";
import { resetBench } from "./bench-mounted.ts";
import { asksOver, openChat, quiet, type Chat } from "./card-driver.ts";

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

  it("are each let go of once when the chat closes", async () => {
    const chat = await openChat("working");
    await quiet(chat);
    chat.view.close(chat.cx);
    assert.deepEqual(
      blocks(chat).map((block) => block.releases),
      blocks(chat).map(() => 1),
    );
  });
});
