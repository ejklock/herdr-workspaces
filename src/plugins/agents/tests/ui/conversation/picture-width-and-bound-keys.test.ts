// How wide the mounted chat view draws an opened picture as its column is measured, what the chat still does while that
// width changes at every frame, as when a pane's divider is dragged, and which key bindings the copies of one process ask
// the app for.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import type { FollowLine } from "@herdr-ade/agent-port";
import {
  appSettings,
  arriving,
  drawn,
  drawnOnce,
  drawnUntil,
  letAnswersRun,
  listTerminals,
  resetBench,
  start,
  transcript,
} from "./bench-mounted.ts";
import {
  argOf,
  asksOver,
  begin,
  enter,
  every,
  freshTerminal,
  handlerOf,
  idOf,
  openChat,
  opened,
  quiet,
  sends,
  type,
  type Chat,
} from "./card-driver.ts";
import { helper, installHelper } from "./bench-herdr.ts";
import { boundKeys } from "./bench-context.ts";
import { longTranscript } from "./long-transcript.ts";

afterEach(() => {
  resetBench();
  helper.image = undefined;
});

const PICTURE_AT = 100;
const SETTLE_MS = 400;

/** A PNG's first bytes for a picture of 1600 by 800, as base64. */
const PICTURE = ((): string => {
  const bytes = Buffer.alloc(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  bytes.writeUInt32BE(1600, 16);
  bytes.writeUInt32BE(800, 20);
  return bytes.toString("base64");
})();

/** A transcript of one message of the person with that picture. */
function pictureLines(): FollowLine[] {
  const image = { line: PICTURE_AT, start: PICTURE_AT, end: PICTURE_AT + PICTURE.length, bytes: 33 };
  const text = JSON.stringify({
    isSidechain: false,
    userType: "external",
    cwd: "/work",
    sessionId: "5f4d3c2b-1a09-4e8d-9c7b-6a5948372615",
    version: "2.1.351",
    parentUuid: null,
    type: "user",
    uuid: "00000000-0000-4000-8000-000000000001",
    timestamp: "2026-12-20T09:00:00.000Z",
    message: { role: "user", content: [{ image: { ...image, media_type: "image/png" } }] },
  });
  return [{ start: 0, end: Buffer.byteLength(text) + 1, text }];
}

/** The widths of the pictures drawn now. */
const pictureWidths = (chat: Chat): unknown[] =>
  every(drawn(chat.view, chat.cx), (node) => node.tag === "image").map((node) => argOf(node, "w"));

/** A chat over that transcript with the picture pressed open. */
async function withPictureOpen(): Promise<Chat> {
  installHelper();
  helper.image = async () => ({ code: 0, stdout: PICTURE, stderr: "" });
  const terminal = freshTerminal();
  listTerminals([terminal]);
  transcript.lines = pictureLines();
  const chat = await opened(begin(terminal));
  await drawnUntil(chat.view, chat.cx, () => pictureWidths(chat).length === 1);
  await quiet(chat);
  const id = `image-${PICTURE_AT}:${PICTURE_AT}:${PICTURE_AT + PICTURE.length}`;
  const box = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === id);
  handlerOf(box, "on_click")({}, chat.cx);
  await quiet(chat);
  return chat;
}

/** Says the column of the turn drawn now was measured at the width, and answers how many draws the chat asked for. */
function measured(chat: Chat, width: number): Promise<number> {
  const turn = findNode(drawn(chat.view, chat.cx), (node) => String(idOf(node)).startsWith("turn-"));
  const handler = handlerOf(turn, "on_size_change");
  return asksOver(chat, SETTLE_MS, () => handler({ width, height: 100 }, chat.cx));
}

/**
 * A width measured, the draws it asks for and how wide the opened picture is then. The column counts to the half pixel
 * at zoom 1 and gives the picture 76 px less, in whole pixels.
 */
type Measure = readonly [width: number, asks: number, picture: number];

const MEASURES: readonly { readonly zoom: number; readonly measures: readonly Measure[] }[] = [
  {
    zoom: 1,
    measures: [
      [500, 1, 424],
      [500, 0, 424],
      [500.2, 0, 424],
      [500.25, 1, 425],
      [2000, 1, 1600],
    ],
  },
  {
    zoom: 1.25,
    measures: [
      [625, 1, 424],
      [625, 0, 424],
      [625.2, 0, 424],
      [625.4, 1, 425],
      [500, 1, 324],
      [2500, 1, 1600],
    ],
  },
];

