import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readClaudeCodeLimits } from "#claude-code/limits.ts";
import type { Exec } from "@herdr-ade/agent-port";

const FIVE_HOUR_RESET = "2026-12-21T15:00:00.000Z";

const planLimits = (rateLimits: Record<string, unknown>): unknown => ({
  rate_limits_available: true,
  rate_limits: rateLimits,
});

describe("asking the agent's own program for the limits", () => {
  describe("against a stand-in program that works as the real one does", () => {
    let scratch = "";
    let bin = "";
    /**
     * A stand-in for `claude` that reads its whole input, answers each control request in its order and exits at the
     * end of its input, as Claude Code 2.1.354 did in the owner's capture. It records its arguments and each line it got.
     */
    const STAND_IN = `#!/bin/sh
for argument in "$@"; do printf 'arg=%s\\n' "$argument"; done > "$FAKE_RECORD"
while IFS= read -r line; do
  printf 'got %s\\n' "$line" >> "$FAKE_RECORD"
  case "$line" in
    *'"subtype":"initialize"'*)
      printf '{"type":"control_response","response":{"subtype":"success","request_id":"initialize","response":{}}}\\n' ;;
    *'"subtype":"get_usage"'*)
      printf '{"type":"control_response","response":{"subtype":"success","request_id":"usage","response":%s}}\\n' "$FAKE_USAGE" ;;
  esac
done
exit 0
`;
    before(() => {
      scratch = realpathSync(mkdtempSync(join(tmpdir(), "limits-test-")));
      bin = join(scratch, "bin");
      mkdirSync(bin);
      writeFileSync(join(bin, "claude"), STAND_IN);
      chmodSync(join(bin, "claude"), 0o755);
      mkdirSync(join(scratch, "work"));
    });
    after(() => rmSync(scratch, { recursive: true, force: true }));

    const realExec =
      (record: string, usage: string): Exec =>
      (command, args = [], options) =>
        new Promise((resolve, reject) => {
          const { CLAUDE_CONFIG_DIR: _hostsOwn, ...inherited } = process.env;
          const env = {
            ...inherited,
            HOME: join(scratch, "home"),
            PATH: `${bin}:${process.env["PATH"] ?? ""}`,
            FAKE_RECORD: record,
            FAKE_USAGE: usage,
          };
          execFile(command, args, { env, timeout: options?.timeout ?? 30000 }, (error, stdout, stderr) => {
            if (error !== null && typeof error.code !== "number") reject(error);
            else resolve({ code: typeof error?.code === "number" ? error.code : 0, stdout, stderr });
          });
        });

    it("starts it with the MCP servers the user configured left off, sends initialize then the usage request, and reads the windows", async () => {
      const record = join(scratch, "record");
      const body = JSON.stringify(planLimits({ five_hour: { utilization: 9, resets_at: FIVE_HOUR_RESET } }));
      const reading = await readClaudeCodeLimits(realExec(record, body), {
        on: null,
        folder: join(scratch, "work"),
        foreground: { pid: 1, name: "claude", argv: ["claude"], cwd: null },
      });
      assert.deepEqual(reading, {
        kind: "windows",
        windows: [{ id: "five_hour", label: "5h", usedPercent: 9, resetsAt: FIVE_HOUR_RESET, minutes: 300 }],
      });
      const recorded = readFileSync(record, "utf8").split("\n");
      assert.deepEqual(
        recorded.filter((line) => line.startsWith("got ")).map((line) => JSON.parse(line.slice(4))),
        [
          { type: "control_request", request_id: "initialize", request: { subtype: "initialize" } },
          { type: "control_request", request_id: "usage", request: { subtype: "get_usage", skip_behaviors: true } },
        ],
      );
      assert.deepEqual(
        recorded.filter((line) => line.startsWith("arg=")).map((line) => line.slice(4)),
        [
          "-p",
          "--input-format",
          "stream-json",
          "--output-format",
          "stream-json",
          "--verbose",
          "--no-session-persistence",
          "--strict-mcp-config",
          "--settings",
          '{"disableAllHooks":true}',
        ],
      );
    });
  });
});
