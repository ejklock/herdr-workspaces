// Test design: the menu role mounted whole, over the menu's stand-in for Herdr. Once its view has started, a warning's line
// has a deadline on the sleep of that view, so the log runs no program to wait.
//
// | Case             | Scenario                                    | Asserts                                   |
// | the view's sleep | the role starts, then a warning is written  | one sleep of 5000 ms is asked of the view |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { ScriptedHost } from "@herdr-ade/view-program/testing";
import type { AsyncContext } from "gpui-kit";

register("../ui/menu/herdr-state-hooks.mjs", import.meta.url);
const { default: Menu } = await import("#roles/menu.ts");
const { roleWarning } = await import("#adapters/host.ts");

/** The waits the view's sleep was asked for. */
const asked: number[] = [];

/** The mounted role, given the one host call the scripted host lacks: a focus handle for the menu's keys. */
class WithSleep extends (Menu as unknown as new () => { init(props: unknown, cx: AsyncContext): void }) {
  override init(props: unknown, cx: AsyncContext): void {
    const sleep = (ms: number): Promise<void> => {
      asked.push(ms);
      return new Promise<void>(() => {});
    };
    const focus_handle = () => ({ focus: () => {}, is_focused: () => true, release: () => true });
    super.init(props, Object.assign(Object.create(cx) as AsyncContext, { sleep, focus_handle }));
  }
}

describe("the menu role", () => {
  it("gives the warning log the sleep of its view when it starts", () => {
    new ScriptedHost(WithSleep as never, { role: "menu", overlay: "ov1" }, {}, []).settle();
    roleWarning("menu")("written after the view started");
    assert.deepEqual(asked, [5000]);
  });
});
