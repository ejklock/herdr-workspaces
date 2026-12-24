// A second press of the same text, driven through the mounted chat view the way a person makes it: the Send button, the
// field's Enter, Cmd or Ctrl and Enter, and Send anyway, with the agent idle and working on Steer and on Queue, pressed again
// at each gap between the first press and the store's answer. Whatever the gap, the text goes out or is queued once.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readClaudeCodePrompt } from "@herdr-ade/agent-claude-code";
import { findNode } from "@herdr-ade/view-program/testing";
import { layout } from "./bench-herdr.ts";
import {
  afterTest,
  drawn,
  drawnFor,
  drawnOnce,
  drawnUntil,
  hcCalls,
  holdSends,
  letAnswersRun,
  listTerminals,
  prompt,
  resetBench,
  screen,
} from "./bench-mounted.ts";
import {
  begin,
  click,
  dropFiles,
  enter,
  fieldOf,
  enterWithModifier,
  handlerOf,
  interrupts,
  isDisabled,
  openChat,
  opened,
  quiet,
  sends,
  type,
  works,
  worksCount,
  type Chat,
} from "./card-driver.ts";

afterEach(resetBench);

const SCREENS = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
  "..",
  "agents",
  "claude-code",
  "tests",
  "fixtures",
);
const screenOf = (name: string): string => readFileSync(join(SCREENS, name), "utf8");

type Mode = "idle" | "steer" | "queue";
type Effect = "send" | "queue";

/** What the agent does and what the person chose in Settings: the chat for an idle agent, or for a working one on Steer or on Queue. */
async function chatIn(mode: Mode): Promise<Chat> {
  if (mode === "queue") layout.options = { enter_while_working: "queue" };
  return openChat(mode === "idle" ? "idle" : "working");
}

/** Clicks the Send button if one that works is drawn now, as a person can only click a button that is on the card. */
function clickSend(chat: Chat): void {
  if (works(drawn(chat.view, chat.cx), "Send")) click(chat, "Send");
}

/** The handler of the card's button with the label, as it is drawn now: what a click that reaches the program later runs. */
function drawnButton(chat: Chat, label: string): () => void {
  const button = findNode(
    drawn(chat.view, chat.cx),
    (node) =>
      node.calls.some((call) => call.name === "accessibility_label" && call.args[0] === label) &&
      node.calls.some((call) => call.name === "on_click"),
  );
  assert.ok(button !== undefined, `no enabled "${label}" button is drawn`);
  const handler = handlerOf(button, "on_click");
  return () => handler({}, chat.cx);
}

const firstDrawn = new WeakMap<Chat["view"], () => void>();

/** Clicks the Send button as the card drew it when this chat was first clicked: the same element each time, however the card changed since. */
function clickDrawnSend(chat: Chat): void {
  const click = firstDrawn.get(chat.view) ?? drawnButton(chat, "Send");
  firstDrawn.set(chat.view, click);
  click();
}

type Producer = { readonly name: string; readonly press: (chat: Chat) => void; readonly effect: Record<Mode, Effect> };

const PRODUCERS: readonly Producer[] = [
  { name: "the Send button", press: clickSend, effect: { idle: "send", steer: "send", queue: "queue" } },
  {
    name: "the Send button as drawn before the first press",
    press: clickDrawnSend,
    effect: { idle: "send", steer: "send", queue: "queue" },
  },
  { name: "Enter in the field", press: enter, effect: { idle: "send", steer: "send", queue: "queue" } },
  {
    name: "Cmd or Ctrl and Enter",
    press: enterWithModifier,
    effect: { idle: "send", steer: "queue", queue: "send" },
  },
];

/** How many times the text went out or was queued: the sends made, and the queued rows the card draws. */
const effectsOf = (chat: Chat): number => sends().length + worksCount(drawn(chat.view, chat.cx), "Send now");

/** One draw of the chat and the answers of the stand-ins that follow it, without waiting for anything to settle. */
const oneDraw = (chat: Chat): Promise<void> => drawnOnce(chat.view, chat.cx);

