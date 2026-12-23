import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  anchorOf,
  backCommand,
  backTerminalOf,
  chatsFromText,
  chatsToText,
  decide,
  decideBack,
  decidePane,
  focusAfter,
  focusShown,
  forgetClosed,
  keepPlacement,
  landed,
  openedChatPane,
  paneCommand,
  paneOfCommand,
  recovery,
  remembered,
  repairKeep,
  resolve,
  terminalsOf,
  type PaneRow,
  type PendingSwap,
  type Step,
} from "../../src/chat/pane-swap.ts";

const terminalPane = (pane: string, terminal: string, tab = "tab-1"): PaneRow => ({ pane, tab, terminal });
const modPane = (pane: string, mod: string, tab = "tab-1"): PaneRow => ({ pane, tab, terminal: null, mod });
const focusOn = (pane: string, terminal: string | null = null) => ({ pane, terminal });

const twoPanes = [terminalPane("pA", "tA"), terminalPane("pB", "tB")];
const chatBesideB = [modPane("pChat", "chat-view"), terminalPane("pB", "tB")];
type Split = Extract<Step, { command: "pane.split" }>;
const splitOf = (steps: readonly unknown[]) =>
  steps.find((step): step is Split => (step as Step).command === "pane.split");

describe("what the chat toggle runs for the focused pane", () => {
  it("parks a terminal on the right of its tab, then splits its left neighbour, which took its width, to the right with the chat pane", () => {
    const steps = decide({
      focus: focusOn("pA", "tA"),
      panes: [terminalPane("pB", "tB"), terminalPane("pA", "tA")],
      chats: new Map(),
    });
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
    const panes = [
      terminalPane("pX", "tX", "tab-2"),
      terminalPane("pA", "tA"),
      terminalPane("pB", "tB"),
      terminalPane("pY", "tY", "tab-3"),
    ];
    const steps = decide({ focus: focusOn("pA", "tA"), panes, chats: new Map() });
    assert.equal(splitOf(steps)?.args.pane, "pB");
    assert.deepEqual(steps.at(-1), { swapLeft: "chat", terminal: "tA" });
  });

  it("splits then parks a terminal pane alone in its tab, so the tab keeps a pane throughout", () => {
    const steps = decide({
      focus: focusOn("pA", "tA"),
      panes: [terminalPane("pA", "tA"), terminalPane("pX", "tX", "tab-2")],
      chats: new Map(),
    });
    assert.deepEqual(steps, [
      { command: "pane.split", args: { pane: "pA", direction: "right", mod: "chat-view", props: { terminal: "tA" } } },
      { command: "terminal.park", args: { terminal: "tA" } },
    ]);
  });

  it("finds the focused terminal's pane through its terminal when the focus names no pane", () => {
    const steps = decide({ focus: { pane: null, terminal: "tB" }, panes: twoPanes, chats: new Map() });
    assert.deepEqual(steps[0], { command: "terminal.park", args: { terminal: "tB" } });
    assert.deepEqual(splitOf(steps)?.args, {
      pane: "pA",
      direction: "right",
      mod: "chat-view",
      props: { terminal: "tB" },
    });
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

  it("keeps the terminal of a known chat pane that stands first of two right of the chat pane, then closes the chat pane, moving no pane", () => {
    const steps = decide({ focus: focusOn("pChat"), panes: chatBesideB, chats: new Map([["pChat", "tA"]]) });
    assert.deepEqual(steps, [
      { command: "pane.focus", args: { pane: "pChat" } },
      { command: "terminal.keep", args: { terminal: "tA", place: "right" } },
      { command: "pane.close", args: { pane: "pChat" } },
    ]);
  });

  it("does the same for a known chat pane that stands first of three", () => {
    const panes = [modPane("pChat", "chat-view"), terminalPane("pB", "tB"), terminalPane("pC", "tC")];
    assert.deepEqual(decide({ focus: focusOn("pChat"), panes, chats: new Map([["pChat", "tA"]]) }), [
      { command: "pane.focus", args: { pane: "pChat" } },
      { command: "terminal.keep", args: { terminal: "tA", place: "right" } },
      { command: "pane.close", args: { pane: "pChat" } },
    ]);
  });

  it("closes a known chat pane in the middle of its tab, then keeps its terminal right of the pane before it", () => {
    const panes = [terminalPane("pB", "tB"), modPane("pChat", "chat-view"), terminalPane("pC", "tC")];
    assert.deepEqual(decide({ focus: focusOn("pChat"), panes, chats: new Map([["pChat", "tA"]]) }), [
      { command: "pane.close", args: { pane: "pChat" } },
      { command: "pane.focus", args: { pane: "pB" } },
      { command: "terminal.keep", args: { terminal: "tA", place: "right" } },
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

describe("what the chat toggle runs for the chat pane of a named terminal", () => {
  const chats = new Map([["pChat", "tA"]]);

  it("focuses the chat pane first, whatever pane has the focus, then turns it back into its terminal on the right of its tab", () => {
    const panes = [terminalPane("pB", "tB"), modPane("pChat", "chat-view")];
    assert.deepEqual(decideBack("tA", panes, chats), [
      { command: "pane.focus", args: { pane: "pChat" } },
      { command: "pane.close", args: { pane: "pChat" } },
      { command: "pane.focus", args: { pane: "pB" } },
      { command: "terminal.keep", args: { terminal: "tA", place: "right" } },
    ]);
  });

  it("focuses a chat pane that stands first once, keeps its terminal right of it and closes it, moving no pane", () => {
    assert.deepEqual(decideBack("tA", chatBesideB, chats), [
      { command: "pane.focus", args: { pane: "pChat" } },
      { command: "terminal.keep", args: { terminal: "tA", place: "right" } },
      { command: "pane.close", args: { pane: "pChat" } },
    ]);
  });

  it("names the chat pane of the terminal asked for when the tab holds another chat pane", () => {
    const panes = [modPane("pChatB", "chat-view"), modPane("pChat", "chat-view"), terminalPane("pB", "tB")];
    assert.deepEqual(
      decideBack(
        "tA",
        panes,
        new Map([
          ["pChatB", "tB"],
          ["pChat", "tA"],
        ]),
      ),
      [
        { command: "pane.focus", args: { pane: "pChat" } },
        { command: "pane.close", args: { pane: "pChat" } },
        { command: "pane.focus", args: { pane: "pChatB" } },
        { command: "terminal.keep", args: { terminal: "tA", place: "right" } },
      ],
    );
  });

  it("keeps the terminal beside a chat pane alone in its tab, then closes the chat pane, focusing it once", () => {
    const panes = [modPane("pChat", "chat-view"), terminalPane("pX", "tX", "tab-2")];
    assert.deepEqual(decideBack("tA", panes, chats), [
      { command: "pane.focus", args: { pane: "pChat" } },
      { command: "terminal.keep", args: { terminal: "tA", place: "right" } },
      { command: "pane.close", args: { pane: "pChat" } },
    ]);
  });

  it("runs nothing for a terminal with no chat pane the toggle opened", () => {
    assert.deepEqual(decideBack("tOther", chatBesideB, chats), []);
  });

  it("runs nothing when the chat pane the toggle remembers is not listed or is not a chat pane", () => {
    assert.deepEqual(decideBack("tA", twoPanes, chats), []);
    assert.deepEqual(decideBack("tA", [modPane("pChat", "editor-files"), terminalPane("pB", "tB")], chats), []);
  });
});

describe("the command the chat view's Terminal button sends", () => {
  /** What Herdr delivers to the mod's nextCommand() for run("<mod>.<command>"): the command after the mod's name. */
  const deliveredTo = (name: string) => name.slice(name.indexOf(".") + 1);

  it("names the terminal after the command, and the toggle reads it back whole", () => {
    assert.equal(backTerminalOf(deliveredTo(backCommand("t5"))), "t5");
    assert.equal(backTerminalOf(deliveredTo(backCommand("box/t5"))), "box/t5");
  });

  it("is run on the toggle's mod, so Herdr delivers it to the toggle", () => {
    assert.equal(backCommand("t5").startsWith("chat."), true);
  });

  it("reads the terminal from a delivered command written out by hand", () => {
    assert.equal(backTerminalOf("back:tA"), "tA");
    assert.equal(backTerminalOf("back:box/t9"), "box/t9");
  });

  it("names no terminal for the toggle key's command, another command or an empty name", () => {
    assert.deepEqual(
      [backTerminalOf("toggle"), backTerminalOf("back:"), backTerminalOf("focus")],
      [undefined, undefined, undefined],
    );
  });
});

describe("the command a pane header's chat button sends", () => {
  /** What Herdr delivers to the mod's nextCommand() for run("<mod>.<command>"): the command after the mod's name. */
  const deliveredTo = (name: string) => name.slice(name.indexOf(".") + 1);

  it("names the pane after the command, on the toggle's mod, and the toggle reads it back whole", () => {
    assert.equal(paneCommand("p5").startsWith("chat."), true);
    assert.equal(paneOfCommand(deliveredTo(paneCommand("p5"))), "p5");
    assert.equal(paneOfCommand(deliveredTo(paneCommand("box/p5"))), "box/p5");
  });

  it("names no pane for the toggle key's command, the Terminal button's command or an empty name", () => {
    assert.deepEqual(
      [paneOfCommand("toggle"), paneOfCommand("back:tA"), paneOfCommand("pane:")],
      [undefined, undefined, undefined],
    );
  });

  it("decides for the pane it names as the toggle decides for that pane focused, whichever pane has the focus", () => {
    const panes = [terminalPane("pA", "tA"), terminalPane("pB", "tB")];
    assert.deepEqual(
      decidePane("pB", panes, new Map()),
      decide({ focus: focusOn("pB", "tB"), panes, chats: new Map() }),
    );
    const chats = new Map([["pChat", "tA"]]);
    const withChat = [modPane("pChat", "chat-view"), terminalPane("pB", "tB")];
    assert.deepEqual(decidePane("pChat", withChat, chats), decide({ focus: focusOn("pChat"), panes: withChat, chats }));
    assert.deepEqual(decidePane("pGone", panes, new Map()), []);
  });
});

describe("the chat panes the toggle remembers", () => {
  it("forgets a chat pane once the pane list no longer holds it, and keeps the others", () => {
    const chats = new Map([
      ["pChat", "tA"],
      ["pClosed", "tC"],
    ]);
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
    assert.deepEqual(
      [...remembered(new Map([["pOld", "tC"]]), split, twoPanes, after)],
      [
        ["pOld", "tC"],
        ["pNew", "tA"],
      ],
    );
  });

  it("drops the chat pane it closed", () => {
    const close = { command: "pane.close", args: { pane: "pChat" } } as const;
    assert.deepEqual(
      [
        ...remembered(new Map([["pChat", "tA"]]), close, chatBesideB, [
          terminalPane("pA", "tA"),
          terminalPane("pB", "tB"),
        ]),
      ],
      [],
    );
  });
});

describe("when a step has landed", () => {
  it("has split once the new chat pane is listed", () => {
    const split = {
      command: "pane.split",
      args: { pane: "pA", direction: "right", mod: "chat-view", props: { terminal: "tA" } },
    } as const;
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
    assert.equal(
      landed(swap, before, [
        terminalPane("pX", "tX", "tab-2"),
        modPane("pChat", "chat-view"),
        terminalPane("pB", "tB"),
      ]),
      true,
    );
  });
});

describe("the pane a swap moves, learnt once the steps before it landed", () => {
  const panes = [terminalPane("pB", "tB"), modPane("pChat", "chat-view"), terminalPane("pKept", "tC")];

  it("is the chat pane opened for the terminal", () => {
    assert.deepEqual(resolve({ swapLeft: "chat", terminal: "tA" }, panes, new Map([["pChat", "tA"]])), {
      command: "pane.swap",
      args: { pane: "pChat", direction: "left" },
    });
  });

  it("is none while no listed pane is that chat pane", () => {
    assert.equal(resolve({ swapLeft: "chat", terminal: "tA" }, panes, new Map([["pGone", "tA"]])), undefined);
  });

  it("leaves a step that names its pane as it is", () => {
    const park = { command: "terminal.park", args: { terminal: "tA" } } as const;
    assert.equal(resolve(park, panes, new Map()), park);
  });
});

describe("whether the keep put the terminal right of the pane it was kept beside", () => {
  it("is placed when the terminal's pane is listed right after the anchor pane", () => {
    const panes = [modPane("pChat", "chat-view"), terminalPane("pA", "tA"), terminalPane("pB", "tB")];
    assert.equal(keepPlacement("tA", "pChat", panes), "placed");
  });

  it("is misplaced when the terminal's pane is listed beside another pane, the shape a wrong keep leaves", () => {
    const panes = [modPane("pChat", "chat-view"), terminalPane("pB", "tB"), terminalPane("pA", "tA")];
    assert.equal(keepPlacement("tA", "pChat", panes), "misplaced");
  });

  it("is misplaced when the terminal's pane is listed left of the anchor pane or in another tab", () => {
    assert.equal(keepPlacement("tA", "pChat", [terminalPane("pA", "tA"), modPane("pChat", "chat-view")]), "misplaced");
    assert.equal(
      keepPlacement("tA", "pChat", [modPane("pChat", "chat-view"), terminalPane("pA", "tA", "tab-2")]),
      "misplaced",
    );
  });

  it("is pending, not misplaced, while no pane shows the terminal yet", () => {
    assert.equal(keepPlacement("tA", "pChat", [modPane("pChat", "chat-view"), terminalPane("pB", "tB")]), "pending");
  });

  it("is placed when the keep had no anchor to check against", () => {
    assert.equal(keepPlacement("tA", undefined, [terminalPane("pA", "tA")]), "placed");
  });

  it("takes the anchor from the last focus that ran", () => {
    const focusChat = { command: "pane.focus", args: { pane: "pChat" } } as const;
    const focusB = { command: "pane.focus", args: { pane: "pB" } } as const;
    const close = { command: "pane.close", args: { pane: "pChat" } } as const;
    assert.deepEqual(
      [anchorOf([focusChat, close, focusB]), anchorOf([close]), anchorOf([])],
      ["pB", undefined, undefined],
    );
  });
});

describe("how a keep that landed beside the wrong pane is put right", () => {
  it("parks the terminal, focuses the anchor pane and keeps the terminal again", () => {
    assert.deepEqual(repairKeep("tA", "pChat", 0), {
      steps: [
        { command: "terminal.park", args: { terminal: "tA" } },
        { command: "pane.focus", args: { pane: "pChat" } },
        { command: "terminal.keep", args: { terminal: "tA", place: "right" } },
      ],
    });
  });

  it("does it twice, and the second time the same way", () => {
    assert.deepEqual(repairKeep("tA", "pChat", 1), repairKeep("tA", "pChat", 0));
  });

  it("stops with a warning that names the terminal once it was put right twice already", () => {
    const stopped = repairKeep("tA", "pChat", 2);
    assert.ok("warning" in stopped);
    assert.match(stopped.warning, /tA/);
  });
});

describe("whether a focus step shows in the app's focus", () => {
  const focusPChat = { command: "pane.focus", args: { pane: "pChat" } } as const;

  it("shows when the focus is the pane the step named", () => {
    assert.equal(focusShown(focusPChat, focusOn("pChat")), true);
  });

  it("does not show while another pane, or none, has the focus", () => {
    assert.deepEqual(
      [
        focusShown(focusPChat, focusOn("pB", "tB")),
        focusShown(focusPChat, { pane: null, terminal: null }),
        focusShown(focusPChat, undefined),
      ],
      [false, false, false],
    );
  });

  it("has nothing to await after a step that names its own target", () => {
    const close = { command: "pane.close", args: { pane: "pChat" } } as const;
    const keep = { command: "terminal.keep", args: { terminal: "tA", place: "right" } } as const;
    assert.deepEqual([focusShown(close, undefined), focusShown(keep, focusOn("pB", "tB"))], [true, true]);
  });
});

describe("what turning a chat pane on and then off leaves", () => {
  type Row = PaneRow;
  type Model = { rows: Row[]; focus: string; made: number; chats: ReadonlyMap<string, string>; heirs: string[] };

  /** Herdr as the toggle sees it: a new pane lands right of its anchor, a pane that goes gives its width to the pane
   *  left of it, or right of it when it is first, and a kept terminal lands right of the focused pane. */
  function apply(model: Model, step: Step): Model {
    const rows = [...model.rows];
    const at = (pane: string) => rows.findIndex((row) => row.pane === pane);
    const heirOf = (index: number) => rows[index === 0 ? index + 1 : index - 1]?.pane ?? "";
    let made = model.made;
    let focus = model.focus;
    const heirs = [...model.heirs];
    switch (step.command) {
      case "pane.split":
        made += 1;
        rows.splice(at(step.args.pane) + 1, 0, {
          pane: `pNew${made}`,
          tab: "tab-1",
          terminal: null,
          mod: step.args.mod,
        });
        break;
      case "terminal.park": {
        const index = rows.findIndex((row) => row.terminal === step.args.terminal);
        heirs.push(heirOf(index));
        rows.splice(index, 1);
        break;
      }
      case "terminal.keep":
        made += 1;
        rows.splice(at(focus) + 1, 0, { pane: `pNew${made}`, tab: "tab-1", terminal: step.args.terminal });
        break;
      case "pane.close":
        heirs.push(heirOf(at(step.args.pane)));
        rows.splice(at(step.args.pane), 1);
        break;
      case "pane.focus":
        focus = step.args.pane;
        break;
      case "pane.swap": {
        const index = at(step.args.pane);
        const left = rows[index - 1];
        const moved = rows[index];
        if (left !== undefined && moved !== undefined) rows.splice(index - 1, 2, moved, left);
        break;
      }
    }
    return { rows, focus, made, chats: model.chats, heirs };
  }

  /** Runs a decision the way the toggle does: each planned step as resolved from the panes now, then what it remembers
   *  and the focus it gives. */
  function perform(start: Model, planned: readonly (Step | PendingSwap)[]): { model: Model; ran: Step[] } {
    let model = start;
    const ran: Step[] = [];
    for (const next of planned) {
      const step = resolve(next, model.rows, model.chats);
      assert.ok(step, "every planned step resolves");
      const before = model.rows;
      model = apply(model, step);
      model = { ...model, chats: remembered(model.chats, step, before, model.rows) };
      const focus = focusAfter(step, before, model.rows);
      if (focus !== undefined) model = apply(model, focus);
      ran.push(step);
    }
    return { model, ran };
  }

  const order = (rows: readonly Row[]) => rows.map((row) => row.terminal ?? row.mod);

  for (const size of [1, 2, 3]) {
    for (let place = 0; place < size; place += 1) {
      it(`gives back the row of ${size} with the terminal at ${place}, moving no pane when it goes off`, () => {
        const rows = Array.from({ length: size }, (_, index) => terminalPane(`p${index}`, `t${index}`));
        const target = `t${place}`;
        const start: Model = { rows, focus: `p${place}`, made: 0, chats: new Map(), heirs: [] };
        const on = perform(start, decide({ focus: focusOn(`p${place}`, target), panes: rows, chats: new Map() }));
        assert.deepEqual(
          order(on.model.rows),
          rows.map((_, index) => (index === place ? "chat-view" : `t${index}`)),
        );
        const chatPane = on.model.rows.find((row) => row.mod === "chat-view")?.pane;
        assert.ok(chatPane);
        const off = perform(
          { ...on.model, heirs: [] },
          decide({ focus: focusOn(chatPane), panes: on.model.rows, chats: on.model.chats }),
        );
        assert.deepEqual(order(off.model.rows), order(rows));
        assert.equal(
          off.ran.some((step) => step.command === "pane.swap"),
          false,
        );
      });
    }
  }

  it("gives the width of a chat pane that stood first to the terminal kept right of it", () => {
    const rows = [modPane("pChat", "chat-view"), terminalPane("pB", "tB"), terminalPane("pC", "tC")];
    const start: Model = { rows, focus: "pChat", made: 0, chats: new Map([["pChat", "tA"]]), heirs: [] };
    const off = perform(start, decide({ focus: focusOn("pChat"), panes: rows, chats: start.chats }));
    const kept = off.model.rows.find((row) => row.terminal === "tA")?.pane;
    assert.deepEqual(off.model.heirs, [kept]);
  });
});

describe("the pane the toggle focuses once a step has landed", () => {
  const split = {
    command: "pane.split",
    args: { pane: "pA", direction: "right", mod: "chat-view", props: { terminal: "tA" } },
  } as const;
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
  const split = {
    command: "pane.split",
    args: { pane: "pB", direction: "right", mod: "chat-view", props: { terminal: "tA" } },
  } as const;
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
    const chats = new Map([
      ["pChat", "tA"],
      ["box/pChat2", "box/t9"],
    ]);
    assert.deepEqual(
      [...chatsFromText(chatsToText(chats))],
      [
        ["pChat", "tA"],
        ["box/pChat2", "box/t9"],
      ],
    );
  });

  it("are none when nothing is stored or the stored text is not a list of pane and terminal pairs", () => {
    const texts = [null, "", "not json", "{}", "[1, 2]", JSON.stringify([["pChat"]]), JSON.stringify([["pChat", 3]])];
    assert.deepEqual(
      texts.map((text) => [...chatsFromText(text)]),
      texts.map(() => []),
    );
  });

  it("keep the well-formed pairs of a stored list that also holds others", () => {
    assert.deepEqual(
      [...chatsFromText(JSON.stringify([["pChat", "tA"], ["broken"], ["pOther", "tB"]]))],
      [
        ["pChat", "tA"],
        ["pOther", "tB"],
      ],
    );
  });
});

describe("the terminals the steps of a toggle name", () => {
  it("are each named once, in order, and none for a close or a focus", () => {
    const steps: readonly (Step | PendingSwap)[] = [
      { command: "pane.focus", args: { pane: "p1" } },
      { command: "terminal.park", args: { terminal: "tA" } },
      { command: "pane.split", args: { pane: "p2", direction: "right", mod: "chat-view", props: { terminal: "tA" } } },
      { swapLeft: "chat", terminal: "tA" },
      { command: "terminal.keep", args: { terminal: "dev/t5", place: "right" } },
      { command: "pane.close", args: { pane: "p9" } },
    ];
    assert.deepEqual(terminalsOf(steps), ["tA", "dev/t5"]);
  });
});
