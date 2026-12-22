// Where the keyboard goes, driven through the mounted chat view: after a click, the focus command and a queued message's
// Edit, and where a key lands in the first moments after a sub-agent is chosen.
//
// The bench delivers no key by itself: a test hands each one to the handlers of whatever holds the keyboard, taken from
// the frame drawn at that moment. Calling the view's render is a draw, and the commands a draw lets run wait for a timer,
// so keys pressed with no await after a press or a draw reach the chat before anything else happens.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import {
  drawn,
  drawnUntil,
  drawnUntilStill,
  fields,
  holderOf,
  keyboard,
  layout,
  layOut,
  listTerminals,
  resetBench,
  transcript,
} from "./bench-mounted.ts";
import {
  begin,
  click,
  enterWithModifier,
  fieldOf,
  freshTerminal,
  handlerOf,
  idOf,
  interrupts,
  openChat,
  opened,
  quiet,
  sends,
  type,
  works,
  type Chat,
} from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";
import { hasCard, subAgentShown, type Place } from "./sub-agent-driver.ts";
import { transcriptWithSubAgent } from "./sub-agent-transcript.ts";

const { sendCommand } = await import("./bench-herdr.ts");
const { takeKeyboard } = await import("./bench-events.ts");

afterEach(resetBench);

/** Something else of the window, such as another pane's terminal, that takes the keyboard from the chat. */
const elsewhere = {};

const fieldHasKeyboard = (chat: Chat): boolean => keyboard.holder === holderOf(fieldOf(chat));

/** The listener of the event on the chat's root in a frame. */
const onRoot = (frame: ElementNode, event: string) =>
  handlerOf(
    findNode(frame, (node) => idOf(node) === "chat-root"),
    event,
  );

describe("the keyboard", () => {
  it("goes to the chat's field on a click anywhere in the chat", async () => {
    const chat = await openChat();
    await quiet(chat);
    takeKeyboard(elsewhere);
    await quiet(chat);
    assert.equal(keyboard.holder, elsewhere);

    onRoot(drawn(chat.view, chat.cx), "on_mouse_down")({}, chat.cx);
    await drawnUntil(chat.view, chat.cx, () => fieldHasKeyboard(chat));
    assert.equal(keyboard.holder, holderOf(fieldOf(chat)));
  });

  it("stays elsewhere while the chat is not laid out, even when the chat is sent the focus command", async () => {
    const terminal = freshTerminal();
    listTerminals([terminal]);
    transcript.lines = longTranscript(2);
    const chat = begin(terminal);
    takeKeyboard(elsewhere);
    sendCommand("focus");
    await drawnUntilStill(chat.view, chat.cx);
    assert.equal(keyboard.holder, elsewhere, "a chat that was not laid out took the keyboard");

    layOut(chat.view, chat.cx);
    await drawnUntil(chat.view, chat.cx, () => fieldHasKeyboard(chat));
    assert.equal(keyboard.holder, holderOf(fieldOf(chat)));
  });

  it("moves to the field at the press of a queued message's Edit, before any draw brings the message back", async () => {
    const chat = await openChat("working");
    type(chat, "first");
    enterWithModifier(chat);
    await drawnUntil(chat.view, chat.cx, () => works(drawn(chat.view, chat.cx), "Edit"));
    await quiet(chat);
    const edit = findNode(
      drawn(chat.view, chat.cx),
      (node) =>
        node.calls.some((call) => call.name === "accessibility_label" && call.args[0] === "Edit") &&
        node.calls.some((call) => call.name === "on_click"),
    );
    const field = fieldOf(chat);
    takeKeyboard(elsewhere);

    handlerOf(edit, "on_click")({}, chat.cx);
    assert.equal(keyboard.holder, holderOf(field));
    assert.equal(field.text, "", "the message was back in the field before any draw");

    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).text === "first");
    assert.equal(keyboard.holder, holderOf(fieldOf(chat)));
  });
});

/** The entry of the sub-agents' list that opens the sub-agent. */
const ENTRY = "Show reviewer: review the parser";

/** What the field holds before an Enter, so that an Enter that reaches the field sends something. */
const DRAFT = "hello";

/** The element of the sub-agent's view in place of the pane, and the focus handle it tracks. */
type PaneView = { readonly node: ElementNode; readonly handle: unknown };

const sendsDraft = (chat: Chat): string[][] => [["send", chat.terminal, "--", DRAFT]];

