// Test design: `mountEachCopy`, the view class for a mod whose program keeps state of its own, over the scripted host.
//
// | Case                | Scenario                                                  | Asserts                                                         |
// | separate state      | two copies of one class start and run a command           | each copy's adapter closure counts its own runs, never the other's |
// | start once          | a copy is constructed, started, drawn again and notified  | `start` ran once at `init`, never at construction or a redraw    |
// | one start per copy  | two copies are started                                    | `start` ran twice                                                |
// | the host's base     | a copy is started                                         | the class is the given base's subclass, with its props           |
// | drawn before start  | a copy is drawn with no `init`                            | it refuses with the loop's message                               |
// | close               | a copy with a running source is closed                    | that copy's source stops, the other copy's does not              |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ScriptedHost } from "@herdr-ade/view-program/testing";
import { mountEachCopy, type Started } from "@herdr-ade/view-program";

// Importing the testing entry registered the resolve hook, so this loads the recording stand-in and not the host's kit.
const { View, div } = await import("gpui-kit");

type Command = { readonly type: "bump" };
type Msg = { readonly type: "bumped"; readonly runs: number };

/** What one `start` made: the program of a copy that counts, in a closure of its own, how often its command ran. */
function counting(events: string[]): () => Started<number, Msg, Command, Record<never, never>> {
  return () => {
    events.push("start");
    let runs = 0;
    let stopped = 0;
    return {
      program: {
        init: () => [0, [{ type: "bump" }]],
        update: (_model, msg) => [msg.runs, []],
        view: (model) => div().child(`runs ${model}`),
        subscriptions: () => [
          {
            key: "watch",
            kind: "source",
            start: () => () => {
              stopped += 1;
              events.push(`stopped ${stopped}`);
            },
          },
        ],
      },
      options: {
        adapters: {
          bump: () => {
            runs += 1;
            return { type: "bumped", runs };
          },
        },
        commandFailed: () => ({ type: "bumped", runs: -1 }),
        warn: () => {},
      },
    };
  };
}

/** Starts a copy of `Mounted` on a scripted host, drawn and with its first command answered. */
async function startCopy(Mounted: ConstructorParameters<typeof ScriptedHost>[0]): Promise<ScriptedHost> {
  const host = new ScriptedHost(Mounted, undefined, {}, []);
  host.settle();
  await host.idle();
  return host;
}

const drawnText = (host: ScriptedHost): string | undefined => {
  const tree = host.drawn;
  return typeof tree === "string" ? tree : tree?.children[0]?.toString();
};

describe("the view class made for each copy", () => {
  it("gives each copy the state its own start made: two copies each count their own runs", async () => {
    const Mounted = mountEachCopy(View, counting([]));
    const first = await startCopy(Mounted);
    const second = await startCopy(Mounted);
    assert.equal(drawnText(first), "runs 1");
    assert.equal(drawnText(second), "runs 1");
  });

  it("calls `start` once at each copy's `init`, and not at construction or on a redraw", async () => {
    const events: string[] = [];
    const Mounted = mountEachCopy(View, counting(events));
    const idle = new Mounted();
    assert.deepEqual(events, [], "constructing a copy starts nothing");
    assert.equal(typeof idle.init, "function");
    const host = await startCopy(Mounted);
    host.invalidate();
    host.settle();
    host.advance(1000);
    assert.deepEqual(events, ["start"]);
    await startCopy(Mounted);
    assert.deepEqual(events, ["start", "start"]);
  });

  it("is a subclass of the base it was given, and the program of the copy gets the props the host gave", async () => {
    const seen: unknown[] = [];
    const Mounted = mountEachCopy(View, () => {
      const { program, options } = counting([])();
      return { program: { ...program, init: (props) => (seen.push(props), program.init(props)) }, options };
    });
    assert.ok(new Mounted() instanceof View);
    const host = new ScriptedHost(Mounted, { role: "pane" }, {}, []);
    host.settle();
    await host.idle();
    assert.deepEqual(seen, [{ role: "pane" }]);
  });

  it("refuses to draw a copy the host has not started", () => {
    const Mounted = mountEachCopy(View, counting([]));
    assert.throws(() => new Mounted().render({} as never), /the view was drawn before the host started it/);
  });

  it("closes only its own copy: the source of that copy stops, the other copy's keeps running", async () => {
    const events: string[] = [];
    const Mounted = mountEachCopy(View, counting(events));
    const first = await startCopy(Mounted);
    await startCopy(Mounted);
    first.close();
    assert.deepEqual(events, ["start", "start", "stopped 1"]);
  });
});
