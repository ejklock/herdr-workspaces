// Test design: what `gpui-base` answers under test beyond the layout helpers: a text state that holds its value, selection and
// keyboard calls and runs the handlers a view gave it when a test fires an event, the element that frames it, and the focus
// handle the scripted host's context makes.
//
// | Case                 | Level                   | Scenario                                         | Asserts                                              |
// | the text state       | stand-in                | made with a value, set, selected, focused        | the value, the selection and the count of focus calls |
// | its events           | stand-in                | handlers added, an event fired with a context    | each runs in the order added, with the context; none is a no-op |
// | the framing element  | stand-in, scripted host | a view draws `Input.new(state)`                  | `findNode` finds it, with the state it frames        |
// | the focus handle     | scripted host           | a view asks its context for one, and focuses it  | the host records the handle and each focus           |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode, inputStateOf, mountOnScriptedHost } from "@herdr-ade/view-program/testing";
import type { Program } from "@herdr-ade/view-program";

// Importing the testing entry registered the resolve hook, so this loads the recording stand-in and not the host's kit.
// The recording names (`emit`, `focusCalls`) are not in the kit's typings, so the stand-in's own module types it.
const base = (await import("gpui-base")) as unknown as typeof import("#view-program/testing/base-standin.ts");
const kit = await import("gpui-kit");

describe("the recording text state", () => {
  it("holds the value it was made with, and a new one replaces it", () => {
    const state = base.InputState.new({ value: "~" });
    assert.equal(state.value(), "~");
    state.set_value("/home/me");
    assert.equal(state.value(), "/home/me");
  });

  it("starts empty when made with no value", () => {
    assert.equal(base.InputState.new().value(), "");
  });

  it("gives the selection back as it was set, and a cursor at the start before that", () => {
    const state = base.InputState.new({ value: "Beta" });
    assert.deepEqual(state.selected_range(), { start: 0, end: 0 });
    state.set_selected_range({ start: 0, end: 4 });
    assert.deepEqual(state.selected_range(), { start: 0, end: 4 });
  });

  it("counts each time the keyboard is moved onto it", () => {
    const state = base.InputState.new({ value: "" });
    assert.equal(state.focusCalls, 0);
    state.focus();
    state.focus();
    assert.equal(state.focusCalls, 2);
  });
});

describe("the events of the recording text state", () => {
  it("runs the handlers of an event in the order they were added, each with the context it was fired with", () => {
    const state = base.InputState.new({ value: "" });
    const seen: string[] = [];
    const cx = { name: "context" };
    state.on("change", (_event, given) => seen.push(`first ${(given as typeof cx).name}`));
    state.on("change", (_event, given) => seen.push(`second ${(given as typeof cx).name}`));
    state.emit("change", cx);
    assert.deepEqual(seen, ["first context", "second context"]);
  });

  it("keeps the events apart: a handler runs only for its own event", () => {
    const state = base.InputState.new({ value: "" });
    const seen: string[] = [];
    for (const event of ["change", "submit", "focus", "blur"] as const) state.on(event, () => seen.push(event));
    state.emit("submit", {});
    state.emit("blur", {});
    assert.deepEqual(seen, ["submit", "blur"]);
  });

  it("does nothing for an event nobody listens to", () => {
    const state = base.InputState.new({ value: "" });
    assert.doesNotThrow(() => state.emit("focus", {}));
  });

  it("says a handler was added", () => {
    assert.equal(
      base.InputState.new().on("change", () => {}),
      true,
    );
  });
});

/** The program of a view that draws `Input.new(state)`, and of one that makes a focus handle when it starts. */
type TestProgram<Handles> = Program<null, never, { readonly type: string }, Handles>;

/** Mounts a view that draws `Input.new(state)` and hands the test the state and the host. */
function drawingAnInput() {
  const state = base.InputState.new({ value: "name" });
  const program: TestProgram<null> = {
    init: () => [null, []],
    update: (model) => [model, []],
    subscriptions: () => [],
    view: () => kit.div().id("frame").child(base.Input.new(state).h(36).px(10)),
  };
  const host = mountOnScriptedHost(program, { adapters: {}, commandFailed: () => null as never });
  host.settle();
  return { state, host };
}