/** Where the second press falls: what the test lets happen between the first and the second. */
const GAPS: readonly { readonly name: string; readonly between: (chat: Chat, effect: Effect) => Promise<void> }[] = [
  { name: "in the same tick", between: async () => undefined },
  { name: "after one draw", between: oneDraw },
  {
    name: "after the store answered, before the next draw",
    between: async (chat, effect) => {
      if (effect === "send") await drawnUntil(chat.view, chat.cx, () => hcCalls.some((call) => call[0] === "send"));
      else await drawnUntil(chat.view, chat.cx, () => effectsOf(chat) > 0);
      await letAnswersRun();
    },
  },
  {
    name: "after the store answered and one more draw",
    between: async (chat, effect) => {
      await drawnUntil(chat.view, chat.cx, () =>
        effect === "send" ? sends().length > 0 : worksCount(drawn(chat.view, chat.cx), "Send now") > 0,
      );
      await oneDraw(chat);
    },
  },
];

/** The chat is drawn until it asks for nothing more, so a second command that was waiting has run. */
const settled = (chat: Chat): Promise<void> => quiet(chat);

/** What the first press did: the one text sent, or the one row queued, and the turn never stopped. */
function assertOnce(chat: Chat, effect: Effect): void {
  assert.deepEqual(interrupts(), []);
  if (effect === "send") {
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
    assert.equal(worksCount(drawn(chat.view, chat.cx), "Send now"), 0);
  } else {
    assert.deepEqual(sends(), []);
    assert.equal(worksCount(drawn(chat.view, chat.cx), "Send now"), 1);
  }
}

describe("a second press of the text the first one sent or queued", () => {
  for (const mode of ["idle", "steer", "queue"] as const) {
    for (const producer of PRODUCERS) {
      for (const gap of GAPS) {
        const effect = producer.effect[mode];
        it(`${effect === "send" ? "sends" : "queues"} once for ${producer.name} pressed twice, the agent ${mode === "idle" ? "idle" : `working on ${mode}`}, the second ${gap.name}`, async () => {
          const chat = await chatIn(mode);
          type(chat, "hello");
          producer.press(chat);
          await gap.between(chat, effect);
          producer.press(chat);
          await settled(chat);
          assertOnce(chat, effect);
        });
      }
    }
  }

  it("queues once for Enter, a draw and the answers, then Enter again, on Queue", async () => {
    const chat = await chatIn("queue");
    type(chat, "later");
    enter(chat);
    await oneDraw(chat);
    enter(chat);
    await settled(chat);
    assert.equal(worksCount(drawn(chat.view, chat.cx), "Send now"), 1);
    assert.deepEqual(sends(), []);
  });

  it("sends once for Enter, a draw and the answers, then Enter again, while idle", async () => {
    const chat = await chatIn("idle");
    type(chat, "hello");
    enter(chat);
    await oneDraw(chat);
    enter(chat);
    await settled(chat);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
  });

  it("sends once for the Send button of a card drawn before the first press, clicked again after the send settled", async () => {
    const chat = await chatIn("idle");
    type(chat, "hello");
    const button = findNode(
      drawn(chat.view, chat.cx),
      (node) =>
        node.calls.some((call) => call.name === "accessibility_label" && call.args[0] === "Send") &&
        node.calls.some((call) => call.name === "on_click"),
    );
    const clickDrawn = (): void => handlerOf(button, "on_click")({}, chat.cx);
    clickDrawn();
    await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
    clickDrawn();
    await settled(chat);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
  });
});

describe("Enter right after a draw that no longer finds the terminal in the app's list", () => {
  it("sends nothing and leaves the text in the field", async () => {
    const chat = await chatIn("idle");
    await quiet(chat);
    type(chat, "hello");
    await quiet(chat);
    listTerminals([]);
    drawn(chat.view, chat.cx);
    enter(chat);
    await settled(chat);
    assert.deepEqual(sends(), []);
    assert.equal(fieldOf(chat).text, "hello");
  });
});

describe("a second press of the Send button as drawn before the first press, with nothing typed since", () => {
  const files = ["/work/notes.txt"];
  for (const mode of ["steer", "queue"] as const) {
    it(`for a draft of attached files alone sends or queues once and stops nothing, the agent working on ${mode}`, async () => {
      const chat = await chatIn(mode);
      await dropFiles(chat, files);
      clickDrawnSend(chat);
      await drawnUntil(chat.view, chat.cx, () => effectsOf(chat) > 0);
      await letAnswersRun();
      clickDrawnSend(chat);
      await settled(chat);
      assert.deepEqual(interrupts(), []);
      assert.equal(effectsOf(chat), 1);
    });
  }
});

