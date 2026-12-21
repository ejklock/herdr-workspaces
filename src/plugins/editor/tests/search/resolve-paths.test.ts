import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Exec, ExecResult } from "../../src/kernel/exec.ts";
import { buildBatches, parseResolved, resolvePathsThroughExec } from "../../src/search/resolve-paths.ts";

/** The first existing file called `name` in `dirs`, which default to /bin, /usr/bin and the folders of PATH. */
const findProgram = (
  name: string,
  dirs: readonly string[] = ["/bin", "/usr/bin", ...(process.env["PATH"] ?? "").split(":").filter((dir) => dir !== "")],
): string | undefined => dirs.map((dir) => join(dir, name)).find((candidate) => existsSync(candidate));

const SHELLS = ["sh", "dash", "bash"].map((name) => ({ name, program: findProgram(name) }));

/** An `exec` that runs the command for real, with `sh` replaced by the shell under test, in `cwd` and with `path` as PATH when given. */
const execWith =
  (program: string, cwd?: string, path?: string): Exec =>
  async (command, args = []) => {
    const run = spawnSync(command === "sh" ? program : command, args, {
      encoding: "utf8",
      ...(cwd === undefined ? {} : { cwd }),
      ...(path === undefined ? {} : { env: { ...process.env, PATH: path } }),
    });
    return { code: run.status ?? 1, stdout: run.stdout, stderr: run.stderr };
  };

/** The busybox binary when it has the `realpath` applet. */
const BUSYBOX = ((): string | undefined => {
  const program = findProgram("busybox");
  if (program === undefined) return undefined;
  const applets = spawnSync(program, ["--list"], { encoding: "utf8" });
  return applets.status === 0 && applets.stdout.split("\n").includes("realpath") ? program : undefined;
})();

const answer = (stdout: string, code = 0): ExecResult => ({ code, stdout, stderr: "" });