describe("the element that frames a text state", () => {
  it("is found by `findNode`, with the calls the view made on it and the state it frames", () => {
    const { state, host } = drawingAnInput();
    const node = findNode(host.drawn!, (candidate) => candidate.tag === "Input");
    assert.deepEqual(node?.calls, [
      { name: "h", args: [36] },
      { name: "px", args: [10] },
    ]);
    assert.equal(node?.args?.[0], state);
    assert.equal(inputStateOf(host.drawn!), state);
  });

  it("is not found in a view that draws none", () => {
    const host = mountOnScriptedHost(
      {
        init: () => [null, []],
        update: (model) => [model, []],
        subscriptions: () => [],
        view: () => kit.div().child("text"),
      } satisfies TestProgram<never>,
      { adapters: {}, commandFailed: () => null as never },
    );
    host.settle();
    assert.equal(inputStateOf(host.drawn!), undefined);
  });
});

/** A view that makes a focus handle when it starts, as a dialog does. */
function makingAHandle() {
  const held: { handle: { focus: () => void; is_focused: () => boolean } | undefined } = { handle: undefined };
  const program: TestProgram<null> = {
    init: () => [null, []],
    update: (model) => [model, []],
    subscriptions: () => [],
    handles: (cx) => {
      held.handle = cx.focus_handle();
      return null;
    },
    view: () => "",
  };
  const host = mountOnScriptedHost(program, { adapters: {}, commandFailed: () => null as never });
  return { host, held };
}

describe("the focus handle of the scripted host's context", () => {
  it("makes a handle the host records, with no focus yet", () => {
    const { host, held } = makingAHandle();
    assert.equal(host.focusHandles.length, 1);
    assert.equal(host.focusHandles[0]?.focusCalls, 0);
    assert.equal(held.handle?.is_focused(), false);
  });

  it("records each time the handle is given the keyboard, and says it has it after", () => {
    const { host, held } = makingAHandle();
    held.handle?.focus();
    held.handle?.focus();
    assert.equal(host.focusHandles[0]?.focusCalls, 2);
    assert.equal(held.handle?.is_focused(), true);
  });

  it("is refused while the view draws, as the host refuses it", () => {
    const program: TestProgram<{ readonly makeHandle: () => unknown }> = {
      init: () => [null, []],
      update: (model) => [model, []],
      subscriptions: () => [],
      handles: (cx) => ({ makeHandle: () => cx.focus_handle() }),
      view: (_model, ctx) => {
        ctx.handles.makeHandle();
        return "";
      },
    };
    const host = mountOnScriptedHost(program, { adapters: {}, commandFailed: () => null as never });
    assert.throws(() => host.render(), /cx\.focus_handle\(\) is refused during render/);
  });
});

describe("the text state's making during a draw", () => {
  it("is refused while the view draws, as the kit refuses it", () => {
    const program: TestProgram<null> = {
      init: () => [null, []],
      update: (model) => [model, []],
      subscriptions: () => [],
      view: () => {
        base.InputState.new({ value: "late" });
        return "";
      },
    };
    const host = mountOnScriptedHost(program, { adapters: {}, commandFailed: () => null as never });
    assert.throws(() => host.render(), /InputState\.new\(\) is refused during render/);
  });

  it("is accepted when the view starts and after a draw ended", () => {
    const program: TestProgram<{ readonly state: unknown }> = {
      init: () => [null, []],
      update: (model) => [model, []],
      subscriptions: () => [],
      handles: () => ({ state: base.InputState.new({ value: "early" }) }),
      view: () => "",
    };
    const host = mountOnScriptedHost(program, { adapters: {}, commandFailed: () => null as never });
    host.render();
    assert.doesNotThrow(() => base.InputState.new({ value: "after" }));
  });
});
