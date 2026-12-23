import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listFolderFiles } from "../../src/chat-view/folder-files.ts";
import type { Exec, ExecResult } from "@herdr-ade/agent-port";

// Listing an agent's working folder: Herdr's `exec` is faked for the parsing and the failures; the script that lists the
// files is run for real, in a git work tree and in a folder that is not one.

const MAX_PATHS = 20_000;

type Call = { command: string; args: string[]; options: { on?: string | null; timeout?: number } | undefined };

const recordingExec = (result: ExecResult): { exec: Exec; calls: Call[] } => {
  const calls: Call[] = [];
  const exec: Exec = async (command, args = [], options) => {
    calls.push({ command, args, options });
    return result;
  };
  return { exec, calls };
};

const listed = (...paths: string[]): ExecResult => ({
  code: 0,
  stdout: paths.map((path) => `${path}\0`).join(""),
  stderr: "",
});

let scratch = "";

before(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "folder-files-test-")));
});

after(() => rmSync(scratch, { recursive: true, force: true }));

describe("reading the folder's files from the listing's output", () => {
  it("keeps a name that holds a space and one that holds a newline whole", async () => {
    const { exec } = recordingExec(listed("src/main.ts", "my notes/a b.md", "odd\nname.txt"));
    const answer = await listFolderFiles(exec, { on: null, folder: "/work" });
    assert.deepEqual(answer, { kind: "files", paths: ["src/main.ts", "my notes/a b.md", "odd\nname.txt"], cut: false });
  });

  it("keeps the first 20,000 paths and says the list was cut when there are more", async () => {
    const paths = Array.from({ length: MAX_PATHS + 1 }, (_, index) => `f${index}.ts`);
    const answer = await listFolderFiles(recordingExec(listed(...paths)).exec, { on: null, folder: "/work" });
    assert.equal(answer.kind, "files");
    if (answer.kind !== "files") return;
    assert.equal(answer.paths.length, MAX_PATHS);
    assert.equal(answer.paths[MAX_PATHS - 1], `f${MAX_PATHS - 1}.ts`);
    assert.equal(answer.cut, true);
  });

  it("does not call a list of exactly 20,000 paths cut", async () => {
    const paths = Array.from({ length: MAX_PATHS }, (_, index) => `f${index}.ts`);
    const answer = await listFolderFiles(recordingExec(listed(...paths)).exec, { on: null, folder: "/work" });
    assert.equal(answer.kind === "files" && answer.paths.length, MAX_PATHS);
    assert.equal(answer.kind === "files" && answer.cut, false);
  });

  it("drops a last path the output ended in the middle of and says the list was cut", async () => {
    const answer = await listFolderFiles(recordingExec({ code: 0, stdout: "a.ts\0b.ts\0c.t", stderr: "" }).exec, {
      on: null,
      folder: "/work",
    });
    assert.deepEqual(answer, { kind: "files", paths: ["a.ts", "b.ts"], cut: true });
  });

  describe("at the number of bytes the listing may carry", () => {
    /** The bytes the script is told to read: one more than the 4 MiB the listing keeps, so that more output than that shows. */
    const READ_LIMIT = 4 * 1024 * 1024 + 1;
    const readLimitOf = async (): Promise<number> => {
      const { exec, calls } = recordingExec(listed());
      await listFolderFiles(exec, { on: null, folder: "/work" });
      assert.equal(calls[0]?.args[4], String(READ_LIMIT));
      return READ_LIMIT;
    };

    /** NUL-ended names of 1,001 bytes each, the last one shorter, that are together exactly `bytes` long. */
    const listingOf = (bytes: number): string => {
      const whole = Math.floor(bytes / 1001);
      const names = Array.from({ length: whole }, (_, index) => `${index}`.padStart(8, "0") + "x".repeat(992) + "\0");
      const rest = bytes - whole * 1001;
      return names.join("") + (rest > 0 ? "y".repeat(rest - 1) + "\0" : "");
    };

    it("says the list was cut when it ends exactly on a name boundary at the limit", async () => {
      const limit = await readLimitOf();
      const answer = await listFolderFiles(recordingExec({ code: 0, stdout: listingOf(limit), stderr: "" }).exec, {
        on: null,
        folder: "/work",
      });
      assert.equal(answer.kind === "files" && answer.cut, true);
    });

    it("does not say the list was cut when it is one byte under the limit", async () => {
      const limit = await readLimitOf();
      const answer = await listFolderFiles(recordingExec({ code: 0, stdout: listingOf(limit - 1), stderr: "" }).exec, {
        on: null,
        folder: "/work",
      });
      assert.equal(answer.kind === "files" && answer.cut, false);
    });

    it("counts the bytes of names with accents and emoji, not their characters", async () => {
      const limit = await readLimitOf();
      // 'é' is two bytes and the emoji four, so the text is shorter than the limit in characters but exactly as long in bytes.
      const text = listingOf(limit - 7) + "é😀\0";
      assert.ok(text.length < limit);
      const answer = await listFolderFiles(recordingExec({ code: 0, stdout: text, stderr: "" }).exec, {
        on: null,
        folder: "/work",
      });
      assert.equal(answer.kind === "files" && answer.cut, true);
    });
  });

  it("lists no files for an empty output", async () => {
    const answer = await listFolderFiles(recordingExec({ code: 0, stdout: "", stderr: "" }).exec, {
      on: null,
      folder: "/work",
    });
    assert.deepEqual(answer, { kind: "files", paths: [], cut: false });
  });

  it("says it cannot tell, with the program's own words, when the listing exits with an error", async () => {
    const answer = await listFolderFiles(
      recordingExec({ code: 3, stdout: "", stderr: "cd: /gone: No such file or directory\n" }).exec,
      { on: null, folder: "/gone" },
    );
    assert.deepEqual(answer, {
      kind: "unknown",
      reason: "listing /gone exited with 3: cd: /gone: No such file or directory",
    });
  });

  it("says it cannot tell, and does not throw, when the exec rejects", async () => {
    const exec: Exec = () => Promise.reject(new Error("machine unreachable"));
    const answer = await listFolderFiles(exec, { on: "build-box", folder: "/work" });
    assert.deepEqual(answer, { kind: "unknown", reason: "listing /work failed: machine unreachable" });
  });

  it("asks on the agent's machine", async () => {
    const { exec, calls } = recordingExec(listed());
    await listFolderFiles(exec, { on: "build-box", folder: "/work" });
    assert.equal(calls[0]?.options?.on, "build-box");
    assert.equal(typeof calls[0]?.options?.timeout, "number");
  });

  it("passes the folder and the byte cap as positional arguments of a script that holds neither", async () => {
    const folder = '/work/a b "q" $(touch x) `touch y`';
    const { exec, calls } = recordingExec(listed());
    await listFolderFiles(exec, { on: null, folder });
    const [call] = calls;
    assert.ok(call !== undefined);
    assert.equal(call.command, "sh");
    const [flag, script, name, ...positional] = call.args;
    assert.equal(flag, "-c");
    assert.equal(typeof script, "string");
    assert.equal(typeof name, "string");
    assert.equal(script?.includes(folder), false);
    assert.equal(positional[0], folder);
    assert.match(positional[1] ?? "", /^[1-9][0-9]*$/);
    assert.equal(positional.length, 2);
  });
});
