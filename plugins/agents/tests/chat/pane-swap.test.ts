import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { chatsFromText, chatsToText, decide, focusAfter, forgetClosed, landed, openedChatPane, recovery, remembered, resolve, showsChat, type PaneRow, type Step } from "../../src/chat/pane-swap.ts";

const terminalPane = (pane: string, terminal: string, tab = "tab-1"): PaneRow => ({ pane, tab, terminal });
const modPane = (pane: string, mod: string, tab = "tab-1"): PaneRow => ({ pane, tab, terminal: null, mod });
const focusOn = (pane: string, terminal: string | null = null) => ({ pane, terminal });

const twoPanes = [terminalPane("pA", "tA"), terminalPane("pB", "tB")];
const chatBesideB = [modPane("pChat", "chat-view"), terminalPane("pB", "tB")];
type Split = Extract<Step, { command: "pane.split" }>;
const splitOf = (steps: readonly unknown[]) => steps.find((step): step is Split => (step as Step).command === "pane.split");

describe("what the chat toggle runs for the focused pane", () => {
  it("parks a terminal on the right of its tab, then splits its left neighbour, which took its width, to the right with the chat pane", () => {
    const steps = decide({ focus: focusOn("pA", "tA"), panes: [terminalPane("pB", "tB"), terminalPane("pA", "tA")], chats: new Map() });
    assert.deepEqual(steps, [
      { command: "terminal.park", args: { terminal: "tA" } },
      { command: "pane.split", args: { pane: "pB", direction: "right", mod: "chat-view", props: { terminal: "tA" } } },
    ]);
  });

  it("parks a terminal on the left of its tab, splits its right neighbour, which took its width, then swaps the chat pane to the left", () => {
    const steps = decide({ focus: focusOn("pA", "tA"), panes: twoPanes, chats: new Map() });
    assert.deepEqual(steps, [
      { command: "terminal.park", args: { terminal: "tA" } },
      { command: "pane.split", args: { pane: "pB", direction: "right", mod: "chat-view", props: { terminal: "tA" } } },
      { swapLeft: "chat", terminal: "tA" },
    ]);
  });

  it("takes the neighbour from the focused pane's own tab only", () => {
    const panes = [terminalPane("pX", "tX", "tab-2"), terminalPane("pA", "tA"), terminalPane("pB", "tB"), terminalPane("pY", "tY", "tab-3")];
    const steps = decide({ focus: focusOn("pA", "tA"), panes, chats: new Map() });
    assert.equal(splitOf(steps)?.args.pane, "pB");
    assert.deepEqual(steps.at(-1), { swapLeft: "chat", terminal: "tA" });
  });

  it("splits then parks a terminal pane alone in its tab, so the tab keeps a pane throughout", () => {
    const steps = decide({ focus: focusOn("pA", "tA"), panes: [terminalPane("pA", "tA"), terminalPane("pX", "tX", "tab-2")], chats: new Map() });
    assert.deepEqual(steps, [
      { command: "pane.split", args: { pane: "pA", direction: "right", mod: "chat-view", props: { terminal: "tA" } } },
      { command: "terminal.park", args: { terminal: "tA" } },
    ]);
  });

  it("finds the focused terminal's pane through its terminal when the focus names no pane", () => {
    const steps = decide({ focus: { pane: null, terminal: "tB" }, panes: twoPanes, chats: new Map() });
    assert.deepEqual(steps[0], { command: "terminal.park", args: { terminal: "tB" } });
    assert.deepEqual(splitOf(steps)?.args, { pane: "pA", direction: "right", mod: "chat-view", props: { terminal: "tB" } });
  });

  it("closes a known chat pane on the right of its tab, then keeps its terminal right of the left neighbour, which took its width", () => {
    const panes = [terminalPane("pB", "tB"), modPane("pChat", "chat-view")];
    const steps = decide({ focus: focusOn("pChat"), panes, chats: new Map([["pChat", "tA"]]) });
    assert.deepEqual(steps, [
      { command: "pane.close", args: { pane: "pChat" } },
      { command: "pane.focus", args: { pane: "pB" } },
      { command: "terminal.keep", args: { terminal: "tA", place: "right" } },
    ]);
  });

  it("closes a known chat pane on the left of its tab, keeps its terminal right of the right neighbour, then swaps it to the left", () => {
    const steps = decide({ focus: focusOn("pChat"), panes: chatBesideB, chats: new Map([["pChat", "tA"]]) });
    assert.deepEqual(steps, [
      { command: "pane.close", args: { pane: "pChat" } },
      { command: "pane.focus", args: { pane: "pB" } },
      { command: "terminal.keep", args: { terminal: "tA", place: "right" } },
      { swapLeft: "terminal", terminal: "tA" },
    ]);
  });

  it("keeps the terminal beside a known chat pane alone in its tab, then closes the chat pane, so the tab keeps a pane throughout", () => {
    const panes = [modPane("pChat", "chat-view"), terminalPane("pX", "tX", "tab-2")];
    const steps = decide({ focus: focusOn("pChat"), panes, chats: new Map([["pChat", "tA"]]) });
    assert.deepEqual(steps, [
      { command: "pane.focus", args: { pane: "pChat" } },
      { command: "terminal.keep", args: { terminal: "tA", place: "right" } },
      { command: "pane.close", args: { pane: "pChat" } },
    ]);
  });

  it("runs nothing for a focused chat pane the toggle did not open", () => {
    assert.deepEqual(decide({ focus: focusOn("pChat"), panes: chatBesideB, chats: new Map([["pOther", "tA"]]) }), []);
  });

  it("runs nothing when nothing has the focus", () => {
    assert.deepEqual(decide({ focus: undefined, panes: twoPanes, chats: new Map() }), []);
  });

  it("runs nothing for a focused mod pane that is not a chat pane", () => {
    const panes = [modPane("pFiles", "editor-files"), terminalPane("pB", "tB")];
    assert.deepEqual(decide({ focus: focusOn("pFiles"), panes, chats: new Map([["pFiles", "tA"]]) }), []);
  });

  it("runs nothing when the focused pane is not listed", () => {
    assert.deepEqual(decide({ focus: focusOn("pGone", "tGone"), panes: twoPanes, chats: new Map() }), []);
  });
});

