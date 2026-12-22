// What a tick's look at the focus and the panes makes of the mounted root program, on a scripted host, with the pane's
// own reading, watch and adapters over a focus, a list of panes and a shared value that are fakes.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mountOnScriptedHost } from "@herdr-ade/view-program/testing";
import type { Adapters, Program, SourceSub } from "@herdr-ade/view-program";
import { paneAdapters, paneReading } from "#adapters/own-pane.ts";
import { FocusWatch } from "#chat-view/scroll.ts";
import type { Command, Model, Msg, Seen } from "#ui/conversation/model.ts";
import { conversationProgram, SCROLL_POLL_MS } from "#ui/conversation/program.ts";
import type { ScreenHandles } from "#ui/conversation/view.ts";
import { idleField, restingAgent, restingField, restingFieldAdapters, restingMenu } from "./resting-field.ts";

const NOW = 1_800_000_000_000;

const nothingShown: Seen = { shown: undefined, open: [], recheck: undefined };

/** A source that starts and says nothing. */
const idle = (key: string): SourceSub<Msg> => ({ key, kind: "source", start: () => () => undefined });

/** The mounted program over one chat pane that has the focus, with what each look did to the model. */
function mounted() {
  const claims = new Map<string, unknown>();
  const writes: unknown[] = [];
  const asked: string[] = [];
  const watch = new FocusWatch();
  const shared = (key: string): unknown => claims.get(key);
  const pane = paneReading(
    {
      focused: () => ({ pane: "p1" }),
      panes: () => [{ pane: "p1", mod: "chat-view" }],
      shared,
      now: () => NOW,
    },
    "me",
    watch,
  );
  const handles = { screen: { draw: () => "drawn" } } as unknown as ScreenHandles;
  const program = conversationProgram(
    {
      seen: () => nothingShown,
      session: idle("session"),
      composer: idle("composer"),
      fieldSeen: restingField,
      ...restingAgent,
      menuSeen: restingMenu,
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
        askKeyboard: () => void asked.push("keyboard"),
        report: (line) => assert.fail(line),
      }),
    } as Adapters<Command, Msg>,
    commandFailed: (cmd, error): Msg => ({ type: "commandFailed", command: cmd.type, why: String(error) }),
  });
  const passed = async (ms: number): Promise<void> => {
    host.advance(ms);
    await host.idle();
  };
  return { host, watch, kept, writes, asked, passed };
}

describe("a look at the focus and the panes", () => {
  it("that learns the pane writes the claim once, and every idle one after it keeps the model and asks no draw", async () => {
    const { host, watch, kept, writes, asked, passed } = mounted();
    await passed(0);
    watch.noteLikely(NOW);
    await passed(SCROLL_POLL_MS);
    assert.deepEqual(kept, [false], "no look reached the program, or the one that learned the pane changed nothing");
    assert.deepEqual(writes, [{ p1: "me" }]);
    // The claim's answer, not a look, spends the proof and asks the keyboard: one more model and draw, over already.
    assert.deepEqual(asked, ["keyboard"]);

    const drawn = host.renders;
    await passed(5 * SCROLL_POLL_MS);
    assert.deepEqual(kept.slice(1), [true, true, true, true, true]);
    assert.equal(host.renders, drawn);
    assert.deepEqual(writes, [{ p1: "me" }]);
    assert.deepEqual(asked, ["keyboard"]);
  });
});
