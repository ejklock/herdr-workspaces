// Test design: the agents role mounted whole, over the agents stand-in for Herdr. Once its view has started, a warning's
// line has a deadline on the sleep of that view, so the log runs no program to wait.
//
// | Case             | Scenario                                    | Asserts                                   |
// | the view's sleep | the role starts, then a warning is written  | one sleep of 5000 ms is asked of the view |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { ScriptedHost } from "@herdr-ade/view-program/testing";
import type { AsyncContext } from "gpui-kit";

const HERDR = new URL("../ui/agents/herdr-world.ts", import.meta.url).href;
registerHooks({
  resolve: (specifier, context, nextResolve) =>
    specifier === "herdr" ? { url: HERDR, shortCircuit: true } : nextResolve(specifier, context),
});
Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => {} } });

const { default: Agents } = await import("#roles/agents.ts");
const { roleWarning } = await import("#adapters/host.ts");

/** The waits the view's sleep was asked for. */
const asked: number[] = [];

class WithSleep extends (Agents as unknown as new () => { init(props: unknown, cx: AsyncContext): void }) {
  override init(props: unknown, cx: AsyncContext): void {
    const sleep = (ms: number): Promise<void> => {
      asked.push(ms);
      return new Promise<void>(() => {});
    };
    super.init(props, Object.assign(Object.create(cx) as AsyncContext, { sleep }));
  }
}

describe("the agents role", () => {
  it("gives the warning log the sleep of its view when it starts", () => {
    new ScriptedHost(WithSleep as never, {}, {}, []).settle();
    roleWarning("agents")("written after the view started");
    assert.deepEqual(asked, [5000]);
  });
});
