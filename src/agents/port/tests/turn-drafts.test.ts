// Test design: the turns an adapter builds while lines arrive.
//
// | what       | case                                              | expected                                             |
// | turns      | an agent's item first; then a person's            | a turn named after each; only the last can be open   |
// | same array | nothing changed since the last call               | the same array                                       |
// | same turn  | an item is added to, or replaced in, another turn | the same object for every turn not touched           |
// | snapshots  | a turn changes after it was given                 | the one given stays as it was                        |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { TurnDrafts, type TurnItem } from "@herdr-ade/agent-port";

const person = (id: string): TurnItem => ({ kind: "person", id, body: [], images: [] });
const reply = (id: string): TurnItem => ({ kind: "agent-text", id, body: [] });

/** Two turns, the first of a reply with no message before it. */
function twoTurns() {
  const drafts = new TurnDrafts((turn) => turn.ended);
  const place = drafts.add(reply("a"), 1);
  drafts.add(person("b"), 2);
  drafts.add(reply("c"), 3);
  return { drafts, place };
}

describe("the turns built while lines arrive", () => {
  it("start at a person's message, and at the first item of all", () => {
    const { drafts } = twoTurns();
    assert.deepEqual(
      drafts.turns().map(({ id, items, finished }) => [id, items.length, finished]),
      [
        ["a", 1, true],
        ["b", 2, false],
      ],
    );
  });

  it("are the same array while nothing changed", () => {
    const { drafts, place } = twoTurns();
    const turns = drafts.turns();
    const [item] = turns[0]?.items ?? [];
    assert.ok(item);
    drafts.replace(place, item);
    assert.equal(drafts.turns(), turns);
  });

  it("have nothing to touch before the first item", () => {
    const drafts = new TurnDrafts((turn) => turn.ended);
    const none = drafts.turns();
    drafts.touch(1, true);
    assert.equal(drafts.turns(), none);
  });

  it("keep the object of a turn that did not change, and never change one given before", () => {
    const { drafts, place } = twoTurns();
    const [first, second] = drafts.turns();
    drafts.touch(9, true);
    const touched = drafts.turns();
    assert.equal(touched[0], first);
    assert.deepEqual([touched[1]?.endedAt, touched[1]?.finished], [9, true]);
    drafts.replace(place, reply("d"));
    const replaced = drafts.turns();
    assert.equal(replaced[0]?.items[0]?.kind === "agent-text" && replaced[0].items[0].id, "d");
    assert.equal(replaced[1], touched[1]);
    assert.deepEqual([first?.items.length, second?.endedAt, second?.finished], [1, 2, false]);
  });
});
