// How wide the mounted chat view lays out what a sub-agent's view holds, an opened picture and a command's lines, as that
// view is measured: in a pane opened for the sub-agent, which draws no turn of the main conversation, and in the chat's
// own pane, above the card or in place of the pane, where both conversations share one column.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import type { FollowLine } from "@herdr-ade/agent-port";
import {
  appSettings,
  drawn,
  drawnUntil,
  layOut,
  layout,
  letAnswersRun,
  listTerminals,
  resetBench,
  start,
  subAgentTranscript,
  transcript,
} from "./bench-mounted.ts";
import {
  argOf,
  asksOver,
  begin,
  type Chat,
  click,
  drawnWhole,
  enter,
  every,
  freshTerminal,
  handlerOf,
  idOf,
  opened,
  quiet,
  sends,
  type,
} from "./card-driver.ts";
import { helper, installHelper } from "./bench-herdr.ts";
import type { Place } from "./sub-agent-driver.ts";

afterEach(() => {
  resetBench();
  helper.image = undefined;
});

const SETTLE_MS = 400;
/** Where the picture of the main conversation starts in its transcript, and where the sub-agent's starts in its own. */
const MAIN_PICTURE = 100;
const SUB_AGENT_PICTURE = 500;
const SHOW = "Show reviewer: review the parser";
const BACK = "Back to main";

/** A command of 107 characters: it fits on one line of a column of 960, and is broken before each `&&` in one of 500. */
const COMMAND = ["one", "two", "three"].map((name) => `word ${name.padEnd(28, "-")}`).join(" && ");

/** A PNG's first bytes for a picture of 1600 by 800, as base64. */
const PICTURE = ((): string => {
  const bytes = Buffer.alloc(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  bytes.writeUInt32BE(1600, 16);
  bytes.writeUInt32BE(800, 20);
  return bytes.toString("base64");
})();

const pictureAt = (from: number): unknown => ({
  image: { line: from, start: from, end: from + PICTURE.length, bytes: 33, media_type: "image/png" },
});

const uuidOf = (index: number): string => `00000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;

/** Lines of a transcript, chained as Claude Code chains them, from the role and the content of each message. */
function linesOf(...messages: readonly (readonly ["user" | "assistant", unknown[]])[]): FollowLine[] {
  let from = 0;
  return messages.map(([role, content], index) => {
    const answer = { id: `msg_${index}`, type: "message", role, model: "claude-opus-5-5", content };
    const text = JSON.stringify({
      isSidechain: false,
      userType: "external",
      cwd: "/work",
      sessionId: "5f4d3c2b-1a09-4e8d-9c7b-6a5948372615",
      version: "2.1.351",
      parentUuid: index === 0 ? null : uuidOf(index - 1),
      type: role,
      uuid: uuidOf(index),
      timestamp: new Date(Date.parse("2026-12-20T09:00:00.000Z") + index * 1000).toISOString(),
      message: role === "user" ? { role, content } : { ...answer, stop_reason: "tool_use" },
    });
    const line = { start: from, end: from + Buffer.byteLength(text) + 1, text };
    from = line.end;
    return line;
  });
}

/**
 * A working agent whose conversation holds a picture and started a sub-agent, whose own holds a command and a picture.
 *
 * @returns {string} The agent's terminal.
 */
function startConversations(): string {
  installHelper();
  helper.image = async () => ({ code: 0, stdout: PICTURE, stderr: "" });
  const input = { subagent_type: "reviewer", description: "review the parser", prompt: "review the parser" };
  transcript.lines = linesOf(
    ["user", [pictureAt(MAIN_PICTURE)]],
    ["assistant", [{ type: "tool_use", id: "toolu_agent_1", name: "Agent", input }]],
  );
  subAgentTranscript.lines = linesOf(
    ["user", [{ type: "text", text: "review the parser" }]],
    ["assistant", [{ type: "text", text: `\`\`\`sh\n${COMMAND}\n\`\`\`` }]],
    ["user", [pictureAt(SUB_AGENT_PICTURE)]],
  );
  const terminal = freshTerminal();
  listTerminals([terminal], "working");
  return terminal;
}

const pictures = (chat: Chat): ElementNode[] => every(drawn(chat.view, chat.cx), (node) => node.tag === "image");

/** The widths of the pictures drawn now. */
const pictureWidths = (chat: Chat): unknown[] => pictures(chat).map((node) => argOf(node, "w"));

/** How many lines the sub-agent's command is broken into now: each is a row of its own that wraps. */
const commandLines = (chat: Chat): number =>
  every(
    drawnWhole(chat),
    (node) => node.calls.some((call) => call.name === "flex_wrap") && JSON.stringify(node.children).includes("word"),
  ).length;

/** How many times the command's small view was asked to draw itself again; the command is the view's only block. */
const commandRedraws = (chat: Chat): number =>
  chat.cx.children.reduce((sum, child) => sum + (child.name.startsWith("block-") ? child.cx.notifies : 0), 0);

/** Presses open the picture that starts at `from`, once it is the only one drawn. */
async function openPicture(chat: Chat, from: number): Promise<void> {
  const id = `image-${from}:${from}:${from + PICTURE.length}`;
  const box = (): ElementNode | undefined => findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === id);
  await drawnUntil(chat.view, chat.cx, () => pictures(chat).length === 1 && box() !== undefined);
  await quiet(chat);
  handlerOf(box(), "on_click")({}, chat.cx);
  await quiet(chat);
}

