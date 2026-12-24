import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Exec } from "@herdr-ade/kernel";
import { fileTreeAdapters, type FileTreeEffects } from "../../src/ui/file-tree/effects.ts";

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };

const spawn: Exec = async (command, args = [], options) => {
  const r = spawnSync(command, args, { cwd: options?.cwd, encoding: "utf8", env: ENV });
  return { code: r.status ?? 1, stdout: r.stdout, stderr: r.stderr };
};

/** The machine itself for the listing and the marks; Herdr's own calls are not reached. */
const effects = { exec: spawn, isWindows: () => false } as unknown as FileTreeEffects;

/** Runs the body in a fresh folder, removing it after. */
async function inFolder(body: (dir: string) => Promise<void>): Promise<void> {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "listing-")));
  try {
    await body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** What one refresh of the tree of `root`, with these folders open, answers. */
async function refreshed(root: string, folders: string[] = []) {
  const answer = await fileTreeAdapters(effects).refresh({ type: "refresh", context: "c", root, on: null, folders });
  assert.equal(answer.type, "refreshed");
  return answer as Extract<typeof answer, { type: "refreshed" }>;
}

describe("the listing by the machine's own shell", () => {
  it("lists the root and every open folder with any name, leaves .git out, and names a folder that is gone", async () => {
    await inFolder(async (dir) => {
      for (const folder of [".git", "a b", "empty"]) mkdirSync(join(dir, folder));
      writeFileSync(join(dir, ".hidden"), "");
      writeFileSync(join(dir, "="), "");
      writeFileSync(join(dir, "a b", "ação\n%s.ts"), "");
      symlinkSync(join(dir, "nowhere"), join(dir, "a b", "broken"));
      symlinkSync(join(dir, "empty"), join(dir, "a b", "link"));
      const { listings } = await refreshed(dir, ["a b", "gone", "empty"]);
      const found = listings.map((l) =>
        "error" in l ? [l.path, l.error] : [l.path, l.entries.map((e) => `${e.dir ? "d" : "f"} ${e.name}`).sort()],
      );
      assert.deepEqual(found, [
        ["", ["d a b", "d empty", "f .hidden", "f ="]],
        ["a b", ["f ação\n%s.ts", "f broken", "f link"]],
        ["gone", "Error: Cannot list this folder"],
        ["empty", []],
      ]);
    });
  });

  it("stops each folder at one entry more than the tree shows, so a large one hides no other", async () => {
    await inFolder(async (dir) => {
      for (const folder of ["large", "small"]) mkdirSync(join(dir, folder));
      for (let i = 0; i < 510; i++) writeFileSync(join(dir, "large", `f${i}`), "");
      writeFileSync(join(dir, "small", "a"), "");
      const { listings } = await refreshed(dir, ["large", "small"]);
      assert.deepEqual(
        listings.map((l) => ("entries" in l ? l.entries.length : l.error)),
        [2, 501, 1],
      );
    });
  });

  it("fails the refresh of a root that is gone", async () => {
    await inFolder(async (dir) => {
      await assert.rejects(refreshed(join(dir, "gone")), /Cannot list this folder/);
    });
  });
});

describe("the marks by the machine's own git", () => {
  it("say the git folder is inside a repository's top, and outside its subfolder and a linked worktree", async () => {
    await inFolder(async (dir) => {
      const top = join(dir, "main");
      mkdirSync(join(top, "sub"), { recursive: true });
      const git = (...args: string[]): string =>
        execFileSync("git", ["-C", top, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
          encoding: "utf8",
          stdio: "pipe",
          env: ENV,
        });
      git("init", "-q", "-b", "main");
      git("commit", "-q", "--allow-empty", "-m", "first");
      git("worktree", "add", "-q", join(dir, "linked"));
      writeFileSync(join(top, "new.ts"), "");
      const answers = await Promise.all([refreshed(top), refreshed(join(top, "sub")), refreshed(join(dir, "linked"))]);
      assert.deepEqual(
        answers.map((answer) => answer.gitInside),
        [true, false, false],
      );
      const file = join(top, "new.ts");
      assert.ok(answers[0]?.marks[file]);
      assert.equal(answers[1]?.marks[file], answers[0]?.marks[file]);
    });
  });
});
