// The pictures of a conversation as the mounted chat view draws them: what each shows while it is fetched, after, and
// when it failed, what a press does with it, and how many draws each of these takes. The reader helper's answers are the
// test's own, so no helper runs.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { findNode, type ElementNode } from "@herdr-ade/view-program/testing";
import type { FollowLine } from "@herdr-ade/agent-port";
import { ENTER_DELAY_MS } from "@herdr-ade/look";
import { drawn, listTerminals, resetBench, transcript, waitUntil } from "./bench-mounted.ts";
import { asksOver, begin, click, freshTerminal, handlerOf, idOf, opened, quiet, type Chat } from "./card-driver.ts";
import { execs, helper, installHelper } from "./bench-herdr.ts";
import { bound } from "./bench-registry.ts";

afterEach(() => {
  resetBench();
  execs.length = 0;
  helper.image = undefined;
  bound.sessionId = "bench";
});

/** How long a draw's consequences are given: a fetch from the stand-ins and the fade that follows it. */
const SETTLE_MS = 400;

/** The base64 text of the start of a PNG of the given size, padded with `filler` bytes so two pictures can differ. */
function pngText(width: number, height: number, filler = 0): string {
  const bytes = Buffer.alloc(33, filler);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes.toString("base64");
}

const WIDE = pngText(1600, 800);

/** The 64-bit FNV-1a hash of a text's character codes: the oracle for the name of a picture's file. */
function fnv1a(value: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let at = 0; at < value.length; at += 1)
    hash = BigInt.asUintN(64, (hash ^ BigInt(value.charCodeAt(at))) * 0x100000001b3n);
  return hash.toString(16).padStart(16, "0");
}

const fileOf = (value: string): string =>
  `cache/chat-images/${fnv1a(value)}-${Buffer.from(value, "base64").length}.png`;

/** A picture in a transcript, told apart by where its text starts. */
type Picture = { readonly from: number; readonly text: string };

const keyOf = (picture: Picture): string => `${picture.from}:${picture.from}:${picture.from + picture.text.length}`;

const blockOf = (picture: Picture): unknown => ({
  image: {
    line: picture.from,
    start: picture.from,
    end: picture.from + picture.text.length,
    bytes: Buffer.from(picture.text, "base64").length,
    media_type: "image/png",
  },
});

const uuidOf = (index: number): string => `00000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`;

/** Lines of a transcript, chained as Claude Code chains them, from the role and the content of each message. */
function linesOf(...messages: readonly (readonly ["user" | "assistant", unknown[], string?])[]): FollowLine[] {
  let start = 0;
  return messages.map(([role, content, stop], index) => {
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
          : { id: `msg_${index}`, type: "message", role, model: "claude-opus-5-5", content, stop_reason: stop ?? null },
    });
    const line = { start, end: start + Buffer.byteLength(text) + 1, text };
    start = line.end;
    return line;
  });
}

const said = (words: string, ...pictures: Picture[]): ["user", unknown[]] => [
  "user",
  [{ type: "text", text: words }, ...pictures.map(blockOf)],
];

/** The answers the reader helper has not given yet; each call of the one returned gives one, the oldest first. */
function holdAnswers(): { release: () => void; waiting: () => number } {
  const held: (() => void)[] = [];
  const answer = helper.image;
  helper.image = async (args) => {
    await new Promise<void>((resolve) => held.push(resolve));
    return answer === undefined ? { code: 1, stdout: "", stderr: "no answer was set" } : answer(args);
  };
  return { release: () => held.shift()?.(), waiting: () => held.length };
}

/** Has the reader helper answer each picture's text, found by the transcript asked about and where the text starts. */
function serve(textOf: (from: number, transcriptPath: string) => string): void {
  installHelper();
  helper.image = async (args) => ({ code: 0, stdout: textOf(Number(args[3]), String(args[2])), stderr: "" });
}

const serveAll = (...pictures: Picture[]): void =>
  serve((from) => pictures.find((picture) => picture.from === from)?.text ?? "");

/** Where the text of each picture asked of the reader helper starts, in the order asked. */
const asked = (): number[] => execs.filter((run) => run.args[0] === "image").map((run) => Number(run.args[3]));

/** Every element of a tree the predicate accepts, in drawing order. */
function every(tree: ElementNode | string, accepts: (node: ElementNode) => boolean): ElementNode[] {
  if (typeof tree === "string") return [];
  return [...(accepts(tree) ? [tree] : []), ...tree.children.flatMap((child) => every(child, accepts))];
}

