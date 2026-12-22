import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseSnapshot } from "#port/snapshot.ts";

/** A snapshot as a usage watch computes it, with every field reported. */
const full = () => ({
  version: 1,
  agent: "claude-code",
  terminal: "t3",
  at: "2026-12-16T10:00:00.000Z",
  model: "claude-opus-4",
  context: { used: 50_000, size: 200_000 },
  tokens: { input: 1200, output: 340, cacheRead: 98_000, cacheWrite: 4100 },
  costUsd: 1.25,
  limitsNote: "Claude Code exited with 1 and no answer to the usage request",
  windows: [
    { id: "five_hour", label: "5h", usedPercent: 42.5, resetsAt: "2026-12-16T15:00:00.000Z", minutes: 300 },
    { id: "seven_day", label: "7d", usedPercent: 10, resetsAt: null, minutes: null },
  ],
});

const text = (value: unknown) => JSON.stringify(value);

/** The full snapshot's text padded with an unknown field to exactly `length` characters. */
const paddedTo = (length: number) => {
  const head = `${text(full()).slice(0, -1)},"padding":"`;
  return `${head}${"x".repeat(length - head.length - 2)}"}`;
};

describe("parsing a usage snapshot", () => {
  it("returns a full valid snapshot as it was written", () => {
    assert.deepEqual(parseSnapshot(text(full())), full());
  });

  it("accepts an agent this plugin has never heard of", () => {
    assert.deepEqual(parseSnapshot(text({ ...full(), agent: "codex" }))?.agent, "codex");
  });

  it("returns a snapshot whose optional parts are null as null", () => {
    const bare = { ...full(), model: null, context: null, tokens: null, costUsd: null, limitsNote: null, windows: [] };
    assert.deepEqual(parseSnapshot(text(bare)), bare);
  });

  it("refuses a version it does not know", () => {
    assert.equal(parseSnapshot(text({ ...full(), version: 2 })), undefined);
    assert.equal(parseSnapshot(text({ ...full(), version: "1" })), undefined);
  });

  it("refuses a snapshot with no version", () => {
    const { version: _version, ...rest } = full();
    assert.equal(parseSnapshot(text(rest)), undefined);
  });

  it("refuses text that is not JSON", () => {
    assert.equal(parseSnapshot('{"version": 1,'), undefined);
    assert.equal(parseSnapshot(""), undefined);
  });

  it("refuses JSON that is not an object", () => {
    assert.equal(parseSnapshot("[1]"), undefined);
    assert.equal(parseSnapshot("null"), undefined);
  });

  it("refuses a negative token count", () => {
    assert.equal(parseSnapshot(text({ ...full(), tokens: { ...full().tokens, cacheRead: -1 } })), undefined);
  });

  it("refuses a token count that is not finite", () => {
    assert.equal(parseSnapshot(text(full()).replace('"output":340', '"output":1e999')), undefined);
  });

  it("refuses a token count that is missing or not a number", () => {
    const { cacheWrite: _cacheWrite, ...missing } = full().tokens;
    assert.equal(parseSnapshot(text({ ...full(), tokens: missing })), undefined);
    assert.equal(parseSnapshot(text({ ...full(), tokens: { ...full().tokens, input: "1200" } })), undefined);
  });

  it("refuses a negative cost", () => {
    assert.equal(parseSnapshot(text({ ...full(), costUsd: -0.01 })), undefined);
  });

  it("refuses a cost that is not finite", () => {
    assert.equal(parseSnapshot(text(full()).replace('"costUsd":1.25', '"costUsd":-1e999')), undefined);
  });

  it("keeps a used percent above 100, since a limit can be exceeded", () => {
    const over = {
      ...full(),
      windows: [{ id: "five_hour", label: "5h", usedPercent: 130, resetsAt: null, minutes: 300 }],
    };
    assert.deepEqual(parseSnapshot(text(over))?.windows, over.windows);
  });

  it("drops a window with no used percent and keeps the others", () => {
    const [five, seven] = full().windows;
    const { usedPercent: _usedPercent, ...noPercent } = five!;
    assert.deepEqual(parseSnapshot(text({ ...full(), windows: [noPercent, seven] }))?.windows, [seven]);
  });

  it("drops a window whose used percent is negative or whose reset time is not a time", () => {
    const [five, seven] = full().windows;
    const negative = { ...five!, usedPercent: -5 };
    const badReset = { ...five!, resetsAt: "tomorrow" };
    assert.deepEqual(parseSnapshot(text({ ...full(), windows: [negative, badReset, seven] }))?.windows, [seven]);
  });

  it("drops a window with no id", () => {
    const [five, seven] = full().windows;
    assert.deepEqual(parseSnapshot(text({ ...full(), windows: [{ ...five!, id: "" }, seven] }))?.windows, [seven]);
  });

  it("reads a missing limits note as none, and refuses one that is not text", () => {
    const { limitsNote: _note, ...rest } = full();
    assert.equal(parseSnapshot(text(rest))?.limitsNote, null);
    assert.equal(parseSnapshot(text({ ...full(), limitsNote: 3 })), undefined);
  });

  it("reads a missing window list as no windows", () => {
    const { windows: _windows, ...rest } = full();
    assert.deepEqual(parseSnapshot(text(rest))?.windows, []);
  });

  it("reads a context of size 0 as no context", () => {
    assert.equal(parseSnapshot(text({ ...full(), context: { used: 0, size: 0 } }))?.context, null);
  });

  it("refuses a context whose used count is negative", () => {
    assert.equal(parseSnapshot(text({ ...full(), context: { used: -1, size: 200_000 } })), undefined);
  });

  it("refuses a time of writing that is not an ISO time", () => {
    assert.equal(parseSnapshot(text({ ...full(), at: "yesterday" })), undefined);
    assert.equal(parseSnapshot(text({ ...full(), at: 1_797_471_441_830 })), undefined);
  });

  it("refuses an empty agent or terminal", () => {
    assert.equal(parseSnapshot(text({ ...full(), agent: "" })), undefined);
    assert.equal(parseSnapshot(text({ ...full(), terminal: "" })), undefined);
  });

  it("ignores fields it does not know, at the top and inside each part", () => {
    const extra = {
      ...full(),
      session: "abc",
      context: { ...full().context, percent: 25 },
      tokens: { ...full().tokens, reasoning: 7 },
      windows: full().windows.map((window) => ({ ...window, color: "red" })),
    };
    assert.deepEqual(parseSnapshot(text(extra)), full());
  });

  it("refuses a 2 MB text even when it holds a valid snapshot", () => {
    assert.equal(parseSnapshot(text({ ...full(), padding: "x".repeat(2 * 1024 * 1024) })), undefined);
  });

  it("reads a valid snapshot of exactly 256 Ki characters, the size cap", () => {
    const atCap = paddedTo(256 * 1024);
    assert.equal(atCap.length, 256 * 1024);
    assert.deepEqual(parseSnapshot(atCap), full());
  });

  it("refuses a valid snapshot one character over the size cap", () => {
    const overCap = paddedTo(256 * 1024 + 1);
    assert.equal(overCap.length, 256 * 1024 + 1);
    assert.equal(parseSnapshot(overCap), undefined);
  });

  it("reads a snapshot just under the size cap", () => {
    assert.deepEqual(parseSnapshot(paddedTo(256 * 1024 - 1)), full());
  });
});
