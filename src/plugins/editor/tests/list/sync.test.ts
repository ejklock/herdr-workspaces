import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  NETWORK_TIMEOUT,
  fetchArgs,
  pickRemote,
  publishArgs,
  pullArgs,
  pushArgs,
  parseRemotes,
} from "../../src/list/sync.ts";
import { failureMessage } from "../../src/kernel/git.ts";

describe("sync argument builders", () => {
  it("builds the fetch, pull and push commands", () => {
    assert.deepEqual(fetchArgs(), ["fetch", "--prune"]);
    assert.deepEqual(pullArgs(), ["pull", "--no-rebase"]);
    assert.deepEqual(pushArgs(), ["push"]);
  });

  it("publishes by full refs and tracks the remote branch", () => {
    assert.deepEqual(publishArgs("feat/x", "origin"), [
      "push",
      "-u",
      "--",
      "origin",
      "refs/heads/feat/x:refs/heads/feat/x",
    ]);
  });

  it("keeps a branch named with a leading dash inside the refspec", () => {
    assert.deepEqual(publishArgs("-x", "origin"), ["push", "-u", "--", "origin", "refs/heads/-x:refs/heads/-x"]);
  });

  it("allows two minutes for a network command", () => {
    assert.equal(NETWORK_TIMEOUT, 120000);
  });
});

describe("sync failure message", () => {
  it("shows stderr, stdout or both, trimmed", () => {
    assert.equal(failureMessage({ code: 1, stdout: "", stderr: " err \n" }), "err");
    assert.equal(failureMessage({ code: 1, stdout: "\nout\n", stderr: "" }), "out");
    assert.equal(failureMessage({ code: 1, stdout: "out\n", stderr: "err\n" }), "err\nout");
  });

  it("names the exit code when git printed nothing", () => {
    assert.match(failureMessage({ code: 128, stdout: " ", stderr: "" }), /128/);
  });
});

describe("sync remote pick", () => {
  it("prefers origin, else the only remote, else none", () => {
    assert.equal(pickRemote(["origin", "fork"]), "origin");
    assert.equal(pickRemote(["fork"]), "fork");
    assert.equal(pickRemote(["a", "b"]), undefined);
    assert.equal(pickRemote([]), undefined);
  });

  it("reads the remote list dropping empty lines and trimming", () => {
    assert.deepEqual(parseRemotes("origin\n\n  fork \r\n"), ["origin", "fork"]);
    assert.deepEqual(parseRemotes(""), []);
  });
});

describe("sync against real git", () => {
  const env = { ...process.env, LC_ALL: "C", GIT_TERMINAL_PROMPT: "0" };
  const git = (dir: string, ...args: string[]) =>
    execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
      encoding: "utf8",
      stdio: "pipe",
      env,
    });

  it("publishing a new branch sets its upstream to the remote branch", () => {
    const base = mkdtempSync(join(tmpdir(), "sync-"));
    try {
      const bare = join(base, "origin.git"),
        work = join(base, "work");
      execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare], { env });
      execFileSync("git", ["clone", "-q", bare, work], { env, stdio: "pipe" });
      git(work, "switch", "-q", "-c", "feat/x");
      git(work, "commit", "-q", "--allow-empty", "-m", "one");
      git(work, ...publishArgs("feat/x", "origin"));
      assert.equal(git(work, "rev-parse", "--abbrev-ref", "feat/x@{upstream}").trim(), "origin/feat/x");
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("pull without rebase merges a diverged branch", () => {
    const base = mkdtempSync(join(tmpdir(), "sync-"));
    try {
      const bare = join(base, "origin.git"),
        a = join(base, "a"),
        b = join(base, "b");
      execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare], { env });
      execFileSync("git", ["clone", "-q", bare, a], { env, stdio: "pipe" });
      writeFileSync(join(a, "f"), "1\n");
      git(a, "add", "f");
      git(a, "commit", "-q", "-m", "root");
      git(a, "push", "-q", "-u", "origin", "HEAD:main");
      execFileSync("git", ["clone", "-q", bare, b], { env, stdio: "pipe" });
      writeFileSync(join(a, "a.txt"), "a\n");
      git(a, "add", "a.txt");
      git(a, "commit", "-q", "-m", "from a");
      git(a, ...pushArgs());
      writeFileSync(join(b, "b.txt"), "b\n");
      git(b, "add", "b.txt");
      git(b, "commit", "-q", "-m", "from b");
      git(b, ...fetchArgs());
      git(b, ...pullArgs());
      assert.equal(git(b, "rev-list", "--parents", "-n", "1", "HEAD").trim().split(" ").length, 3);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("a conflicting pull fails with git's conflict in the message", () => {
    const base = mkdtempSync(join(tmpdir(), "sync-"));
    try {
      const bare = join(base, "origin.git"),
        a = join(base, "a"),
        b = join(base, "b");
      execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare], { env });
      execFileSync("git", ["clone", "-q", bare, a], { env, stdio: "pipe" });
      writeFileSync(join(a, "f"), "1\n");
      git(a, "add", "f");
      git(a, "commit", "-q", "-m", "root");
      git(a, "push", "-q", "-u", "origin", "HEAD:main");
      execFileSync("git", ["clone", "-q", bare, b], { env, stdio: "pipe" });
      writeFileSync(join(a, "f"), "from a\n");
      git(a, "commit", "-q", "-am", "a");
      git(a, ...pushArgs());
      writeFileSync(join(b, "f"), "from b\n");
      git(b, "commit", "-q", "-am", "b");
      const r = spawnSync("git", ["-C", b, "-c", "user.name=t", "-c", "user.email=t@t", ...pullArgs()], {
        encoding: "utf8",
        env,
      });
      assert.notEqual(r.status, 0);
      assert.match(failureMessage({ code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr }), /CONFLICT/);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });

  it("publishing to a remote named like an option sets its upstream and forces nothing", () => {
    const base = mkdtempSync(join(tmpdir(), "sync-"));
    try {
      const bare = join(base, "origin.git"),
        work = join(base, "work");
      execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare], { env });
      execFileSync("git", ["init", "-q", "-b", "feat", work], { env });
      git(work, "remote", "add", "--", "--force", bare);
      git(work, "commit", "-q", "--allow-empty", "-m", "one");
      git(work, ...publishArgs("feat", "--force"));
      assert.equal(git(work, "rev-parse", "--abbrev-ref", "feat@{upstream}").trim(), "--force/feat");
      const first = git(work, "rev-parse", "HEAD").trim();
      git(work, "commit", "-q", "--amend", "--allow-empty", "-m", "rewritten");
      const r = spawnSync("git", ["-C", work, ...publishArgs("feat", "--force")], { encoding: "utf8", env });
      assert.notEqual(r.status, 0);
      assert.equal(git(bare, "rev-parse", "refs/heads/feat").trim(), first);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
