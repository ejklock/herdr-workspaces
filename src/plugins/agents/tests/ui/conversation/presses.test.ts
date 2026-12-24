// What each press of the chat's input area sends the program, and what it reads as it is made: the presses are taken once,
// the chat then moves on, and the message carries what holds at the press. The field, the session, the card and the
// answers between two draws are fakes that a test moves; the kit is not loaded.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { AgentRequest, Turn } from "@herdr-ade/agent-port";
import type { PendingMessage } from "#chat-view/pending.ts";
import type { SessionState } from "#chat-view/session.ts";
import type { Status } from "#chat-view/state.ts";
import { initialMenu } from "#ui/composer/menu.ts";
import { initialComposer, type MenuSeen } from "#ui/composer/model.ts";
import type { Button, Card } from "#ui/composer/store.ts";
import { DrawnFrame } from "#ui/conversation/drawn-frame.ts";
import { initialModel, type Model, type Msg } from "#ui/conversation/model.ts";
import { chatPresses, subAgentShownIn, type Presses } from "#ui/conversation/view/presses.ts";

const SEEN: MenuSeen = { terminal: "t1", draft: "/he", caret: 3, now: 9 };

/** A turn in which the person wrote a text and the agent started a sub-agent that still runs. */
const TURN = {
  id: "a",
  items: [
    { kind: "person", id: "p", body: [{ kind: "text", text: "first" }], images: [] },
    { kind: "tool-call", id: "c", callId: "sub", name: "Task", input: {}, view: { kind: "agent", state: "running" } },
  ],
  startedAt: null,
  endedAt: null,
  finished: false,
} as unknown as Turn;

const conversation = (turns: readonly Turn[]): SessionState => ({ kind: "conversation", turns }) as SessionState;

/** A question whose second digit asks for the person's own words. */
const QUESTION: AgentRequest = {
  kind: "question",
  tabs: [{ label: "Parser", answered: false }],
  tab: 0,
  text: "Which parser?",
  multiple: false,
  options: [{ label: "Alpha", description: undefined, ticked: undefined, chosen: false }],
  ownAnswer: true,
  ownOpen: false,
  cursor: undefined,
  same: "parser",
};

const asking = (sending = false): Partial<Model> => ({
  request: {
    ...initialModel.request,
    sending,
    shown: { terminal: "t1", request: QUESTION, choice: { same: "parser", highlighted: 0, ticked: [] } },
  },
});

/** The presses of a chat of `t1` whose agent rests, what the test moves, and all that happened, in order. */
function made() {
  const frame = new DrawnFrame();
  const now = {
    terminal: "t1" as string | undefined,
    status: "idle" as Status | undefined,
    button: "send" as Button,
    text: "hello",
    field: "field",
    own: { text: "", caret: 0 },
    state: conversation([TURN]),
    stopWaits: false,
    at: 100,
  };
  const happened: unknown[] = [];
  const target = () => ({ terminal: now.terminal, status: now.status });
  const presses = chatPresses({
    frame,
    between: {
      terminal: () => now.terminal,
      target,
      button: () => now.button,
      turns: () => (now.state.kind === "conversation" ? now.state.turns : undefined),
      pending: () => [{ text: "sent" } as PendingMessage],
      menuSeen: () => SEEN,
    },
    keyboard: {
      field: {
        state: () => {
          const { field } = now;
          return {
            value: () => now.text,
            selected_range: () => ({ start: 1, end: 2 }),
            focus: () => void happened.push(`focus ${field}`),
          };
        },
      },
      ownField: {
        value: () => now.own.text,
        selected_range: () => ({ start: now.own.caret, end: now.own.caret }),
        set_selected_range: ({ start }) => void happened.push(["caret", start]),
        focus: () => void happened.push("focus own"),
      },
    },
    asks: { pressed: () => void happened.push("asks over") },
    session: { state: () => now.state },
    composer: {
      card: (terminal, status) => {
        happened.push(["card", terminal, status]);
        return { stopWaits: now.stopWaits } as Card;
      },
    },
    clock: { now: () => now.at },
  });
  const draw = (over: Partial<Model> = {}): void =>
    frame.begin({ ...initialModel, terminal: "t1", ...over }, (msg: Msg) => void happened.push(msg), false);
  draw();
  return { frame, now, happened, presses, draw };
}

const card = (msg: Record<string, unknown>) => ({ type: "composer", msg });
const request = (msg: Record<string, unknown>) => ({ type: "request", msg });

