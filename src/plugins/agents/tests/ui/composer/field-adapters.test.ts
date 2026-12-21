// The composer's text field as the root program reaches it: its events become messages through a source, in the order they
// happen, and its commands act on its handle once and answer only when they changed what the card draws. The field is a
// fake that records what it was told; neither the kit nor Herdr is imported.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { SourceHost } from "@herdr-ade/view-program";
import { composerFieldSource, fieldAdapters, FIELD_SOURCE, type FieldScreen } from "#adapters/composer.ts";
import type { FieldEvents } from "#ui/composer/field.ts";
import type { FieldCommand, MenuSeen } from "#ui/composer/model.ts";
import type { Msg } from "#ui/conversation/model.ts";
import { recordingField } from "./recording-field.ts";

const host: SourceHost = { spawn: () => ({ cancel: () => undefined, is_done: () => true }) };

/** What the screen was asked, in order. */
function recordingScreen(): { screen: FieldScreen; asked: string[] } {
  const asked: string[] = [];
  return {
    screen: {
      enter: (text) => void asked.push(`enter ${JSON.stringify(text)}`),
      takeKeyboard: () => void asked.push("takeKeyboard"),
    },
    asked,
  };
}

const changed: Msg = { type: "composer", msg: { type: "changed" } };

/** Runs the adapter of a command, whatever its type, the way the loop does. */
function run(adapters: ReturnType<typeof fieldAdapters>, command: FieldCommand): unknown {
  return (adapters[command.type] as (cmd: FieldCommand) => unknown)(command);
}

const COMMANDS: readonly FieldCommand[] = [
  { type: "composer.fillField", terminal: "t1" },
  { type: "composer.remakeField", placeholder: "Message", focus: true },
  { type: "composer.takeKeyboard" },
  { type: "composer.enterKey", text: "hello" },
];

describe("the adapters of the field's commands", () => {
  it("has an adapter for every command and no other", () => {
    const adapters = fieldAdapters(recordingField().field, { draft: () => "" }, recordingScreen().screen);
    assert.deepEqual(new Set(Object.keys(adapters)), new Set(COMMANDS.map(({ type }) => type)));
  });

  it("fills the field with the draft the store keeps for the terminal now, and has the card drawn again", () => {
    const { field, told } = recordingField();
    const adapters = fieldAdapters(field, { draft: (terminal) => `draft of ${terminal}` }, recordingScreen().screen);
    assert.deepEqual(run(adapters, { type: "composer.fillField", terminal: "t1" }), changed);
    assert.deepEqual(told, ['fill t1 "draft of t1"']);
  });

  it("fills even with the text the field already holds, since the terminal is what changed", () => {
    const { field, told } = recordingField({ holds: "t0", text: "" });
    run(fieldAdapters(field, { draft: () => "" }, recordingScreen().screen), {
      type: "composer.fillField",
      terminal: "t1",
    });
    assert.deepEqual(told, ['fill t1 ""']);
    assert.equal(field.holds(), "t1");
  });

  it("makes an empty field again for the placeholder, with the keyboard the command names", () => {
    const { field, told } = recordingField({ holds: "t1", text: "", placeholder: "Ask anything" });
    const adapters = fieldAdapters(field, { draft: () => "" }, recordingScreen().screen);
    assert.deepEqual(run(adapters, { type: "composer.remakeField", placeholder: "Message", focus: true }), changed);
    assert.deepEqual(told, ["remake Message true"]);
    assert.equal(field.placeholder(), "Message");
  });

  it("makes the field again without the keyboard when the command names none", () => {
    const { field, told } = recordingField();
    run(fieldAdapters(field, { draft: () => "" }, recordingScreen().screen), {
      type: "composer.remakeField",
      placeholder: "Message",
      focus: false,
    });
    assert.deepEqual(told, ["remake Message false"]);
  });

  it("leaves a field that got text since the placeholder was read, and answers nothing", () => {
    const { field, told, typed } = recordingField();
    typed("half a thought");
    const adapters = fieldAdapters(field, { draft: () => "" }, recordingScreen().screen);
    assert.equal(run(adapters, { type: "composer.remakeField", placeholder: "Message", focus: true }), undefined);
    assert.deepEqual(told, []);
    assert.equal(field.value(), "half a thought");
  });

  it("leaves a field that already says the placeholder, and answers nothing", () => {
    const { field, told } = recordingField({ placeholder: "Message" });
    const adapters = fieldAdapters(field, { draft: () => "" }, recordingScreen().screen);
    assert.equal(run(adapters, { type: "composer.remakeField", placeholder: "Message", focus: true }), undefined);
    assert.deepEqual(told, []);
  });

  it("asks the screen to give the keyboard, and has the card drawn again", () => {
    const { screen, asked } = recordingScreen();
    const adapters = fieldAdapters(recordingField().field, { draft: () => "" }, screen);
    assert.deepEqual(run(adapters, { type: "composer.takeKeyboard" }), changed);
    assert.deepEqual(asked, ["takeKeyboard"]);
  });

  it("asks the screen to send the text the field held for Enter the menu left, and answers nothing", () => {
    const { screen, asked } = recordingScreen();
    const adapters = fieldAdapters(recordingField().field, { draft: () => "" }, screen);
    assert.equal(run(adapters, { type: "composer.enterKey", text: "hello" }), undefined);
    assert.deepEqual(asked, ['enter "hello"']);
  });
});

