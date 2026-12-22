import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readClaudeCodeLimits, readLimitsAnswer, type LimitsTarget } from "#claude-code/limits.ts";
import type { Exec, ExecResult } from "@herdr-ade/agent-port";

// Asking Claude Code for the signed-in account's rate limits: Herdr's `exec` is the only fake. Reading the answer is
// driven through canned output; the script that starts the agent is run for real against a stand-in `claude`.

/** One control answer line, as Claude Code prints it for a request. */
const answer = (requestId: string, response: unknown): string =>
  JSON.stringify({ type: "control_response", response: { subtype: "success", request_id: requestId, response } });
const errorAnswer = (requestId: string, error: string): string =>
  JSON.stringify({ type: "control_response", response: { subtype: "error", request_id: requestId, error } });

const INITIALIZED = answer("initialize", { commands: [] });
const usageAnswer = (body: unknown): string => answer("usage", body);

const FIVE_HOUR_RESET = "2026-12-21T15:00:00.000Z";
const WEEK_RESET_SECONDS = Date.parse("2026-12-25T00:00:00.000Z") / 1000;

const planLimits = (rateLimits: Record<string, unknown>): unknown => ({
  rate_limits_available: true,
  rate_limits: rateLimits,
});

const output = (...lines: string[]): string => `${lines.join("\n")}\n`;