describe("a press of the input card", () => {
  const TARGET = { terminal: "t2", status: "working" };
  const CASES: readonly { name: string; press: (presses: Presses) => void; sends: Record<string, unknown> }[] = [
    {
      name: "the button",
      press: (presses) => presses.card("send"),
      sends: { type: "press", text: "typed since", button: "send", ...TARGET },
    },
    {
      name: "Send anyway",
      press: (presses) => presses.sendAnyway("send"),
      sends: { type: "sendAnyway", text: "typed since", button: "send", ...TARGET },
    },
    {
      name: "Cmd or Ctrl and Enter",
      press: (presses) => presses.sendOther(),
      sends: { type: "submitOther", text: "typed since", button: "queue", ...TARGET },
    },
    {
      name: "a queued message's Remove",
      press: (presses) => presses.removeQueued(4),
      sends: { type: "removeQueued", terminal: "t2", id: 4 },
    },
    {
      name: "a queued message's Send now",
      press: (presses) => presses.sendQueuedNow(4),
      sends: { type: "sendQueuedNow", id: 4, ...TARGET },
    },
    { name: "Attach", press: (presses) => presses.chooseFiles(), sends: { type: "choose", terminal: "t2" } },
    {
      name: "files dropped on it",
      press: (presses) => presses.dropFiles(["/a"]),
      sends: { type: "drop", terminal: "t2", paths: ["/a"] },
    },
    {
      name: "a chip's x",
      press: (presses) => presses.removeFile("/a"),
      sends: { type: "detach", terminal: "t2", path: "/a" },
    },
    { name: "a row of the menu", press: (presses) => presses.menuRow(2), sends: { type: "menuRow", index: 2 } },
  ];
  for (const { name, press, sends } of CASES)
    it(`on ${name} carries the terminal, the status, the button and the text of the press, not of the draw`, () => {
      const { presses, now, happened } = made();
      Object.assign(now, { ...TARGET, button: "queue", text: "typed since" });
      press(presses);
      assert.deepEqual(happened, [card(sends)]);
    });

  it("on a queued message's Edit gives the field in use the keyboard after the message", () => {
    const { presses, now, happened } = made();
    now.field = "field made again";
    presses.editQueued(4);
    assert.deepEqual(happened, [card({ type: "editQueued", terminal: "t1", id: 4 }), "focus field made again"]);
  });

  it("on Edit leaves the keyboard where it is while the card acts for no terminal", () => {
    const { presses, now, happened } = made();
    now.terminal = undefined;
    presses.editQueued(4);
    assert.deepEqual(happened, [card({ type: "editQueued", terminal: undefined, id: 4 })]);
  });
});

describe("a key of the completion menu", () => {
  it("carries the text and what the menu follows", () => {
    const { presses, happened } = made();
    presses.menuKey("enter");
    assert.deepEqual(happened, [card({ type: "menuKey", terminal: "t1", key: "enter", text: "hello", seen: SEEN })]);
  });

  it("that is Esc is first told as the press's whole action, at the time the menu was looked at", () => {
    const { presses, happened } = made();
    presses.menuKey("escape");
    assert.deepEqual(happened, [
      card({ type: "escapeTaken", at: 9 }),
      card({ type: "menuKey", terminal: "t1", key: "escape", text: "hello", seen: SEEN }),
    ]);
  });
});

describe("an arrow or a key of the list", () => {
  const READING = { terminal: "t1", text: "hello", selection: { start: 1, end: 2 }, sent: ["sent", "first"] };

  it("carries the field's text and selection and the messages sent, the pending ones as the newest", () => {
    const { presses, happened } = made();
    presses.historyKey("up");
    assert.deepEqual(happened, [card({ type: "historyKey", key: "up", ...READING })]);
  });

  it("carries the list's entries too when the list takes it", () => {
    const { presses, happened } = made();
    presses.fieldListKey("down");
    assert.deepEqual(happened, [
      card({ type: "listKey", key: "down", entries: ["main", "sub"], menu: SEEN, ...READING }),
    ]);
  });

  it("carries the entries alone from a sub-agent's view in place of the pane", () => {
    const { presses, happened } = made();
    presses.paneListKey("enter");
    assert.deepEqual(happened, [card({ type: "paneListKey", key: "enter", entries: ["main", "sub"] })]);
  });

  it("carries no message sent and only the main agent's entry once the conversation is gone", () => {
    const { presses, now, happened } = made();
    now.state = { kind: "finding" };
    presses.fieldListKey("up");
    assert.deepEqual(happened, [
      card({ type: "listKey", key: "up", entries: ["main"], menu: SEEN, ...READING, sent: [] }),
    ]);
  });
});