const argOf = (node: ElementNode | undefined, name: string): unknown =>
  node?.calls.find((call) => call.name === name)?.args[0];

/** What each picture drawn now shows: its file, its width and whether it has faded in. */
const shown = (tree: ElementNode): { file: unknown; width: unknown; opacity: unknown }[] =>
  every(tree, (node) => node.tag === "image").map((node) => ({
    file: node.args?.[0],
    width: argOf(node, "w"),
    opacity: argOf(node, "opacity"),
  }));

const shownNow = (chat: Chat) => shown(drawn(chat.view, chat.cx));

const boxOf = (chat: Chat, picture: Picture): ElementNode | undefined =>
  findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === `image-${keyOf(picture)}`);

/** Whether the picture's place shows the box that waits for its text: nothing drawn in it can be pressed. */
function waits(chat: Chat, picture: Picture): boolean {
  const box = boxOf(chat, picture);
  return box !== undefined && argOf(box, "on_click") === undefined && shown(box).length === 0;
}

const press = (chat: Chat, picture: Picture): void => handlerOf(boxOf(chat, picture), "on_click")({}, chat.cx);

/** A chat of a fresh terminal over these lines, drawn until its card is usable. */
function chatOver(lines: FollowLine[], status = "idle"): Promise<Chat> {
  const terminal = freshTerminal();
  listTerminals([terminal], status);
  transcript.lines = lines;
  return opened(begin(terminal));
}

/** Has the terminal's agent start another conversation, which holds these lines. */
function anotherSession(chat: Chat, lines: FollowLine[], status = "idle"): void {
  transcript.lines = lines;
  bound.sessionId = "bench-2";
  listTerminals([chat.terminal], status, 4);
}

/** Draws the chat until `done` holds, with a moment between draws for what a draw sets going. */
async function drawnTill(chat: Chat, done: () => boolean): Promise<void> {
  for (let draw = 0; draw < 200 && !done(); draw += 1) {
    drawn(chat.view, chat.cx);
    // oxlint-disable-next-line eslint/no-await-in-loop -- each draw must settle before the next
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.ok(done(), `the chat was drawn 200 times without reaching: ${done}`);
}

/** Draws until the pictures shown have faded in and the chat asks for no more draws. */
async function faded(chat: Chat, count: number): Promise<void> {
  await drawnTill(chat, () => shownNow(chat).filter((picture) => picture.opacity === 1).length === count);
  await quiet(chat);
}

describe("a picture of the conversation the chat shows", () => {
  it("is not drawn by the answer that arrives for the conversation the terminal left", async () => {
    const before: Picture = { from: 100, text: WIDE };
    const after: Picture = { from: 100, text: pngText(1600, 800, 1) };
    serve((_from, path) => (path.endsWith("/bench-2.jsonl") ? after.text : before.text));
    const answers = holdAnswers();
    const chat = await chatOver(linesOf(said("first", before)));
    await waitUntil(() => answers.waiting() === 1);

    anotherSession(chat, linesOf(said("second", after)));
    await drawnTill(chat, () => answers.waiting() === 2);
    await quiet(chat);

    assert.equal(await asksOver(chat, SETTLE_MS, answers.release), 0);
    assert.equal(waits(chat, after), true);
    assert.equal(await asksOver(chat, SETTLE_MS, answers.release), 2);
    assert.deepEqual(shownNow(chat), [{ file: fileOf(after.text), width: 320, opacity: 1 }]);
  });

  it("says why it could not be fetched, and is shown once a press has fetched it again", async () => {
    const picture: Picture = { from: 100, text: WIDE };
    installHelper();
    helper.image = async () => ({ code: 3, stdout: "", stderr: "the line moved\n" });
    const chat = await chatOver(linesOf(said("look", picture)));
    const reason = "the reader helper stopped with status 3: the line moved";
    const saysReason = (): boolean =>
      findNode(boxOf(chat, picture) ?? drawn(chat.view, chat.cx), (node) =>
        node.children.some((child) => typeof child === "string" && child.endsWith(`: ${reason}`)),
      ) !== undefined;
    await drawnTill(chat, saysReason);
    await quiet(chat);
    assert.deepEqual(shownNow(chat), []);

    serveAll(picture);
    assert.equal(await asksOver(chat, SETTLE_MS, () => press(chat, picture)), 3);
    assert.equal(saysReason(), false);
    assert.deepEqual(shownNow(chat), [{ file: fileOf(picture.text), width: 320, opacity: 1 }]);
    assert.deepEqual(asked(), [100, 100]);
  });

  it("asks for no draw and fails nothing when its answer arrives after the view closed", async () => {
    serveAll({ from: 100, text: WIDE });
    const answers = holdAnswers();
    const chat = await chatOver(linesOf(said("look", { from: 100, text: WIDE })));
    await waitUntil(() => answers.waiting() === 1);
    await quiet(chat);

    chat.view.close(chat.cx);
    const asks = chat.cx.notifies;
    answers.release();
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
    assert.equal(chat.cx.notifies, asks);
    assert.deepEqual(asked(), [100]);
  });

  it("closes again when the terminal's agent starts another conversation", async () => {
    const picture: Picture = { from: 100, text: WIDE };
    serveAll(picture);
    const chat = await chatOver(linesOf(said("look", picture)));
    await faded(chat, 1);
    const file = fileOf(picture.text);

    assert.equal(await asksOver(chat, SETTLE_MS, () => press(chat, picture)), 1);
    const [open] = shownNow(chat);
    assert.ok(Number(open?.width) > 320, `the picture did not open: ${String(open?.width)}`);
    assert.equal(await asksOver(chat, SETTLE_MS, () => press(chat, picture)), 1);
    assert.deepEqual(shownNow(chat), [{ file, width: 320, opacity: 1 }]);

    press(chat, picture);
    anotherSession(chat, linesOf(said("look again", picture)));
    await faded(chat, 1);
    assert.deepEqual(shownNow(chat), [{ file, width: 320, opacity: 1 }]);
    assert.deepEqual(asked(), [100, 100]);
  });

  it("stays opened while a sub-agent with no transcript of its own is shown", async () => {
    const picture: Picture = { from: 100, text: WIDE };
    serveAll(picture);
    const agent = {
      type: "tool_use",
      id: "toolu_agent_1",
      name: "Agent",
      input: { subagent_type: "reviewer", description: "review the parser", prompt: "review the parser" },
    };
    const chat = await chatOver(linesOf(said("look", picture), ["assistant", [agent], "tool_use"]), "working");
    await faded(chat, 1);
    press(chat, picture);
    await quiet(chat);
    const [open] = shownNow(chat);
    assert.ok(Number(open?.width) > 320, `the picture did not open: ${String(open?.width)}`);

    click(chat, "Show reviewer: review the parser");
    await drawnTill(
      chat,
      () => findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "sub-agent-header") !== undefined,
    );
    await quiet(chat);
    click(chat, "Back to main");
    await quiet(chat);
    assert.deepEqual(shownNow(chat), [open]);
    assert.deepEqual(asked(), [100]);
  });
});