describe("a press of the Stop button", () => {
  it("stops the turn once, and a second press of it after the turn ended does nothing", async () => {
    const chat = await chatIn("steer");
    const stop = drawnButton(chat, "Stop");
    stop();
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    listTerminals([chat.terminal], "idle");
    await settled(chat);
    stop();
    await settled(chat);
    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
    assert.deepEqual(sends(), []);
  });

  it("draws the Stop button disabled as Stopping… once the first stop was answered and before the status changed, and stops once", async () => {
    const chat = await chatIn("steer");
    click(chat, "Stop");
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    await settled(chat);
    assert.equal(works(drawn(chat.view, chat.cx), "Stop"), false);
    assert.equal(isDisabled(drawn(chat.view, chat.cx), "Stopping…"), true);
    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
    assert.deepEqual(sends(), []);
  });

  it("stops the turn once for two clicks of the Stop button as drawn before the first, the second after the first stop was answered", async () => {
    const chat = await chatIn("steer");
    const stop = drawnButton(chat, "Stop");
    stop();
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    await settled(chat);
    stop();
    await settled(chat);
    assert.deepEqual(interrupts(), [["interrupt", chat.terminal]]);
  });

  it("stops the turn again once the agent went idle and works again", async () => {
    const chat = await chatIn("steer");
    click(chat, "Stop");
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 0);
    // The look at the agents runs on the chat's own timer and shows nothing when it has forgotten the first stop, so
    // each status is held for the card to change and then for several turns of that timer, before the next press.
    listTerminals([chat.terminal], "idle");
    await drawnUntil(chat.view, chat.cx, () => isDisabled(drawn(chat.view, chat.cx), "Send"));
    await drawnFor(chat.view, chat.cx, 40);
    listTerminals([chat.terminal], "working");
    await drawnUntil(chat.view, chat.cx, () => works(drawn(chat.view, chat.cx), "Stop"));
    await drawnFor(chat.view, chat.cx, 40);
    click(chat, "Stop");
    await drawnUntil(chat.view, chat.cx, () => interrupts().length > 1);
    await settled(chat);
    assert.deepEqual(interrupts(), [
      ["interrupt", chat.terminal],
      ["interrupt", chat.terminal],
    ]);
  });
});

describe("Enter while the card shows Stop", () => {
  it("stops nothing when the draft is empty and the agent works", async () => {
    const chat = await chatIn("steer");
    assert.ok(works(drawn(chat.view, chat.cx), "Stop"));
    enter(chat);
    await settled(chat);
    enterWithModifier(chat);
    await settled(chat);
    assert.deepEqual(interrupts(), []);
    assert.deepEqual(sends(), []);
  });
});

describe("a second press while the first send has not answered", () => {
  for (const producer of PRODUCERS.filter((candidate) => candidate.effect.idle === "send")) {
    it(`sends once for ${producer.name} pressed again after the send was issued, and the send let go before the second command ran`, async () => {
      const chat = await chatIn("idle");
      const release = holdSends();
      afterTest(release);
      type(chat, "hello");
      producer.press(chat);
      await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
      producer.press(chat);
      release();
      await settled(chat);
      assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
    });

    it(`sends once for ${producer.name} pressed again after the send was issued and a draw, and the send let go after`, async () => {
      const chat = await chatIn("idle");
      const release = holdSends();
      afterTest(release);
      type(chat, "hello");
      producer.press(chat);
      await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
      producer.press(chat);
      await oneDraw(chat);
      producer.press(chat);
      release();
      await settled(chat);
      assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
    });
  }
});

describe("a press followed by typing before its command runs", () => {
  it("sends the text of the press, and a press after it sends what was typed since, each once", async () => {
    const chat = await chatIn("idle");
    type(chat, "hello");
    enter(chat);
    type(chat, "hello and more");
    await settled(chat);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
    assert.equal(fieldOf(chat).text, " and more");
    assert.equal(works(drawn(chat.view, chat.cx), "Send"), true);
    enter(chat);
    await drawnUntil(chat.view, chat.cx, () => sends().length > 1);
    await settled(chat);
    assert.deepEqual(sends().slice(1), [["send", chat.terminal, "--", " and more"]]);
  });
});

describe("a store change between a press and its command", () => {
  it("sends the text once when a file was attached in between, and the second press is the one dropped", async () => {
    const chat = await chatIn("idle");
    type(chat, "hello");
    enter(chat);
    await dropFiles(chat, ["/work/notes.txt"]);
    enter(chat);
    await settled(chat);
    assert.equal(sends().length, 1);
    assert.equal(sends()[0]?.[3]?.startsWith("hello"), true);
  });
});