describe("reading the limits from Claude Code's answer", () => {
  it("gives the five-hour and weekly windows with their use, reset and length", () => {
    const reading = readLimitsAnswer(
      output(
        INITIALIZED,
        usageAnswer(
          planLimits({
            five_hour: { utilization: 42.5, resets_at: FIVE_HOUR_RESET },
            seven_day: { utilization: 80, resets_at: WEEK_RESET_SECONDS },
          }),
        ),
      ),
    );
    assert.deepEqual(reading, {
      kind: "windows",
      windows: [
        { id: "five_hour", label: "5h", usedPercent: 42.5, resetsAt: FIVE_HOUR_RESET, minutes: 300 },
        { id: "seven_day", label: "7d", usedPercent: 80, resetsAt: "2026-12-25T00:00:00.000Z", minutes: 10080 },
      ],
    });
  });

  it("names the weekly windows of one model family by that family", () => {
    const reading = readLimitsAnswer(
      output(
        usageAnswer(
          planLimits({
            seven_day_opus: { utilization: 10, resets_at: null },
            seven_day_sonnet: { utilization: 20, resets_at: null },
          }),
        ),
      ),
    );
    assert.deepEqual(reading, {
      kind: "windows",
      windows: [
        { id: "seven_day_opus", label: "7d Opus", usedPercent: 10, resetsAt: null, minutes: 10080 },
        { id: "seven_day_sonnet", label: "7d Sonnet", usedPercent: 20, resetsAt: null, minutes: 10080 },
      ],
    });
  });

  it("keeps a usage past 100, which is a limit already exceeded", () => {
    const reading = readLimitsAnswer(
      output(usageAnswer(planLimits({ five_hour: { utilization: 112, resets_at: null } }))),
    );
    assert.equal(reading.kind === "windows" ? reading.windows[0]?.usedPercent : undefined, 112);
  });

  it("shows a window it has no name for by the label the service sends, and leaves an unlabelled one out", () => {
    const reading = readLimitsAnswer(
      output(
        usageAnswer(
          planLimits({
            seven_day_research: { utilization: 5, resets_at: null, label: "Research" },
            seven_day_codename: { utilization: 6, resets_at: null },
          }),
        ),
      ),
    );
    assert.deepEqual(reading, {
      kind: "windows",
      windows: [{ id: "seven_day_research", label: "Research", usedPercent: 5, resetsAt: null, minutes: null }],
    });
  });

  it("gives each model's own window by its display name", () => {
    const reading = readLimitsAnswer(
      output(
        usageAnswer(
          planLimits({
            model_scoped: [
              { display_name: "Opus", utilization: 30, resets_at: FIVE_HOUR_RESET },
              { utilization: 31, resets_at: null },
            ],
          }),
        ),
      ),
    );
    assert.deepEqual(reading, {
      kind: "windows",
      windows: [{ id: "model:Opus", label: "Opus", usedPercent: 30, resetsAt: FIVE_HOUR_RESET, minutes: null }],
    });
  });

  it("leaves out the extra usage and spend entries, which are no rate-limit window", () => {
    const reading = readLimitsAnswer(
      output(
        usageAnswer(
          planLimits({
            extra_usage: { utilization: 1, resets_at: null, label: "Extra" },
            spend: { utilization: 2, resets_at: null, label: "Spend" },
          }),
        ),
      ),
    );
    assert.deepEqual(reading, { kind: "windows", windows: [] });
  });

  it("leaves out a window with no use yet, or a malformed use or reset, and keeps the rest", () => {
    const reading = readLimitsAnswer(
      output(
        usageAnswer(
          planLimits({
            five_hour: { utilization: null, resets_at: null },
            seven_day: { utilization: -1, resets_at: null },
            seven_day_opus: { utilization: 3, resets_at: "not a time" },
            seven_day_sonnet: { utilization: 4, resets_at: null },
          }),
        ),
      ),
    );
    assert.deepEqual(reading, {
      kind: "windows",
      windows: [{ id: "seven_day_sonnet", label: "7d Sonnet", usedPercent: 4, resetsAt: null, minutes: 10080 }],
    });
  });

  it("gives no window, and no failure, when the service has limits but sends none now", () => {
    const reading = readLimitsAnswer(
      output(INITIALIZED, usageAnswer({ rate_limits_available: true, rate_limits: null })),
    );
    assert.deepEqual(reading, { kind: "windows", windows: [] });
  });

  it("reads the answer Claude Code 2.1.354 gave on a team subscription as no window now", () => {
    const captured = JSON.parse(readFileSync(new URL("fixtures/get-usage-2.1.354-team.json", import.meta.url), "utf8"));
    assert.deepEqual(readLimitsAnswer(output(INITIALIZED, JSON.stringify(captured))), { kind: "windows", windows: [] });
  });

  it("says the account has no plan limits when the service says so", () => {
    const reading = readLimitsAnswer(output(INITIALIZED, usageAnswer({ rate_limits_available: false })));
    assert.deepEqual(reading, { kind: "unavailable", reason: "no-plan-limits" });
  });

  it("says the program is too old when it does not know the request", () => {
    const reading = readLimitsAnswer(
      output(INITIALIZED, errorAnswer("usage", "Unsupported control request subtype: get_usage")),
    );
    assert.deepEqual(reading, { kind: "unavailable", reason: "program-too-old" });
  });

  it("fails with the agent's reason for another error answer", () => {
    const reading = readLimitsAnswer(output(errorAnswer("usage", "not signed in")));
    assert.deepEqual(reading, { kind: "failed", message: "Claude Code answered with an error: not signed in" });
  });

  it("fails for an answer whose body is not the shape the service sends", () => {
    for (const body of [null, [], { rate_limits_available: true }, { rate_limits_available: "yes", rate_limits: {} }])
      assert.equal(readLimitsAnswer(output(usageAnswer(body))).kind, "failed", JSON.stringify(body));
  });

  it("fails when no line answers the usage request, skipping lines that are not JSON", () => {
    const reading = readLimitsAnswer(output("starting up", INITIALIZED, answer("other", {})));
    assert.deepEqual(reading, { kind: "failed", message: "Claude Code gave no answer to the usage request" });
  });
});

