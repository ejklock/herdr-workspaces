// What reaches the host for the pane a copy holds, over a shared value, a list of panes and a command stream that are
// fakes: what a tick's look reads, what a claim writes, and the "focus" commands as
// messages. A host that throws ends in no throw.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mountOnScriptedHost } from "@herdr-ade/view-program/testing";
import { CHAT_PANES_SHARED } from "@herdr-ade/kernel";
import type { Program } from "@herdr-ade/view-program";
import {
  dropClaims,
  focusSource,
  onScreenReading,
  paneAdapters,
  paneReading,
  withoutGoneClaims,
  type PaneHost,
} from "#adapters/own-pane.ts";
import type { Msg } from "#ui/conversation/model.ts";
import { initialOwnPane, type OwnPaneAsk, type OwnPaneMsg, type PaneLook } from "#ui/own-pane/model.ts";
import { claimsOf, updateOwnPane } from "#ui/own-pane/update.ts";

const CLAIMS = "chat-view-panes";

/** A shared value as Herdr keeps it, with each write made to it; `broken` makes a read or a write throw. */
function fakeShared(held: unknown = undefined) {
  const writes: unknown[] = [];
  const state: { value: unknown; broken: { read?: string; write?: string } } = { value: held, broken: {} };
  return {
    writes,
    state,
    shared: (key: string): unknown => {
      assert.equal(key, CLAIMS);
      if (state.broken.read !== undefined) throw new Error(state.broken.read);
      return state.value;
    },
    setShared: (key: string, value: unknown): void => {
      assert.equal(key, CLAIMS);
      if (state.broken.write !== undefined) throw new Error(state.broken.write);
      writes.push(value);
      state.value = value;
    },
  };
}

function mounted(held?: unknown) {
  const store = fakeShared(held);
  const lines: string[] = [];
  const adapters = paneAdapters({
    shared: store.shared,
    setShared: store.setShared,
    report: (line) => void lines.push(line),
  });
  return { adapters, store, lines };
}

const claim = (own: string | undefined, closed: readonly string[] = [], takes = false) =>
  ({ type: "pane.claim", token: "me", own, closed, takes }) as const;

const answered = (held: boolean, pane: string | undefined = "p1"): Msg => ({
  type: "pane",
  msg: { type: "claimed", ok: true, pane, held },
});

const failed: Msg = { type: "pane", msg: { type: "claimed", ok: false } };

describe("the claims of copies that are gone", () => {
  /** Two copies' readers over one shared value, on a clock moved by hand; `apart` gives each a load of its own. */
  function readers(held: unknown, apart = false) {
    const store = fakeShared(held);
    const clock = { now: 1000 };
    const load = new Map<string, number>();
    const reader = (token: string) =>
      withoutGoneClaims({ shared: store.shared, now: () => clock.now }, token, apart ? new Map() : load);
    return { store, clock, reader };
  }

  it("are not read when no copy of this load made them and they were there first", () => {
    const { store, reader } = readers({ p1: "earlier" });
    const read = reader("me");
    assert.deepEqual(read(CLAIMS), {});
    store.state.value = { p1: "earlier", p2: "running" };
    assert.deepEqual(read(CLAIMS), { p2: "running" });
    store.state.value = {};
    read(CLAIMS);
    store.state.value = { p1: "earlier" };
    assert.deepEqual(read(CLAIMS), { p1: "earlier" }, "one that comes back was written by a copy that runs");
  });

  it("are read while their copy reads the claims, and no more once it stopped for 1 s", () => {
    const { clock, reader } = readers({ p1: "first" });
    reader("first")(CLAIMS);
    const read = reader("me");
    clock.now += 999;
    assert.deepEqual(read(CLAIMS), { p1: "first" });
    clock.now += 1;
    assert.deepEqual(read(CLAIMS), {});
  });

  for (const [name, named] of [
    ["the panes named by no pair", undefined],
    ["both for the pane a pair names", "p1"],
  ] as const)
    it(`leave two running copies of two loads writing no more than one claim each, ${name}`, () => {
      const { store, clock, reader } = readers({}, true);
      const copies = ["a", "b"].map((token, at) => {
        const shared = reader(token);
        const adapters = paneAdapters({ shared, setShared: store.setShared, report: assert.fail });
        return { token, shared, adapters, model: initialOwnPane, likelyAt: at === 0 ? 1000 : 1100 };
      });
      for (let look = 0; look < 40; look += 1) {
        for (const copy of copies.slice(0, look === 0 ? 1 : 2)) {
          const claims = claimsOf(copy.shared(CLAIMS));
          const seen: PaneLook = {
            token: copy.token,
            focused: "p1",
            before: "p1",
            terminalInNoPane: undefined,
            onScreen: true,
            likelyAt: copy.likelyAt === clock.now ? clock.now : undefined,
            chatPanes: ["p1", "p2"],
            claims,
            named,
            namedForOthers: [],
            now: clock.now,
          };
          const [model, asks] = updateOwnPane(copy.model, { type: "look", look: seen });
          copy.model = model;
          for (const ask of asks) {
            if (ask.type !== "pane.claim") continue;
            const answer = copy.adapters["pane.claim"](ask) as Extract<Msg, { type: "pane" }>;
            [copy.model] = updateOwnPane(copy.model, answer.msg);
          }
        }
        clock.now += 100;
      }
      assert.ok(store.writes.length <= 2, `${store.writes.length} writes`);
    });
});

