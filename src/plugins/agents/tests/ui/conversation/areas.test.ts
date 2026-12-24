// The scrolls a draw makes of the chat's two areas, on the recording stand-in for the kit's handle: none by a draw that
// lacks blocks, and what the look at the main area says once the conversation is back at less than its height.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import "./bench-mounted.ts";
import { initialScroll } from "#ui/scroll/model.ts";
import type { AreaLookParts } from "#ui/conversation/view/areas.ts";

// Loaded once the stand-ins for the kit are registered, which a static import would come before.
const { ScrollAreas } = await import("#ui/conversation/view/areas.ts");

type Areas = InstanceType<typeof ScrollAreas>;

const NEWEST = { ...initialScroll, scrollTo: { target: "newest", seq: 1 } } as const;
const SUB_AGENT = { scrollTo: { target: "newest", seq: 1 } } as Parameters<Areas["placeSubAgent"]>[0];

/** The rows the stand-in for a handle was asked to show, in order. */
const asked = (handle: unknown): number[] => (handle as { scrolls: number[] }).scrolls;

const PARTS = {
  session: { state: () => ({ kind: "conversation", epoch: 1 }), recheckDue: () => undefined },
  frame: { laidOut: true, mainArea: true },
  between: { pending: () => [] },
} as unknown as AreaLookParts;

/** Where the look before found the main area, as a look now says it. */
const before = (areas: Areas): unknown => areas.look(PARTS).area.before;

describe("the scroll areas", () => {
  it("are taken nowhere by a draw that lacks blocks, and once by the next whole one", () => {
    const areas = new ScrollAreas();
    areas.placeMain(NEWEST, 4, false);
    areas.placeSubAgent(SUB_AGENT, 7, false);
    assert.deepEqual([asked(areas.main), asked(areas.subAgent)], [[], []]);
    for (let draws = 0; draws < 2; draws += 1) {
      areas.placeMain(NEWEST, 5, true);
      areas.placeSubAgent(SUB_AGENT, 8, true);
    }
    assert.deepEqual([asked(areas.main), asked(areas.subAgent)], [[5], [8]]);
  });

  it("forget where the main one stood when it comes back from a sub-agent's lacking blocks", () => {
    const areas = new ScrollAreas();
    areas.placeMain(initialScroll, 5, true);
    areas.look(PARTS);
    assert.notEqual(before(areas), undefined);
    areas.placeSubAgent(SUB_AGENT, 8, true);
    areas.placeMain(initialScroll, 5, false);
    assert.equal(before(areas), undefined);
    areas.placeMain(initialScroll, 5, false);
    assert.equal(before(areas), undefined);
  });

  it("remember it when the main one comes back whole, or lacks a block it was just given", () => {
    const areas = new ScrollAreas();
    areas.placeMain(initialScroll, 5, true);
    areas.look(PARTS);
    areas.placeSubAgent(SUB_AGENT, 8, true);
    areas.placeMain(initialScroll, 5, true);
    assert.notEqual(before(areas), undefined);
    areas.placeMain(initialScroll, 6, false);
    assert.notEqual(before(areas), undefined);
  });
});
