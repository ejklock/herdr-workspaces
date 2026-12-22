// The root program's table for the reading of the app's facts: an equal reading keeps the model, a changed fact makes a
// new one, and the branch of a terminal no pane shows is the last one read, from the reading taken as the pane opens on.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { initialModel, type AppSeen, type Model } from "#ui/conversation/model.ts";
import { conversationProgram, type ConversationHost } from "#ui/conversation/program.ts";
import { update } from "#ui/conversation/update.ts";
import type { ScreenHandles } from "#ui/conversation/view.ts";

const ROW = { address: "t1", status: "idle", program: { name: "Claude Code", key: "claude-code", agent: true } };
const AGENT = {
  address: "t1",
  tab: "tab",
  status: "working",
  focused: false,
  program: { name: "Claude Code" },
} as const;

const SEEN: AppSeen = {
  options: { chat_width: "medium", tool_calls: true },
  theme: { foreground: "#e6e6e6", background: "#101010" },
  zoom: 1,
  mono: "Berkeley Mono",
  branch: "main",
  row: ROW,
  agent: AGENT,
  status: "working",
};

const read = (model: Model, seen: AppSeen): Model => {
  const [next, commands] = update(model, { type: "app", seen });
  assert.deepEqual(commands, []);
  return next;
};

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
  ["whether the row's program is an agent", { row: { ...ROW, program: { ...ROW.program, agent: false } } }],
  ["a row that names no program", { row: { ...ROW, program: undefined } }],
  ["a terminal that is gone", { row: undefined }],
  ["the agent's status", { agent: { ...AGENT, status: "blocked" } }],
  ["the agent's program name", { agent: { ...AGENT, program: { name: "Pi" } } }],
  ["an agent that is gone", { agent: undefined }],
  ["the status of the terminal", { status: "blocked" }],
];

describe("a reading of the app with a changed fact", () => {
  for (const [name, changed] of CHANGES)
    it(`makes a new model that holds ${name}`, () => {
      const model = held();
      const next = read(model, { ...SEEN, ...changed });
      assert.notStrictEqual(next, model);
      const { branch, ...facts } = { ...SEEN, ...changed };
      assert.deepEqual(next.app, facts);
      assert.equal(next.branch, branch);
    });
});

describe("the program as its pane opens", () => {
  it("holds the named terminal, the platform and the branch read before any draw", () => {
    const host = {
      app: (terminal: string | undefined): AppSeen => ({ ...SEEN, branch: terminal === "t1" ? "main" : undefined }),
      macOS: true,
    } as unknown as ConversationHost;
    const [model] = conversationProgram(host, {} as ScreenHandles).init({ terminal: "t1" });
    assert.deepEqual(
      { terminal: model.terminal, macOS: model.macOS, branch: model.branch },
      { terminal: "t1", macOS: true, branch: "main" },
    );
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
