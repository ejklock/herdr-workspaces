// Test design: the agents role mounted whole, over the agents stand-in for Herdr. Once its view has started, a warning's line
// has a deadline on the clock of that view, so the log runs no program to wait.
//
// | Case             | Scenario                                    | Asserts                                                         |
// | the view's clock | the role starts, then a warning is written  | the view's clock holds one more wait, of 5000 ms, for the line  |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { ScriptedHost } from "@herdr-ade/view-program/testing";

const HERDR = new URL("../ui/agents/herdr-world.ts", import.meta.url).href;
registerHooks({
  resolve: (specifier, context, nextResolve) =>
    specifier === "herdr" ? { url: HERDR, shortCircuit: true } : nextResolve(specifier, context),
});
Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => {} } });

const { default: Agents } = await import("#roles/agents.ts");
const { roleWarning } = await import("#adapters/host.ts");

describe("the agents role", () => {
  it("gives the warning log its view's clock: a line's deadline is one more wait on it", () => {
    const host = new ScriptedHost(Agents as ConstructorParameters<typeof ScriptedHost>[0], {}, {}, []);
    host.settle();
    const before = host.activeTimers;
    roleWarning("agents")("written after the view started");
    assert.equal(host.activeTimers, before + 1);
  });
});
