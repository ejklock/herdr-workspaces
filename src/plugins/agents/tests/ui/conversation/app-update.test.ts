// The root program's table for the app's facts: an equal reading keeps the model, a changed fact makes a new one, and the
// branch of a terminal no pane shows is the last one read, from the reading taken as the pane opens on. The chat is laid
// out and enters once, the agent programs it asked for are held once per set, the local machines are held as the readings
// say them alone, and a due recheck asks for a draw, whose
// reading then asks the session to look.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { initialModel, type AppMsg, type AppSeen, type Command, type Model } from "#ui/conversation/model.ts";
import type { ConversationHost } from "#ui/conversation/program.ts";
import { update } from "#ui/conversation/update.ts";
import { programDrawnBy } from "./resting-field.ts";

const ROW = {
  address: "t1",
  status: "idle",
  program: { name: "Claude Code", key: "claude-code", agent: true, icon: undefined },
};
const AGENT = { address: "t1", status: "working", program: { name: "Claude Code" } } as const;

const SEEN: AppSeen = {
  options: { chat_width: "medium", tool_calls: true },
  theme: { foreground: "#e6e6e6", background: "#101010" },
  zoom: 1,
  mono: "Berkeley Mono",
  branch: "main",
  row: ROW,
  agent: AGENT,
  status: "working",
  turns: { active: true, turn: 3, seen: 3 },
  local: ["core", "lab"],
};

const read = (model: Model, seen: AppSeen): Model => {
  const [next, commands] = update(model, { type: "app", seen });
  assert.deepEqual(commands, []);
  return next;
};

/** What a reading of the app has the program ask of the host. */
const askedBy = (model: Model, turns: AppSeen["turns"]): readonly Command[] =>
  update(model, { type: "app", seen: { ...SEEN, turns } })[1];

/** A model that already holds the reading `SEEN`. */
const held = (): Model => read(initialModel, SEEN);

/** The same values in objects of their own, as each reading of the app gives. */
const copyOf = (seen: AppSeen): AppSeen => structuredClone(seen);

describe("a reading of the app that shows what the model holds", () => {
  it("keeps the model", () => {
    const model = held();
    assert.strictEqual(read(model, SEEN), model);
  });

  it("keeps the model when the options, the theme, the row and the agent are new objects with the same values", () => {
    const model = held();
    assert.strictEqual(read(model, copyOf(SEEN)), model);
  });

  it("keeps the first model when the reading is as empty as it", () => {
    const empty: AppSeen = {
      options: {},
      theme: {},
      zoom: 1,
      mono: "",
      branch: undefined,
      row: undefined,
      agent: undefined,
      status: undefined,
      turns: { active: false, turn: undefined, seen: undefined },
      local: undefined,
    };
    assert.strictEqual(read(initialModel, empty), initialModel);
  });
});

/** One changed fact of a reading, and what the model then holds of it. */
type Change = readonly [name: string, changed: Partial<AppSeen>];

const CHANGES: readonly Change[] = [
  ["an option", { options: { chat_width: "wide", tool_calls: true } }],
  ["an option that is new", { options: { ...SEEN.options, shell: true } }],
  ["an option that is gone", { options: { chat_width: "medium" } }],
  ["a theme color", { theme: { foreground: "#ffffff", background: "#101010" } }],
  ["the zoom", { zoom: 1.25 }],
  ["the font", { mono: "Iosevka" }],
  ["the row's status", { row: { ...ROW, status: "blocked" } }],
  ["the row's program name", { row: { ...ROW, program: { ...ROW.program, name: "Pi" } } }],
  ["the row's program key", { row: { ...ROW, program: { ...ROW.program, key: "pi" } } }],
  [
    "the row's program icon",
    { row: { ...ROW, program: { ...ROW.program, icon: { path: "agents/claude.svg", tint: false } } } },
  ],
  ["whether the row's program is an agent", { row: { ...ROW, program: { ...ROW.program, agent: false } } }],
  ["a row that names no program", { row: { ...ROW, program: undefined } }],
  ["a terminal that is gone", { row: undefined }],
  ["the agent's status", { agent: { ...AGENT, status: "blocked" } }],
  ["the agent's program name", { agent: { ...AGENT, program: { name: "Pi" } } }],
  ["an agent that is gone", { agent: undefined }],
  ["the status of the terminal", { status: "blocked" }],
  ["a turn that ended", { turns: { active: true, turn: 4, seen: 3 } }],
  ["a turn another client marked", { turns: { active: true, turn: 3, seen: 2 } }],
  ["the window going behind another", { turns: { active: false, turn: 3, seen: 3 } }],
  ["a machine listed since", { local: ["core", "lab", "box"] }],
  ["a machine that is no longer listed", { local: ["core"] }],
];

