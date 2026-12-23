// Where the keyboard is while the chat looks for another conversation, which draws no field, and once it shows it. The
// chat's own keyboard waits on the message and goes to the field after; one the person took meanwhile stays where it is,
// also when the chat does not know its pane. Through the mounted chat view, held at finding for as long as a case needs,
// with each focus event on time and a draw late.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode } from "@herdr-ade/view-program/testing";
import {
  drawn,
  drawnUntil,
  holderOf,
  keyboard,
  layout,
  listTerminals,
  opening,
  resetBench,
  transcript,
} from "./bench-mounted.ts";
import { bound } from "./bench-registry.ts";
import { fieldOf, idOf, openChat, quiet, type Chat } from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";
import { hasCard, keyboardOnView, withSubAgentOpen } from "./sub-agent-driver.ts";

const { takeKeyboard } = await import("./bench-events.ts");

afterEach(() => {
  resetBench();
  bound.sessionId = "bench";
});

/** Something else of the window that takes the keyboard from the chat. */
const elsewhere = {};

const message = (chat: Chat) => findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-message");
const fieldHasKeyboard = (chat: Chat): boolean => keyboard.holder === holderOf(fieldOf(chat));
const messageHasKeyboard = (chat: Chat): boolean =>
  message(chat)?.calls.some((call) => call.name === "track_focus" && call.args[0] === keyboard.holder) === true;

/** The terminal's agent starts another conversation, which the chat finds until what is returned is called. */
async function findingAnother(chat: Chat): Promise<() => Promise<void>> {
  let open = (): void => undefined;
  opening.until = new Promise((resolve) => {
    open = resolve;
  });
  bound.sessionId = "bench-2";
  transcript.lines = longTranscript(2);
  listTerminals([chat.terminal], "idle", 9);
  await drawnUntil(chat.view, chat.cx, () => message(chat) !== undefined);
  await quiet(chat);
  return async () => {
    open();
    await drawnUntil(chat.view, chat.cx, () => hasCard(chat));
    await quiet(chat);
  };
}

/** A chat at rest whose input field has the keyboard. */
async function typing(): Promise<Chat> {
  const chat = await openChat();
  await quiet(chat);
  assert.ok(fieldHasKeyboard(chat), "the field has no keyboard before the other conversation starts");
  return chat;
}

/** A chat at rest whose sub-agent's view, in place of the pane, has the keyboard. */
async function viewing(): Promise<Chat> {
  const chat = await withSubAgentOpen("pane");
  await quiet(chat);
  assert.ok(keyboardOnView(chat), "the sub-agent's view has no keyboard before the other conversation starts");
  return chat;
}

for (const events of ["on time", "a draw late"] as const) {
  const delayEvents = (): void => {
    keyboard.focusIsLate = events === "a draw late";
  };

  describe(`another conversation is found, with the focus event ${events}`, () => {
    for (const [from, opened] of [
      ["the field", typing],
      ["a sub-agent's view in place of the pane", viewing],
    ] as const) {
      it(`takes the keyboard of ${from} to the message and then to the field`, async () => {
        const chat = await opened();
        delayEvents();
        const show = await findingAnother(chat);
        assert.ok(messageHasKeyboard(chat), "the message does not have the keyboard");
        await show();
        assert.ok(fieldHasKeyboard(chat), "the field of the conversation found does not have the keyboard");
      });

      it(`leaves the keyboard ${from} had where the person took it meanwhile`, async () => {
        const chat = await opened();
        delayEvents();
        const show = await findingAnother(chat);
        takeKeyboard(elsewhere);
        await quiet(chat);
        await show();
        assert.equal(keyboard.holder, elsewhere);
      });

      it(`takes no keyboard that ${from} had lost before`, async () => {
        const chat = await opened();
        takeKeyboard(elsewhere);
        await quiet(chat);
        delayEvents();
        const show = await findingAnother(chat);
        assert.equal(keyboard.holder, elsewhere, "the message took the keyboard");
        await show();
        assert.equal(keyboard.holder, elsewhere, "the field took the keyboard");
      });
    }

    it("takes no keyboard for a view left long before, when the place of the sub-agents changed", async () => {
      const chat = await viewing();
      delayEvents();
      layout.options = { subagents_view: "chat" };
      await drawnUntil(chat.view, chat.cx, () => hasCard(chat));
      await quiet(chat);
      assert.ok(fieldHasKeyboard(chat), "the field drawn in the view's place did not take its keyboard");
      takeKeyboard(elsewhere);
      await quiet(chat);
      const show = await findingAnother(chat);
      await show();
      assert.equal(keyboard.holder, elsewhere);
    });
  });
}