describe("two panes on one terminal", () => {
  it("each send the text once when each presses Enter on its own field", async () => {
    const first = await chatIn("idle");
    const second = await opened(begin(first.terminal));
    type(first, "hello");
    type(second, "hello");
    assert.notEqual(fieldOf(first), fieldOf(second));
    enter(first);
    enter(second);
    await settled(first);
    await settled(second);
    assert.deepEqual(sends(), [["send", first.terminal, "--", "hello"]]);
  });

  it("show the store's draft in a field that held a stale text after it pressed Enter, which sends nothing", async () => {
    const first = await chatIn("idle");
    const second = await opened(begin(first.terminal));
    type(first, "hello");
    assert.equal(fieldOf(second).text, "");
    enter(second);
    await settled(second);
    assert.deepEqual(sends(), []);
    assert.equal(fieldOf(second).text, "hello");
  });

  it("send the text once when both press Enter", async () => {
    const first = await chatIn("idle");
    type(first, "hello");
    const second = await opened(begin(first.terminal));
    enter(first);
    enter(second);
    await settled(first);
    await settled(second);
    assert.deepEqual(sends(), [["send", first.terminal, "--", "hello"]]);
  });

  it("queue the text once when both press Cmd or Ctrl and Enter on Steer", async () => {
    const first = await chatIn("steer");
    type(first, "later");
    const second = await opened(begin(first.terminal));
    enterWithModifier(first);
    enterWithModifier(second);
    await settled(first);
    await settled(second);
    assert.equal(worksCount(drawn(first.view, first.cx), "Send now"), 1);
    assert.deepEqual(sends(), []);
  });
});

/** A card whose first send was held by text in the terminal's prompt, which the prompt no longer holds. */
async function heldCard(chatNow: () => Promise<Chat> = () => chatIn("idle")): Promise<Chat> {
  prompt.reader = readClaudeCodePrompt;
  screen.text = screenOf("draft-one-line.txt");
  const chat = await chatNow();
  type(chat, "hello");
  click(chat, "Send");
  await drawnUntil(chat.view, chat.cx, () => works(drawn(chat.view, chat.cx), "Send anyway"));
  await settled(chat);
  assert.deepEqual(sends(), []);
  screen.text = screenOf("empty.txt");
  return chat;
}

/** Presses the Send anyway button of the card drawn when this was called, again and again, as a click on a card that was drawn before. */
function sendAnywayOfDrawnCard(chat: Chat): () => void {
  const button = findNode(
    drawn(chat.view, chat.cx),
    (node) =>
      node.calls.some((call) => call.name === "accessibility_label" && call.args[0] === "Send anyway") &&
      node.calls.some((call) => call.name === "on_click"),
  );
  return () => handlerOf(button, "on_click")({}, chat.cx);
}

describe("Send anyway once the agent's status changed since the last draw", () => {
  it("sends the text and queues none, on Queue, drawn at rest and working by the press", async () => {
    const chat = await heldCard(async () => {
      const opened = await chatIn("queue");
      listTerminals([opened.terminal], "idle");
      await quiet(opened);
      return opened;
    });
    const press = sendAnywayOfDrawnCard(chat);
    listTerminals([chat.terminal], "working");
    press();
    await settled(chat);
    assert.equal(worksCount(drawn(chat.view, chat.cx), "Send now"), 0);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
  });
});

describe("Send anyway pressed twice", () => {
  it("sends the text once when the second press comes after one draw", async () => {
    const chat = await heldCard();
    const press = sendAnywayOfDrawnCard(chat);
    press();
    await oneDraw(chat);
    press();
    await settled(chat);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
  });

  it("sends the text once when the second press comes after the store's change, before the next draw", async () => {
    const chat = await heldCard();
    const press = sendAnywayOfDrawnCard(chat);
    press();
    await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
    await letAnswersRun();
    press();
    await settled(chat);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
  });

  it("sends the text once when the second press is in the same tick", async () => {
    const chat = await heldCard();
    const press = sendAnywayOfDrawnCard(chat);
    press();
    press();
    await settled(chat);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
  });

  it("sends the text once when the second press comes after the first send settled", async () => {
    const chat = await heldCard();
    const press = sendAnywayOfDrawnCard(chat);
    press();
    await drawnUntil(chat.view, chat.cx, () => sends().length > 0);
    await oneDraw(chat);
    press();
    await settled(chat);
    assert.deepEqual(sends(), [["send", chat.terminal, "--", "hello"]]);
  });
});