describe("finding a shell on the host", () => {
  it("finds sh as an existing file", () => {
    const program = findProgram("sh");
    assert.ok(program !== undefined && existsSync(program));
  });

  it("finds a program in a later folder when an earlier one lacks it", () => {
    const root = mkdtempSync(join(tmpdir(), "resolve-paths-find-"));
    try {
      mkdirSync(join(root, "usr"));
      mkdirSync(join(root, "bin"));
      writeFileSync(join(root, "bin", "sh"), "");
      assert.equal(findProgram("sh", [join(root, "usr"), join(root, "bin")]), join(root, "bin", "sh"));
      assert.equal(findProgram("dash", [join(root, "usr"), join(root, "bin")]), undefined);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("batching paths under a byte budget", () => {
  it("makes no batch for no paths and runs no exec", async () => {
    assert.deepEqual(buildBatches([], 100), []);
    let calls = 0;
    const map = await resolvePathsThroughExec(async () => {
      calls += 1;
      return answer("");
    }, []);
    assert.equal(calls, 0);
    assert.equal(map.size, 0);
  });

  it("keeps paths that fit in one batch", () => {
    const batches = buildBatches(["/a", "/b", "/c"], 100);
    assert.equal(batches.length, 1);
    assert.deepEqual(batches[0]?.paths, ["/a", "/b", "/c"]);
  });

  it("passes the paths as arguments after the script, never inside it", () => {
    const [batch] = buildBatches(["/a b", "/$(x)"], 100);
    assert.deepEqual(batch?.args.slice(0, 1), ["-c"]);
    assert.deepEqual(batch?.args.slice(3), ["/a b", "/$(x)"]);
    assert.ok(!(batch?.args[1] ?? "").includes("/a b"));
  });

  it("keeps a budget exactly reached in one batch and splits one byte over", () => {
    // each path costs its bytes plus one separator: "/a" and "/b" cost 3 each
    assert.equal(buildBatches(["/a", "/b"], 6).length, 1);
    assert.equal(buildBatches(["/a", "/b"], 5).length, 2);
  });

  it("counts bytes, not characters", () => {
    // "/é" is 3 bytes plus one separator
    assert.equal(buildBatches(["/é", "/è"], 8).length, 1);
    assert.equal(buildBatches(["/é", "/è"], 7).length, 2);
  });

  it("gives a path longer than the budget a batch of its own", () => {
    const batches = buildBatches(["/a", "/long-long-long", "/b"], 6);
    assert.deepEqual(
      batches.map((b) => b.paths),
      [["/a"], ["/long-long-long"], ["/b"]],
    );
  });

  it("lists a repeated path once", () => {
    assert.deepEqual(
      buildBatches(["/a", "/a"], 100).map((b) => b.paths),
      [["/a"]],
    );
  });

  it("sends an absolute path as it is and a relative one behind ./, while paths keeps the names as listed", () => {
    const [batch] = buildBatches(["/abs/a.txt", "a.txt", "-x", "d/-y"], 100);
    assert.deepEqual(batch?.paths, ["/abs/a.txt", "a.txt", "-x", "d/-y"]);
    assert.deepEqual(batch?.args.slice(3), ["/abs/a.txt", "./a.txt", "./-x", "./d/-y"]);
  });

  it("never sends -- as an argument after the script", () => {
    const batches = buildBatches(["/a", "--", "-x", "--help"], 100);
    for (const batch of batches) assert.ok(!batch.args.slice(3).includes("--"));
  });

  it("never sends an empty path, which ./ would turn into the working folder", () => {
    assert.deepEqual(
      buildBatches(["", "/a"], 100).map((b) => b.paths),
      [["/a"]],
    );
    assert.deepEqual(buildBatches([""], 100), []);
  });
});

describe("reading the answer of a batch", () => {
  it("maps each path to the record at its position", () => {
    assert.deepEqual(
      [...parseResolved(["/l", "/f"], "/real\n/f\n")],
      [
        ["/l", "/real"],
        ["/f", "/f"],
      ],
    );
  });

  it("leaves out a path whose record is empty", () => {
    assert.deepEqual([...parseResolved(["/a", "/b"], "\n/b\n")], [["/b", "/b"]]);
  });

  it("leaves out every path when there are fewer records than paths", () => {
    assert.equal(parseResolved(["/a", "/b", "/c"], "/x\n/y\n").size, 0);
  });

  it("leaves out every path when there are more records than paths", () => {
    assert.equal(parseResolved(["/a"], "/x\n/y\n").size, 0);
  });
});

describe("resolving paths through exec", () => {
  it("answers for no path when exec rejects", async () => {
    const map = await resolvePathsThroughExec(async () => {
      throw new Error("no shell");
    }, ["/a", "/b"]);
    assert.equal(map.size, 0);
  });

  it("leaves out the paths of a batch whose shell exits non-zero, and still reads the others", async () => {
    const replies = [answer("/x\n", 1), answer("/y\n")];
    const map = await resolvePathsThroughExec(async () => replies.shift() ?? answer(""), ["/a", "/b"], 3);
    assert.deepEqual([...map], [["/b", "/y"]]);
  });

  it("leaves out the paths of a batch that answers fewer or more records than paths, and still reads the others", async () => {
    const replies = [answer("/x\n"), answer("/y\n/z\n/w\n"), answer("/d2\n")];
    const map = await resolvePathsThroughExec(
      async () => replies.shift() ?? answer(""),
      ["/a", "/a2", "/b", "/c", "/d"],
      7,
    );
    assert.deepEqual([...map], [["/d", "/d2"]]);
  });

  it("leaves out a path whose record is empty", async () => {
    const map = await resolvePathsThroughExec(async () => answer("\n/y\n"), ["/a", "/b"]);
    assert.deepEqual([...map], [["/b", "/y"]]);
  });

  it("never sends a path holding a line break and answers nothing for it", async () => {
    const sent: string[] = [];
    const map = await resolvePathsThroughExec(
      async (_c, args = []) => {
        sent.push(...args.slice(3));
        return answer("/y\n");
      },
      ["/a\nb", "/b"],
    );
    assert.deepEqual(sent, ["/b"]);
    assert.deepEqual([...map], [["/b", "/y"]]);
  });
});

const shOnBusybox = SHELLS.find((shell) => shell.name === "sh")?.program;
describe(
  "under sh with busybox's realpath first on PATH",
  { skip: BUSYBOX === undefined || shOnBusybox === undefined ? "busybox has no realpath applet here" : false },
  () => {
    /** A temporary tree with a `bin` folder whose `realpath` is busybox, and the PATH that puts it first. */
    const make = (): { root: string; path: string; done: () => void } => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), "resolve-paths-busybox-")));
      mkdirSync(join(root, "bin"));
      symlinkSync(BUSYBOX as string, join(root, "bin", "realpath"));
      return {
        root,
        path: `${join(root, "bin")}:${process.env["PATH"] ?? ""}`,
        done: () => rmSync(root, { recursive: true, force: true }),
      };
    };
    const run = shOnBusybox as string;

    it("resolves two symlinks in one batch", async () => {
      const { root, path, done } = make();
      try {
        writeFileSync(join(root, "real.txt"), "x");
        symlinkSync(join(root, "real.txt"), join(root, "link1"));
        symlinkSync(join(root, "real.txt"), join(root, "link2"));
        const map = await resolvePathsThroughExec(execWith(run, undefined, path), [
          join(root, "link1"),
          join(root, "link2"),
        ]);
        assert.equal(map.get(join(root, "link1")), join(root, "real.txt"));
        assert.equal(map.get(join(root, "link2")), join(root, "real.txt"));
      } finally {
        done();
      }
    });

    it("answers both links and none for a path in a missing folder between them", async () => {
      const { root, path, done } = make();
      try {
        writeFileSync(join(root, "real.txt"), "x");
        symlinkSync(join(root, "real.txt"), join(root, "link1"));
        symlinkSync(join(root, "real.txt"), join(root, "link2"));
        const missing = join(root, "nodir", "x.txt");
        const map = await resolvePathsThroughExec(execWith(run, undefined, path), [
          join(root, "link1"),
          missing,
          join(root, "link2"),
        ]);
        assert.equal(map.get(join(root, "link1")), join(root, "real.txt"));
        assert.equal(map.has(missing), false);
        assert.equal(map.get(join(root, "link2")), join(root, "real.txt"));
      } finally {
        done();
      }
    });

    it("resolves a relative name that starts with a dash against the working folder", async () => {
      const { root, path, done } = make();
      try {
        writeFileSync(join(root, "-dash.txt"), "x");
        const map = await resolvePathsThroughExec(execWith(run, root, path), ["-dash.txt"]);
        assert.equal(map.get("-dash.txt"), join(root, "-dash.txt"));
      } finally {
        done();
      }
    });
  },
);

