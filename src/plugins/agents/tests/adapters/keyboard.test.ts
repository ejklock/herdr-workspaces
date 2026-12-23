// The adapters of the keyboard's commands, over a focus that is a fake and the watch the chat view holds: an ask is given
// once, a press that moved the keyboard since it was sent overtakes it, and a focus that throws leaves it to be given.
// One tied to a pane moves nothing while the focus is away from that pane, and still waits to be given. The sub-agent's view
// that was left says whether it had the keyboard, and moves nothing.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { keyboardAdapters, settleField, type KeyboardDeps } from "#adapters/keyboard.ts";
import { KeyboardWatch } from "#chat-view/scroll.ts";
import type { HostFocus } from "#ui/own-pane/model.ts";

/** The adapters over a focus that counts and can be broken, with the lines written to the log. */
function mounted() {
  const lines: string[] = [];
  const focus: { given: number; broken: string | undefined; onView: boolean } = {
    given: 0,
    broken: undefined,
    onView: false,
  };
  const host: { focus: HostFocus | null; broken: string | undefined } = { focus: null, broken: undefined };
  const watch = new KeyboardWatch();
  const deps: KeyboardDeps = {
    focusHolder: () => {
      if (focus.broken !== undefined) throw new Error(focus.broken);
      focus.given += 1;
    },
    viewHadKeyboard: () => {
      if (focus.broken !== undefined) throw new Error(focus.broken);
      return focus.onView;
    },
    hostFocus: () => {
      if (host.broken !== undefined) throw new Error(host.broken);
      return host.focus;
    },
    watch,
    report: (line) => void lines.push(line),
  };
  const adapters = keyboardAdapters(deps);
  const give = (seq: number, tiedPane?: string) => adapters["keyboard.give"]({ type: "keyboard.give", seq, tiedPane });
  const viewLeft = () => adapters["keyboard.viewLeft"]({ type: "keyboard.viewLeft" });
  return { deps, give, viewLeft, watch, focus, host, lines };
}

const applied = (seq: number) => ({ type: "keyboard", msg: { type: "applied", seq } });

const onPane = (pane: string): HostFocus => ({ pane, terminal: null });
const onTerminalInNoPane: HostFocus = { pane: null, terminal: "t9" };

describe("the ask for the keyboard that a draw sent", () => {
  it("is given, and answered as applied", () => {
    const { give, watch, focus } = mounted();
    assert.equal(watch.due(2, true), 2);
    assert.deepEqual(give(2), applied(2));
    assert.equal(focus.given, 1);
  });

  it("is given once when a second draw sends it again before it is over", () => {
    const { give, watch, focus } = mounted();
    watch.due(2, true);
    watch.due(2, true);
    give(2);
    assert.deepEqual(give(2), applied(2));
    assert.equal(focus.given, 1);
    assert.equal(watch.due(2, true), undefined);
  });

  it("does nothing once a press moved the keyboard, and is answered as over", () => {
    const { give, watch, focus } = mounted();
    watch.due(2, true);
    watch.pressed();
    assert.deepEqual(give(2), applied(2));
    assert.equal(focus.given, 0);
  });

  it("is not overtaken by a press made before it was sent", () => {
    const { give, watch, focus } = mounted();
    watch.due(2, true);
    watch.pressed();
    assert.equal(watch.due(3, true), 3);
    give(3);
    assert.equal(focus.given, 1);
  });

  it("does nothing once a draw finds no ask waiting, and a later ask is still given", () => {
    for (const attached of [true, false]) {
      const { give, watch, focus } = mounted();
      watch.due(2, true);
      assert.equal(watch.due(undefined, attached), undefined);
      assert.deepEqual(give(2), applied(2));
      assert.equal(focus.given, 0);

      assert.equal(watch.due(3, true), 3);
      give(3);
      assert.equal(focus.given, 1);
    }
  });

  it("stays to be given when the focus cannot move, and nothing is thrown or answered", () => {
    const { give, watch, focus, lines } = mounted();
    watch.due(2, true);
    focus.broken = "released";
    assert.equal(give(2), undefined);
    assert.deepEqual(lines, ['The command "keyboard.give" failed: Error: released']);

    assert.equal(watch.due(2, true), 2, "the next draw does not send it again");
    focus.broken = undefined;
    assert.deepEqual(give(2), applied(2));
    assert.equal(focus.given, 1);
  });

  it("writes a reason once until it changes", () => {
    const { give, focus, lines } = mounted();
    focus.broken = "released";
    give(2);
    give(2);
    focus.broken = "gone";
    give(2);
    assert.deepEqual(lines, [
      'The command "keyboard.give" failed: Error: released',
      'The command "keyboard.give" failed: Error: gone',
    ]);
  });
});

