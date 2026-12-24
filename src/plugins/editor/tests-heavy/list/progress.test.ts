import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PROGRESS_ARGS, progressOf } from "../../src/list/progress.ts";

describe("operation in progress", () => {
  it("finds a cherry-pick left by a conflict in a real repository", () => {
    const dir = mkdtempSync(join(tmpdir(), "progress-"));
    try {
      const git = (...args: string[]) =>
        spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "-C", dir, ...args], { encoding: "utf8" });
      const file = join(dir, "f");
      git("init", "-q", "-b", "main");
      writeFileSync(file, "a\n");
      git("add", "f");
      git("commit", "-q", "-m", "base");
      git("checkout", "-q", "-b", "side");
      writeFileSync(file, "side\n");
      git("commit", "-q", "-am", "side");
      git("checkout", "-q", "main");
      writeFileSync(file, "main\n");
      git("commit", "-q", "-am", "main");
      assert.notEqual(git("cherry-pick", "side").status, 0);
      const printed = git(...PROGRESS_ARGS).stdout;
      const existing = spawnSync("ls", ["-d", "--", ...printed.split("\n").filter(Boolean)], {
        cwd: dir,
        encoding: "utf8",
      });
      assert.notEqual(existing.status, 0);
      assert.equal(progressOf(printed, existing.stdout), "cherry-pick");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
