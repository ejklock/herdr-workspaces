// What closing the mounted chat view lets go of: the three focus handles and the two fields the keyboard can be in.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { fields, resetBench } from "./bench-mounted.ts";
import { openChat, quiet } from "./card-driver.ts";

const { releasesOf } = await import("./bench-base.ts");

afterEach(resetBench);

describe("a closed chat", () => {
  it("releases each of its five keyboard handles exactly once", async () => {
    const chat = await openChat();
    await quiet(chat);
    const own = fields.filter((field) => field.owner === chat.view && field.placeholder.startsWith("Type your own"));
    const card = fields.filter((field) => field.owner === chat.view && !own.includes(field));
    assert.deepEqual(
      chat.cx.focusHandles.map((handle) => handle.releases),
      [0, 0, 0],
      "a focus handle was released while the chat was open",
    );

    chat.view.close(chat.cx);

    assert.deepEqual(
      chat.cx.focusHandles.map((handle) => handle.releases),
      [1, 1, 1],
      "the menu's, the sub-agent view's and the request card's handles",
    );
    assert.deepEqual(own.map(releasesOf), [1], "the field for the person's own words");
    assert.ok(card.length > 0, "the chat made no field for its card");
    assert.deepEqual(
      card.map(releasesOf),
      card.map(() => 1),
      "the card's field, and each one made before it",
    );
  });
});