describe("the ask for the keyboard that is tied to a pane", () => {
  /** The adapters after a draw sent the ask numbered 2. */
  const sent = () => {
    const on = mounted();
    on.watch.due(2, true);
    return on;
  };

  it("moves nothing, answers nothing and still stands when another pane has the focus, to be given once its own has it", () => {
    const { give, watch, focus, host, lines } = sent();
    host.focus = onPane("p2");
    assert.equal(give(2, "p1"), undefined);
    assert.equal(focus.given, 0);
    assert.equal(watch.due(2, true), 2, "the next draw does not send it again");

    host.focus = onPane("p1");
    assert.deepEqual(give(2, "p1"), applied(2));
    assert.deepEqual(give(2, "p1"), applied(2));
    assert.equal(focus.given, 1);
    assert.deepEqual(lines, []);
  });

  it("moves nothing and answers nothing while a terminal in no pane has the focus, and is given once its pane has it", () => {
    const { give, watch, focus, host, lines } = sent();
    host.focus = onTerminalInNoPane;
    assert.equal(give(2, "p1"), undefined);
    assert.equal(focus.given, 0);
    assert.equal(watch.due(2, true), 2, "the next draw does not send it again");

    host.focus = { pane: "p1", terminal: "t1" };
    assert.deepEqual(give(2, "p1"), applied(2));
    assert.equal(focus.given, 1);
    assert.deepEqual(lines, []);
  });

  it("is given once when its pane has the focus", () => {
    const { give, focus, host } = sent();
    host.focus = onPane("p1");
    assert.deepEqual(give(2, "p1"), applied(2));
    assert.deepEqual(give(2, "p1"), applied(2));
    assert.equal(focus.given, 1);
  });

  for (const [state, nothing] of [
    ["the app names no focus", null],
    ["neither a pane nor a terminal has the focus", { pane: null, terminal: null }],
  ] as const) {
    it(`is given when ${state}`, () => {
      const { give, focus, host } = sent();
      host.focus = nothing;
      assert.deepEqual(give(2, "p1"), applied(2));
      assert.equal(focus.given, 1);
    });
  }

  it("is given when the focus cannot be read, and the reason is written once", () => {
    const { give, watch, focus, host, lines } = sent();
    host.broken = "released";
    assert.deepEqual(give(2, "p1"), applied(2));
    watch.due(3, true);
    assert.deepEqual(give(3, "p1"), applied(3));
    assert.equal(focus.given, 2);
    assert.deepEqual(lines, ['The command "keyboard.give" failed: Error: released']);
  });

  it("is given whatever has the focus when it is tied to none", () => {
    for (const elsewhere of [onPane("p2"), onTerminalInNoPane]) {
      const { give, focus, host } = sent();
      host.focus = elsewhere;
      assert.deepEqual(give(2), applied(2));
      assert.equal(focus.given, 1);
    }
  });
});

describe("the sub-agent's view that was left", () => {
  it("says it had the keyboard, and moves nothing", () => {
    const { viewLeft, focus, lines } = mounted();
    focus.onView = true;
    assert.deepEqual(viewLeft(), { type: "keyboard", msg: { type: "viewHeld" } });
    assert.equal(focus.given, 0);
    assert.deepEqual(lines, []);
  });

  it("answers nothing when the keyboard is elsewhere", () => {
    const { viewLeft, focus, lines } = mounted();
    assert.equal(viewLeft(), undefined);
    assert.equal(focus.given, 0);
    assert.deepEqual(lines, []);
  });

  it("answers nothing when the read throws, and writes a reason once until it changes", () => {
    const { viewLeft, focus, lines } = mounted();
    focus.onView = true;
    focus.broken = "released";
    assert.equal(viewLeft(), undefined);
    assert.equal(viewLeft(), undefined);
    focus.broken = "gone";
    assert.equal(viewLeft(), undefined);
    assert.deepEqual(lines, [
      'The command "keyboard.viewLeft" failed: Error: released',
      'The command "keyboard.viewLeft" failed: Error: gone',
    ]);
  });
});

describe("the field given the keyboard before it was drawn", () => {
  /** Settles a field with the host's focus at `at`; answers what the field was told. */
  const settled = (at: HostFocus | null, own: string | undefined): readonly boolean[] => {
    const { deps, host } = mounted();
    const told: boolean[] = [];
    host.focus = at;
    settleField((here) => void told.push(here), deps, own);
    return told;
  };

  it("has it here while the focus is on the chat's pane or on nothing", () => {
    assert.deepEqual(settled(onPane("p1"), "p1"), [true]);
    assert.deepEqual(settled(null, "p1"), [true]);
  });

  it("does not have it here once the focus is on another pane or a terminal in none", () => {
    assert.deepEqual(settled(onPane("p2"), "p1"), [false]);
    assert.deepEqual(settled(onTerminalInNoPane, "p1"), [false]);
  });

  it("is left to its own word while the chat knows no pane of its own", () => {
    assert.deepEqual(settled(null, undefined), []);
  });

  it("throws nothing when the field does, and writes the reason", () => {
    const { deps, lines } = mounted();
    const broken = (): void => {
      throw new Error("released");
    };
    settleField(broken, deps, "p1");
    assert.deepEqual(lines, ["The keyboard was not given again: Error: released"]);
  });
});
