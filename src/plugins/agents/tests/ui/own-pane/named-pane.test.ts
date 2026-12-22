// The chat panes the chat toggle's pairs name: which one is a copy's own by its terminal, which are another terminal's,
// and what a look makes of them for the pane the copy holds and claims.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { ChatPanePair } from "@herdr-ade/kernel";
import { paneAdapters } from "#adapters/own-pane.ts";
import type { Msg } from "#ui/conversation/model.ts";
import {
  initialOwnPane,
  type OwnPaneAsk,
  type OwnPaneCommand,
  type OwnPaneModel,
  type OwnPaneMsg,
  type PaneLook,
} from "#ui/own-pane/model.ts";
import { claimsOf, namedPanes, updateOwnPane } from "#ui/own-pane/update.ts";

const NOW = 1_800_000_000_000;
const MINE = "me";
const OTHER = "other";

describe("the panes the pairs name", () => {
  const cases: readonly {
    readonly name: string;
    readonly pairs: readonly ChatPanePair[];
    readonly terminal: string | undefined;
    readonly named: string | undefined;
    readonly namedForOthers: readonly string[];
  }[] = [
    {
      name: "one listed pane for the terminal is named for the copy",
      pairs: [["p1", "t1"]],
      terminal: "t1",
      named: "p1",
      namedForOthers: [],
    },
    {
      name: "two listed panes for the terminal name none for the copy, and neither is another's",
      pairs: [
        ["p1", "t1"],
        ["p2", "t1"],
      ],
      terminal: "t1",
      named: undefined,
      namedForOthers: [],
    },
    {
      name: "a pair of the terminal whose pane is not listed names none",
      pairs: [["p9", "t1"]],
      terminal: "t1",
      named: undefined,
      namedForOthers: [],
    },
    {
      name: "a pane of the terminal that is not listed does not keep the listed one from being named",
      pairs: [
        ["p9", "t1"],
        ["p2", "t1"],
      ],
      terminal: "t1",
      named: "p2",
      namedForOthers: [],
    },
    {
      name: "a pair of another terminal is another's",
      pairs: [
        ["p1", "t1"],
        ["p2", "t2"],
        ["p9", "t3"],
      ],
      terminal: "t1",
      named: "p1",
      namedForOthers: ["p2"],
    },
    {
      name: "without a terminal every listed named pane is another's",
      pairs: [
        ["p1", "t1"],
        ["p2", "t2"],
        ["p9", "t3"],
      ],
      terminal: undefined,
      named: undefined,
      namedForOthers: ["p1", "p2"],
    },
    { name: "no pairs name none", pairs: [], terminal: "t1", named: undefined, namedForOthers: [] },
  ];

  for (const { name, pairs, terminal, named, namedForOthers } of cases) {
    it(name, () => {
      assert.deepEqual(namedPanes(pairs, ["p1", "p2"], terminal), { named, namedForOthers });
    });
  }
});

/** A look at two chat panes with the first one focused since the look before, with no click, claim or named pane. */
const look = (given: Partial<PaneLook> = {}): PaneLook => ({
  token: MINE,
  focused: "p1",
  before: "p1",
  likelyAt: undefined,
  chatPanes: ["p1", "p2"],
  claims: {},
  named: undefined,
  namedForOthers: [],
  terminalInNoPane: undefined,
  now: NOW,
  ...given,
});

const looked = (model: OwnPaneModel, given: Partial<PaneLook> = {}) =>
  updateOwnPane(Object.freeze(model), { type: "look", look: look(given) });

const commanded = (model: OwnPaneModel) => updateOwnPane(Object.freeze(model), { type: "focusCommanded", at: NOW });

const claim = (own: string | undefined, takes = false): OwnPaneCommand => ({
  type: "pane.claim",
  token: MINE,
  own,
  closed: [],
  takes,
});

/** A copy that holds the pane, with no proof left and no ask waiting. */
const holding = (own: string): OwnPaneModel => ({ own, proof: undefined, arrived: undefined });