describe("Esc", () => {
  const ESCAPE = {
    type: "escape",
    at: 100,
    terminal: "t1",
    status: "idle",
    menuOpen: false,
    fieldDrawn: false,
    entries: ["main", "sub"],
    subAgentShown: false,
    pinned: false,
    stopping: false,
  };
  const MENU_OPEN: Partial<Model> = {
    composer: {
      ...initialComposer,
      menu: {
        ...initialMenu,
        terminal: "t1",
        shownKind: "command",
        lists: new Map([["t1", { commands: {}, files: {} }]]),
      },
    } as Model["composer"],
  };

  for (const [name, press] of [
    ["the chat's own key", (presses: Presses) => presses.escape()],
    ["the list's key in the field", (presses: Presses) => presses.fieldListKey("escape")],
    ["the list's key in place of the pane", (presses: Presses) => presses.paneListKey("escape")],
  ] as const)
    it(`as ${name} carries the status, the stop that waits and the time of the press`, () => {
      const { presses, now, happened } = made();
      Object.assign(now, { status: "working", stopWaits: true, at: 250 });
      press(presses);
      assert.deepEqual(happened, [
        ["card", "t1", "working"],
        card({ ...ESCAPE, at: 250, status: "working", stopping: true }),
      ]);
    });

  it("goes by the menu as the last draw showed it", () => {
    const { presses, draw, happened } = made();
    draw(MENU_OPEN);
    presses.escape();
    assert.deepEqual(happened.at(-1), card({ ...ESCAPE, menuOpen: true }));
  });

  it("goes by the sub-agent chosen since the last draw", () => {
    const { presses, frame, happened } = made();
    frame.subAgent = { ...frame.subAgent, shown: "sub" };
    presses.escape();
    assert.deepEqual(happened.at(-1), card({ ...ESCAPE, subAgentShown: true }));
  });

  it("asks for no card while the chat acts for no terminal", () => {
    const { presses, now, happened } = made();
    Object.assign(now, { terminal: undefined, status: undefined, stopWaits: true });
    presses.escape();
    assert.deepEqual(happened, [card({ ...ESCAPE, terminal: undefined, status: undefined })]);
  });
});

describe("whether a sub-agent's view is shown", () => {
  for (const { shown, pinned, answer } of [
    { shown: undefined, pinned: undefined, answer: { subAgentShown: false, pinned: false } },
    { shown: "sub", pinned: undefined, answer: { subAgentShown: true, pinned: false } },
    { shown: undefined, pinned: "sub", answer: { subAgentShown: true, pinned: true } },
  ])
    it(`is ${JSON.stringify(answer)} for ${shown ?? "none"} chosen in a pane opened for ${pinned ?? "none"}`, () => {
      assert.deepEqual(subAgentShownIn({ ...initialModel.subAgent, shown, pinned }), answer);
    });
});

describe("a press of the request card", () => {
  it("carries the turns and the time of the press", () => {
    const { presses, draw, now, happened } = made();
    draw(asking());
    now.at = 300;
    presses.requestKey("right");
    presses.requestOption(1);
    assert.deepEqual(happened, [
      request({ type: "key", key: "right", turns: [TURN], at: 300 }),
      request({ type: "click", option: 1, turns: [TURN] }),
    ]);
  });

  it("on the key for the person's own words gives their field the keyboard and ends the asks before the message", () => {
    const { presses, draw, happened } = made();
    draw(asking());
    presses.requestKey("2");
    assert.deepEqual(happened, ["focus own", "asks over", request({ type: "key", key: "2", turns: [TURN], at: 100 })]);
  });

  it("tells of a click in the field for the person's own words", () => {
    const { presses, draw, happened } = made();
    draw(asking());
    presses.requestOwn();
    assert.deepEqual(happened, [request({ type: "clickOwn" })]);
  });

  it("on ↑ in that field moves a line up in the words, and from their first line tells the card of the key", () => {
    const { presses, draw, now, happened } = made();
    draw(asking());
    now.own = { text: "one\ntwo", caret: 6 };
    presses.requestOwnUp();
    assert.deepEqual(happened, [["caret", 2]]);
    now.own.caret = 2;
    presses.requestOwnUp();
    const [, sent] = happened as [unknown, { msg: { type: string; key: string } }];
    assert.deepEqual([sent.msg.type, sent.msg.key], ["key", "up"]);
  });

  for (const [when, model] of [
    ["an answer is on its way", asking(true)],
    ["no request shows", {}],
  ] as const)
    it(`on that key leaves the keyboard while ${when}`, () => {
      const { presses, draw, happened } = made();
      draw(model);
      presses.requestKey("2");
      assert.deepEqual(happened, [request({ type: "key", key: "2", turns: [TURN], at: 100 })]);
    });
});
