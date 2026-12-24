// What a person's press does in the mounted chat view when the chat moved on since it last drew: the Terminal button, a
// press once the agent's status changed, and ↑ once a message went out.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import { backCommand } from "#chat/pane-swap.ts";
import { layout } from "./bench-herdr.ts";
import {
  drawn,
  drawnUntil,
  files,
  layOut,
  listTerminals,
  refusal,
  resetBench,
  runs,
  start,
  waitUntil,
} from "./bench-mounted.ts";
import {
  begin,
  click,
  enter,
  escape,
  fieldOf,
  freshTerminal,
  handlerOf,
  idOf,
  interrupts,
  keptEscape,
  openChat,
  quiet,
  sends,
  type,
  worksCount,
  type Chat,
} from "./card-driver.ts";

afterEach(resetBench);

/** The handler of an element drawn now, kept to be run later, as a click already on its way when the chat moves on. */
function kept(chat: Chat, accepts: (node: ElementNode) => boolean): () => void {
  const handler = handlerOf(findNode(drawn(chat.view, chat.cx), accepts), "on_click");
  return () => handler({}, chat.cx);
}

const terminalButton = (node: ElementNode): boolean => idOf(node) === "chat-terminal";

const button =
  (label: string) =>
  (node: ElementNode): boolean =>
    node.calls.some((call) => call.name === "accessibility_label" && call.args[0] === label) &&
    node.calls.some((call) => call.name === "on_click");

/** The handler of a key's action, as an element of the draw made now listens to it. */
function keptAction(chat: Chat, action: string): () => void {
  const listens = (node: ElementNode) =>
    node.calls.find((call) => call.name === "on_action" && call.args[0] === action);
  const node = findNode(drawn(chat.view, chat.cx), (each) => listens(each) !== undefined);
  const handler = node && listens(node)?.args.at(-1);
  assert.equal(typeof handler, "function", `nothing listens to ${action}`);
  return () => (handler as (payload: unknown, cx: Chat["cx"]) => void)({}, chat.cx);
}

describe("a click on the Terminal button of a chat pane", () => {
  for (const [where, named] of [
    ["this computer", freshTerminal],
    ["another machine", () => "box/t5"],
  ] as const) {
    it(`runs the back command of a terminal of ${where} once, its handler taken from an older draw`, async () => {
      const terminal = named();
      listTerminals([terminal]);
      const chat = begin(terminal);
      layOut(chat.view, chat.cx);
      await quiet(chat);
      const older = kept(chat, terminalButton);
      listTerminals([terminal], "working");
      await quiet(chat);
      assert.deepEqual(runs, []);

      older();
      await quiet(chat);

      assert.deepEqual(runs, [{ name: backCommand(terminal), args: undefined }]);
    });
  }

  it("runs the back command of the terminal its props name once the app no longer lists it", async () => {
    const terminal = freshTerminal();
    listTerminals([terminal]);
    const chat = begin(terminal);
    layOut(chat.view, chat.cx);
    await quiet(chat);
    listTerminals([]);
    await quiet(chat);

    kept(chat, terminalButton)();
    await quiet(chat);

    assert.deepEqual(runs, [{ name: backCommand(terminal), args: undefined }]);
  });

  it("runs nothing in a pane whose props name no terminal, and runs the command in one that names it", async () => {
    const unnamed: Chat = { ...start({}), terminal: "", from: 0 };
    await quiet(unnamed);
    kept(unnamed, terminalButton)();
    await quiet(unnamed);
    assert.deepEqual(runs, []);

    const terminal = freshTerminal();
    listTerminals([terminal]);
    const named = begin(terminal);
    kept(named, terminalButton)();
    await quiet(named);
    assert.deepEqual(runs, [{ name: backCommand(terminal), args: undefined }]);
  });

  it("leaves the chat as it was when the app refuses the command, and writes why", async () => {
    const terminal = freshTerminal();
    listTerminals([terminal]);
    const chat = begin(terminal);
    await quiet(chat);
    refusal.error = new Error("no chat toggle in this layout");
    assert.doesNotThrow(kept(chat, terminalButton));
    await drawnUntil(chat.view, chat.cx, () => files.size > 0);
    assert.equal(runs.length, 1);
    assert.match(
      [...files.values()].join(""),
      /^\S+ chat-view: The command "app\.backToTerminal" failed: Error: no chat toggle in this layout\n$/,
    );
    assert.ok(findNode(drawn(chat.view, chat.cx), terminalButton) !== undefined);
  });
});

/** A chat with Queue chosen in Settings, last drawn with the agent at the status and `now` typed in its field. */
async function queueing(status: "idle" | "working"): Promise<Chat> {
  layout.options = { enter_while_working: "queue" };
  const chat = await openChat("working");
  await quiet(chat);
  listTerminals([chat.terminal], status);
  await quiet(chat);
  type(chat, "now");
  await quiet(chat);
  return chat;
}

const queuedRows = (chat: Chat): number => worksCount(drawn(chat.view, chat.cx), "Send now");

const PRESSES: readonly { readonly name: string; readonly take: (chat: Chat) => () => void }[] = [
  { name: "Enter", take: (chat) => () => enter(chat) },
  { name: "the card's Send button", take: (chat) => kept(chat, button("Send")) },
];