describe("the fade of the pictures drawn for the first time", () => {
  /** A chat whose pictures were all fetched, none of them drawn ready yet. */
  async function fetched(...pictures: Picture[]): Promise<Chat> {
    serveAll(...pictures);
    const answers = holdAnswers();
    const chat = await chatOver(linesOf(said("look", ...pictures)));
    await waitUntil(() => answers.waiting() === 1);
    await quiet(chat);
    const asks = chat.cx.notifies;
    for (let at = 1; at <= pictures.length; at += 1) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- the store asks for the next one only after this answer
      await waitUntil(() => answers.waiting() === 1);
      answers.release();
      // oxlint-disable-next-line eslint/no-await-in-loop -- each answer must be taken in before the next
      await waitUntil(() => chat.cx.notifies === asks + at);
    }
    return chat;
  }

  for (const count of [1, 2])
    it(`draws ${count === 1 ? "one picture" : "two pictures of one frame"} at the start, then in place after one draw`, async () => {
      const pictures = [
        { from: 100, text: WIDE },
        { from: 900, text: pngText(1600, 800, 2) },
      ].slice(0, count);
      const chat = await fetched(...pictures);
      const at = (opacity: number) => pictures.map(({ text }) => ({ file: fileOf(text), width: 320, opacity }));
      let first: unknown;

      assert.equal(await asksOver(chat, SETTLE_MS, () => (first = shownNow(chat))), 1);
      assert.deepEqual(first, at(0));
      assert.deepEqual(shownNow(chat), at(1));
    });

  it("that is still waited for when another conversation shows its picture leaves that picture to a wait of its own", async () => {
    const before: Picture = { from: 100, text: WIDE };
    const after: Picture = { from: 200, text: pngText(1600, 800, 3) };
    serveAll(before, after);
    const answers = holdAnswers();
    const chat = await chatOver(linesOf(said("first", before)));
    await waitUntil(() => answers.waiting() === 1);
    await quiet(chat);
    // The waits of the length a fade takes are held, so the conversation changes while the first picture's fade is waited for.
    const timers: (() => void)[] = [];
    const real = chat.cx.sleep;
    chat.cx.sleep = (ms) =>
      ms === ENTER_DELAY_MS ? new Promise<void>((end) => void timers.push(() => end())) : real(ms);
    answers.release();
    await drawnTill(chat, () => shownNow(chat).length === 1);
    // The wait is asked by a command, which the program runs once the draw is over.
    await waitUntil(() => timers.length > 0);
    const waited = timers.length;

    anotherSession(chat, linesOf(said("second", after)));
    await drawnTill(chat, () => answers.waiting() === 1);
    answers.release();
    await drawnTill(chat, () => shownNow(chat).length === 1 && shownNow(chat)[0]?.file === fileOf(after.text));
    assert.deepEqual(shownNow(chat), [{ file: fileOf(after.text), width: 320, opacity: 0 }]);
    await quiet(chat);

    assert.equal(waited, 1);
    assert.equal(timers.length, 2);
    assert.equal(await asksOver(chat, SETTLE_MS, () => timers[0]?.()), 0);
    assert.deepEqual(shownNow(chat), [{ file: fileOf(after.text), width: 320, opacity: 0 }]);
    assert.equal(await asksOver(chat, SETTLE_MS, () => timers[1]?.()), 1);
    assert.deepEqual(shownNow(chat), [{ file: fileOf(after.text), width: 320, opacity: 1 }]);
  });
});

