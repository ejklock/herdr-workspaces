// Which turn of its agent a chat in front of the person marks as looked at.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { lookedTurn, type TurnsSeen } from "../../src/chat/looked-turn.ts";

/** What a run of draws writes. */
function marks(draws: readonly TurnsSeen[]): (number | undefined)[] {
  let looked: number | undefined;
  return draws.map((draw) => {
    const next = lookedTurn(looked, draw);
    looked = next.looked;
    return next.mark;
  });
}
const front = (turn: number | undefined, seen?: number): TurnsSeen => ({ active: true, turn, seen });
const behind = (turn: number | undefined, seen?: number): TurnsSeen => ({ active: false, turn, seen });

describe("the turn a chat marks as looked at", () => {
  it("is each one that ends in front of the person, once", () => {
    assert.deepEqual(marks([front(3, 2), front(3, 2), front(3, 3), front(4, 3)]), [3, undefined, undefined, 4]);
  });

  it("is written where no client marked one yet", () => {
    assert.deepEqual(marks([front(0)]), [0]);
  });

  it("is none while the window is not in front, and the one that ended meanwhile once it is", () => {
    assert.deepEqual(marks([behind(3, 2), behind(4, 2), front(4, 2)]), [undefined, undefined, 4]);
  });

  it("never lowers what another client marked", () => {
    assert.deepEqual(marks([front(3, 3), front(3, 5)]), [undefined, undefined]);
  });

  it("leaves a turn another client marked unread until the window comes to the front again", () => {
    assert.deepEqual(marks([front(3, 2), front(3, 2), behind(3, 2), front(3, 2)]), [3, undefined, undefined, 3]);
  });

  it("is none for a terminal that is gone", () => {
    assert.deepEqual(marks([front(undefined)]), [undefined]);
  });
});