describe("the field as a source of messages", () => {
  /** What the menu follows when an event is sent: the time is the seat's, stamped when the message is made. */
  const FOLLOWED: MenuSeen = { terminal: "t1", draft: "he", caret: 2, now: 9_000 };

  const seat = (log: string[] = [], terminal: string | undefined = "t1") => ({
    terminal: () => terminal,
    edited: (text: string) => void log.push(`edited ${JSON.stringify(text)}`),
    menu: () => {
      log.push("followed");
      return FOLLOWED;
    },
  });

  const heardFrom = (events: (listener: FieldEvents) => void, log: string[] = []) => {
    const recording = recordingField();
    const heard: Msg[] = [];
    composerFieldSource(recording.field, seat(log)).start((msg) => {
      log.push("message");
      heard.push(msg);
    }, host);
    const listener = recording.heard();
    assert.ok(listener !== undefined, "the source listened to nothing");
    events(listener);
    return heard;
  };

  it("is the source named field", () => {
    assert.equal(composerFieldSource(recordingField().field, seat()).key, FIELD_SOURCE);
    assert.equal(FIELD_SOURCE, "field");
  });

  it("listens to the field when the loop starts it, and not before", () => {
    const recording = recordingField();
    const source = composerFieldSource(recording.field, seat());
    assert.equal(recording.started(), 0);
    source.start(() => undefined, host);
    assert.equal(recording.started(), 1);
  });

  it("sends the text of each change with what the menu follows, after the hook that keeps the draft", () => {
    const log: string[] = [];
    const heard = heardFrom((listener) => listener.changed("he"), log);
    assert.deepEqual(heard, [
      { type: "composer", msg: { type: "fieldChanged", terminal: undefined, text: "he", menu: FOLLOWED } },
    ]);
    assert.deepEqual(log, ['edited "he"', "followed", "message"]);
  });

  it("sends each change with the terminal whose draft the field holds, which the seat's terminal may not be", () => {
    const recording = recordingField({ holds: "t2" });
    const heard: Msg[] = [];
    composerFieldSource(recording.field, seat()).start((msg) => void heard.push(msg), host);
    recording.heard()?.changed("he");
    assert.deepEqual(heard, [
      { type: "composer", msg: { type: "fieldChanged", terminal: "t2", text: "he", menu: FOLLOWED } },
    ]);
  });

  it("sends Enter with the text the field held and what the menu follows, with Shift or without", () => {
    const heard = heardFrom((listener) => {
      listener.submitted(false, "hello");
      listener.submitted(true, "hello\n");
    });
    assert.deepEqual(heard, [
      { type: "composer", msg: { type: "fieldSubmitted", shift: false, text: "hello", menu: FOLLOWED } },
      { type: "composer", msg: { type: "fieldSubmitted", shift: true, text: "hello\n", menu: FOLLOWED } },
    ]);
  });

  it("sends the keyboard gained and lost", () => {
    const heard = heardFrom((listener) => {
      listener.focused(true);
      listener.focused(false);
    });
    assert.deepEqual(heard, [
      { type: "composer", msg: { type: "fieldFocused", focused: true } },
      { type: "composer", msg: { type: "fieldFocused", focused: false } },
    ]);
  });

  it("sends a paste that held no text for the terminal the field acts for now", () => {
    const heard = heardFrom((listener) => listener.pastedOther());
    assert.deepEqual(heard, [{ type: "composer", msg: { type: "pasteWithoutText", terminal: "t1" } }]);
  });

  it("sends a paste that held no text with no terminal while the field acts for none", () => {
    const recording = recordingField();
    const heard: Msg[] = [];
    composerFieldSource(recording.field, {
      terminal: () => undefined,
      edited: () => undefined,
      menu: () => FOLLOWED,
    }).start((msg) => void heard.push(msg), host);
    recording.heard()?.pastedOther();
    assert.deepEqual(heard, [{ type: "composer", msg: { type: "pasteWithoutText", terminal: undefined } }]);
  });

  it("sends a change and an Enter of the same frame as two messages, the change first", () => {
    const heard = heardFrom((listener) => {
      listener.changed("hello");
      listener.submitted(false, "hello");
    });
    assert.deepEqual(
      heard.map((msg) => (msg.type === "composer" ? msg.msg.type : msg.type)),
      ["fieldChanged", "fieldSubmitted"],
    );
  });

  it("hears the field no more once stopped", () => {
    const recording = recordingField();
    const heard: Msg[] = [];
    const stop = composerFieldSource(recording.field, seat()).start((msg) => void heard.push(msg), host);
    stop();
    assert.equal(recording.heard(), undefined);
    assert.deepEqual(heard, []);
  });
});