describe("the chat panes the toggle remembers", () => {
  it("forgets a chat pane once the pane list no longer holds it, and keeps the others", () => {
    const chats = new Map([["pChat", "tA"], ["pClosed", "tC"]]);
    assert.deepEqual([...forgetClosed(chats, chatBesideB)], [["pChat", "tA"]]);
  });

  it("finds the new chat pane as the one row absent before the split", () => {
    const after = [terminalPane("pA", "tA"), modPane("pNew", "chat-view"), terminalPane("pB", "tB")];
    assert.equal(openedChatPane(twoPanes, after), "pNew");
  });

  it("finds no new chat pane while the split has not landed, or when only another mod's pane appeared", () => {
    assert.equal(openedChatPane(twoPanes, twoPanes), undefined);
    assert.equal(openedChatPane(twoPanes, [...twoPanes, modPane("pFiles", "editor-files")]), undefined);
  });

  it("does not take an older chat pane for the new one", () => {
    const before = [...twoPanes, modPane("pOld", "chat-view", "tab-2")];
    const after = [...before, modPane("pNew", "chat-view")];
    assert.equal(openedChatPane(before, after), "pNew");
  });

  it("remembers the new chat pane with the terminal its split named, once the split landed", () => {
    const split = splitOf(decide({ focus: focusOn("pA", "tA"), panes: twoPanes, chats: new Map() }));
    assert.ok(split);
    const after = [terminalPane("pA", "tA"), modPane("pNew", "chat-view"), terminalPane("pB", "tB")];
    assert.deepEqual([...remembered(new Map([["pOld", "tC"]]), split, twoPanes, after)], [["pOld", "tC"], ["pNew", "tA"]]);
  });

  it("drops the chat pane it closed", () => {
    const close = { command: "pane.close", args: { pane: "pChat" } } as const;
    assert.deepEqual([...remembered(new Map([["pChat", "tA"]]), close, chatBesideB, [terminalPane("pA", "tA"), terminalPane("pB", "tB")])], []);
  });
});

