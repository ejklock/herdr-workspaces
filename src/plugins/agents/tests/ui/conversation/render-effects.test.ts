// What a render of the mounted chat does outside itself while it runs: every render of a scenario with pictures, one
// opened larger and a sub-agent's view is watched for a program run (which a helper call is), for a wait armed or slept,
// and so for the wait of a fade, for a host task started and for a message the drawing sends to the program. And whose
// pictures are asked for at all: a pane opened for a sub-agent, and a conversation left before anything ran.
import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import type { FollowLine } from "@herdr-ade/agent-port";
import { SUB_AGENT_MISSING } from "#ui/sub-agent/pinned.ts";
import {
  drawingSends,
  drawn,
  drawnUntil,
  layOut,
  listTerminals,
  resetBench,
  start,
  subAgentTranscript,
  transcript,
} from "./bench-mounted.ts";
import {
  begin,
  click,
  freshTerminal,
  handlerOf,
  idOf,
  openChat,
  opened,
  quiet,
  says,
  type Chat,
} from "./card-driver.ts";
import { execs, helper, installHelper } from "./bench-herdr.ts";

const { Textarea } = await import("./bench-base.ts");

afterEach(() => {
  mock.restoreAll();
  resetBench();
  execs.length = 0;
  helper.image = undefined;
});

/** The base64 text of the start of a PNG of 1600 by 800, padded with `filler` bytes so two pictures differ. */
function pngText(filler: number): string {
  const bytes = Buffer.alloc(33, filler);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  bytes.writeUInt32BE(1600, 16);
  bytes.writeUInt32BE(800, 20);
  return bytes.toString("base64");
}

/** The content block of a picture whose text starts at `from` in its transcript. */
const blockAt = (from: number): unknown => ({
  image: { line: from, start: from, end: from + pngText(0).length, bytes: 33, media_type: "image/png" },
});

