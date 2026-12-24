// Test design: the project in focus, from the window's switch and the spaces Herdr lists.
//
// | Case            | Scenario                                   | Asserts                         |
// | on              | the switch is on, one space shown          | that space                      |
// | off             | null, undefined, a value of another kind   | none                            |
// | no shown space  | the switch is on, no space active          | none, so nothing is in focus    |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { focusedSpace } from "#kernel/focus.ts";

const spaces = [
  { id: "s1", name: "One" },
  { id: "s2", name: "Two", active: true },
];

describe("the project in focus", () => {
  it("is the space the window shows while the switch is on", () => {
    assert.equal(focusedSpace(true, spaces)?.id, "s2");
  });

  it("is none while the switch is off or holds something else", () => {
    for (const flag of [null, undefined, false, "s2", 1]) assert.equal(focusedSpace(flag, spaces), undefined);
  });

  it("is none when the window shows no space", () => {
    assert.equal(focusedSpace(true, [{ id: "s1", active: false }]), undefined);
    assert.equal(focusedSpace(true, []), undefined);
  });
});