describe("when a step has landed", () => {
  it("has split once the new chat pane is listed", () => {
    const split = { command: "pane.split", args: { pane: "pA", direction: "right", mod: "chat-view", props: { terminal: "tA" } } } as const;
    assert.equal(landed(split, twoPanes, twoPanes), false);
    assert.equal(landed(split, twoPanes, [...twoPanes, modPane("pNew", "chat-view")]), true);
  });

  it("has parked once no pane shows the terminal", () => {
    const park = { command: "terminal.park", args: { terminal: "tA" } } as const;
    assert.equal(landed(park, twoPanes, twoPanes), false);
    assert.equal(landed(park, twoPanes, chatBesideB), true);
  });

  it("has kept once a pane shows the terminal again", () => {
    const keep = { command: "terminal.keep", args: { terminal: "tA", place: "right" } } as const;
    assert.equal(landed(keep, chatBesideB, chatBesideB), false);
    assert.equal(landed(keep, chatBesideB, [...chatBesideB, terminalPane("pA2", "tA")]), true);
  });

  it("has closed once the pane is gone, and has focused at once", () => {
    const close = { command: "pane.close", args: { pane: "pChat" } } as const;
    assert.equal(landed(close, chatBesideB, chatBesideB), false);
    assert.equal(landed(close, chatBesideB, [terminalPane("pB", "tB")]), true);
    assert.equal(landed({ command: "pane.focus", args: { pane: "pChat" } }, chatBesideB, chatBesideB), true);
  });

  it("has swapped once the pane is listed before its tab's pane it followed", () => {
    const swap = { command: "pane.swap", args: { pane: "pChat", direction: "left" } } as const;
    const before = [terminalPane("pX", "tX", "tab-2"), terminalPane("pB", "tB"), modPane("pChat", "chat-view")];
    assert.equal(landed(swap, before, before), false);
    assert.equal(landed(swap, before, [terminalPane("pX", "tX", "tab-2"), modPane("pChat", "chat-view"), terminalPane("pB", "tB")]), true);
  });
});

describe("the pane a swap moves, learnt once the steps before it landed", () => {
  const panes = [terminalPane("pB", "tB"), modPane("pChat", "chat-view"), terminalPane("pKept", "tC")];

  it("is the chat pane opened for the terminal, or the pane that shows the terminal again", () => {
    const chats = new Map([["pChat", "tA"]]);
    assert.deepEqual(resolve({ swapLeft: "chat", terminal: "tA" }, panes, chats), { command: "pane.swap", args: { pane: "pChat", direction: "left" } });
    assert.deepEqual(resolve({ swapLeft: "terminal", terminal: "tC" }, panes, chats), { command: "pane.swap", args: { pane: "pKept", direction: "left" } });
  });

  it("is none while no listed pane is that chat pane or shows that terminal", () => {
    assert.deepEqual(
      [resolve({ swapLeft: "chat", terminal: "tA" }, panes, new Map([["pGone", "tA"]])), resolve({ swapLeft: "terminal", terminal: "tA" }, panes, new Map())],
      [undefined, undefined],
    );
  });

  it("leaves a step that names its pane as it is", () => {
    const park = { command: "terminal.park", args: { terminal: "tA" } } as const;
    assert.equal(resolve(park, panes, new Map()), park);
  });
});