describe("a claim", () => {
  it("is written over the claims read when it is made, and answered", () => {
    const { adapters, store } = mounted({ p2: "other" });
    assert.deepEqual(adapters["pane.claim"](claim("p1")), answered(true));
    assert.deepEqual(store.writes, [{ p2: "other", p1: "me" }]);
  });

  it("keeps the claim of a pane opened after it was asked", () => {
    const { adapters, store } = mounted({ p9: "gone" });
    const command = claim("p1", ["p9"]);
    store.state.value = { p9: "gone", p3: "other" };
    adapters["pane.claim"](command);
    assert.deepEqual(store.writes, [{ p3: "other", p1: "me" }]);
  });

  it("keeps the claim another copy wrote after it was asked", () => {
    const { adapters, store } = mounted({});
    const command = claim("p1");
    store.state.value = { p2: "other" };
    adapters["pane.claim"](command);
    assert.deepEqual(store.writes, [{ p2: "other", p1: "me" }]);
  });

  it("leaves a pane another copy claimed after it was asked, unless it takes the pane over", () => {
    const left = mounted({ p1: "other" });
    assert.deepEqual(left.adapters["pane.claim"](claim("p1")), answered(false));
    assert.deepEqual(left.store.writes, []);

    const taken = mounted({ p1: "other" });
    assert.deepEqual(taken.adapters["pane.claim"](claim("p1", [], true)), answered(true));
    assert.deepEqual(taken.store.writes, [{ p1: "me" }]);
  });

  it("still drops this copy's earlier claim when another copy claimed the pane it moves to", () => {
    const { adapters, store } = mounted({ p1: "other", p2: "me" });
    adapters["pane.claim"](claim("p1"));
    assert.deepEqual(store.writes, [{ p1: "other" }]);
  });

  it("writes nothing when the claims already say it", () => {
    const { adapters, store } = mounted({ p1: "me", p2: "other" });
    assert.deepEqual(adapters["pane.claim"](claim("p1")), answered(true));
    assert.deepEqual(store.writes, []);
  });

  it("drops this copy's claim when it holds no pane, and the claims of panes no longer listed", () => {
    const { adapters, store } = mounted({ p1: "me", p2: "other", p9: "gone" });
    const nothingClaimed: Msg = { type: "pane", msg: { type: "claimed", ok: true, pane: undefined, held: false } };
    assert.deepEqual(adapters["pane.claim"](claim(undefined, ["p9"])), nothingClaimed);
    assert.deepEqual(store.writes, [{ p2: "other" }]);
  });

  for (const side of ["read", "write"] as const) {
    it(`is answered as failed and reported when the shared value cannot be ${side === "read" ? "read" : "written"}`, () => {
      const { adapters, store, lines } = mounted({});
      store.state.broken[side] = "released";
      assert.deepEqual(adapters["pane.claim"](claim("p1")), failed);
      assert.deepEqual(adapters["pane.claim"](claim("p1")), failed);
      assert.deepEqual(store.writes, []);
      assert.deepEqual(lines, ['The command "pane.claim" failed: Error: released']);
      store.state.broken[side] = "gone";
      adapters["pane.claim"](claim("p1"));
      assert.equal(lines.length, 2);
    });
  }
});

