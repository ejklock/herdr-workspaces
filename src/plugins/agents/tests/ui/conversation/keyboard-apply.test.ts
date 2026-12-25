// An ask for the keyboard no press makes, driven through the mounted chat view: when it reaches what holds the keyboard,
// how often, what waits for it and what it costs. Each case runs with the focus event on time and a draw late.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AgentRequest } from "@herdr-ade/agent-port";
import { findNode } from "@herdr-ade/view-program/testing";
import { ON_SCREEN_LOOK_MS } from "#ui/conversation/program.ts";
import type { RecordedField } from "./bench-base.ts";
import { bound } from "./bench-registry.ts";
import {
  drawn,
  drawnFor,
  drawnOnce,
  drawnUntil,
  drawnUntilStill,
  fields,
  hcCalls,
  holderOf,
  keyboard,
  layout,
  layOut,
  letAnswersRun,
  listedPanes,
  listTerminals,
  requests,
  resetBench,
  screen,
  start,
  transcript,
  waitUntil,
} from "./bench-mounted.ts";
import {
  asksOver,
  begin,
  click,
  fieldOf,
  freshTerminal,
  handlerOf,
  idOf,
  openChat,
  quiet,
  says,
  type Chat,
} from "./card-driver.ts";
import { longTranscript } from "./long-transcript.ts";
import { hasCard, keyboardOnView, withSubAgentOpen } from "./sub-agent-driver.ts";
import { transcriptWithSubAgent } from "./sub-agent-transcript.ts";

const { takeKeyboard, endDraw } = await import("./bench-events.ts");
const { focus: paneFocus, sendCommand } = await import("./bench-herdr.ts");

afterEach(resetBench);

/** Something else of the window that takes the keyboard from the chat. */
const elsewhere = {};

/** The entry of the sub-agents' list that opens the sub-agent. */
const ENTRY = "Show reviewer: review the parser";

/** How long the draws a click asks for are counted. */
const COUNTED_MS = 300;

const fieldHasKeyboard = (chat: Chat): boolean => keyboard.holder === holderOf(fieldOf(chat));

/** Waits for one more look of the chat at the focus, which no draw is needed for. */
async function lookedAtTheFocus(): Promise<void> {
  const { reads } = paneFocus;
  await waitUntil(() => paneFocus.reads > reads, 2000);
}

/**
 * Takes the keyboard elsewhere until it stays there and the chat rests. On a loaded machine a chat can rest before it gave
 * what its opening asked for, and would give the keyboard to its field after it was taken.
 */
async function takenElsewhere(chat: Chat): Promise<void> {
  for (let tries = 0; tries < 5; tries += 1) {
    takeKeyboard(elsewhere);
    // oxlint-disable-next-line eslint/no-await-in-loop -- each try must rest before the keyboard is read
    await lookedAtTheFocus();
    // oxlint-disable-next-line eslint/no-await-in-loop -- as above
    await quiet(chat);
    // oxlint-disable-next-line eslint/no-await-in-loop -- as above
    await lookedAtTheFocus();
    if (keyboard.holder === elsewhere) return;
  }
  assert.fail("the chat takes the keyboard back each time it is taken elsewhere");
}

/** How many times any of the chat's fields was given the keyboard. */
const focusCalls = (chat: Chat): number => fields.slice(chat.from).reduce((total, field) => total + field.focuses, 0);

/** The field the chat made as it was mounted, before any placeholder had it made again. */
function firstField(chat: Chat): RecordedField {
  const field = fields[chat.from];
  assert.ok(field !== undefined, "the chat made no field");
  return field;
}

/** The mouse going down somewhere in the chat, as the frame drawn now hears it. */
function pressChat(chat: Chat): void {
  const root = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-root");
  handlerOf(root, "on_mouse_down")({}, chat.cx);
}