/** A pane opened for the sub-agent, as Open in pane opens it, with the sub-agent's picture pressed open. */
async function pinnedPane(): Promise<Chat> {
  const terminal = startConversations();
  const chat: Chat = { ...start({ terminal, subAgent: "toolu_agent_1" }), terminal, from: 0 };
  layOut(chat.view, chat.cx);
  await openPicture(chat, SUB_AGENT_PICTURE);
  return chat;
}

/** The chat of the agent, which shows a chosen sub-agent at the place, with nothing measured yet. */
async function chatShowingAt(place: Place): Promise<Chat> {
  layout.options = { subagents_view: place };
  const chat = await opened(begin(startConversations()));
  await quiet(chat);
  return chat;
}

const turnsOf = (chat: Chat): ElementNode[] =>
  every(drawn(chat.view, chat.cx), (node) => String(idOf(node)).startsWith("turn-"));

/** Says every turn drawn now was laid out at the width, and answers how many draws the chat asked for. */
function measured(chat: Chat, width: number): Promise<number> {
  const handlers = turnsOf(chat).map((turn) => handlerOf(turn, "on_size_change"));
  assert.ok(handlers.length > 0, "no turn is drawn");
  return asksOver(chat, SETTLE_MS, () => handlers.forEach((handler) => handler({ width, height: 100 }, chat.cx)));
}

/**
 * A width measured, the draws it asks for, how wide the opened picture is then and how many lines the command takes. The
 * column counts to the half pixel at zoom 1 and gives the picture 76 px less, in whole pixels, and the command 59.4 px
 * less, at 7.2 px a character.
 */
type Measure = readonly [width: number, asks: number, picture: number, lines: number];

const MEASURES: readonly { readonly zoom: number; readonly measures: readonly Measure[] }[] = [
  {
    zoom: 1,
    measures: [
      [500, 1, 424, 3],
      [500, 0, 424, 3],
      [500.2, 0, 424, 3],
      [500.25, 1, 425, 3],
      [960, 1, 884, 1],
    ],
  },
  {
    zoom: 1.25,
    measures: [
      [625, 1, 424, 3],
      [625.2, 0, 424, 3],
      [625.4, 1, 425, 3],
      [1200, 1, 884, 1],
    ],
  },
];

describe("a pane opened for a sub-agent", () => {
  for (const { zoom, measures } of MEASURES)
    it(`lays out its picture and its command for the width it is measured at, zoom ${zoom}, drawn again once when that changes`, async () => {
      appSettings.zoom = zoom;
      const chat = await pinnedPane();
      // Until a turn is measured the column counts as 960.
      assert.deepEqual([pictureWidths(chat), commandLines(chat)], [[884], 1]);

      for (const [width, asks, picture, lines] of measures) {
        const before = commandRedraws(chat);
        // oxlint-disable-next-line eslint/no-await-in-loop -- each width is measured over the draw the one before made
        assert.equal(await measured(chat, width), asks, `draws asked at ${width}`);
        assert.equal(commandRedraws(chat) - before, asks, `draws of the command at ${width}`);
        assert.deepEqual([pictureWidths(chat), commandLines(chat)], [[picture], lines], `laid out at ${width}`);
      }
    });
});

for (const place of ["chat", "pane"] as const)
  describe(`a sub-agent shown ${place === "chat" ? "above the card" : "in place of the pane"}`, () => {
    it("is laid out for the width it is measured at, which the main conversation then keeps", async () => {
      const chat = await chatShowingAt(place);
      click(chat, SHOW);
      await openPicture(chat, SUB_AGENT_PICTURE);
      assert.deepEqual([pictureWidths(chat), commandLines(chat)], [[884], 1]);

      assert.equal(await measured(chat, 500), 1);
      assert.deepEqual([pictureWidths(chat), commandLines(chat)], [[424], 3]);

      click(chat, BACK);
      await openPicture(chat, MAIN_PICTURE);
      assert.deepEqual(pictureWidths(chat), [424]);
      assert.equal(await measured(chat, 500), 0, "the main conversation at the same width asked for a draw");
    });

    it("starts at the width the main conversation was measured at, and gives back the one it was resized to", async () => {
      const chat = await chatShowingAt(place);
      assert.equal(await measured(chat, 500), 1);
      click(chat, SHOW);
      await openPicture(chat, SUB_AGENT_PICTURE);
      assert.deepEqual([pictureWidths(chat), commandLines(chat)], [[424], 3]);

      assert.equal(await measured(chat, 600), 1);
      assert.deepEqual(pictureWidths(chat), [524]);

      click(chat, BACK);
      await openPicture(chat, MAIN_PICTURE);
      assert.deepEqual(pictureWidths(chat), [524]);
    });
  });

/** The frames within which a send must be made; it takes two or three, and more only on a loaded machine. */
const MOST_FRAMES = 60;

describe("a sub-agent's view whose column narrows at every frame", () => {
  it("still sends what Enter is pressed on in the card under it before the width settles", async () => {
    const chat = await chatShowingAt("chat");
    click(chat, SHOW);
    await drawnUntil(chat.view, chat.cx, () => pictures(chat).length === 1);
    await quiet(chat);
    type(chat, "hello");
    enter(chat);
    for (let frame = 0; frame < MOST_FRAMES && sends().length === 0; frame += 1) {
      for (const turn of turnsOf(chat)) handlerOf(turn, "on_size_change")({ width: 700 - frame, height: 100 }, chat.cx);
      // oxlint-disable-next-line eslint/no-await-in-loop -- each frame's tasks run before the next frame
      await letAnswersRun();
      // oxlint-disable-next-line eslint/no-await-in-loop -- each frame's tasks run before the next frame
      await new Promise((resolve) => setTimeout(resolve, 8));
    }
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
  });
});