describe("a look at a copy whose pane the pairs name", () => {
  it("holds and claims the unclaimed pane named for it with no proof, without taking it over", () => {
    const [model, asked] = looked(initialOwnPane, { focused: undefined, before: undefined, named: "p2" });
    assert.equal(model.own, "p2");
    assert.deepEqual(asked, [claim("p2")]);
  });

  it("waits for the pane named for it while another copy claims it, and takes it once that claim is gone", () => {
    const [waiting, none] = looked(initialOwnPane, { named: "p2", claims: { p2: OTHER } });
    assert.equal(waiting.own, undefined);
    assert.deepEqual(none, []);

    const [model, asked] = looked(waiting, { named: "p2", claims: {}, now: NOW + 100 });
    assert.equal(model.own, "p2");
    assert.deepEqual(asked, [claim("p2")]);
  });

  it("lets go a pane named for another and holds the pane named for it in the same look, with one claim", () => {
    const [model, asked] = looked(holding("p1"), { claims: { p1: MINE }, named: "p2", namedForOthers: ["p1"] });
    assert.equal(model.own, "p2");
    assert.deepEqual(
      asked.filter((ask) => ask.type === "pane.claim"),
      [claim("p2")],
    );
  });

  it("lets go a pane named for another, and its claim, when no pane is named for it", () => {
    const [model, asked] = looked(holding("p1"), { claims: { p1: MINE }, namedForOthers: ["p1"] });
    assert.equal(model.own, undefined);
    assert.deepEqual(asked, [claim(undefined)]);
  });

  const refused = [
    { proof: "a click's", give: (): OwnPaneModel => initialOwnPane, likelyAt: NOW },
    { proof: "a focus command's", give: (): OwnPaneModel => commanded(initialOwnPane)[0], likelyAt: undefined },
  ] as const;

  for (const { proof, give, likelyAt } of refused) {
    it(`does not take the focused pane named for another on ${proof} proof`, () => {
      const [model, asked] = looked(give(), { likelyAt, namedForOthers: ["p1"] });
      assert.equal(model.own, undefined);
      assert.deepEqual(asked, []);
    });
  }

  it("takes an unnamed focused pane on a focus command and keeps it though another pane is named for it", () => {
    const [taken, asked] = looked(commanded(initialOwnPane)[0], { named: "p2" });
    assert.equal(taken.own, "p1");
    assert.deepEqual(asked, [claim("p1", true)]);

    let model = taken;
    for (let at = 1; at <= 3; at += 1) {
      [model] = looked(model, { named: "p2", claims: { p1: MINE }, now: NOW + at * 1000 });
      assert.equal(model.own, "p1", `look ${at}`);
    }
  });

  it("takes the free pane named for it, not the unnamed focused one a click makes likely", () => {
    const [model, asked] = looked(initialOwnPane, { likelyAt: NOW, named: "p2" });
    assert.equal(model.own, "p2");
    assert.deepEqual(asked, [claim("p2")]);
  });

  it("takes the unnamed focused pane a click makes likely while another copy claims the pane named for it", () => {
    const [model] = looked(initialOwnPane, { likelyAt: NOW, named: "p2", claims: { p2: OTHER } });
    assert.equal(model.own, "p1");
  });

  it("keeps the model and asks nothing once the claims say what it holds", () => {
    const model = holding("p2");
    const [next, asked] = looked(model, { named: "p2", namedForOthers: ["p1"], claims: { p2: MINE, p1: OTHER } });
    assert.strictEqual(next, model);
    assert.deepEqual(asked, []);
  });
});

const ASK: OwnPaneAsk = { type: "pane.needsKeyboard" };

/** The answer to a claim of p1, which leaves the copy holding it or not. */
const answered = (model: OwnPaneModel, held: boolean) =>
  updateOwnPane(Object.freeze(model), { type: "claimed", ok: true, pane: "p1", held });