/** Presses a key of the list as the sub-agent's view in place of the pane hears it, in the frame given. */
function pressOnView(chat: Chat, frame: ReturnType<typeof drawn>, key: "down" | "escape"): void {
  const view = findNode(frame, (node) => idOf(node) === "chat-sub-agent-pane");
  const call = view?.calls.find((made) => made.name === "on_action" && made.args[0] === `chat-sub-agent-list.${key}`);
  const handler = call?.args.at(-1) as ((payload: unknown, cx: unknown) => void) | undefined;
  assert.ok(handler !== undefined, `the sub-agent's view listens to no ${key}`);
  handler({}, chat.cx);
}

/** Draws once at a time until the frame drawn has the element; the frame that first has it is the last one drawn. */
async function drawnUpTo(chat: Chat, id: string): Promise<void> {
  for (let draw = 0; draw < 200; draw += 1) {
    if (findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === id) !== undefined) return;
    // oxlint-disable-next-line eslint/no-await-in-loop -- each draw must settle before the next
    await letAnswersRun();
    endDraw();
    // oxlint-disable-next-line eslint/no-await-in-loop -- the stand-ins' answers that need a timer come between draws
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`no frame drew "${id}"`);
}

/** Counts the times the request card's handle, the third the chat makes, is given the keyboard from now on. */
function countCardFocuses(chat: Chat): { calls: number } {
  const handle = chat.cx.focusHandles[2] as unknown as { focus: () => void };
  const counted = { calls: 0 };
  const { focus } = handle;
  handle.focus = () => {
    counted.calls += 1;
    focus();
  };
  return counted;
}

const request: AgentRequest = {
  kind: "question",
  tabs: [{ label: "Parser", answered: false }],
  tab: 0,
  text: "Which parser?",
  multiple: false,
  options: [{ label: "Alpha", description: undefined, ticked: undefined, chosen: false }],
  ownAnswer: false,
  ownOpen: false,
  cursor: undefined,
  same: "parser",
};

/** The chat's agent blocks on a request, and the chat is drawn until the screen was read for it twice. */
async function blocked(chat: Chat): Promise<void> {
  requests.adapter = { read: (text) => (text === "" ? undefined : (JSON.parse(text) as AgentRequest)), keys: () => [] };
  screen.text = JSON.stringify(request);
  listTerminals([chat.terminal], "blocked");
  const reads = (): number => hcCalls.filter((call) => call[0] === "read").length;
  await drawnUntil(chat.view, chat.cx, () => reads() >= 2, 600);
}

/** The field's placeholder while the agent works. */
const STEERING = "Message Claude Code — Enter to steer, Ctrl+Enter to queue";

/** A question of two options that also takes the person's own words, so the digit after them asks for that field. */
const ownQuestion = (text: string): AgentRequest => ({
  ...request,
  text,
  options: ["Alpha", "Beta"].map((label) => ({ label, description: undefined, ticked: undefined, chosen: false })),
  ownAnswer: true,
  same: text,
});

/** The field for the person's own words that the chat made last. */
function ownFieldOf(chat: Chat): RecordedField {
  const field = fields
    .slice(chat.from)
    .filter((candidate) => candidate.placeholder.startsWith("Type your own"))
    .at(-1);
  assert.ok(field !== undefined, "the chat made no field for own words");
  return field;
}

const cardHasKeyboard = (chat: Chat): boolean => {
  const keys = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-request-keys");
  return keys?.calls.some((call) => call.name === "track_focus" && call.args[0] === keyboard.holder) === true;
};

/** Presses the digit that asks for the person's own words, as the card of the frame given hears it. */
function pressOwnDigit(chat: Chat, frame: ReturnType<typeof drawn>): void {
  const keys = findNode(frame, (node) => idOf(node) === "chat-request-keys");
  const call = keys?.calls.find((made) => made.name === "on_action" && made.args[0] === "chat-request-card.3");
  const handler = call?.args.at(-1) as ((payload: unknown, cx: unknown) => void) | undefined;
  assert.ok(handler !== undefined, "the card listens to no third digit");
  handler({}, chat.cx);
}

