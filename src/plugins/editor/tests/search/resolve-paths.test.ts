import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExecResult } from "@herdr-ade/kernel";
import { buildBatches, parseResolved, resolvePathsThroughExec } from "../../src/search/resolve-paths.ts";

/** The first existing file called `name` in `dirs`, which default to /bin, /usr/bin and the folders of PATH. */
const findProgram = (
  name: string,
  dirs: readonly string[] = ["/bin", "/usr/bin", ...(process.env["PATH"] ?? "").split(":").filter((dir) => dir !== "")],
): string | undefined => dirs.map((dir) => join(dir, name)).find((candidate) => existsSync(candidate));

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
