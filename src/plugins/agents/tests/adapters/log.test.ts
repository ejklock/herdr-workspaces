import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LogWriter, type LogHost } from "@herdr-ade/kernel";
import { loopReports } from "#adapters/session.ts";
import type { Command } from "#ui/conversation/model.ts";

// What the chat's loop reports, over the kernel's log writer on an in-memory file under the app home: the line a failed
// command and a warning leave in `logs/agents.log`, and the message the program takes for a failed command. The writer's own
// rules (the size, the pending bound, the deadline) are the kernel's tests.

const PATH = "/home/app/logs/agents.log";
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z /;

/** A host over one in-memory file. */
function memoryHost() {
  const files = new Map<string, string>();
  const host: LogHost = {
    appHome: () => "/home/app",
    readTextFile: async (path) => files.get(path) ?? null,
    writeTextFile: async (path, text, expected) => {
      if ((files.get(path) ?? null) !== expected) throw new Error("the file changed since it was read");
      files.set(path, text);
      return null;
    },
  };
  const lines = (): string[] =>
    (files.get(PATH) ?? "")
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => line.replace(ISO, ""));
  return { host, lines, files };
}

/** Lets every promise that is ready run, which the writer's chain needs. */
async function turns(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- each turn must finish before the next
    await new Promise((resolve) => setImmediate(resolve));
  }
}

describe("what the root program's loop reports", () => {
  const observe: Command = { type: "observe", shown: undefined, open: [] };

  it("writes a failed command to logs/agents.log, and answers the message the program takes for it", async () => {
    const { host, lines, files } = memoryHost();
    const reports = loopReports(new LogWriter(host, "agents.log"), "chat-view");
    const answer = reports.commandFailed(observe, new Error("no terminal"));
    await turns();
    assert.deepEqual(answer, { type: "commandFailed", command: "observe", why: "Error: no terminal" });
    assert.deepEqual(lines(), ['chat-view: The command "observe" failed: Error: no terminal']);
    assert.match(files.get(PATH) ?? "", ISO);
  });

  it("writes a warning of the loop to logs/agents.log, one line", async () => {
    const { host, lines } = memoryHost();
    loopReports(new LogWriter(host, "agents.log"), "chat-view").warn(
      "a command reached the host during a draw; they run after it",
    );
    await turns();
    assert.deepEqual(lines(), ["chat-view: a command reached the host during a draw; they run after it"]);
  });
});