describe("the claims of a copy that closes", () => {
  const cases = [
    { name: "are dropped and the other copies' stay", held: { p1: "mine", p2: "other" }, writes: [{ p2: "other" }] },
    { name: "are not written when it has none", held: { p2: "other" }, writes: [] },
    { name: "are not written when nothing was ever shared", held: undefined, writes: [] },
  ];

  for (const { name, held, writes } of cases) {
    it(name, () => {
      const store = fakeShared(held);
      dropClaims({ shared: store.shared, setShared: store.setShared, report: (line) => assert.fail(line) }, "mine");
      assert.deepEqual(store.writes, writes);
    });
  }

  for (const side of ["read", "write"] as const) {
    it(`are reported and nothing is thrown when the ${side} of the shared value fails`, () => {
      const store = fakeShared({ p1: "mine" });
      store.state.broken[side] = "released";
      const lines: string[] = [];
      const report = (line: string): void => void lines.push(line);
      dropClaims({ shared: store.shared, setShared: store.setShared, report }, "mine");
      assert.deepEqual(store.writes, []);
      assert.deepEqual(lines, ["The claims of a closed chat pane were not dropped: Error: released"]);
    });
  }
});

/**
 * Copies of the pane's part over one shared value, run by hand, so a test chooses what happens between a copy's look and
 * the write of its claim.
 */
function copies(held: Record<string, string>) {
  const store = fakeShared(held);
  const adapters = paneAdapters({
    shared: store.shared,
    setShared: store.setShared,
    report: () => undefined,
  });
  const copy = (token: string) => {
    let model = initialOwnPane;
    const commands: OwnPaneAsk[] = [];
    const step = (msg: OwnPaneMsg): void => {
      const [next, asked] = updateOwnPane(model, msg);
      model = next;
      commands.push(...asked);
    };
    return {
      get own() {
        return model.own;
      },
      command: () => step({ type: "focusCommanded", at: 1000 }),
      look: (given: Partial<PaneLook> = {}) =>
        step({
          type: "look",
          look: {
            token,
            focused: "p1",
            before: "p1",
            likelyAt: undefined,
            chatPanes: ["p1", "p2"],
            claims: claimsOf(store.state.value),
            named: undefined,
            namedForOthers: [],
            terminalInNoPane: undefined,
            onScreen: true,
            now: 1000,
            ...given,
          },
        }),
      /** Runs the claims asked so far, each answered to the copy. */
      write: () => {
        for (const command of commands.splice(0)) {
          if (command.type !== "pane.claim") continue;
          const answer = adapters["pane.claim"](command) as Msg;
          assert.equal(answer.type, "pane");
          if (answer.type === "pane") step(answer.msg);
        }
      },
    };
  };
  return { store, copy };
}

describe("two copies over one shared value", () => {
  for (const order of ["before", "after"] as const) {
    it(`leave two focus commands on one pane to the last one, the other copy looking ${order} the first claim is written`, () => {
      const { store, copy } = copies({ p1: "a", p2: "b" });
      const [a, b] = [copy("a"), copy("b")];
      a.look({ likelyAt: 1000 });
      b.look({ focused: "p2", before: "p2", likelyAt: 1000 });
      assert.deepEqual(store.writes, []);

      // The focus goes to the second copy's pane and back before either copy looks.
      b.command();
      a.command();
      b.look();
      if (order === "before") a.look();
      b.write();
      if (order === "after") a.look();
      a.write();
      for (let tick = 0; tick < 10; tick += 1) {
        b.look();
        a.look();
        b.write();
        a.write();
      }

      assert.ok(store.writes.length <= 2, `${store.writes.length} writes`);
      assert.deepEqual(store.state.value, { p1: "a" });
      assert.deepEqual([a.own, b.own], ["p1", undefined]);
    });
  }

  it("keep the claim of a pane opened while the other copy's claim waits to be written", () => {
    const { store, copy } = copies({});
    const [a, b] = [copy("a"), copy("b")];
    a.look({ chatPanes: ["p1"], likelyAt: 1000 });
    b.look({ focused: "p2", before: "p2", likelyAt: 1000 });
    b.write();
    a.write();
    b.look({ focused: "p2", before: "p2" });
    a.look();
    b.write();
    a.write();

    assert.equal(store.writes.length, 2);
    assert.deepEqual(store.state.value, { p1: "a", p2: "b" });
  });
});