describe("a reading of the app with a changed fact", () => {
  for (const [name, changed] of CHANGES)
    it(`makes a new model that holds ${name}`, () => {
      const model = held();
      const next = read(model, { ...SEEN, ...changed });
      assert.notStrictEqual(next, model);
      const { branch, local, ...facts } = { ...SEEN, ...changed };
      assert.deepEqual(next.app, facts);
      assert.equal(next.branch, branch);
      assert.deepEqual(next.local, local);
    });
});

describe("the machines a reading of the app carries", () => {
  it("keep the model when they are the ones held, in another order", () => {
    const model = held();
    assert.strictEqual(read(model, { ...SEEN, local: ["lab", "core"] }), model);
  });

  it("stay as held for a reading made before any listing answered", () => {
    const model = held();
    assert.strictEqual(read(model, { ...SEEN, local: undefined }), model);
    assert.deepEqual(model.local, ["core", "lab"]);
  });
});

const sent = (model: Model, msg: AppMsg): readonly [Model, readonly Command[]] =>
  update(model, { type: "appEvent", msg });

describe("the chat's layout", () => {
  it("is held from its first size on, which asks for the entrance once", () => {
    const [laidOut, commands] = sent(initialModel, { type: "laidOut" });
    assert.equal(laidOut.laidOut, true);
    assert.deepEqual(commands, [{ type: "app.enter" }]);

    const [again, more] = sent(laidOut, { type: "laidOut" });
    assert.strictEqual(again, laidOut);
    assert.deepEqual(more, []);
  });

  it("is followed by one entrance", () => {
    const [entered, commands] = sent(initialModel, { type: "entered" });
    assert.equal(entered.entered, true);
    assert.deepEqual(commands, []);

    const [again, more] = sent(entered, { type: "entered" });
    assert.strictEqual(again, entered);
    assert.deepEqual(more, []);
  });
});

describe("the way back to the terminal", () => {
  it("asks the app for the terminal the pane names, and changes nothing", () => {
    const named: Model = { ...initialModel, terminal: "box/t5" };
    const [next, commands] = sent(named, { type: "back" });
    assert.strictEqual(next, named);
    assert.deepEqual(commands, [{ type: "app.backToTerminal", terminal: "box/t5" }]);
  });

  it("asks nothing in a pane that names no terminal", () => {
    assert.deepEqual(sent(initialModel, { type: "back" }), [initialModel, []]);
  });
});

describe("the agent programs Herdr knows", () => {
  const known = (): Model => sent(initialModel, { type: "programs", keys: ["claude", "pi"] })[0];

  it("are held once read", () => {
    assert.deepEqual(known().agentPrograms, ["claude", "pi"]);
  });

  it("keep the model when the same keys come in another order", () => {
    const model = known();
    assert.strictEqual(sent(model, { type: "programs", keys: ["pi", "claude"] })[0], model);
  });

  it("make a new model for a new key", () => {
    const model = known();
    const [next, commands] = sent(model, { type: "programs", keys: ["claude", "pi", "codex"] });
    assert.notStrictEqual(next, model);
    assert.deepEqual(next.agentPrograms, ["claude", "pi", "codex"]);
    assert.deepEqual(commands, []);
  });

  it("keep the model when none are read while none are held", () => {
    assert.strictEqual(sent(initialModel, { type: "programs", keys: [] })[0], initialModel);
  });
});

describe("the machines that run on this computer", () => {
  it("are what the last reading said, also when a listing shrank and grew again", () => {
    const listings = [["a"], [], ["a"]];
    const model = listings.reduce((before, local) => read(before, { ...SEEN, local }), initialModel);
    assert.deepEqual(model.local, ["a"]);
  });

  it("are held after a first reading that lists none", () => {
    const none = read(initialModel, { ...SEEN, local: [] });
    assert.deepEqual(none.local, []);
    assert.strictEqual(read(none, { ...SEEN, local: [] }), none);
  });

  it("are not written by the answer of the listing", () => {
    for (const model of [initialModel, held()]) {
      const [next, commands] = sent(model, { type: "machines" });
      assert.strictEqual(next, model);
      assert.deepEqual(commands, []);
    }
  });
});

const SHOWN = { terminal: "t1", machine: null, local: true, programKey: "claude", turn: 2 } as const;

