import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { diffTreeArgs, readCommitFiles } from "../../src/list/commit-files.ts";
import type { Exec } from "@herdr-ade/kernel";

const A = "a".repeat(40),
  B = "b".repeat(40),
  C = "c".repeat(40);

type Call = { command: string; args: string[]; options: { cwd?: string; on?: string | null } | undefined };

function fake(replies: { code: number; stdout: string; stderr?: string }[]): { exec: Exec; calls: Call[] } {
  const calls: Call[] = [];
  const queue = [...replies];
  const exec: Exec = async (command, args, options) => {
    calls.push({ command, args: args ?? [], options });
    const reply = queue.shift();
    if (!reply) throw new Error("spawn failed");
    return { stderr: "", ...reply };
  };
  return { exec, calls };
}

describe("reading a commit's files through exec", () => {
  it("runs no command for an id that is not 7 to 64 hex characters", async () => {
    const { exec, calls } = fake([]);
    const read = await readCommitFiles(exec, "/w", "box", "-abcdef0");
    assert.equal(read.kind, "failed");
    assert.equal(calls.length, 0);
  });

  it("reads the info then the files in the root on the target's machine and compares with the first parent", async () => {
    const { exec, calls } = fake([
      { code: 0, stdout: `${A}\n${B} ${C}\nMerge x\n` },
      { code: 0, stdout: "M\0a.ts\0" },
    ]);
    const read = await readCommitFiles(exec, "/w", "box", A.slice(0, 10));
    assert.deepEqual(read, {
      kind: "files",
      commit: A,
      subject: "Merge x",
      parent: B,
      merge: true,
      files: [{ status: "M", path: "a.ts" }],
      total: 1,
    });
    assert.deepEqual(
      calls.map((c) => c.options),
      [
        { cwd: "/w", on: "box" },
        { cwd: "/w", on: "box" },
      ],
    );
    assert.deepEqual(
      calls.map((c) => [c.command, ...c.args.slice(0, 1)]),
      [
        ["git", "log"],
        ["git", "diff-tree"],
      ],
    );
    assert.deepEqual(calls[1]?.args, diffTreeArgs(A, B));
  });

  it("compares a root commit with nothing", async () => {
    const { exec, calls } = fake([
      { code: 0, stdout: `${A}\n\nroot\n` },
      { code: 0, stdout: "A\0f\0" },
    ]);
    const read = await readCommitFiles(exec, "/w", null, A);
    assert.equal(read.kind === "files" ? read.parent : "failed", undefined);
    assert.deepEqual(calls[1]?.args, diffTreeArgs(A, undefined));
  });

  it("reports git's message when a command fails and the reason when exec itself fails", async () => {
    assert.deepEqual(
      await readCommitFiles(fake([{ code: 128, stdout: "", stderr: "fatal: bad object\n" }]).exec, "/w", null, A),
      { kind: "failed", reason: "fatal: bad object" },
    );
    assert.deepEqual(
      await readCommitFiles(
        fake([
          { code: 0, stdout: `${A}\n${B}\nx\n` },
          { code: 1, stdout: "", stderr: "" },
        ]).exec,
        "/w",
        null,
        A,
      ),
      { kind: "failed", reason: "git diff-tree failed" },
    );
    assert.deepEqual(await readCommitFiles(fake([]).exec, "/w", null, A), {
      kind: "failed",
      reason: "Error: spawn failed",
    });
  });

  it("reports output that is not a commit", async () => {
    assert.deepEqual(await readCommitFiles(fake([{ code: 0, stdout: "nonsense\n" }]).exec, "/w", null, A), {
      kind: "failed",
      reason: "Unexpected output from git log",
    });
  });
});

describe("reading the files of commits in a real repository", () => {
  let repo = "";
  const env = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@t",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@t",
  };
  const git = (...args: string[]): string =>
    execFileSync("git", ["-C", repo, ...args], { env, encoding: "utf8" }).trim();
  const put = (path: string, text: string | Buffer): void => {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  };
  const exec: Exec = (command, args = [], options = {}) =>
    new Promise((resolve) => {
      execFile(
        command,
        args,
        { cwd: options.cwd ?? repo, env, encoding: "utf8", maxBuffer: 1 << 26 },
        (error, stdout, stderr) => {
          resolve({ code: error === null ? 0 : typeof error.code === "number" ? error.code : 1, stdout, stderr });
        },
      );
    });
  const ids: Record<string, string> = {};

  before(() => {
    repo = realpathSync(mkdtempSync(join(tmpdir(), "commit-files-")));
    execFileSync("git", ["init", "-q", "-b", "main", repo], { env });
    put("keep.txt", "keep\n");
    put("old name.txt", "one\ntwo\nthree\nfour\nfive\nsix\n");
    git("add", ".");
    git("commit", "-q", "-m", "root");
    ids["root"] = git("rev-parse", "HEAD");
    put("src/a.ts", "export {};\n");
    put("blob.bin", Buffer.from([0, 1, 2, 3, 0, 255]));
    put("keep.txt", "keep\nmore\n");
    git("add", ".");
    git("commit", "-q", "-m", "feat: ordinary");
    ids["ordinary"] = git("rev-parse", "HEAD");
    git("checkout", "-q", "-b", "side");
    git("mv", "old name.txt", "new name.txt");
    put("new name.txt", "one\ntwo\nthree\nfour\nfive\nsix!\n");
    put("side.txt", "side\n");
    git("add", ".");
    git("commit", "-q", "-m", "side change");
    git("checkout", "-q", "main");
    put("main.txt", "main\n");
    git("add", ".");
    git("commit", "-q", "-m", "main change");
    git("merge", "-q", "--no-ff", "side", "-m", "Merge side");
    ids["merge"] = git("rev-parse", "HEAD");
  });
  after(() => rmSync(repo, { recursive: true, force: true }));

  it("lists the root commit's files as added", async () => {
    const read = await readCommitFiles(exec, repo, null, ids["root"]!);
    assert.equal(read.kind, "files");
    if (read.kind !== "files") return;
    assert.equal(read.parent, undefined);
    assert.equal(read.merge, false);
    assert.deepEqual(read.files, [
      { status: "A", path: "keep.txt" },
      { status: "A", path: "old name.txt" },
    ]);
  });

  it("lists an ordinary commit's added, modified and binary files against its parent", async () => {
    const read = await readCommitFiles(exec, repo, null, ids["ordinary"]!.slice(0, 12));
    assert.equal(read.kind, "files");
    if (read.kind !== "files") return;
    assert.equal(read.commit, ids["ordinary"]);
    assert.equal(read.subject, "feat: ordinary");
    assert.equal(read.parent, ids["root"]);
    assert.deepEqual(read.files, [
      { status: "A", path: "blob.bin" },
      { status: "M", path: "keep.txt" },
      { status: "A", path: "src/a.ts" },
    ]);
  });

  it("lists a merge's files against its first parent, with a rename and a path that holds a space", async () => {
    const read = await readCommitFiles(exec, repo, null, ids["merge"]!);
    assert.equal(read.kind, "files");
    if (read.kind !== "files") return;
    assert.equal(read.merge, true);
    assert.equal(read.parent, git("rev-parse", `${ids["merge"]}^1`));
    assert.deepEqual(read.files, [
      { status: "R", path: "new name.txt", oldPath: "old name.txt" },
      { status: "A", path: "side.txt" },
    ]);
  });
});
