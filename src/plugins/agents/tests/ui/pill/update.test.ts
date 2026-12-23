// The running pill's `update` as tables of the looks it is given and of the model each leaves: neither the kit nor Herdr is
// imported, and every time is given.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Status } from "#chat-view/state.ts";
import { initialPill, type PillMark, type PillModel, type PillSeen } from "#ui/pill/model.ts";
import { updatePill } from "#ui/pill/update.ts";

/** How long the pill keeps saying Done, in milliseconds. */
const SHOWN_MS = 5000;
const NOW = 1_000_000;

const HIDDEN: PillMark = { kind: "hidden" };
const WORKING: PillMark = { kind: "working", visible: true };
const BLOCKED: PillMark = { kind: "blocked", visible: true };
const DONE: PillMark = { kind: "done", visible: true };
const FADED: PillMark = { kind: "done", visible: false };

const look = (status: Status | undefined, at: number, conversation = true): PillSeen => ({ status, at, conversation });

/** The model after the looks, in order. */
const after = (...looks: PillSeen[]): PillModel => looks.reduce(updatePill, initialPill);

/** A chat that saw its agent work and then end the turn at `NOW`. */
const ended = after(look("working", NOW - 1000), look("done", NOW));

describe("a look that changes nothing the pill draws", () => {
  const faded = after(look("working", NOW), look("done", NOW), look("done", NOW + SHOWN_MS));
  const rows: [string, PillModel, PillSeen][] = [
    ["a working agent seen again", after(look("working", NOW)), look("working", NOW + 100)],
    ["a blocked agent seen again", after(look("blocked", NOW)), look("blocked", NOW + 100)],
    ["no terminal, before and after", initialPill, look(undefined, NOW)],
    ["Done a millisecond before its time is over", ended, look("done", NOW + SHOWN_MS - 1)],
    ["a faded Done seen again", faded, look("done", NOW + SHOWN_MS + 100)],
    ["an idle agent while the conversation goes away", after(look("idle", NOW)), look("idle", NOW + 100, false)],
  ];
  for (const [name, model, seen] of rows)
    it(`keeps the model: ${name}`, () => assert.strictEqual(updatePill(model, seen), model));
});

describe("the mark the pill draws", () => {
  const rows: [string, PillSeen[], PillMark][] = [
    ["a working agent", [look("working", NOW)], WORKING],
    ["an agent that needs the person", [look("blocked", NOW)], BLOCKED],
    ["a turn seen to end as done", [look("working", NOW), look("done", NOW + 100)], DONE],
    ["a turn seen to end as idle", [look("working", NOW), look("idle", NOW + 100)], DONE],
    ["a turn that ended after waiting for the person", [look("blocked", NOW), look("done", NOW + 100)], DONE],
    ["a turn already ended at the first look", [look("done", NOW)], HIDDEN],
    ["a status that goes to none, for no terminal", [look("working", NOW), look(undefined, NOW + 100)], HIDDEN],
    ["a working agent with no conversation shown", [look("working", NOW, false)], HIDDEN],
    ["a working agent once the conversation shows", [look("working", NOW, false), look("working", NOW + 100)], WORKING],
    ["a working agent whose conversation goes away", [look("working", NOW), look("working", NOW + 100, false)], HIDDEN],
  ];
  for (const [name, looks, mark] of rows)
    it(`is ${mark.kind} for ${name}`, () => assert.deepEqual(after(...looks).mark, mark));
});

describe("the time the chat saw the turn end", () => {
  it("is the time of the look that turns from working to done", () => {
    assert.equal(ended.doneSince, NOW);
  });

  it("is kept while the agent stays done or idle", () => {
    assert.equal(updatePill(ended, look("idle", NOW + 100)).doneSince, NOW);
  });

  it("is cleared once the agent works again, which draws the working mark", () => {
    const again = updatePill(ended, look("working", NOW + 100));
    assert.equal(again.doneSince, undefined);
    assert.deepEqual(again.mark, WORKING);
  });
});

describe("a Done that has shown its time", () => {
  const faded = (): PillModel => updatePill(ended, look("done", NOW + SHOWN_MS));

  it("fades at the end of its time, and shows a millisecond before", () => {
    assert.deepEqual(updatePill(ended, look("done", NOW + SHOWN_MS - 1)).mark, DONE);
    assert.deepEqual(faded().mark, FADED);
  });

  it("stays faded when the clock moves back", () => {
    const model = faded();
    assert.strictEqual(updatePill(model, look("done", NOW + 100)), model);
    assert.deepEqual(updatePill(model, look("idle", NOW + 100)).mark, FADED);
  });

  it("gives way to the Done of the next turn", () => {
    const next = [look("working", NOW + 10_000), look("done", NOW + 11_000)].reduce(updatePill, faded());
    assert.deepEqual(next.mark, DONE);
  });
});