/** A chat that is laid out and was told what it sees. */
const watching = (): Model => {
  const [laidOut] = sent(initialModel, { type: "laidOut" });
  return update(laidOut, { type: "seen", seen: { shown: SHOWN, open: ["t1"], recheck: undefined } })[0];
};

/** A tick's look, with the recheck newly due, at a chat whose area is not the one drawn. */
const newlyDue = (model: Model): readonly [Model, readonly Command[]] =>
  update(model, {
    type: "scroll",
    msg: {
      type: "look",
      look: {
        area: { offset: 0, viewport: 0, content: 0, before: undefined, tracked: false },
        subAgentArea: { offset: 0, viewport: 0, content: 0, before: undefined, tracked: false },
        pending: [],
        recheckDue: true,
        dueBefore: false,
        nearDue: false,
      },
    },
  });

const observe: Command = { type: "observe", shown: SHOWN, open: ["t1"] };

describe("a recheck that comes due", () => {
  it("asks for a draw at the look, and the session only once that draw's reading says it is due", () => {
    const model = watching();
    const [looked, asked] = newlyDue(model);
    assert.strictEqual(looked, model);
    assert.deepEqual(asked, [{ type: "scroll.drawRecheck" }]);
    const [, told] = update(looked, { type: "seen", seen: { shown: SHOWN, open: ["t1"], recheck: 0 } });
    assert.deepEqual(told, [observe]);
  });
});

describe("the program as its pane opens", () => {
  it("asks for the agent programs and the machines once each", () => {
    const host = { app: (): AppSeen => SEEN, macOS: false, local: () => undefined } as unknown as ConversationHost;
    const [, commands] = programDrawnBy(host).init({ terminal: "t1" });
    const asked = commands.filter((command) => command.type.startsWith("app."));
    assert.deepEqual(asked, [{ type: "app.programs" }, { type: "app.machines" }]);
  });

  it("holds the named terminal, the platform and the branch read before any draw", () => {
    const host = {
      app: (terminal: string | undefined): AppSeen => ({
        ...SEEN,
        branch: terminal === "t1" ? "main" : undefined,
        local: undefined,
      }),
      macOS: true,
      local: (): undefined => undefined,
    } as unknown as ConversationHost;
    const [model] = programDrawnBy(host).init({ terminal: "t1" });
    assert.deepEqual(
      { terminal: model.terminal, macOS: model.macOS, branch: model.branch, local: model.local },
      { terminal: "t1", macOS: true, branch: "main", local: undefined },
    );
  });

  it("holds the machines read before it opened", () => {
    const app = (): AppSeen => ({ ...SEEN, local: undefined });
    const host = { app, macOS: false, local: () => ["m1"] } as unknown as ConversationHost;
    const [model] = programDrawnBy(host).init({ terminal: "t1" });
    assert.deepEqual(model.local, ["m1"]);
  });
});

describe("the branch of the terminal", () => {
  it("is the one read, a string replacing the one held", () => {
    assert.equal(held().branch, "main");
    assert.equal(read(held(), { ...SEEN, branch: "feature" }).branch, "feature");
  });

  it("is kept while no pane shows the terminal", () => {
    const model = held();
    const next = read(model, { ...SEEN, branch: undefined });
    assert.strictEqual(next, model);
    assert.equal(next.branch, "main");
  });

  it("is kept while no pane shows the terminal and another fact changes", () => {
    const next = read(held(), { ...SEEN, branch: undefined, zoom: 2 });
    assert.equal(next.branch, "main");
    assert.equal(next.app.zoom, 2);
  });

  it("is cleared by a pane that names none", () => {
    const model = held();
    const next = read(model, { ...SEEN, branch: null });
    assert.notStrictEqual(next, model);
    assert.equal(next.branch, null);
  });
});

describe("a reading with a turn nobody looked at", () => {
  const ended = { active: true, turn: 4, seen: 3 };

  it("marks it on the terminal the pane is for", () => {
    const model = { ...held(), terminal: "box/t1" };
    assert.deepEqual(askedBy(model, ended), [{ type: "app.markSeen", terminal: "box/t1", turn: 4 }]);
  });

  it("marks nothing for a pane that names no terminal, nor for one opened for a sub-agent", () => {
    const model = held();
    assert.deepEqual(askedBy(model, ended), []);
    const pinned = { ...model, terminal: "t1", subAgent: { ...model.subAgent, pinned: "call-1" } };
    assert.deepEqual(askedBy(pinned, ended), []);
  });
});