/** Presses the entry of the sub-agents' list in a frame: the mouse goes down on the chat, then the entry is clicked. */
function pressEntry(chat: Chat, frame: ElementNode): void {
  const entry = findNode(
    frame,
    (node) =>
      node.calls.some((call) => call.name === "accessibility_label" && call.args[0] === ENTRY) &&
      node.calls.some((call) => call.name === "on_click"),
  );
  onRoot(frame, "on_mouse_down")({}, chat.cx);
  handlerOf(entry, "on_click")({}, chat.cx);
}

const paneViewIn = (frame: ElementNode): PaneView | undefined => {
  const node = findNode(frame, (candidate) => idOf(candidate) === "chat-sub-agent-pane");
  const handle = node?.calls.find((call) => call.name === "track_focus")?.args[0];
  return node === undefined ? undefined : { node, handle };
};

/**
 * A chat whose agent works and lists a sub-agent, with the card's field holding the keyboard. Where sub-agents show in
 * place of the pane, the sub-agent was opened and left once already, which gives the view that takes the keyboard there.
 */
async function ready(place: Place): Promise<{ chat: Chat; paneView: PaneView | undefined }> {
  layout.options = { subagents_view: place };
  const terminal = freshTerminal();
  listTerminals([terminal], "working");
  transcript.lines = transcriptWithSubAgent(2);
  const chat = await opened(begin(terminal));
  await quiet(chat);
  let paneView: PaneView | undefined;
  if (place === "pane") {
    pressEntry(chat, drawn(chat.view, chat.cx));
    await drawnUntil(chat.view, chat.cx, () => paneViewIn(drawn(chat.view, chat.cx)) !== undefined);
    paneView = paneViewIn(drawn(chat.view, chat.cx));
    click(chat, "Back to main");
    await drawnUntil(chat.view, chat.cx, () => hasCard(chat) && fieldHasKeyboard(chat));
    await quiet(chat);
  }
  assert.ok(fieldHasKeyboard(chat), "the card's field does not hold the keyboard before the sub-agent is chosen");
  return { chat, paneView };
}

/** The name of what holds the keyboard. */
function holderName(chat: Chat, paneView: PaneView | undefined): string {
  if (keyboard.holder === holderOf(fieldOf(chat))) return "the card's field";
  if (keyboard.holder === paneView?.handle) return "the sub-agent's view";
  return "something else";
}

type Key = "Esc" | "a character" | "Enter";

/** The key as the list of sub-agents hears it from the sub-agent's view, which takes no characters. */
function pressOnPaneView(chat: Chat, view: PaneView, key: Key): void {
  if (key === "a character") return;
  const action = `chat-sub-agent-list.${key === "Esc" ? "escape" : "enter"}`;
  const call = view.node.calls.find((candidate) => candidate.name === "on_action" && candidate.args[0] === action);
  const handler = call?.args.at(-1);
  assert.equal(typeof handler, "function", `the sub-agent's view listens to no ${action}`);
  (handler as (payload: unknown, cx: unknown) => void)({}, chat.cx);
}

/** One key, handled by whatever holds the keyboard; a holder that is no part of the chat hears nothing. */
function press(chat: Chat, key: Key, frame: ElementNode, paneView: PaneView | undefined): void {
  if (paneView !== undefined && keyboard.holder === paneView.handle) return pressOnPaneView(chat, paneView, key);
  const field = fields.find((candidate) => holderOf(candidate) === keyboard.holder);
  if (field === undefined) return;
  if (key === "Esc") onRoot(frame, "on_key_down")({ keystroke: "escape" }, chat.cx);
  else if (key === "Enter") field.handlers.get("submit")?.({ shift: false }, chat.cx);
  else {
    field.text += "x";
    field.handlers.get("change")?.({}, chat.cx);
  }
}

/** What the person ends with, once the chat has stopped asking for draws. */
type Seen = {
  readonly view: "the main agent" | "the sub-agent";
  readonly keyboard: string;
  /** What the field drawn before the choice holds. */
  readonly fieldBefore: string;
  /** What the newest field holds, which is another one once the chat has made a new one for its placeholder. */
  readonly fieldNow: string;
  readonly sent: string[][];
  readonly interrupted: string[][];
};

