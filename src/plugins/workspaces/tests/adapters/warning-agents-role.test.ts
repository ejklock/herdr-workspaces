// Test design: the agents role mounted whole, over the agents stand-in for Herdr. Once its view has started, a warning's line
// has a deadline on the clock of that view, so the log runs no program to wait.
//
// | Case             | Scenario                                    | Asserts                                                         |
// | the view's clock | the role starts, then a warning is written  | the view's clock holds one more wait for the line, held at 4999 ms and over at 5000 ms |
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
    host.advance(4999);
    assert.equal(host.activeTimers, before + 1, "the line's wait is still held 1 ms before its deadline");
    host.advance(1);
    assert.equal(host.activeTimers, before, "the line's wait is over at 5000 ms");
  });
});