for (const { name, program } of SHELLS) {
  if (program === undefined) {
    describe(`under ${name} on a temporary tree`, { skip: `${name} is not installed` }, () => {});
    continue;
  }
  describe(`under ${name} on a temporary tree`, () => {
    const make = (): { root: string; done: () => void } => {
      const root = realpathSync(mkdtempSync(join(tmpdir(), "resolve-paths-")));
      return { root, done: () => rmSync(root, { recursive: true, force: true }) };
    };

    it("resolves a symlink to its target and a plain file to itself", async () => {
      const { root, done } = make();
      try {
        mkdirSync(join(root, "d"));
        writeFileSync(join(root, "d", "real.txt"), "x");
        symlinkSync(join(root, "d", "real.txt"), join(root, "link.txt"));
        const map = await resolvePathsThroughExec(execWith(program), [
          join(root, "link.txt"),
          join(root, "d", "real.txt"),
        ]);
        assert.equal(map.get(join(root, "link.txt")), join(root, "d", "real.txt"));
        assert.equal(map.get(join(root, "d", "real.txt")), join(root, "d", "real.txt"));
      } finally {
        done();
      }
    });

    it("leaves out a path in a missing folder and keeps the good paths on either side right", async () => {
      const { root, done } = make();
      try {
        writeFileSync(join(root, "real.txt"), "x");
        writeFileSync(join(root, "plain.txt"), "x");
        symlinkSync(join(root, "real.txt"), join(root, "link.txt"));
        const missing = join(root, "nodir", "x.txt");
        const map = await resolvePathsThroughExec(execWith(program), [
          join(root, "link.txt"),
          missing,
          join(root, "plain.txt"),
        ]);
        assert.equal(map.get(join(root, "link.txt")), join(root, "real.txt"));
        assert.equal(map.has(missing), false);
        assert.equal(map.get(join(root, "plain.txt")), join(root, "plain.txt"));
      } finally {
        done();
      }
    });

    it("never gives a path with a space, quote, dollar, leading dash or line break another path's answer", async () => {
      const { root, done } = make();
      try {
        const names = ["a b.txt", "it's.txt", "$HOME.txt", "-dash.txt", "line\nbreak.txt", "`tick`.txt", "plain.txt"];
        const files = names.map((name) => join(root, name));
        for (const file of files) writeFileSync(file, "x");
        const target = join(root, "target.txt");
        writeFileSync(target, "x");
        symlinkSync(target, join(root, "to target.txt"));
        const all = [...files, join(root, "to target.txt")];
        const map = await resolvePathsThroughExec(execWith(program), all);
        for (const file of files) assert.equal(map.get(file), file.includes("\n") ? undefined : file);
        assert.equal(map.get(join(root, "to target.txt")), target);
        // a relative name that starts with a dash is not read as an option
        const relative = await resolvePathsThroughExec(execWith(program, root), ["-dash.txt"]);
        assert.equal(relative.get("-dash.txt"), join(root, "-dash.txt"));
      } finally {
        done();
      }
    });

    it("answers each good path and none for the failing one wherever it stands in the batch", async () => {
      const { root, done } = make();
      try {
        writeFileSync(join(root, "real.txt"), "x");
        symlinkSync(join(root, "real.txt"), join(root, "a-link.txt"));
        symlinkSync(join(root, "real.txt"), join(root, "z-link.txt"));
        const link1 = join(root, "a-link.txt");
        const link2 = join(root, "z-link.txt");
        const bad = join(root, "nodir", "x.txt");
        const real = join(root, "real.txt");
        for (const batch of [
          [link1, bad, link2],
          [bad, link1, link2],
          [link1, link2, bad],
        ]) {
          const map = await resolvePathsThroughExec(execWith(program), batch);
          assert.deepEqual(
            batch.map((p) => map.get(p)),
            batch.map((p) => (p === bad ? undefined : real)),
          );
        }
      } finally {
        done();
      }
    });

    describe("with a symlink whose target name ends in a line break", () => {
      const withBreakLink = (): {
        root: string;
        link: string;
        target: string;
        plain: string;
        bad: string;
        done: () => void;
      } => {
        const { root, done } = make();
        const target = join(root, "t\n");
        writeFileSync(target, "x");
        writeFileSync(join(root, "t"), "x");
        const plain = join(root, "plain.txt");
        writeFileSync(plain, "x");
        const link = join(root, "link-to-break");
        symlinkSync(target, link);
        return { root, link, target, plain, bad: join(root, "nodir", "x.txt"), done };
      };

      it("never answers the name without the line break when the link ends an otherwise good batch", async () => {
        const { root, link, target, plain, done } = withBreakLink();
        try {
          const map = await resolvePathsThroughExec(execWith(program), [plain, link]);
          assert.equal(map.get(plain), plain);
          assert.ok([undefined, target].includes(map.get(link)), `got ${JSON.stringify(map.get(link))}`);
          assert.notEqual(map.get(link), join(root, "t"));
        } finally {
          done();
        }
      });

      it("never answers the name without the line break when the link stands beside a failing path", async () => {
        const { root, link, target, plain, bad, done } = withBreakLink();
        try {
          const map = await resolvePathsThroughExec(execWith(program), [link, bad, plain]);
          assert.equal(map.get(plain), plain);
          assert.equal(map.has(bad), false);
          assert.ok([undefined, target].includes(map.get(link)), `got ${JSON.stringify(map.get(link))}`);
          assert.notEqual(map.get(link), join(root, "t"));
        } finally {
          done();
        }
      });
    });
  });
}
