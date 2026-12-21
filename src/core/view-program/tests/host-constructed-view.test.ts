// Test design: a view constructed from script code, as Herdr's `View` runs it. Herdr's base constructor calls `init` itself,
// before the subclass's fields exist, unless the host is the one creating the view. The stand-in's `View` does the same for a
// view constructed during a call of the scripted host, so a view that starts a delegate with `new` and then calls `init`
// fails here as it fails in the app.
//
// | Case                    | Scenario                                                        | Asserts                                                           |
// | init from the constructor | a view is constructed in the init of a root on a scripted host | its `init` ran once, with the host's context, before any explicit call |
// | the host creates a root | the scripted host makes the root                                | the root's `init` ran once: the host's own call                   |
// | fields come later       | a view with a field is constructed in a hosted init             | its `init` saw no field: the field is installed after the constructor |
// | outside a host          | a test constructs a view with no scripted host running          | nothing ran: the test acts as the host that made it               |
// | a mounted view          | `mount`'s class is constructed in a hosted init and drawn       | it draws its program and throws for no missing field              |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ScriptedHost } from "@herdr-ade/view-program/testing";
import { mount } from "@herdr-ade/view-program";
import type { AsyncContext, Context, Element, Entity } from "gpui-kit";
import { INITIAL, makeRig } from "./support.ts";
import type { Msg } from "./support.ts";

// Importing the testing entry registered the resolve hook, so this loads the recording stand-in and not the host's kit.
const { View } = await import("gpui-kit");

/** A view that records its life under its name; it keeps no field, so the constructor's `init` leaves a trace only in `events`. */
function recording(events: string[], name: string) {
  return class extends View {
    override init(props: Record<string, unknown> | undefined, cx: AsyncContext): void {
      events.push(`${name} init ${JSON.stringify(props ?? null)} ${typeof cx.timer.after}`);
    }
    render(): string {
      return name;
    }
  };
}

describe("a view constructed from script code, as Herdr runs it", () => {
  it("has its init called once by the base constructor, with the host's context, when a hosted init constructs it", () => {
    const events: string[] = [];
    const Inner = recording(events, "inner");
    const Root = class extends View {
      override init(): void {
        events.push("root init");
        new Inner({ given: 1 });
        events.push("root after construct");
      }
      render(): string {
        return "root";
      }
    };
    new ScriptedHost(Root as never, undefined, {}, []);
    assert.deepEqual(events, ["root init", 'inner init {"given":1} function', "root after construct"]);
  });

  it("leaves the init of a root the scripted host creates to the host, so it runs once", () => {
    const events: string[] = [];
    const Root = recording(events, "root");
    new ScriptedHost(Root as never, { role: "pane" }, {}, []);
    assert.deepEqual(events, ['root init {"role":"pane"} function']);
  });

  it("calls init before the subclass's fields exist, so a view that needs one in init fails as it fails in the app", () => {
    const Needing = class extends View {
      #loop: string | null = null;
      override init(): void {
        this.#loop = "started";
      }
      render(): string {
        return String(this.#loop);
      }
    };
    const Root = class extends View {
      override init(): void {
        new Needing();
      }
      render(): string {
        return "root";
      }
    };
    assert.throws(() => new ScriptedHost(Root as never, undefined, {}, []), TypeError);
  });

  it("starts nothing for a view a test constructs with no scripted host running: the test is the host that made it", () => {
    const events: string[] = [];
    const Inner = recording(events, "inner");
    new Inner();
    assert.deepEqual(events, []);
  });

  it("draws the program of a mounted view that a hosted init constructs, with no missing field", () => {
    const rig = makeRig();
    const Mounted = mount(
      View,
      { ...rig.program, init: () => [{ ...INITIAL, log: ["hello"] }, []] },
      {
        adapters: rig.adapters,
        commandFailed: (): Msg => ({ type: "same" }),
        warn: () => {},
      },
    );
    let inner: InstanceType<typeof Mounted> | undefined;
    const Root = class extends View {
      override init(): void {
        inner = new Mounted();
      }
      render(cx: Context): Element | Entity | string {
        return inner?.render(cx) ?? "";
      }
    };
    const host = new ScriptedHost(Root as never, undefined, {}, []);
    assert.doesNotThrow(() => host.settle());
    assert.equal(host.drawn, "hello");
  });
});