describe("what a look reads", () => {
  const host = (given: Partial<PaneHost> = {}): PaneHost => ({
    focused: () => ({ pane: "p1", terminal: null }),
    panes: () => [
      { pane: "p1", tab: "b1", mod: "chat-view" },
      { pane: "t1", tab: "b1" },
      { pane: "f1", tab: "b1", mod: "files" },
      { pane: "p2", tab: "b2", mod: "chat-view" },
    ],
    spaces: () => [],
    window: () => ({ visible: true }),
    shared: () => ({ p2: "other", p3: 4 }),
    now: () => 1000,
    ...given,
  });
  const watch = { look: (focused: string | undefined) => ({ focused, before: "p2", likelyAt: 900 }) };

  it("is the focused pane, the chat view's panes, the claims and the time, with what the watch keeps", () => {
    assert.deepEqual(paneReading(host(), "me", watch, "t1")(), {
      token: "me",
      focused: "p1",
      before: "p2",
      likelyAt: 900,
      chatPanes: ["p1", "p2"],
      claims: { p2: "other" },
      named: undefined,
      namedForOthers: [],
      terminalInNoPane: undefined,
      onScreen: true,
      now: 1000,
    });
  });

  /** Two spaces: the first shows the tab `b1`, with `b2` beside it, and the second, which is not shown, its tab `b3`. */
  const spaces = () => [
    {
      active: true,
      tabs: [
        { id: "b1", active: true },
        { id: "b2", active: false },
      ],
    },
    { active: false, tabs: [{ id: "b3", active: true }] },
  ];

  for (const { place, tab, focused, visible, claims, onScreen } of [
    { place: "in the tab shown", tab: "b1", focused: "p1", visible: true, claims: { p2: "me" }, onScreen: true },
    { place: "in another tab", tab: "b2", focused: "p1", visible: true, claims: { p2: "me" }, onScreen: false },
    { place: "in a space not shown", tab: "b3", focused: "p1", visible: true, claims: { p2: "me" }, onScreen: false },
    { place: "in a tab no space lists", tab: "b9", focused: "p1", visible: true, claims: { p2: "me" }, onScreen: true },
    {
      place: "behind a hidden window",
      tab: "b1",
      focused: "p2",
      visible: false,
      claims: { p2: "me" },
      onScreen: false,
    },
    {
      place: "claimed by another copy",
      tab: "b2",
      focused: "p1",
      visible: true,
      claims: { p2: "you" },
      onScreen: true,
    },
  ] as const) {
    it(`says that a pane ${place} is ${onScreen ? "on" : "off"} screen, in a look and in the reading alone`, () => {
      const given = host({
        focused: () => ({ pane: focused, terminal: null }),
        panes: () => [
          { pane: "p1", tab: "b1", mod: "chat-view" },
          { pane: "p2", tab, mod: "chat-view" },
        ],
        spaces,
        window: () => ({ visible }),
        shared: (key) => (key === CLAIMS ? claims : undefined),
      });
      assert.equal(paneReading(given, "me", watch, undefined)().onScreen, onScreen);
      assert.equal(onScreenReading(given, "me")(), onScreen);
    });
  }

  it("reads no space for the pane that has the focus", () => {
    const unread = host({
      spaces: () => assert.fail("the spaces were read"),
      shared: (key) => (key === CLAIMS ? { p1: "me" } : undefined),
    });
    assert.equal(paneReading(unread, "me", watch, undefined)().onScreen, true);
  });

  /** A host whose shared values hold the chat toggle's pairs, and no claim. */
  const sharing = (pairs: unknown): PaneHost =>
    host({ shared: (key) => (key === CHAT_PANES_SHARED ? pairs : undefined) });
  const pairs = [
    ["p1", "t1"],
    ["p2", "t2"],
    ["p9", "t1"],
  ];

  for (const { terminal, named, namedForOthers } of [
    { terminal: "t1", named: "p1", namedForOthers: ["p2"] },
    { terminal: undefined, named: undefined, namedForOthers: ["p1", "p2"] },
  ]) {
    const copy = terminal === undefined ? "a copy with no terminal" : "a copy of a terminal";
    it(`is the pane the shared pairs name for ${copy}, and the ones they name for others`, () => {
      const read = paneReading(sharing(pairs), "me", watch, terminal)();
      assert.deepEqual([read.named, read.namedForOthers], [named, namedForOthers]);
    });
  }

  for (const [value, shared] of [
    ["missing", undefined],
    ["no list", { p1: "t1" }],
    ["a list of malformed entries", [["p1"], ["p1", 7], "p1", null, ["p1", "t1", "p2"]]],
  ] as const) {
    it(`names no pane while the shared pairs are ${value}`, () => {
      const read = paneReading(sharing(shared), "me", watch, "t1")();
      assert.deepEqual([read.named, read.namedForOthers], [undefined, []]);
    });
  }

  it("has no focused pane while the app has none, or none in a pane", () => {
    for (const focused of [() => null, () => ({ pane: null, terminal: null })])
      assert.equal(paneReading(host({ focused }), "me", watch, undefined)().focused, undefined);
  });

  for (const { has, focus, pane, terminalInNoPane } of [
    { has: "a terminal in no pane", focus: { pane: null, terminal: "t9" }, pane: undefined, terminalInNoPane: "t9" },
    { has: "a terminal pane", focus: { pane: "p1", terminal: "t1" }, pane: "p1", terminalInNoPane: undefined },
    { has: "neither", focus: { pane: null, terminal: null }, pane: undefined, terminalInNoPane: undefined },
    { has: "nothing focused", focus: null, pane: undefined, terminalInNoPane: undefined },
  ]) {
    it(`says which terminal in no pane has the focus, with ${has}`, () => {
      const read = paneReading(host({ focused: () => focus }), "me", watch, undefined)();
      assert.deepEqual([read.focused, read.terminalInNoPane], [pane, terminalInNoPane]);
    });
  }
});

