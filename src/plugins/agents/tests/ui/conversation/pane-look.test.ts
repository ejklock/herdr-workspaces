// What a tick's look at the focus and the panes makes of the mounted root program, on a scripted host, with the pane's
// own reading, watch and adapters over a focus, a list of panes and a shared value that are fakes.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CHAT_PANES_SHARED } from "@herdr-ade/kernel";
import { mountOnScriptedHost } from "@herdr-ade/view-program/testing";
import type { Adapters, Program, SourceSub } from "@herdr-ade/view-program";
import { paneAdapters, paneReading } from "#adapters/own-pane.ts";
import { FocusWatch } from "#chat-view/scroll.ts";
import { DrawnFrame } from "#ui/conversation/drawn-frame.ts";
import type { Command, Model, Msg, Seen } from "#ui/conversation/model.ts";
import { conversationProgram, SCROLL_POLL_MS } from "#ui/conversation/program.ts";
import type { ScreenHandles } from "#ui/conversation/view.ts";
import { idleField, restingAgent, restingField, restingFieldAdapters } from "./resting-field.ts";

const NOW = 1_800_000_000_000;

const nothingShown: Seen = { shown: undefined, open: [], recheck: undefined };

/** A source that starts and says nothing. */
const idle = (key: string): SourceSub<Msg> => ({ key, kind: "source", start: () => () => undefined });

/** The mounted program over one chat pane that has the focus, with what each look did to the model. */
function mounted(pairs?: readonly (readonly [string, string])[]) {
  const claims = new Map<string, unknown>([[CHAT_PANES_SHARED, pairs]]);
  const writes: unknown[] = [];
  /** The root model after the last message. */
  let last: Model | undefined;
  const watch = new FocusWatch();
  const shared = (key: string): unknown => claims.get(key);
  const pane = paneReading(
    {
      focused: () => ({ pane: "p1", terminal: null }),
      panes: () => [{ pane: "p1", mod: "chat-view" }],
      shared,
      now: () => NOW,
    },
    "me",
    watch,
    "t1",
  );
  const handles = { frame: new DrawnFrame(), screen: { draw: () => "drawn" } } as unknown as ScreenHandles;
  const program = conversationProgram(
    {
      seen: () => nothingShown,
      session: idle("session"),
      composer: idle("composer"),
      fieldSeen: restingField,
      ...restingAgent,
      field: idleField,
      pane,
      focusCommands: idle("focusCommands"),
    },
    handles,
  );
  /** For each look, whether the root model that came out is the one that went in. */
  const kept: boolean[] = [];
  const watched: Program<Model, Msg, Command, ScreenHandles> = {
    ...program,
    update: (model, msg) => {
      const step = program.update(model, msg);
      if (msg.type === "look") kept.push(step[0] === model);
      last = step[0];
      return step;
    },
  };
  const host = mountOnScriptedHost(watched, {
    adapters: {
      ...restingFieldAdapters(),
      ...paneAdapters({
        shared,
        setShared: (key, value) => {
          writes.push(value);
          claims.set(key, value);
        },
        report: (line) => assert.fail(line),
      }),
    } as Adapters<Command, Msg>,
    commandFailed: (cmd, error): Msg => ({ type: "commandFailed", command: cmd.type, why: String(error) }),
  });
  const passed = async (ms: number): Promise<void> => {
    host.advance(ms);
    await host.idle();
  };
  return { host, watch, kept, writes, asks: () => last?.keyboard, passed };
}

describe("a look at the focus and the panes", () => {
  it("that learns the pane writes the claim once, and every idle one after it keeps the model and asks no draw", async () => {
    const { host, watch, kept, writes, asks, passed } = mounted();
    await passed(0);
    watch.noteLikely(NOW);
    await passed(SCROLL_POLL_MS);
    assert.deepEqual(kept, [false], "no look reached the program, or the one that learned the pane changed nothing");
    assert.deepEqual(writes, [{ p1: "me" }]);
    // The claim's answer, not a look, spends the proof and asks for the keyboard: one more model and draw, over already.
    // The ask that waited from the start is replaced by one with a new number.
    assert.deepEqual(asks(), { asks: 2, due: 2, picked: false, endsAtAnotherPane: false });

    const drawn = host.renders;
    await passed(5 * SCROLL_POLL_MS);
    assert.deepEqual(kept.slice(1), [true, true, true, true, true]);
    assert.equal(host.renders, drawn);
    assert.deepEqual(writes, [{ p1: "me" }]);
    assert.deepEqual(asks(), { asks: 2, due: 2, picked: false, endsAtAnotherPane: false });
  });

  it("that reads the pane named for the copy writes the claim once, and every idle one after it keeps the model", async () => {
    const { host, kept, writes, passed } = mounted([["p1", "t1"]]);
    await passed(0);
    await passed(SCROLL_POLL_MS);
    assert.deepEqual(kept, [false], "no look reached the program, or the one that read the named pane changed nothing");
    assert.deepEqual(writes, [{ p1: "me" }]);

    const drawn = host.renders;
    await passed(5 * SCROLL_POLL_MS);
    assert.deepEqual(kept.slice(1), [true, true, true, true, true]);
    assert.equal(host.renders, drawn);
    assert.deepEqual(writes, [{ p1: "me" }]);
  });
});