type Case = {
  readonly place: Place;
  readonly key: Key;
  /** What holds the keyboard when the key is pressed. */
  readonly holder: string;
  readonly draft: string;
  /** Set when something else of the window holds the keyboard as the sub-agent is chosen. */
  readonly from?: "elsewhere";
  readonly seen: (chat: Chat) => Seen;
};

const nothingSent = { sent: [], interrupted: [] };

const CASES: readonly Case[] = [
  {
    place: "chat",
    key: "Esc",
    holder: "the card's field",
    draft: "",
    seen: () => ({
      view: "the main agent",
      keyboard: "the card's field",
      fieldBefore: "",
      fieldNow: "",
      ...nothingSent,
    }),
  },
  {
    place: "chat",
    key: "a character",
    holder: "the card's field",
    draft: "",
    seen: () => ({
      view: "the sub-agent",
      keyboard: "the card's field",
      fieldBefore: "x",
      fieldNow: "x",
      ...nothingSent,
    }),
  },
  {
    place: "chat",
    key: "Enter",
    holder: "the card's field",
    draft: DRAFT,
    seen: (chat) => ({
      view: "the sub-agent",
      keyboard: "the card's field",
      fieldBefore: "",
      fieldNow: "",
      sent: sendsDraft(chat),
      interrupted: [],
    }),
  },
  {
    place: "chat",
    key: "a character",
    holder: "the card's field",
    draft: "",
    from: "elsewhere",
    seen: () => ({
      view: "the sub-agent",
      keyboard: "the card's field",
      fieldBefore: "x",
      fieldNow: "x",
      ...nothingSent,
    }),
  },
  {
    place: "pane",
    key: "Esc",
    holder: "the sub-agent's view",
    draft: "",
    seen: () => ({
      view: "the main agent",
      keyboard: "the card's field",
      fieldBefore: "",
      fieldNow: "",
      ...nothingSent,
    }),
  },
  {
    place: "pane",
    key: "a character",
    holder: "the sub-agent's view",
    draft: "",
    seen: () => ({
      view: "the sub-agent",
      keyboard: "the sub-agent's view",
      fieldBefore: "",
      fieldNow: "",
      ...nothingSent,
    }),
  },
  {
    place: "pane",
    key: "Enter",
    holder: "the sub-agent's view",
    draft: DRAFT,
    seen: () => ({
      view: "the sub-agent",
      keyboard: "the sub-agent's view",
      fieldBefore: DRAFT,
      fieldNow: DRAFT,
      ...nothingSent,
    }),
  },
];

const WINDOWS = ["before the next draw", "after that draw and before its commands run"] as const;

// In place of the pane, the view that takes the keyboard is not in the frame drawn before the choice: a key pressed
// before the next draw is handed to the listeners that view has, as drawn the time before.
for (const window of WINDOWS) {
  describe(`a key pressed ${window}, once a sub-agent is chosen`, () => {
    for (const { place, key, holder, draft, from, seen } of CASES) {
      const where = place === "chat" ? "shown in the chat" : "shown in place of the pane";
      const chosen = from === undefined ? "" : ", chosen while the keyboard was elsewhere";
      it(`${where}${chosen}: ${key} reaches ${holder}`, async () => {
        const { chat, paneView } = await ready(place);
        if (draft !== "") {
          type(chat, draft);
          await quiet(chat);
        }
        if (from === "elsewhere") {
          takeKeyboard(elsewhere);
          await quiet(chat);
          assert.equal(keyboard.holder, elsewhere);
        }
        const field = fieldOf(chat);
        const before = drawn(chat.view, chat.cx);

        pressEntry(chat, before);
        const frame = window === "before the next draw" ? before : drawn(chat.view, chat.cx);
        assert.equal(works(frame, "Back to main"), window !== "before the next draw", "not the frame of this moment");
        assert.equal(field.released, false, "a command ran before the key was pressed");
        assert.equal(holderName(chat, paneView), holder);
        press(chat, key, frame, paneView);

        await quiet(chat);
        const observed: Seen = {
          view: subAgentShown(chat) ? "the sub-agent" : "the main agent",
          keyboard: holderName(chat, paneView),
          fieldBefore: field.text,
          fieldNow: fieldOf(chat).text,
          sent: sends(),
          interrupted: interrupts(),
        };
        assert.deepEqual(observed, seen(chat));
        assert.equal(works(drawn(chat.view, chat.cx), "Back to main"), observed.view === "the sub-agent");
      });
    }
  });
}
