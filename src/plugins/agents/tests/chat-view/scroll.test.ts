import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ScrollFollow, type Sample } from "../../src/chat-view/scroll.ts";

// What the chat does as its scroll area moves: stay pinned to the newest row, show the jump-to-latest button once the
// person scrolled up, and ask for earlier turns at the top. Sizes are the scroll handle's, in pixels.

const VIEWPORT = 400;
const at = (offset: number, content: number): Sample => ({ offset, viewport: VIEWPORT, content });
/** The offset at which a content of this height is at its end. */
const end = (content: number): number => content - VIEWPORT;

describe("following the newest row", () => {
  it("starts pinned, with no button", () => {
    const follow = new ScrollFollow();
    assert.deepEqual(follow.sample(at(end(1000), 1000), false), {
      jump: false,
      scrollToBottom: false,
      askEarlier: false,
    });
    assert.equal(follow.pinned, true);
  });

  it("asks to scroll to the bottom when the content grew under a pinned view", () => {
    const follow = new ScrollFollow();
    follow.sample(at(end(1000), 1000), false);
    assert.deepEqual(follow.sample(at(end(1000), 1300), false), {
      jump: false,
      scrollToBottom: true,
      askEarlier: false,
    });
    assert.equal(follow.pinned, true);
  });

  it("unpins and shows the button once the person scrolls up", () => {
    const follow = new ScrollFollow();
    follow.sample(at(end(1000), 1000), false);
    assert.deepEqual(follow.sample(at(300, 1000), false), { jump: true, scrollToBottom: false, askEarlier: false });
    assert.equal(follow.pinned, false);
  });

  it("does not scroll to the bottom while the person is scrolled up and the content grows", () => {
    const follow = new ScrollFollow();
    follow.sample(at(end(1000), 1000), false);
    follow.sample(at(300, 1000), false);
    assert.deepEqual(follow.sample(at(300, 1500), false), { jump: true, scrollToBottom: false, askEarlier: false });
  });

  it("pins again, and hides the button, once the person scrolls back to the end", () => {
    const follow = new ScrollFollow();
    follow.sample(at(end(1000), 1000), false);
    follow.sample(at(300, 1000), false);
    assert.deepEqual(follow.sample(at(end(1000), 1000), false), {
      jump: false,
      scrollToBottom: false,
      askEarlier: false,
    });
    assert.equal(follow.pinned, true);
  });

  it("counts a view within a pixel of the end as at the end", () => {
    const follow = new ScrollFollow();
    follow.sample(at(end(1000), 1000), false);
    follow.sample(at(300, 1000), false);
    assert.equal(follow.sample(at(end(1000) - 1, 1000), false).jump, false);
  });

  it("stays pinned when the area grows taller as a row arrives, which moves the offset up without the person scrolling", () => {
    const follow = new ScrollFollow();
    follow.sample(at(end(1000), 1000), false);
    const taller = { offset: end(1000) - 23, viewport: VIEWPORT + 23, content: 1100 };
    assert.deepEqual(follow.sample(taller, false), { jump: false, scrollToBottom: true, askEarlier: false });
    assert.equal(follow.pinned, true);
  });

  it("still unpins when the person scrolls up while the area is taller than it was", () => {
    const follow = new ScrollFollow();
    follow.sample(at(end(1000), 1000), false);
    follow.sample({ offset: end(1000) - 23, viewport: VIEWPORT + 23, content: 1000 }, false);
    const scrolled = follow.sample({ offset: 100, viewport: VIEWPORT + 23, content: 1000 }, false);
    assert.equal(scrolled.jump, true);
    assert.equal(follow.pinned, false);
  });

  it("does not unpin for a move of less than a pixel up", () => {
    const follow = new ScrollFollow();
    follow.sample(at(end(1000), 1000), false);
    assert.equal(follow.sample(at(end(1000) - 0.4, 1300), false).scrollToBottom, true);
    assert.equal(follow.pinned, true);
  });

  it("pins and hides the button when the button is pressed", () => {
    const follow = new ScrollFollow();
    follow.sample(at(end(1000), 1000), false);
    follow.sample(at(300, 1000), false);
    follow.jumped();
    assert.equal(follow.pinned, true);
    assert.equal(follow.sample(at(300, 1000), false).jump, false);
  });

  it("starts over for another conversation: pinned, and the first sample asks for nothing", () => {
    const follow = new ScrollFollow();
    follow.sample(at(end(1000), 1000), true);
    follow.sample(at(0, 1000), true);
    follow.reset();
    assert.equal(follow.pinned, true);
    assert.equal(follow.sample(at(0, 1000), true).askEarlier, false);
  });

  it("decides nothing before the area has a size", () => {
    const follow = new ScrollFollow();
    assert.deepEqual(follow.sample({ offset: 0, viewport: 0, content: 0 }, true), {
      jump: false,
      scrollToBottom: false,
      askEarlier: false,
    });
  });
});

describe("asking for earlier turns", () => {
  it("is asked at the top once the area has been sampled, if earlier turns can be asked for", () => {
    const follow = new ScrollFollow();
    follow.sample(at(end(1000), 1000), true);
    assert.equal(follow.sample(at(0, 1000), true).askEarlier, true);
  });

  it("is also asked when the person is within a few pixels of the top", () => {
    const follow = new ScrollFollow();
    follow.sample(at(end(1000), 1000), true);
    assert.equal(follow.sample(at(8, 1000), true).askEarlier, true);
    assert.equal(follow.sample(at(9, 1000), true).askEarlier, false);
  });

  it("is not asked on the first sample, which finds the area before it was scrolled to the end", () => {
    const follow = new ScrollFollow();
    assert.equal(follow.sample(at(0, 1000), true).askEarlier, false);
  });

  it("is not asked when the beginning is shown or an ask runs", () => {
    const follow = new ScrollFollow();
    follow.sample(at(end(1000), 1000), false);
    assert.equal(follow.sample(at(0, 1000), false).askEarlier, false);
  });

  it("is asked when the content is shorter than the area, to fill it", () => {
    const follow = new ScrollFollow();
    follow.sample(at(0, 300), true);
    assert.equal(follow.sample(at(0, 300), true).askEarlier, true);
  });
});