describe("a picture opened larger", () => {
  for (const { zoom, measures } of MEASURES) {
    it(`is as wide as the measured column allows at zoom ${zoom}, drawn again once when that width changes`, async () => {
      appSettings.zoom = zoom;
      const chat = await withPictureOpen();
      // Until a turn is measured the column counts as its largest width, 960.
      assert.deepEqual(pictureWidths(chat), [884]);

      for (const [width, asks, picture] of measures) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- each width is measured over the draw the one before made
        assert.equal(await measured(chat, width), asks, `draws asked at ${width}`);
        assert.deepEqual(pictureWidths(chat), [picture], `the picture at ${width}`);
      }
    });
  }
});

describe("the zoom of the app changed over an opened picture", () => {
  it("is taken off the widths measured in the frames drawn at it", async () => {
    const chat = await withPictureOpen();
    await measured(chat, 500);
    assert.deepEqual(pictureWidths(chat), [424]);

    appSettings.zoom = 1.25;
    await drawnOnce(chat.view, chat.cx);
    await measured(chat, 750);
    assert.deepEqual(pictureWidths(chat), [524]);
  });
});

/** The frames within which what was asked must be done; it takes two or three, and more only on a loaded machine. */
const MOST_FRAMES = 60;

/** The frames within which the lines that arrive are read, which the stand-in may wait a second for. */
const ARRIVAL_FRAMES = 400;

/**
 * Draws the chat with its column narrower at every frame, each frame saying the width it was laid out at before any task
 * runs, until `done` holds; answers whether it came to hold while the width still changed.
 */
async function heldWhileNarrowing(chat: Chat, done: () => boolean, most = MOST_FRAMES): Promise<boolean> {
  for (let frame = 0; frame < most && !done(); frame += 1) {
    const turns = every(drawn(chat.view, chat.cx), (node) => String(idOf(node)).startsWith("turn-"));
    for (const turn of turns) handlerOf(turn, "on_size_change")({ width: 700 - frame, height: 100 }, chat.cx);
    // oxlint-disable-next-line eslint/no-await-in-loop -- each frame's tasks run before the next frame
    await letAnswersRun();
    // oxlint-disable-next-line eslint/no-await-in-loop -- each frame's tasks run before the next frame
    await new Promise((resolve) => setTimeout(resolve, 8));
  }
  return done();
}

describe("a chat whose column narrows at every frame", () => {
  it("sends what Enter is pressed on before the width settles", async () => {
    const chat = await openChat();
    await quiet(chat);
    type(chat, "hello");
    enter(chat);
    assert.ok(await heldWhileNarrowing(chat, () => sends().length > 0), "nothing was sent");
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
  });

  it("shows a turn that arrives before the width settles", async () => {
    const chat = await openChat();
    await quiet(chat);
    const opacities = (): unknown[] =>
      every(drawn(chat.view, chat.cx), (node) => String(idOf(node)).startsWith("turn-")).map((node) =>
        argOf(node, "opacity"),
      );
    const before = opacities().length;
    arriving.lines = longTranscript(3).slice(longTranscript(2).length);
    const arrived = (): boolean => opacities().length > before;
    assert.ok(await heldWhileNarrowing(chat, arrived, ARRIVAL_FRAMES), "no turn arrived");
    assert.equal(opacities().at(-1), 0, "the turn that arrived is not drawn at its start");
    assert.ok(await heldWhileNarrowing(chat, () => opacities().at(-1) === 1), "the turn never entered");
  });
});

describe("two copies of the chat in one process", () => {
  it("bind each key binding once between them", () => {
    start({ terminal: freshTerminal() });
    start({ terminal: freshTerminal() });

    const keys = boundKeys.map(({ context, keystroke }) => `${context}: ${keystroke}`);
    assert.deepEqual(
      keys.filter((key, at) => keys.indexOf(key) !== at),
      [],
    );
    const perOwner: Record<string, number> = {};
    for (const { action } of boundKeys) {
      const owner = action.slice(0, action.indexOf("."));
      perOwner[owner] = (perOwner[owner] ?? 0) + 1;
    }
    assert.deepEqual(perOwner, {
      "chat-card": 1,
      "chat-completion-menu": 5,
      "chat-input-history": 2,
      "chat-request-card": 17,
      "chat-sub-agent-list": 8,
    });
  });
});
