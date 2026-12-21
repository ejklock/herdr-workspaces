import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  commitHeading,
  commitInfoArgs,
  diffTreeArgs,
  isCommitId,
  parseCommitFiles,
  parseCommitInfo,
  readCommitFiles,
} from "../../src/list/commit-files.ts";
import type { Exec } from "../../src/kernel/exec.ts";

const A = "a".repeat(40),
  B = "b".repeat(40),
  C = "c".repeat(40);

describe("the commit id check", () => {
  it("accepts 7 and 64 hex characters in either case", () => {
    assert.equal(isCommitId("abcdef0"), true);
    assert.equal(isCommitId("0".repeat(64)), true);
    assert.equal(isCommitId("ABCDEF0123"), true);
  });

  it("refuses 6 characters, 65 characters, a non-hex character, a leading dash, an empty text and a non-string", () => {
    for (const value of [
      "abcdef",
      "a".repeat(65),
      "abcdefg",
      "-abcdef0",
      "--output=x",
      "",
      " abcdef0",
      "abcdef0\n",
      undefined,
      7,
      null,
    ])
      assert.equal(isCommitId(value), false, String(value));
  });
});

describe("the commit info and diff-tree arguments", () => {
  it("reads the full id, the parents and the subject of a commit", () => {
    assert.deepEqual(commitInfoArgs(A), ["log", "-n", "1", "--no-show-signature", "--format=%H%n%P%n%s", A]);
  });

  it("gives no arguments for an id that could be read as an option", () => {
    assert.equal(commitInfoArgs("-abcdef0"), undefined);
    assert.equal(commitInfoArgs("abc"), undefined);
  });

  it("compares an ordinary commit and a merge with the first parent", () => {
    assert.deepEqual(diffTreeArgs(A, B), ["diff-tree", "-r", "-z", "--name-status", "-M", "--no-commit-id", B, A]);
  });

  it("compares the root commit with nothing through --root", () => {
    assert.deepEqual(diffTreeArgs(A, undefined), [
      "diff-tree",
      "-r",
      "-z",
      "--name-status",
      "-M",
      "--no-commit-id",
      "--root",
      A,
    ]);
  });
});

describe("parsing the commit info", () => {
  it("reads one parent, no parent and two parents", () => {
    assert.deepEqual(parseCommitInfo(`${A}\n${B}\nfeat: x\n`), { id: A, parents: [B], subject: "feat: x" });
    assert.deepEqual(parseCommitInfo(`${A}\n\nroot\n`), { id: A, parents: [], subject: "root" });
    assert.deepEqual(parseCommitInfo(`${A}\n${B} ${C}\nMerge\n`), { id: A, parents: [B, C], subject: "Merge" });
  });

  it("keeps an empty subject and refuses output that is not ids", () => {
    assert.deepEqual(parseCommitInfo(`${A}\n${B}\n\n`), { id: A, parents: [B], subject: "" });
    assert.equal(parseCommitInfo("gpg: Signature made\n"), undefined);
    assert.equal(parseCommitInfo(`${A}\nnot-an-id\nx\n`), undefined);
    assert.equal(parseCommitInfo(""), undefined);
  });
});

describe("parsing the changed files", () => {
  it("reads added, modified and deleted files with a path that holds spaces", () => {
    const out = "A\0new file.txt\0M\0src/a.ts\0D\0gone.txt\0T\0link\0";
    assert.deepEqual(parseCommitFiles(out), {
      files: [
        { status: "A", path: "new file.txt" },
        { status: "M", path: "src/a.ts" },
        { status: "D", path: "gone.txt" },
        { status: "T", path: "link" },
      ],
      total: 4,
    });
  });

  it("reads a rename with its old path and a copy the same way", () => {
    assert.deepEqual(parseCommitFiles("R100\0old.txt\0new.txt\0C75\0a\0b\0M\0z\0"), {
      files: [
        { status: "R", path: "new.txt", oldPath: "old.txt" },
        { status: "C", path: "b", oldPath: "a" },
        { status: "M", path: "z" },
      ],
      total: 3,
    });
  });

  it("keeps quotes and tabs in a path as they are", () => {
    assert.deepEqual(
      parseCommitFiles('M\0say "hi".txt\0A\0tab\there\0').files.map((f) => f.path),
      ['say "hi".txt', "tab\there"],
    );
  });

  it("reads no files from empty output and drops a truncated last record", () => {
    assert.deepEqual(parseCommitFiles(""), { files: [], total: 0 });
    assert.deepEqual(parseCommitFiles("M\0a\0R100\0old\0"), { files: [{ status: "M", path: "a" }], total: 1 });
  });

  it("lists the first 1,000 of 1,001 files and keeps the total", () => {
    const out = Array.from({ length: 1001 }, (_, i) => `A\0f${i}\0`).join("");
    const parsed = parseCommitFiles(out);
    assert.equal(parsed.files.length, 1000);
    assert.equal(parsed.files.at(-1)?.path, "f999");
    assert.equal(parsed.total, 1001);
  });

  it("lists all 1,000 of 1,000 files", () => {
    const parsed = parseCommitFiles(Array.from({ length: 1000 }, (_, i) => `A\0f${i}\0`).join(""));
    assert.deepEqual([parsed.files.length, parsed.total], [1000, 1000]);
  });
});

describe("the heading of a commit's files", () => {
  it("names the short id and the subject", () => {
    assert.deepEqual(commitHeading({ id: A, subject: "feat: x", merge: false }), { title: "Commit aaaaaaa · feat: x" });
  });

  it("names only the short id while the subject is not known", () => {
    assert.deepEqual(commitHeading({ id: A, subject: "", merge: false }), { title: "Commit aaaaaaa" });
  });

  it("says a merge is compared with its first parent", () => {
    assert.deepEqual(commitHeading({ id: A, subject: "Merge x", merge: true }), {
      title: "Commit aaaaaaa · Merge x",
      note: "Merge: compared with its first parent",
    });
  });
});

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