describe("the keyboard when a copy comes to hold the pane named for it, the focus there since the look before", () => {
  const before = [
    { holding: "holding none before", model: initialOwnPane, given: { named: "p1" } },
    {
      holding: "holding a pane named for another before",
      model: holding("p2"),
      given: { named: "p1", namedForOthers: ["p2"], claims: { p2: MINE } },
    },
  ] as const;

  for (const { holding: held, model, given } of before) {
    it(`is asked for once, when the claim is answered as held, ${held}`, () => {
      const [taken, asked] = looked(model, given);
      assert.deepEqual(asked, [claim("p1")]);

      const [written, answer] = answered(taken, true);
      assert.deepEqual(answer, [ASK]);

      let later = written;
      for (let at = 1; at <= 3; at += 1) {
        const [next, more] = looked(later, { named: "p1", claims: { p1: MINE }, now: NOW + at * 1000 });
        assert.deepEqual(more, [], `look ${at}`);
        later = next;
      }
    });
  }

  it("is asked for at that look when the claims read give the copy the pane already", () => {
    const [model, asked] = looked(initialOwnPane, { named: "p1", claims: { p1: MINE } });
    assert.deepEqual(asked, [ASK]);
    assert.deepEqual(looked(model, { named: "p1", claims: { p1: MINE } })[1], []);
  });

  it("is not asked for while another pane has the focus", () => {
    const [taken, asked] = looked(initialOwnPane, { named: "p1", focused: "p2", before: "p2" });
    assert.deepEqual(asked, [claim("p1")]);
    assert.deepEqual(answered(taken, true)[1], []);
  });

  it("is not asked for when the claim is answered as not held", () => {
    const [taken] = looked(initialOwnPane, { named: "p1" });
    const [refused, asked] = answered(taken, false);
    assert.deepEqual(asked, []);
    assert.deepEqual(looked(refused, { named: "p1", claims: { p1: OTHER } })[1], []);
  });

  for (const claims of [{}, { p1: MINE }]) {
    const read = Object.keys(claims).length === 0 ? "do not give it the pane yet" : "give it the pane already";
    it(`is not asked for by the look that takes the pane on a focus command, the claims read ${read}`, () => {
      const [taken, asked] = looked(commanded(initialOwnPane)[0], { named: "p1", claims });
      assert.deepEqual(asked, [claim("p1", true)]);
      assert.deepEqual(answered(taken, true)[1], []);
    });
  }

  for (const claims of [{}, { p1: MINE }]) {
    const read = Object.keys(claims).length === 0 ? "do not give it the pane yet" : "give it the pane";
    it(`is not asked for when the copy held the pane already, the claims read ${read}`, () => {
      const [model, asked] = looked(holding("p1"), { named: "p1", claims });
      assert.deepEqual(
        asked.filter((ask) => ask.type === ASK.type),
        [],
      );
      assert.deepEqual(answered(model, true)[1], []);
    });
  }
});

/** Two copies of one terminal over one claims value, each claim written by the pane's own adapter as it is asked. */
function twoOfOneTerminal(pairs: readonly ChatPanePair[]) {
  const shared: { claims: unknown; writes: number } = { claims: {}, writes: 0 };
  const adapters = paneAdapters({
    shared: () => shared.claims,
    setShared: (_key, value) => {
      shared.claims = value;
      shared.writes += 1;
    },
    report: (line) => assert.fail(line),
  });
  const copy = (token: string) => {
    let model = initialOwnPane;
    const step = (msg: OwnPaneMsg): void => {
      const [next, asked] = updateOwnPane(Object.freeze(model), msg);
      model = next;
      for (const command of asked) {
        if (command.type !== "pane.claim") continue;
        const answer = adapters["pane.claim"](command) as Msg;
        assert.equal(answer.type, "pane");
        if (answer.type === "pane") step(answer.msg);
      }
    };
    return {
      get own() {
        return model.own;
      },
      look: (given: Partial<PaneLook>) =>
        step({
          type: "look",
          look: look({
            token,
            claims: claimsOf(shared.claims),
            ...namedPanes(pairs, ["p1", "p2"], "t1"),
            ...given,
          }),
        }),
    };
  };
  return { shared, copy };
}

describe("two copies of one terminal", () => {
  const cases = [
    { name: "with the named pane focused and no click", given: {} },
    { name: "with the other pane focused and a click in each", given: { focused: "p2", likelyAt: NOW } },
    { name: "with the named pane focused and a click in each", given: { likelyAt: NOW } },
  ] as const;

  for (const { name, given } of cases) {
    it(`do not take the named pane from each other in turns, ${name}`, () => {
      const { shared, copy } = twoOfOneTerminal([["p1", "t1"]]);
      const [first, second] = [copy("a"), copy("b")];
      first.look(given);
      const settled = shared.writes;
      for (let tick = 0; tick < 10; tick += 1) {
        second.look(given);
        first.look(given);
      }
      assert.equal(first.own, "p1");
      assert.notEqual(second.own, "p1");
      assert.ok(shared.writes - settled <= 1, `${shared.writes - settled} writes after the first settled`);
    });
  }
});