const uuidOf = (index: number): string => `00000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;

/** Lines of a transcript, chained as Claude Code chains them, from the role and the content of each message. */
function linesOf(...messages: readonly (readonly ["user" | "assistant", unknown[]])[]): FollowLine[] {
  let start = 0;
  return messages.map(([role, content], index) => {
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
      message:
        role === "user"
          ? { role, content }
          : { id: `msg_${index}`, type: "message", role, model: "claude-opus-5-5", content, stop_reason: "tool_use" },
    });
    const line = { start, end: start + Buffer.byteLength(text) + 1, text };
    start = line.end;
    return line;
  });
}

const AGENT_CALL = {
  type: "tool_use",
  id: "toolu_agent_1",
  name: "Agent",
  input: { subagent_type: "reviewer", description: "review the parser", prompt: "review the parser" },
};

/** A conversation with two pictures that started a sub-agent, whose own transcript holds a third one. */
function startPictures(): void {
  installHelper();
  helper.image = async (args) => ({ code: 0, stdout: pngText(Number(args[3]) / 100), stderr: "" });
  transcript.lines = linesOf(
    ["user", [{ type: "text", text: "look" }, blockAt(100), blockAt(300)]],
    ["assistant", [AGENT_CALL]],
  );
  subAgentTranscript.lines = linesOf(
    ["user", [{ type: "text", text: "review the parser" }]],
    ["assistant", [{ type: "tool_use", id: "toolu_read_1", name: "Read", input: { file_path: "/work/shot.png" } }]],
    ["user", [{ type: "tool_result", tool_use_id: "toolu_read_1", content: [blockAt(500)] }]],
  );
}

/**
 * Watches every render of the chat from now on.
 *
 * @param {Chat} chat - The chat, not drawn yet.
 * @returns {string[]} What its renders did while they ran, filled as they run: each program run, each wait armed or
 *   slept, each host task started and each message the drawing sent.
 */
function watched(chat: Chat): string[] {
  const done: string[] = [];
  let rendering = false;
  const noted = (what: string): void => {
    if (rendering) done.push(what);
  };
  drawingSends.heard = ({ type, msg }) => noted(`sent ${type} ${msg?.type}`);
  const { spawn, sleep } = chat.cx;
  chat.cx.spawn = (body) => {
    noted("started a task");
    return spawn(body);
  };
  chat.cx.sleep = (ms) => {
    noted(`slept ${ms} ms`);
    return sleep(ms);
  };
  const render = chat.view.render.bind(chat.view);
  chat.view.render = (cx) => {
    const before = execs.length;
    rendering = true;
    try {
      return render(cx);
    } finally {
      rendering = false;
      done.push(...execs.slice(before).map((run) => `ran ${run.program} ${run.args[0]}`));
    }
  };
  const after = chat.cx.timer.after;
  chat.cx.timer.after = (ms, handler) => {
    // A wait of no time is how the view program has its commands run once the render is over. A message the drawing
    // sent to the program would arm its watch over the next draw, which is a wait that takes time.
    if (rendering && ms > 0) done.push(`armed a wait of ${ms} ms`);
    return after(ms, handler);
  };
  return done;
}

const argOf = (node: ElementNode | undefined, name: string): unknown =>
  node?.calls.find((call) => call.name === name)?.args[0];

/** Every picture drawn now, in drawing order. */
function pictures(tree: ElementNode | string): ElementNode[] {
  if (typeof tree === "string") return [];
  return [...(tree.tag === "image" ? [tree] : []), ...tree.children.flatMap(pictures)];
}

/** Whether that many pictures are drawn now and every one has faded in. */
const fadedIn = (chat: Chat, count: number): boolean => {
  const now = pictures(drawn(chat.view, chat.cx));
  return now.length === count && now.every((node) => argOf(node, "opacity") === 1);
};

const askedFor = (): number[] => execs.filter((run) => run.args[0] === "image").map((run) => Number(run.args[3]));
const cleanings = (): number => execs.filter((run) => run.args.some((arg) => arg.includes("-mmin +10080"))).length;

describe("the watch over a render of the chat", () => {
  it("hears a message sent while a render runs, and none that a press between renders sends", async () => {
    const chat = await openChat();
    await quiet(chat);
    const done = watched(chat);
    const root = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-root");
    const press = (): void => handlerOf(root, "on_mouse_down")({}, chat.cx);
    const sent = (): string[] => done.filter((what) => what.startsWith("sent "));

    press();
    assert.deepEqual(sent(), []);

    // The next widget the drawing builds runs the same press, as a drawing that sent on its own would.
    const build = Textarea.new;
    const pressed = (): unknown => {
      press();
      return build();
    };
    mock.method(Textarea, "new", pressed, { times: 1 });
    drawn(chat.view, chat.cx);

    assert.deepEqual(sent(), ["sent keyboard asked"]);
  });
});

describe("a render of the chat with pictures", () => {
  it("runs no program, waits for nothing and sends nothing while the pictures are fetched, faded in and opened", async () => {
    startPictures();
    const terminal = freshTerminal();
    listTerminals([terminal], "working");
    const chat = begin(terminal);
    const done = watched(chat);

    await opened(chat);
    await drawnUntil(chat.view, chat.cx, () => fadedIn(chat, 2));

    const box = findNode(
      drawn(chat.view, chat.cx),
      (node) => idOf(node) === `image-100:100:${100 + pngText(0).length}`,
    );
    handlerOf(box, "on_click")({}, chat.cx);
    await quiet(chat);
    click(chat, "Show reviewer: review the parser");
    await drawnUntil(chat.view, chat.cx, () => fadedIn(chat, 1));
    click(chat, "Back to main");
    await quiet(chat);

    assert.deepEqual(done, []);
    // Back to main shows another source again, whose pictures are asked for anew.
    assert.deepEqual(askedFor(), [100, 300, 500, 100, 300]);
    assert.equal(cleanings(), 1);
    assert.equal(fadedIn(chat, 2), true);
  });

  /** A chat pane opened for the sub-agent of that call, drawn until `done` holds and then until it is still. */
  async function pinnedPane(callId: string, done: (chat: Chat) => boolean): Promise<Chat> {
    startPictures();
    const terminal = freshTerminal();
    listTerminals([terminal], "working");
    const chat: Chat = { ...start({ terminal, subAgent: callId }), terminal, from: 0 };
    layOut(chat.view, chat.cx);
    await drawnUntil(chat.view, chat.cx, () => done(chat));
    await quiet(chat);
    return chat;
  }

  it("asks for no picture of the conversation under a pane that says its sub-agent is not there", async () => {
    await pinnedPane("toolu_gone", (chat) => {
      const tree = drawn(chat.view, chat.cx);
      return typeof tree !== "string" && says(tree, SUB_AGENT_MISSING.headline);
    });

    assert.deepEqual(askedFor(), []);
    assert.equal(cleanings(), 0);
  });

  it("asks only for the sub-agent's pictures in a pane opened for it", async () => {
    await pinnedPane("toolu_agent_1", (chat) => fadedIn(chat, 1));

    assert.deepEqual(askedFor(), [500]);
  });

  it("asks nothing of a conversation left again before the fetch of its pictures had run", async () => {
    startPictures();
    const terminal = freshTerminal();
    listTerminals([terminal], "working");
    const chat = await opened(begin(terminal));
    await drawnUntil(chat.view, chat.cx, () => fadedIn(chat, 2));
    click(chat, "Show reviewer: review the parser");
    await drawnUntil(chat.view, chat.cx, () => fadedIn(chat, 1));
    await quiet(chat);
    const before = execs.length;

    // No wait between the two, so the commands for the main conversation's pictures have not run when the other is drawn.
    click(chat, "Back to main");
    drawn(chat.view, chat.cx);
    click(chat, "Show reviewer: review the parser");
    drawn(chat.view, chat.cx);
    await quiet(chat);

    const asked = execs.slice(before).filter((run) => run.args[0] === "image");
    assert.deepEqual(
      asked.map((run) => `${String(run.args[2]).split("/").at(-1)}@${run.args[3]}`),
      ["agent-reviewer-1.jsonl@500"],
    );
  });
});
