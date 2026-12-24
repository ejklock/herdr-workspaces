// The readings of the app's terminals, over lists that are fakes and count how often each is read.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { terminalReads, type TerminalHost } from "#adapters/terminals.ts";
import { statusOfTerminal } from "#chat-view/state.ts";

const program = { key: "claude", name: "Claude Code", agent: true };

/** The readings over one agent, "t1", and the terminal "t2", which only the terminal list knows; and what was read. */
function listed() {
  const read: string[] = [];
  const counted =
    <Row>(name: string, rows: Row[]) =>
    (): Row[] => {
      read.push(name);
      return rows;
    };
  const host = {
    agents: counted("agents", [{ address: "t1", status: "working", program }]),
    panes: counted("panes", []),
    terminals: counted("terminals", [
      { address: "t1", status: "idle", program },
      { address: "t2", status: "blocked", program },
    ]),
  } as unknown as TerminalHost;
  return { reads: terminalReads(host), read };
}

describe("the lists a status is read from", () => {
  it("are only the agents for a terminal whose agent reports", () => {
    const { reads, read } = listed();
    assert.equal(statusOfTerminal("t1", reads.statusLists()), "working");
    assert.deepEqual(read, ["agents"]);
  });

  it("are all three, each read once, for a terminal only the terminal list knows", () => {
    const { reads, read } = listed();
    const lists = reads.statusLists();
    assert.equal(statusOfTerminal("t2", lists), "blocked");
    assert.equal(statusOfTerminal("t2", lists), "blocked");
    assert.deepEqual(read, ["agents", "panes", "terminals"]);
  });

  it("are read once for every terminal's status together", () => {
    const { reads, read } = listed();
    assert.deepEqual(reads.observed(), [
      ["t1", "working"],
      ["t2", "blocked"],
    ]);
    assert.deepEqual([...read].sort(), ["agents", "panes", "terminals"]);
  });

  it("are read again at the next asking", () => {
    const { reads, read } = listed();
    statusOfTerminal("t1", reads.statusLists());
    statusOfTerminal("t1", reads.statusLists());
    assert.deepEqual(read, ["agents", "agents"]);
  });
});