/** The agent asks the question, and the program takes it from a read of the screen with no draw in between. */
async function takenWithoutADraw(chat: Chat, text: string): Promise<void> {
  let read: string | undefined;
  requests.adapter = {
    read: (shown) => {
      const found = shown === "" ? undefined : (JSON.parse(shown) as AgentRequest);
      read = found?.kind === "question" ? found.text : undefined;
      return found;
    },
    keys: () => [],
  };
  screen.text = JSON.stringify(ownQuestion(text));
  listTerminals([chat.terminal], "blocked");
  // The screen is read by a timer of the chat's.
  const until = performance.now() + 2000;
  while (read !== text && performance.now() < until) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(read, text, "the chat read no such question");
  await letAnswersRun();
}

/**
 * The card holds the keyboard on question "one" when the agent asks "two", which the program has taken and no frame
 * shows yet.
 *
 * @param {Chat} chat - A chat at rest.
 * @returns {Promise<ReturnType<typeof drawn>>} The last frame drawn, which still shows "one".
 */
async function asksAgain(chat: Chat): Promise<ReturnType<typeof drawn>> {
  await takenWithoutADraw(chat, "one");
  await drawnUntil(chat.view, chat.cx, () => cardHasKeyboard(chat), 600);
  await quiet(chat);
  const frame = drawn(chat.view, chat.cx);
  await takenWithoutADraw(chat, "two");
  return frame;
}

/**
 * Presses the own-words digit and draws to rest: the card is not given the keyboard after the press, and the field for
 * the words has it.
 */
async function endsOnOwnWords(chat: Chat, frame: ReturnType<typeof drawn>): Promise<void> {
  const card = countCardFocuses(chat);
  pressOwnDigit(chat, frame);
  await quiet(chat);
  assert.equal(card.calls, 0, "the card was given the keyboard after the press");
  assert.equal(keyboard.holder, holderOf(ownFieldOf(chat)));
}

/** A chat whose sub-agent was viewed in place of the pane when the terminal's agent started a new conversation. */
async function newConversationAfterSubAgent(): Promise<Chat> {
  const chat = await withSubAgentOpen("pane");
  await drawnUntil(chat.view, chat.cx, () => keyboardOnView(chat));
  bound.sessionId = "bench-2";
  transcript.lines = longTranscript(2);
  listTerminals([chat.terminal], "idle", 9);
  await drawnUntil(chat.view, chat.cx, () => hasCard(chat));
  await quiet(chat);
  return chat;
}

/** How the focus comes to the chat's pane: with the command the person sends the chat, or with none. */
const ARRIVALS = ["a focus command", "a plain arrival"] as const;

/** The most draws a click may ask for, by whether the field held the keyboard at the click. */
const CLICK_ASKS = {
  "on time": { elsewhere: 4, held: 3 },
  "a draw late": { elsewhere: 4, held: 3 },
} as const;

