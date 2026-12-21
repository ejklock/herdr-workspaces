// Test design: the `started` option of `mount`, over the scripted host.
//
// | Case            | Scenario                                       | Asserts                                                  |
// | called once     | a view is mounted with `started`               | it ran once, with the host's context                     |
// | before commands | the program's `init` asks for a command        | `started` ran before that command's adapter did          |
// | before sources  | a source's start reads what `started` set up   | it finds it: `started` ran before the loop started sources |
// | without it      | a view is mounted with no `started`            | the loop starts and runs its commands as before          |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mountOnScriptedHost } from "@herdr-ade/view-program/testing";
import type { Program } from "@herdr-ade/view-program";
import type { AsyncContext } from "gpui-kit";
import { INITIAL, makeRig } from "./support.ts";
import type { Command, Model, Msg } from "./support.ts";

const failed = (cmd: Command): Msg => ({ type: "failed", command: cmd.type, why: "" });

/** The rig's program, whose `init` asks for one `echo` command. */
function askingProgram(rig: ReturnType<typeof makeRig>): Program<Model, Msg, Command> {
  return {
    ...rig.program,
    init: (props) => [rig.program.init(props)[0], [{ type: "echo", text: "first" }]],
  };
}

describe("the started option of a mount", () => {
  it("is called once with the root context, before the first command runs", () => {
    const rig = makeRig();
    const contexts: AsyncContext[] = [];
    const host = mountOnScriptedHost(askingProgram(rig), {
      adapters: rig.adapters,
      commandFailed: failed,
      started: (cx: AsyncContext) => {
        rig.events.push("started");
        contexts.push(cx);
      },
    });
    host.settle();
    assert.equal(contexts.length, 1);
    assert.equal(typeof contexts[0]?.timer.after, "function", "it is the host's context");
    assert.deepEqual(
      rig.events.filter((event) => event === "started" || event === "run echo first"),
      ["started", "run echo first"],
    );
  });

  it("runs before the loop starts its sources, so a source's start finds what it set up", () => {
    const rig = makeRig();
    let setUp = false;
    const seenAtStart: boolean[] = [];
    const watching: Program<Model, Msg, Command> = {
      ...rig.program,
      init: () => [{ ...INITIAL, watching: true }, []],
      subscriptions: () => [
        {
          key: "watch",
          kind: "source" as const,
          start: () => {
            seenAtStart.push(setUp);
            return () => {};
          },
        },
      ],
    };
    const host = mountOnScriptedHost(watching, {
      adapters: rig.adapters,
      commandFailed: failed,
      started: () => {
        setUp = true;
      },
    });
    host.settle();
    assert.deepEqual(seenAtStart, [true]);
  });

  it("starts the loop and runs its commands as before when there is no started option", async () => {
    const rig = makeRig();
    const host = mountOnScriptedHost(askingProgram(rig), { adapters: rig.adapters, commandFailed: failed });
    host.settle();
    await host.idle();
    host.settle();
    assert.ok(rig.events.includes("run echo first"));
    assert.equal(host.drawn, "answered:first");
  });
});
