// Which states of the chat have nothing under way that a look at the app moves on, and what the program's tick makes of
// them: a glance, and a full look only when it is due.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { TickSub } from "@herdr-ade/view-program";
import type { PendingMessage } from "#chat-view/pending.ts";
import { initialModel, type Model, type Msg } from "#ui/conversation/model.ts";
import { ON_SCREEN_LOOK_MS, type ConversationHost } from "#ui/conversation/program.ts";
import { settled } from "#ui/conversation/settled.ts";
import { programDrawnBy, restingAgent } from "./resting-field.ts";

const { keyboard, ownPane, composer, scroll, pill } = initialModel;

/** A chat on screen that holds its pane, whose agent is at rest. */
const REST: Model = {
  ...initialModel,
  laidOut: true,
  onScreen: true,
  ownPane: { ...ownPane, own: "p1", arrived: undefined },
  keyboard: { ...keyboard, due: undefined },
};

describe("a chat", () => {
  it("is settled on screen, in its pane, with nothing under way, also once a Done has faded", () => {
    assert.equal(settled(REST), true);
    assert.equal(settled({ ...REST, pill: { ...pill, mark: { kind: "done", visible: false } } }), true);
  });

  const UNDER_WAY: readonly (readonly [string, Partial<Model>])[] = [
    ["it is not laid out", { laidOut: false }],
    ["it is off screen", { onScreen: false }],
    ["it does not know its pane", { ownPane: { ...ownPane, own: undefined } }],
    ["the focus waits for the pane's claim", { ownPane: { ...ownPane, own: "p1", arrived: "p1" } }],
    ["an ask for the keyboard waits", { keyboard: { ...keyboard, due: 1 } }],
    ["the keyboard is on its way to the field", { keyboardLanding: { expiresAt: undefined } }],
    ["the completion menu is open", { composer: { ...composer, menu: { ...composer.menu, shownKind: "command" } } }],
    ["a message sent waits to be shown", { scroll: { ...scroll, pending: [{} as PendingMessage] } }],
    ["a turn runs", { pill: { ...pill, mark: { kind: "working", visible: true } } }],
    ["the agent waits for the person", { pill: { ...pill, mark: { kind: "blocked", visible: true } } }],
    ["a Done is about to fade", { pill: { ...pill, mark: { kind: "done", visible: true } } }],
  ];
  for (const [when, over] of UNDER_WAY)
    it(`is not settled while ${when}`, () => assert.equal(settled({ ...REST, ...over }), false));
});

describe("the tick of a settled chat", () => {
  /** The program's tick for the model, over a glance and a clock the test sets, with how many times the queue was looked at. */
  const tickOf = (model: Model) => {
    const seen = { glance: ["idle"] as readonly unknown[], now: 1_000, queue: 0 };
    const source = { kind: "source" };
    const { subscriptions } = programDrawnBy({
      ...restingAgent,
      session: source,
      composer: source,
      field: source,
      glance: () => seen.glance,
      now: () => seen.now,
      lookAtQueue: () => void (seen.queue += 1),
    } as unknown as ConversationHost);
    const [tick] = subscriptions(model).filter((sub): sub is TickSub<Msg> => sub.kind === "tick");
    assert.ok(tick);
    const looked = (): boolean => {
      seen.now += ON_SCREEN_LOOK_MS;
      return tick.toMsg() !== undefined;
    };
    return { seen, tick, looked };
  };

  it("looks at the queue each time, and tells the program nothing while the glance stays", () => {
    const { seen, tick, looked } = tickOf(REST);
    assert.equal(tick.ms, ON_SCREEN_LOOK_MS);
    assert.deepEqual([looked(), looked(), looked(), looked()], [true, true, false, false]);
    assert.equal(seen.queue, 4);
  });

  it("tells the program at the tick whose glance moved, as soon as before", () => {
    const { seen, looked } = tickOf(REST);
    assert.deepEqual([looked(), looked(), looked()], [true, true, false]);
    seen.glance = ["working"];
    assert.equal(looked(), true);
  });

  it("tells the program every time while something is under way", () => {
    const { looked, tick } = tickOf({ ...REST, keyboard: { ...keyboard, due: 1 } });
    assert.deepEqual([looked(), looked(), looked(), looked()], [true, true, true, true]);
    assert.notEqual(tick.key, tickOf(REST).tick.key, "the tick that runs would go on as it was");
  });
});