for (const events of ["on time", "a draw late"] as const) {
  /** Sends the focus events a draw late from now on, in the run that does; a case calls it once its chat stands ready. */
  const delayEvents = (): void => {
    keyboard.focusIsLate = events === "a draw late";
  };
  const open = async (): Promise<Chat> => {
    const chat = await openChat();
    await quiet(chat);
    delayEvents();
    return chat;
  };

  describe(`an ask for the keyboard, with the focus event ${events}`, () => {
    it("waits while no conversation is drawn, and is applied once at the first frame that draws it", async () => {
      delayEvents();
      const terminal = freshTerminal();
      listTerminals([]);
      transcript.lines = longTranscript(2);
      const chat = begin(terminal);
      layOut(chat.view, chat.cx);
      takeKeyboard(elsewhere);
      pressChat(chat);
      await drawnUntilStill(chat.view, chat.cx);
      assert.equal(focusCalls(chat), 0);
      assert.equal(keyboard.holder, elsewhere);

      listTerminals([terminal]);
      await drawnUpTo(chat, "chat-card");
      await waitUntil(() => firstField(chat).focuses > 0);
      await drawnUntilStill(chat.view, chat.cx);
      assert.equal(firstField(chat).focuses, 1);
      assert.ok(fieldHasKeyboard(chat));
    });

    it("waits while the chat is not laid out, and is applied once it is", async () => {
      delayEvents();
      const terminal = freshTerminal();
      listTerminals([terminal]);
      transcript.lines = longTranscript(2);
      const chat = begin(terminal);
      takeKeyboard(elsewhere);
      await drawnUntilStill(chat.view, chat.cx);
      assert.equal(focusCalls(chat), 0);

      layOut(chat.view, chat.cx);
      await drawnUntil(chat.view, chat.cx, () => focusCalls(chat) > 0);
      await drawnUntilStill(chat.view, chat.cx);
      assert.equal(firstField(chat).focuses, 1);
      assert.ok(fieldHasKeyboard(chat));
    });

    it("waits while the request card is not drawn, and goes to the card once it is", async () => {
      const chat = await withSubAgentOpen("pane");
      await drawnUntil(chat.view, chat.cx, () => keyboardOnView(chat));
      await quiet(chat);
      delayEvents();
      const card = countCardFocuses(chat);
      await blocked(chat);
      await drawnFor(chat.view, chat.cx, 5);
      assert.equal(card.calls, 0);
      assert.ok(keyboardOnView(chat), "the keyboard left the view for a card that is not drawn");

      click(chat, "Back to main");
      // The choice gives the keyboard at the press; the ask that waited gives it once more, to the card now drawn.
      await drawnUntil(chat.view, chat.cx, () => card.calls === 2);
      await drawnFor(chat.view, chat.cx, 5);
      assert.equal(card.calls, 2);
      assert.equal(hasCard(chat), false);
      assert.equal(keyboard.holder, chat.cx.focusHandles[2] as unknown);
    });

    it("leaves the keyboard on the field when a press right after the frame asked leaves the sub-agent's view", async () => {
      const chat = await withSubAgentOpen("pane");
      await drawnUntil(chat.view, chat.cx, () => keyboardOnView(chat));
      click(chat, "Back to main");
      await drawnUntil(chat.view, chat.cx, () => hasCard(chat) && fieldHasKeyboard(chat));
      await quiet(chat);
      delayEvents();

      // One click on the list: it asks for the keyboard and opens the sub-agent, whose placeholder then waits on the ask.
      const before = drawn(chat.view, chat.cx);
      const entry = findNode(
        before,
        (node) =>
          node.calls.some((call) => call.name === "accessibility_label" && call.args[0] === ENTRY) &&
          node.calls.some((call) => call.name === "on_click"),
      );
      handlerOf(
        findNode(before, (node) => idOf(node) === "chat-root"),
        "on_mouse_down",
      )({}, chat.cx);
      handlerOf(entry, "on_click")({}, chat.cx);
      const frame = drawn(chat.view, chat.cx);
      // Both keys come before any task of that frame runs. The second changes what is drawn, so what the first asked waits
      // for the next frame, and the ask of this frame must not be over before it.
      pressOnView(chat, frame, "escape");
      pressOnView(chat, frame, "down");
      // The frame's tasks run before the next one is drawn, as between two frames of the window.
      await new Promise((resolve) => setTimeout(resolve, 5));
      await quiet(chat);

      assert.equal(hasCard(chat), true, "Esc did not give the agent's chat back");
      assert.ok(fieldHasKeyboard(chat), "the keyboard is not on the field the chat draws");
    });

    it("gives the keyboard once, however many frames follow", async () => {
      const chat = await open();
      takeKeyboard(elsewhere);
      await quiet(chat);
      const before = focusCalls(chat);
      pressChat(chat);
      await drawnOnce(chat.view, chat.cx, () => focusCalls(chat) > before);
      await drawnOnce(chat.view, chat.cx);
      await quiet(chat);
      assert.equal(focusCalls(chat), before + 1);
      assert.ok(fieldHasKeyboard(chat));
    });

    it("lets a waiting placeholder remake follow once, in a step after the one that gave the keyboard", async () => {
      const chat = await open();
      const held = fieldOf(chat);
      const made = fields.length;
      const before = held.focuses;
      assert.ok(fieldHasKeyboard(chat));

      // The frame pressed is one drawn before the status changed, so no draw sees the new status before the ask.
      const root = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-root");
      listTerminals([chat.terminal], "working");
      handlerOf(root, "on_mouse_down")({}, chat.cx);
      await drawnOnce(chat.view, chat.cx, () => held.focuses > before);
      assert.equal(fields.length, made, "the field was made again in the step that gave the keyboard");

      await drawnUntil(chat.view, chat.cx, () => fields.length > made);
      await quiet(chat);
      assert.equal(fields.length, made + 1);
      assert.notEqual(fieldOf(chat), held);
      assert.ok(fieldHasKeyboard(chat), "the field made again lost the keyboard");
    });

    for (const from of ["elsewhere", "held"] as const) {
      const where = from === "held" ? "on the field" : "elsewhere";
      it(`asks for no more draws than the pinned count at a click with the keyboard ${where}`, async () => {
        const chat = await open();
        if (from === "elsewhere") takeKeyboard(elsewhere);
        await quiet(chat);
        // A look that comes between the click and its give adds a draw, so the click comes right after one.
        await lookedAtTheFocus();
        const root = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-root");
        const asks = await asksOver(chat, COUNTED_MS, () => handlerOf(root, "on_mouse_down")({}, chat.cx));
        assert.ok(fieldHasKeyboard(chat));
        assert.ok(asks <= CLICK_ASKS[events][from], `asked for ${asks} draws, more than ${CLICK_ASKS[events][from]}`);
      });
    }

    const frameOfTwo = async (chat: Chat): Promise<ReturnType<typeof drawn>> => {
      await asksAgain(chat);
      const frame = drawn(chat.view, chat.cx);
      assert.ok(says(frame, "two"), "the frame does not show the second question");
      return frame;
    };

    it("stays on the own-words field when its digit comes before the next question is drawn", async () => {
      const chat = await open();
      const frameOfOne = await asksAgain(chat);
      await endsOnOwnWords(chat, frameOfOne);
    });

    it("stays on the own-words field when its digit comes before the next question's frame runs its tasks", async () => {
      const chat = await open();
      await endsOnOwnWords(chat, await frameOfTwo(chat));
    });

    it("stays on the own-words field when its digit comes with the card's turn already on its way", async () => {
      const chat = await open();
      const frame = await frameOfTwo(chat);
      // The frame's first task runs, and not the one that gives the keyboard, which it sets going.
      await new Promise((resolve) => setTimeout(resolve, 0));
      await endsOnOwnWords(chat, frame);
    });

    it("stays on the own-words field when its digit comes right after a click on the card was drawn", async () => {
      const chat = await open();
      const frameOfOne = await asksAgain(chat);
      handlerOf(
        findNode(frameOfOne, (node) => idOf(node) === "chat-root"),
        "on_mouse_down",
      )({}, chat.cx);
      await endsOnOwnWords(chat, drawn(chat.view, chat.cx));
    });

    it("goes to the own-words field when its digit comes well after the next question was drawn", async () => {
      const chat = await open();
      const frame = await frameOfTwo(chat);
      await new Promise((resolve) => setTimeout(resolve, 20));
      pressOwnDigit(chat, frame);
      await quiet(chat);
      assert.equal(keyboard.holder, holderOf(ownFieldOf(chat)));
    });

    it("gives the card the keyboard when a sub-agent is left before the card's arrival is drawn", async () => {
      const chat = await withSubAgentOpen("pane");
      await drawnUntil(chat.view, chat.cx, () => keyboardOnView(chat));
      await quiet(chat);
      delayEvents();
      const frame = drawn(chat.view, chat.cx);
      await takenWithoutADraw(chat, "one");

      const back = findNode(frame, (node) =>
        node.calls.some((call) => call.name === "accessibility_label" && call.args[0] === "Back to main"),
      );
      handlerOf(back, "on_click")({}, chat.cx);
      await quiet(chat);
      assert.ok(cardHasKeyboard(chat), "the card is drawn and does not have the keyboard");
    });

    it("takes the keyboard from another pane at a click on a pane that draws no field", async () => {
      delayEvents();
      const terminal = freshTerminal();
      listTerminals([terminal], "working");
      transcript.lines = transcriptWithSubAgent(2, 1);
      const from = fields.length;
      const chat = { ...start({ terminal, subAgent: "toolu_agent_1" }), terminal, from };
      layOut(chat.view, chat.cx);
      await drawnUntil(chat.view, chat.cx, () => says(drawn(chat.view, chat.cx), "reviewer"));
      await quiet(chat);
      takeKeyboard(elsewhere);
      await quiet(chat);

      pressChat(chat);
      await quiet(chat);
      // The pane draws no field, and the chat's own is what it keeps to take the keyboard with.
      assert.equal(keyboard.holder, holderOf(fieldOf(chat)), "the keyboard is not on the chat's live field");
    });

    it("makes the field again for the agent's status after a click whose holder is not drawn", async (context) => {
      context.after(() => void (bound.sessionId = "bench"));
      const chat = await newConversationAfterSubAgent();
      delayEvents();
      pressChat(chat);
      listTerminals([chat.terminal], "working", 9);
      await quiet(chat);
      assert.equal(fieldOf(chat).placeholder, STEERING);
    });

    it("makes the field again for the agent's status while the keyboard waits for what is not drawn", async (context) => {
      context.after(() => void (bound.sessionId = "bench"));
      const chat = await newConversationAfterSubAgent();
      delayEvents();
      requests.adapter = {
        read: (text) => (text === "" ? undefined : (JSON.parse(text) as AgentRequest)),
        keys: () => [],
      };
      screen.text = JSON.stringify(ownQuestion("one"));
      listTerminals([chat.terminal], "blocked", 9);
      await drawnUntil(chat.view, chat.cx, () => cardHasKeyboard(chat), 600);
      screen.text = "";
      listTerminals([chat.terminal], "idle", 9);
      await drawnUntil(chat.view, chat.cx, () => hasCard(chat), 600);
      await quiet(chat);

      listTerminals([chat.terminal], "working", 9);
      await quiet(chat);
      assert.equal(fieldOf(chat).placeholder, STEERING);
    });

    it("goes by the frame drawn after a click that came between a Settings change and its redraw", async () => {
      const chat = await withSubAgentOpen("chat");
      await quiet(chat);
      assert.ok(fieldHasKeyboard(chat));
      delayEvents();
      const root = findNode(drawn(chat.view, chat.cx), (node) => idOf(node) === "chat-root");

      layout.options = { subagents_view: "pane" };
      handlerOf(root, "on_mouse_down")({}, chat.cx);
      await drawnUntil(chat.view, chat.cx, () => keyboardOnView(chat));
      await quiet(chat);
      assert.ok(keyboardOnView(chat));
    });
  });

  describe(`an ask for the keyboard of a chat that holds its pane, with the focus event ${events}`, () => {
    /** A chat that holds pane p1, with the focus on that pane and the keyboard elsewhere. */
    const openOnItsPane = async (): Promise<Chat> => {
      listedPanes.push({ pane: "p1", terminal: null, tab: "tab", mod: "chat-view", branch: null });
      paneFocus.pane = "p1";
      const chat = await openChat();
      await quiet(chat);
      await takenElsewhere(chat);
      delayEvents();
      return chat;
    };

    /** Longer than two looks at the focus, with nothing drawn meanwhile. */
    const undrawn = (): Promise<unknown> => new Promise((resolve) => setTimeout(resolve, 3 * ON_SCREEN_LOOK_MS));

    /** The person stands on another pane, sends the chat the focus command, and the focus reaches its pane. */
    async function commandedFromElsewhere(): Promise<void> {
      paneFocus.pane = "p2";
      await undrawn();
      sendCommand("focus");
      paneFocus.pane = "p1";
    }

    /**
     * Draws one frame for the ask that waits and holds the task that runs the give it sent, until the function given back
     * is called. The tasks the chat sets to run right after are held and run by hand; one set before is let run first,
     * since the chat sets no other while it waits.
     */
    async function heldAfterItsFrame(chat: Chat): Promise<() => void> {
      const { timer } = chat.cx;
      const { after } = timer;
      const held: (() => void)[] = [];
      timer.after = (ms, handler) => {
        if (ms > 0) return after(ms, handler);
        held.push(() => handler(chat.cx));
        return { cancel: () => undefined, is_done: () => false };
      };
      const runHeld = (): void => {
        for (const task of held.splice(0)) task();
      };
      await new Promise((resolve) => setTimeout(resolve, 5));
      while (held.length > 0) runHeld();
      chat.view.render(chat.cx);
      endDraw();
      runHeld();
      assert.ok(held.length > 0, "the frame asked for no give");
      return () => {
        timer.after = after;
        runHeld();
      };
    }

    it("is given to the field when the focus is still on the pane at the first draw, however late", async () => {
      const chat = await openOnItsPane();
      await commandedFromElsewhere();
      await undrawn();
      await quiet(chat);
      assert.ok(fieldHasKeyboard(chat), "the field did not take the keyboard");
    });

    it("gives nothing when the focus moved to another pane before the first draw", async () => {
      const chat = await openOnItsPane();
      await commandedFromElsewhere();
      await undrawn();
      paneFocus.pane = "p2";
      await undrawn();
      await quiet(chat);
      assert.equal(keyboard.holder, elsewhere, "the chat the person left took the keyboard");
    });

    it("gives nothing when the focus goes after a frame sent its give and before the command runs", async () => {
      const chat = await openOnItsPane();
      await commandedFromElsewhere();
      await letAnswersRun();
      const runGive = await heldAfterItsFrame(chat);

      paneFocus.pane = "p2";
      await lookedAtTheFocus();
      runGive();
      await letAnswersRun();
      await quiet(chat);
      assert.equal(keyboard.holder, elsewhere, "the chat the person left took the keyboard");
    });

    it("keeps a click's while the host still names another pane as focused", async () => {
      const chat = await openOnItsPane();
      paneFocus.pane = "p2";
      await undrawn();
      pressChat(chat);
      await undrawn();
      await quiet(chat);
      assert.ok(fieldHasKeyboard(chat), "the click did not give the field the keyboard");
    });

    /**
     * The person stands on another pane and the focus comes back to the chat's, which leaves an ask that waits for a
     * frame. Nothing is drawn until the chat has asked for a draw often enough, unanswered, to have run what the arrival
     * asked of the host, so that the next frame sets no task but its own.
     */
    async function backFromElsewhere(chat: Chat, by: (typeof ARRIVALS)[number]): Promise<void> {
      paneFocus.pane = "p2";
      await lookedAtTheFocus();
      const { notifies } = chat.cx;
      if (by === "a focus command") sendCommand("focus");
      paneFocus.pane = "p1";
      await lookedAtTheFocus();
      await waitUntil(() => chat.cx.notifies >= notifies + 4, 2000);
    }

    const toAnotherPane = (): void => {
      paneFocus.pane = "p2";
    };

    /** The person clicks a terminal block of the layout, or a terminal in a window: a terminal has the focus, and no pane. */
    const toTerminalInNoPane = (): void => {
      paneFocus.pane = undefined;
      paneFocus.terminal = "t9";
    };

    const backToItsPane = (): void => {
      paneFocus.terminal = undefined;
      paneFocus.pane = "p1";
    };

    /**
     * Draws one frame for the ask that waits, then moves the focus after that frame sent its give and before the command
     * runs. Nothing is drawn after that frame.
     */
    async function focusMovedAfterTheFrame(chat: Chat, move: () => void): Promise<void> {
      const runGive = await heldAfterItsFrame(chat);

      move();
      await lookedAtTheFocus();
      runGive();
      await letAnswersRun();
    }

    /**
     * Moves the focus away, to another pane unless told otherwise, after a frame sent its give, and draws nothing until the
     * chat has asked for a draw often enough, unanswered, to have run the commands that waited for one.
     */
    async function leftWithNoDraw(chat: Chat, move: () => void = toAnotherPane): Promise<void> {
      const { notifies } = chat.cx;
      await focusMovedAfterTheFrame(chat, move);
      await waitUntil(() => chat.cx.notifies >= notifies + 4, 2000);
      await letAnswersRun();
    }

    for (const by of ARRIVALS) {
      it(`gives nothing when the focus goes after the frame of ${by} and no draw follows`, async () => {
        const chat = await openOnItsPane();
        await backFromElsewhere(chat, by);
        await leftWithNoDraw(chat);
        assert.equal(keyboard.holder, elsewhere, "the chat the person left took the keyboard");
      });

      it(`is given to the field when the focus stays on the pane after the frame of ${by}, with no further draw`, async () => {
        const chat = await openOnItsPane();
        await backFromElsewhere(chat, by);
        await focusMovedAfterTheFrame(chat, backToItsPane);
        await waitUntil(() => fieldHasKeyboard(chat), 2000);
        assert.ok(fieldHasKeyboard(chat), "the field did not take the keyboard");
      });
    }

    it("gives the field the keyboard once the focus is back on the pane after a give that was refused", async () => {
      const chat = await openOnItsPane();
      await backFromElsewhere(chat, "a plain arrival");
      await leftWithNoDraw(chat);
      assert.equal(keyboard.holder, elsewhere, "the chat the person left took the keyboard");

      paneFocus.pane = "p1";
      await lookedAtTheFocus();
      await quiet(chat);
      assert.ok(fieldHasKeyboard(chat), "the field did not take the keyboard");
    });

    /** The focus comes back to the chat's pane, and the chat is drawn until it rests. */
    async function backAndDrawn(chat: Chat): Promise<void> {
      backToItsPane();
      await lookedAtTheFocus();
      await quiet(chat);
    }

    it("leaves the keyboard on a terminal in no pane focused before the first draw, until the focus is back", async () => {
      const chat = await openOnItsPane();
      await commandedFromElsewhere();
      await undrawn();
      toTerminalInNoPane();
      await undrawn();
      await quiet(chat);
      assert.equal(keyboard.holder, elsewhere, "the chat took the keyboard from the terminal");

      await backAndDrawn(chat);
      assert.ok(fieldHasKeyboard(chat), "the field did not take the keyboard");
    });

    for (const by of ARRIVALS) {
      it(`leaves the keyboard on a terminal in no pane focused after the frame of ${by}, with no draw following`, async () => {
        const chat = await openOnItsPane();
        await backFromElsewhere(chat, by);
        await leftWithNoDraw(chat, toTerminalInNoPane);
        assert.equal(keyboard.holder, elsewhere, "the chat took the keyboard from the terminal");

        await backAndDrawn(chat);
        assert.ok(fieldHasKeyboard(chat), "the field did not take the keyboard");
      });
    }
  });
}