describe("the pane the toggle focuses once a step has landed", () => {
  const split = { command: "pane.split", args: { pane: "pA", direction: "right", mod: "chat-view", props: { terminal: "tA" } } } as const;
  const keep = { command: "terminal.keep", args: { terminal: "tA", place: "right" } } as const;

  it("is the new chat pane after a split", () => {
    const after = [terminalPane("pA", "tA"), modPane("pNew", "chat-view"), terminalPane("pB", "tB")];
    assert.deepEqual(focusAfter(split, twoPanes, after), { command: "pane.focus", args: { pane: "pNew" } });
  });

  it("is the pane that shows the kept terminal after a keep", () => {
    const after = [modPane("pChat", "chat-view"), terminalPane("pKept", "tA"), terminalPane("pB", "tB")];
    assert.deepEqual(focusAfter(keep, chatBesideB, after), { command: "pane.focus", args: { pane: "pKept" } });
  });

  it("is the pane a swap moved", () => {
    const swap = { command: "pane.swap", args: { pane: "pKept", direction: "left" } } as const;
    assert.deepEqual(focusAfter(swap, twoPanes, twoPanes), { command: "pane.focus", args: { pane: "pKept" } });
  });

  it("is none after a park, a focus or a close, and none while the split or the keep shows no pane", () => {
    const others = [
      focusAfter({ command: "terminal.park", args: { terminal: "tA" } }, twoPanes, chatBesideB),
      focusAfter({ command: "pane.focus", args: { pane: "pChat" } }, chatBesideB, chatBesideB),
      focusAfter({ command: "pane.close", args: { pane: "pChat" } }, chatBesideB, twoPanes),
      focusAfter(split, twoPanes, twoPanes),
      focusAfter(keep, chatBesideB, chatBesideB),
    ];
    assert.deepEqual(others, [undefined, undefined, undefined, undefined, undefined]);
  });
});

describe("what the toggle runs when a step never lands", () => {
  const park = { command: "terminal.park", args: { terminal: "tA" } } as const;
  const split = { command: "pane.split", args: { pane: "pB", direction: "right", mod: "chat-view", props: { terminal: "tA" } } } as const;
  const close = { command: "pane.close", args: { pane: "pChat" } } as const;
  const focusB = { command: "pane.focus", args: { pane: "pB" } } as const;
  const keep = { command: "terminal.keep", args: { terminal: "tA", place: "right" } } as const;
  const keepAgain = [{ command: "terminal.keep", args: { terminal: "tA", place: "right" } }];

  it("keeps the parked terminal right of the focused pane again when the chat pane's split never lands", () => {
    assert.deepEqual(recovery([park], split), keepAgain);
  });

  it("keeps the terminal right of the focused pane again when its keep never lands after its chat pane closed", () => {
    assert.deepEqual(recovery([close, focusB], keep), keepAgain);
  });

  it("runs nothing when the split never lands before anything was parked", () => {
    assert.deepEqual(recovery([], { ...split, args: { ...split.args, pane: "pA" } }), []);
  });

  it("runs nothing when the keep never lands before the chat pane closed, or when the park or the close itself never lands", () => {
    const focusChat = { command: "pane.focus", args: { pane: "pChat" } } as const;
    assert.deepEqual([recovery([focusChat], keep), recovery([], park), recovery([], close)], [[], [], []]);
  });

  it("runs nothing when a swap never lands, since the chat pane or the terminal shows already", () => {
    const swap = { command: "pane.swap", args: { pane: "pNew", direction: "left" } } as const;
    assert.deepEqual(recovery([park, split], swap), []);
  });
});

describe("the chat panes kept across a restart", () => {
  it("come back from their stored text as they were", () => {
    const chats = new Map([["pChat", "tA"], ["box/pChat2", "box/t9"]]);
    assert.deepEqual([...chatsFromText(chatsToText(chats))], [["pChat", "tA"], ["box/pChat2", "box/t9"]]);
  });

  it("are none when nothing is stored or the stored text is not a list of pane and terminal pairs", () => {
    const texts = [null, "", "not json", "{}", "[1, 2]", JSON.stringify([["pChat"]]), JSON.stringify([["pChat", 3]])];
    assert.deepEqual(texts.map(text => [...chatsFromText(text)]), texts.map(() => []));
  });

  it("keep the well-formed pairs of a stored list that also holds others", () => {
    assert.deepEqual([...chatsFromText(JSON.stringify([["pChat", "tA"], ["broken"], ["pOther", "tB"]]))], [["pChat", "tA"], ["pOther", "tB"]]);
  });
});

describe("whether the toggle shows as on", () => {
  it("is on while the focused pane is a chat pane and off on a terminal or another mod", () => {
    const panes = [modPane("pChat", "chat-view"), terminalPane("pB", "tB"), modPane("pFiles", "editor-files")];
    assert.deepEqual(
      [showsChat(focusOn("pChat"), panes), showsChat(focusOn("pB", "tB"), panes), showsChat(focusOn("pFiles"), panes), showsChat(undefined, panes)],
      [true, false, false, false],
    );
  });
});