describe("asking the agent's own program for the limits", () => {
  type Call = { command: string; args: string[]; options: { on?: string | null; timeout?: number } | undefined };
  const recording = (result: ExecResult | Error): { exec: Exec; calls: Call[] } => {
    const calls: Call[] = [];
    const exec: Exec = async (command, args = [], options) => {
      calls.push({ command, args, options });
      if (result instanceof Error) throw result;
      return result;
    };
    return { exec, calls };
  };
  const target: LimitsTarget = {
    on: "box",
    folder: "/work",
    foreground: { pid: 1, name: "claude", argv: ["/opt/claude/bin/claude", "--resume"], cwd: "/work" },
    transcript: "/home/me/.claude-work/projects/-work/0b1c2d3e-0000-4000-8000-000000000000.jsonl",
  };

  it("runs the agent's program through sh on the agent's machine with a 20 s limit, and reads its answer", async () => {
    const body = planLimits({ five_hour: { utilization: 1, resets_at: null } });
    const { exec, calls } = recording({ code: 0, stdout: output(INITIALIZED, usageAnswer(body)), stderr: "" });
    const reading = await readClaudeCodeLimits(exec, target);
    assert.equal(reading.kind, "windows");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.command, "sh");
    assert.deepEqual(calls[0]?.options, { on: "box", timeout: 20_000 });
    assert.deepEqual(calls[0]?.args.slice(2), [
      "claude-limits",
      "/work",
      "/home/me/.claude-work",
      "/opt/claude/bin/claude",
    ]);
  });

  it("says the program is missing when the shell could not find it, or not run it, and nothing answered", async () => {
    for (const code of [126, 127]) {
      const { exec } = recording({ code, stdout: "", stderr: "claude: not found" });
      assert.deepEqual(
        await readClaudeCodeLimits(exec, target),
        { kind: "unavailable", reason: "program-missing" },
        String(code),
      );
    }
  });

  it("fails with the program's own words when it exits with no answer", async () => {
    const { exec } = recording({ code: 1, stdout: "", stderr: "  Error: not signed in\nrun claude to sign in  " });
    assert.deepEqual(await readClaudeCodeLimits(exec, target), {
      kind: "failed",
      message:
        "Claude Code exited with 1 and no answer to the usage request: Error: not signed in\nrun claude to sign in",
    });
  });

  it("fails with its exit status alone when it exits with no answer and says nothing", async () => {
    const { exec } = recording({ code: 1, stdout: "", stderr: " \n" });
    assert.deepEqual(await readClaudeCodeLimits(exec, target), {
      kind: "failed",
      message: "Claude Code exited with 1 and no answer to the usage request",
    });
  });

  it("fails with the agent's reason when it answers the initialize request with an error", async () => {
    const { exec } = recording({ code: 1, stdout: output(errorAnswer("initialize", "bad settings")), stderr: "" });
    assert.deepEqual(await readClaudeCodeLimits(exec, target), {
      kind: "failed",
      message: "Claude Code answered with an error: bad settings",
    });
  });

  it("fails, and does not throw, when the exec cannot run", async () => {
    const { exec } = recording(new Error("the machine is gone"));
    assert.deepEqual(await readClaudeCodeLimits(exec, target), {
      kind: "failed",
      message: "Claude Code could not be asked: the machine is gone",
    });
  });

  it("keeps at most 300 characters of a reason it did not write itself", async () => {
    const { exec } = recording(new Error("x".repeat(1000)));
    assert.deepEqual(await readClaudeCodeLimits(exec, target), {
      kind: "failed",
      message: `Claude Code could not be asked: ${"x".repeat(300)}`,
    });
    const said = recording({ code: 1, stdout: output(errorAnswer("usage", "y".repeat(1000))), stderr: "" });
    assert.deepEqual(await readClaudeCodeLimits(said.exec, target), {
      kind: "failed",
      message: `Claude Code answered with an error: ${"y".repeat(300)}`,
    });
    const init = recording({ code: 1, stdout: output(errorAnswer("initialize", "z".repeat(1000))), stderr: "" });
    assert.deepEqual(await readClaudeCodeLimits(init.exec, target), {
      kind: "failed",
      message: `Claude Code answered with an error: ${"z".repeat(300)}`,
    });
  });

  it("fails when the output is past the size it reads", async () => {
    const { exec } = recording({ code: 0, stdout: "x".repeat(2 * 1024 * 1024 + 1), stderr: "" });
    assert.deepEqual(await readClaudeCodeLimits(exec, target), {
      kind: "failed",
      message: "Claude Code's output is larger than this reader takes",
    });
  });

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