/** A stream of the host's commands, which the test sends one at a time and ends. */
function commandStream() {
  const waiting: { send: (command: string) => void; end: (error: Error) => void }[] = [];
  const next = (): Promise<string> => new Promise((send, end) => void waiting.push({ send, end }));
  return {
    next,
    get waits() {
      return waiting.length;
    },
    send: (command: string) => waiting.shift()?.send(command),
    end: () => waiting.shift()?.end(new Error("the view closed")),
  };
}

/** A program that only listens for the commands, and draws the messages it got; each message asks for its own draw. */
function listening(stream: ReturnType<typeof commandStream>) {
  const got: Msg[] = [];
  const source = focusSource(stream.next, () => 5000);
  const program: Program<number, Msg, never> = {
    init: () => [0, []],
    update: (count, msg) => {
      got.push(msg);
      return [count + 1, []];
    },
    view: (count) => String(count) as never,
    subscriptions: () => [source],
  };
  const host = mountOnScriptedHost(program, {
    adapters: {},
    commandFailed: (cmd) => cmd,
  });
  const settled = async (): Promise<void> => {
    host.settle();
    await host.idle();
  };
  return { got, host, settled };
}

describe("the focus commands as a source", () => {
  const commanded: Msg = { type: "pane", msg: { type: "focusCommanded", at: 5000 } };

  it("sends one message for each focus command, with its time, and none for another command", async () => {
    const stream = commandStream();
    const { got, settled } = listening(stream);
    await settled();
    for (const command of ["focus", "open", "focus"]) {
      stream.send(command);
      // oxlint-disable-next-line eslint/no-await-in-loop -- the next command is waited for once this one is heard
      await settled();
    }
    assert.deepEqual(got, [commanded, commanded]);
  });

  it("is started once however often the program is drawn, so one wait stands for the next command", async () => {
    const stream = commandStream();
    const { settled } = listening(stream);
    await settled();
    for (let at = 0; at < 3; at += 1) {
      stream.send("focus");
      // oxlint-disable-next-line eslint/no-await-in-loop -- each command changes the model before the next
      await settled();
      assert.equal(stream.waits, 1);
    }
  });

  it("ends quietly when the stream ends", async () => {
    const stream = commandStream();
    const { got, settled } = listening(stream);
    await settled();
    stream.end();
    await settled();
    assert.equal(stream.waits, 0);
    assert.deepEqual(got, []);
  });
});
