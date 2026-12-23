import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listFolderFiles } from "../../src/chat-view/folder-files.ts";
import type { Exec } from "@herdr-ade/agent-port";

// The script that lists an agent's working folder, run for real in a git work tree and in a folder that is not one.

let scratch = "";
let quietGit: NodeJS.ProcessEnv = {};

before(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), "folder-files-test-")));
  // Git looks for a work tree only from the scratch folder down, so a repository above the temporary folder never counts.
  quietGit = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CEILING_DIRECTORIES: scratch,
  };
});

after(() => rmSync(scratch, { recursive: true, force: true }));

/** Herdr's exec as a real subprocess gives it. */
const realExec: Exec = (command, args = [], options) =>
  new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { env: quietGit, timeout: options?.timeout ?? 30000, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error !== null && typeof error.code !== "number") reject(error);
        else resolve({ code: typeof error?.code === "number" ? error.code : 0, stdout, stderr });
      },
    );
  });

const sorted = (answer: Awaited<ReturnType<typeof listFolderFiles>>): string[] =>
  answer.kind === "files" ? [...answer.paths].sort() : [];

describe("listing a folder for real", () => {
  it("lists the tracked and the untracked files of a git work tree and not the ignored ones", async () => {
    const repo = join(scratch, "repo");
    mkdirSync(join(repo, "src"), { recursive: true });
    writeFileSync(join(repo, "src", "tracked file.ts"), "x");
    writeFileSync(join(repo, "top.md"), "x");
    execFileSync("git", ["init", "-q"], { cwd: repo, env: quietGit });
    execFileSync("git", ["add", "src", "top.md"], { cwd: repo, env: quietGit });
    writeFileSync(join(repo, ".gitignore"), "*.log\nbuild/\n");
    writeFileSync(join(repo, "untracked.ts"), "x");
    writeFileSync(join(repo, "debug.log"), "x");
    mkdirSync(join(repo, "build"));
    writeFileSync(join(repo, "build", "out.js"), "x");
    writeFileSync(join(repo, "line\nbreak.txt"), "x");
    const answer = await listFolderFiles(realExec, { on: null, folder: repo });
    assert.deepEqual(sorted(answer), [
      ".gitignore",
      "line\nbreak.txt",
      "src/tracked file.ts",
      "top.md",
      "untracked.ts",
    ]);
    assert.equal(answer.kind === "files" && answer.cut, false);
  });

  it("lists, from a folder inside a work tree, the files below it with paths relative to it", async () => {
    const answer = await listFolderFiles(realExec, { on: null, folder: join(scratch, "repo", "src") });
    assert.deepEqual(sorted(answer), ["tracked file.ts"]);
  });

  it("lists the regular files of a folder that is not a git work tree and skips .git", async () => {
    const plain = join(scratch, "plain");
    mkdirSync(join(plain, "docs", "deep"), { recursive: true });
    mkdirSync(join(plain, ".git"));
    writeFileSync(join(plain, ".git", "HEAD"), "not a repository");
    writeFileSync(join(plain, "readme.md"), "x");
    writeFileSync(join(plain, "docs", "deep", "a b.md"), "x");
    const answer = await listFolderFiles(realExec, { on: null, folder: plain });
    assert.deepEqual(sorted(answer), ["docs/deep/a b.md", "readme.md"]);
  });

  it("says it cannot tell for a folder that does not exist", async () => {
    const answer = await listFolderFiles(realExec, { on: null, folder: join(scratch, "no-such-folder") });
    assert.equal(answer.kind, "unknown");
  });
});