describe("a press once the agent's status changed since the last draw", () => {
  for (const { name, take } of PRESSES)
    for (const [from, to] of [
      ["working", "idle"],
      ["idle", "working"],
    ] as const)
      it(`${to === "idle" ? "sends at once" : "queues"} on ${name}, on Queue, drawn ${from} and ${to} by the press`, async () => {
        const chat = await queueing(from);
        const press = take(chat);
        listTerminals([chat.terminal], to);
        const asked = chat.cx.notifies;

        press();
        // No draw until the press reached the program, since a draw would show the status it is at now. A row that was
        // queued is seen while it is there, since the look at the queue sends it once the agent is at rest.
        await waitUntil(() => chat.cx.notifies > asked);
        let rows = 0;
        await drawnUntil(chat.view, chat.cx, () => {
          rows = Math.max(rows, queuedRows(chat));
          return (to === "idle" ? sends().length : rows) > 0;
        });
        await quiet(chat);

        assert.deepEqual([rows, sends().length], to === "idle" ? [0, 1] : [1, 0]);
      });

  it("queues on Enter when the agent starts to work after the key and before its command runs: the status is read then", async () => {
    const chat = await queueing("idle");

    enter(chat);
    listTerminals([chat.terminal], "working");
    await quiet(chat);

    assert.deepEqual([queuedRows(chat), sends().length], [1, 0]);
  });

  it("sends at once on the card's Send button when the agent starts to work after the click: the status is read at it", async () => {
    const chat = await queueing("idle");

    click(chat, "Send");
    listTerminals([chat.terminal], "working");
    await quiet(chat);

    assert.deepEqual([queuedRows(chat), sends().length], [0, 1]);
  });

  it("sends at once on Cmd or Ctrl and Enter, on Steer, when the agent starts to work after the key: the status is read at it", async () => {
    const chat = await openChat("idle");
    type(chat, "now");
    await quiet(chat);

    keptAction(chat, "chat-card.send-other")();
    listTerminals([chat.terminal], "working");
    await quiet(chat);

    assert.deepEqual([queuedRows(chat), sends().length], [0, 1]);
  });

  it("interrupts on Esc when the agent comes to rest after the key: the status is read at it", async () => {
    const chat = await openChat("working");
    await quiet(chat);

    escape(chat);
    listTerminals([chat.terminal], "idle");
    await quiet(chat);

    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
  });

  it("queues on Cmd or Ctrl and Enter, on Steer, drawn at rest and working by the press", async () => {
    const chat = await openChat("idle");
    type(chat, "now");
    await quiet(chat);
    const press = keptAction(chat, "chat-card.send-other");
    listTerminals([chat.terminal], "working");

    press();
    await quiet(chat);

    assert.deepEqual([queuedRows(chat), sends().length], [1, 0]);
  });

  it("sends nothing on a queued row's Send now, drawn working and blocked by the press", async () => {
    const chat = await queueing("working");
    enter(chat);
    await drawnUntil(chat.view, chat.cx, () => queuedRows(chat) > 0);
    await quiet(chat);
    const press = kept(chat, button("Send now"));
    listTerminals([chat.terminal], "blocked");

    press();
    await quiet(chat);
    assert.deepEqual([queuedRows(chat), sends().length], [1, 0]);

    listTerminals([chat.terminal], "working");
    await quiet(chat);
    click(chat, "Send now");
    await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
  });

  it("stops nothing on a Stop button drawn working and at rest by the press: the status at the press decides", async () => {
    const chat = await openChat("working");
    await quiet(chat);
    const stop = kept(chat, button("Stop"));
    listTerminals([chat.terminal], "idle");

    stop();
    await quiet(chat);
    assert.deepEqual(interrupts(), []);

    listTerminals([chat.terminal], "working");
    await quiet(chat);
    click(chat, "Stop");
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
  });

  it("stops nothing on Esc, drawn working and at rest by the press: the status at the press decides", async () => {
    const chat = await openChat("working");
    await quiet(chat);
    const press = keptEscape(chat);
    listTerminals([chat.terminal], "idle");

    press();
    await quiet(chat);
    assert.deepEqual(interrupts(), []);

    listTerminals([chat.terminal], "working");
    await quiet(chat);
    escape(chat);
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
  });

  it("interrupts on Esc, drawn at rest and working by the press: the status at the press decides", async () => {
    const chat = await openChat("idle");
    await quiet(chat);
    const press = keptEscape(chat);
    listTerminals([chat.terminal], "working");

    press();
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    await quiet(chat);

    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
  });
});

/** How long the program's commands are given to run with no draw: it waits for one through three asks first. */
const NO_DRAW_WAITS = 5000;

describe("↑ in the empty field", () => {
  it("brings back the newest message of the transcript while nothing was sent", async () => {
    const chat = await openChat();
    await quiet(chat);

    keptAction(chat, "chat-input-history.up")();
    await drawnUntil(chat.view, chat.cx, () => fieldOf(chat).text !== "");

    assert.equal(fieldOf(chat).text, "Turn 1: tidy the parser and cover the empty case.");
  });

  it("brings back the message just sent, once the store reported the send and before any draw shows it", async () => {
    const chat = await openChat();
    await quiet(chat);
    const up = keptAction(chat, "chat-input-history.up");
    type(chat, "hello");
    await quiet(chat);

    enter(chat);
    await waitUntil(() => sends().length > 0 && fieldOf(chat).text === "", NO_DRAW_WAITS);
    up();
    await waitUntil(() => fieldOf(chat).text !== "", NO_DRAW_WAITS);

    assert.equal(fieldOf(chat).text, "hello");
  });
});