describe("what the first conversation shown does once", () => {
  const cleanings = (): number => execs.filter((run) => run.args.some((arg) => arg.includes("-mmin +10080"))).length;
  const sweeps = (): number => execs.filter((run) => run.args.includes("paste-*.png")).length;

  it("cleans the cache and sweeps the pasted pictures, which another conversation does not do again", async () => {
    installHelper();
    const terminal = freshTerminal();
    listTerminals([terminal]);
    transcript.lines = linesOf(said("first"));
    const unopened = begin(terminal);
    assert.deepEqual([cleanings(), sweeps()], [0, 0]);

    const chat = await opened(unopened);
    await quiet(chat);
    assert.deepEqual([cleanings(), sweeps()], [1, 1]);

    anotherSession(chat, linesOf(said("second")));
    await drawnTill(
      chat,
      () => findNode(drawn(chat.view, chat.cx), (node) => node.children.includes("second")) !== undefined,
    );
    await quiet(chat);
    assert.deepEqual([cleanings(), sweeps()], [1, 1]);
  });
});

describe("the order in which pictures are fetched", () => {
  it("is the order they are drawn in, and a folded result's picture waits until it is opened", async () => {
    const [first, second, result, last] = [100, 300, 500, 700].map((from) => ({ from, text: WIDE })) as [
      Picture,
      Picture,
      Picture,
      Picture,
    ];
    serveAll(first, second, result, last);
    const read = { type: "tool_use", id: "toolu_read_1", name: "Read", input: { file_path: "/work/shot.png" } };
    const chat = await chatOver(
      linesOf(
        said("look", first, second),
        ["assistant", [read], "tool_use"],
        ["user", [{ type: "tool_result", tool_use_id: "toolu_read_1", content: [blockOf(result)] }]],
        ["assistant", [{ type: "text", text: "Done." }], "end_turn"],
        said("and this", last),
      ),
    );
    await faded(chat, 3);
    assert.deepEqual(asked(), [100, 300, 700]);
    assert.equal(boxOf(chat, result), undefined);

    const pressed = new Set<unknown>();
    const headers = () =>
      every(
        drawn(chat.view, chat.cx),
        (node) => String(idOf(node)).endsWith("-header") && argOf(node, "on_click") !== undefined,
      ).filter((node) => !pressed.has(idOf(node)));
    let asks = 0;
    for (let [header] = headers(); header !== undefined && boxOf(chat, result) === undefined; [header] = headers()) {
      pressed.add(idOf(header));
      const fold = handlerOf(header, "on_click");
      // oxlint-disable-next-line eslint/no-await-in-loop -- each fold opens what the next one is inside of
      asks = await asksOver(chat, SETTLE_MS, () => fold({}, chat.cx));
    }
    assert.equal(asks, 3);
    assert.deepEqual(asked(), [100, 300, 700, 500]);
    assert.equal(shownNow(chat).length, 4);
  });
});
