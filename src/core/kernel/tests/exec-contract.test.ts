import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Exec, ExecResult } from "@herdr-ade/kernel";

// The signature each plugin declares for itself today, copied as written there. The kernel's `Exec` stands in for
// Herdr's `exec` in each of them, and a function written against any of them stands in for the kernel's.
type EditorExec = (
  command: string,
  args?: string[],
  options?: { cwd?: string; on?: string | null; timeout?: number },
) => Promise<{ code: number; stdout: string; stderr: string }>;
type BrowserExec = (
  command: string,
  args?: string[],
  options?: { cwd?: string; timeout?: number },
) => Promise<{ code: number; stdout: string; stderr: string }>;
type UsageReaderExec = (
  command: string,
  args?: string[],
  options?: { on?: string | null; timeout?: number },
) => Promise<{ code: number; stdout: string; stderr: string }>;

const finished: ExecResult = { code: 0, stdout: "out", stderr: "" };
const herdrExec: Exec = async () => finished;
const editor: EditorExec = async () => finished;
const browser: BrowserExec = async () => finished;
const usageReader: UsageReaderExec = async () => finished;

describe("the exec contract", () => {
  it("is what Herdr's exec supplies to the editor, the browser and the usage reader", async () => {
    const forEditor: EditorExec = herdrExec;
    const forBrowser: BrowserExec = herdrExec;
    const forUsageReader: UsageReaderExec = herdrExec;
    assert.deepEqual(await forEditor("git", ["status"], { cwd: "/r", on: "box", timeout: 5 }), finished);
    assert.deepEqual(await forBrowser("chrome", [], { cwd: "/r", timeout: 5 }), finished);
    assert.deepEqual(await forUsageReader("sh", ["-c", "x"], { on: null, timeout: 5 }), finished);
  });

  it("accepts a function written against any of the three plugin signatures", async () => {
    const all: Exec[] = [editor, browser, usageReader];
    assert.deepEqual(await Promise.all(all.map((exec) => exec("true"))), [finished, finished, finished]);
  });

  it("records the arguments and options a caller passes, so a call may leave out either", async () => {
    const seen: unknown[] = [];
    const exec: Exec = async (command, args, options) => {
      seen.push([command, args, options]);
      return finished;
    };
    await exec("ls");
    await exec("ls", ["-a"]);
    await exec("ls", ["-a"], { on: null });
    assert.deepEqual(seen, [
      ["ls", undefined, undefined],
      ["ls", ["-a"], undefined],
      ["ls", ["-a"], { on: null }],
    ]);
  });

  it("refuses an option no plugin passes", async () => {
    // @ts-expect-error `env` is not an option of the contract
    await herdrExec("ls", [], { env: {} });
  });
});
