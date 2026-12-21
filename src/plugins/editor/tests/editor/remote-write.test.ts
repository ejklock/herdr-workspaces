import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { posixCksum, writeRemoteText, type RemoteWrite } from "../../src/editor/remote-write.ts";
import type { Exec } from "@herdr-ade/kernel";

type Call = { command: string; args: string[]; on: string | null | undefined; timeout: number | undefined };

/** The arguments before the base64 chunks: `-c`, the script, `sh`, the path and the expected checksum. */
const FIXED_ARGUMENTS = 5;

let dir = "";
let wrappers = "";
let calls: Call[] = [];

/** An exec that runs the command on this computer's real `sh` in the test folder, whatever machine it is asked for. */
const exec: Exec = (command, args = [], options) => {
  calls.push({ command, args, on: options?.on, timeout: options?.timeout });
  return new Promise((resolve) => {
    execFile(command, args, { cwd: dir, maxBuffer: 64 * 1024 * 1024, encoding: "utf8" }, (error, stdout, stderr) => {
      const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
      resolve({ code, stdout, stderr });
    });
  });
};

/** An exec as above, with the wrappers' folder first on the PATH. */
const withWrappers =
  (): Exec =>
  (command, args = []) =>
    new Promise((resolve) => {
      const env = { ...process.env, PATH: `${wrappers}:${process.env["PATH"]}` };
      execFile(command, args, { cwd: dir, env, encoding: "utf8" }, (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
        resolve({ code, stdout, stderr });
      });
    });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "remote-write-"));
  wrappers = await mkdtemp(join(tmpdir(), "remote-write-bin-"));
  calls = [];
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
  await rm(wrappers, { recursive: true, force: true });
});

const write = (path: string, text: string, expected: string | null): RemoteWrite => ({
  machine: "box",
  path,
  text,
  expected,
});

describe("replacing a file that holds the expected text", () => {
  it("writes the new text and keeps the file's mode", async () => {
    const path = join(dir, "a.txt");
    await writeFile(path, "old\n");
    await chmod(path, 0o640);
    assert.equal(await writeRemoteText(exec, write(path, "new\n", "old\n")), "written");
    assert.equal(await readFile(path, "utf8"), "new\n");
    assert.equal((await stat(path)).mode & 0o777, 0o640);
  });

  it("runs on the machine it was asked for", async () => {
    const path = join(dir, "a.txt");
    await writeFile(path, "old");
    await writeRemoteText(exec, write(path, "new", "old"));
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.command, "sh");
    assert.equal(calls[0]?.on, "box");
  });

  it("writes empty text", async () => {
    const path = join(dir, "a.txt");
    await writeFile(path, "old");
    assert.equal(await writeRemoteText(exec, write(path, "", "old")), "written");
    assert.equal(await readFile(path, "utf8"), "");
  });

  it("replaces an empty file", async () => {
    const path = join(dir, "a.txt");
    await writeFile(path, "");
    assert.equal(await writeRemoteText(exec, write(path, "text", "")), "written");
    assert.equal(await readFile(path, "utf8"), "text");
  });

  it("leaves no temporary file behind", async () => {
    const path = join(dir, "a.txt");
    await writeFile(path, "old");
    await writeRemoteText(exec, write(path, "new", "old"));
    assert.deepEqual(await readdir(dir), ["a.txt"]);
  });
});

describe("a file that changed", () => {
  it("is left untouched and reported as a conflict, with no temporary file", async () => {
    const path = join(dir, "a.txt");
    await writeFile(path, "someone else wrote this");
    assert.equal(await writeRemoteText(exec, write(path, "new", "old")), "conflict");
    assert.equal(await readFile(path, "utf8"), "someone else wrote this");
    assert.deepEqual(await readdir(dir), ["a.txt"]);
  });

  it("is a conflict when only a byte differs", async () => {
    const path = join(dir, "a.txt");
    await writeFile(path, "abd");
    assert.equal(await writeRemoteText(exec, write(path, "new", "abc")), "conflict");
    assert.equal(await readFile(path, "utf8"), "abd");
  });

  it("is a conflict when the file was expected absent but exists", async () => {
    const path = join(dir, "a.txt");
    await writeFile(path, "there");
    assert.equal(await writeRemoteText(exec, write(path, "new", null)), "conflict");
    assert.equal(await readFile(path, "utf8"), "there");
    assert.deepEqual(await readdir(dir), ["a.txt"]);
  });

  it("is a conflict when the file was deleted but a text was expected", async () => {
    const path = join(dir, "a.txt");
    assert.equal(await writeRemoteText(exec, write(path, "new", "old")), "conflict");
    assert.deepEqual(await readdir(dir), []);
  });
});

describe("a file that cannot be read", () => {
  it("is a failure with the reason, not a conflict, for a folder at the path, and leaves no temporary file", async () => {
    const path = join(dir, "folder");
    await mkdir(path);
    await assert.rejects(writeRemoteText(exec, write(path, "new", "old")), (error: Error) => {
      assert.match(error.message, /directory/i);
      return true;
    });
    assert.deepEqual(await readdir(dir), ["folder"]);
  });

  it("is a failure, not a conflict, for a file its reader may not read, and leaves it untouched", async (context) => {
    if (process.getuid?.() === 0) return context.skip("root reads every file");
    const path = join(dir, "secret.txt");
    await writeFile(path, "old");
    await chmod(path, 0o200);
    await assert.rejects(writeRemoteText(exec, write(path, "new", "old")));
    await chmod(path, 0o600);
    assert.equal(await readFile(path, "utf8"), "old");
    assert.deepEqual(await readdir(dir), ["secret.txt"]);
  });
});

describe("the order of the replacement", () => {
  /** An exec whose PATH starts with wrappers that note each `chmod`, `cksum` and `mv` run, then run the real tool. */
  async function noting(): Promise<{ run: Exec; seen: () => Promise<string[]> }> {
    const log = join(wrappers, "log");
    for (const tool of ["chmod", "cksum", "mv"]) {
      const wrapper = join(wrappers, tool);
      await writeFile(wrapper, `#!/bin/sh\necho ${tool} >> "${log}"\nPATH=${process.env["PATH"]} exec ${tool} "$@"\n`);
      await chmod(wrapper, 0o755);
    }
    const seen = async (): Promise<string[]> =>
      (await readFile(log, "utf8").catch(() => "")).split("\n").filter(Boolean);
    return { run: withWrappers(), seen };
  }

  it("sets the mode before the file is compared, so that only the rename follows the compare", async () => {
    const path = join(dir, "a.txt");
    await writeFile(path, "old");
    const { run, seen } = await noting();
    assert.equal(await writeRemoteText(run, write(path, "new", "old")), "written");
    assert.deepEqual(await seen(), ["chmod", "cksum", "mv"]);
  });

  it("makes no replacement when the compare finds another text", async () => {
    const path = join(dir, "a.txt");
    await writeFile(path, "theirs");
    const { run, seen } = await noting();
    assert.equal(await writeRemoteText(run, write(path, "new", "old")), "conflict");
    assert.deepEqual(await seen(), ["chmod", "cksum"]);
    assert.equal(await readFile(path, "utf8"), "theirs");
  });
});

describe("a command that is stopped", () => {
  /** An exec whose `chmod` sends `signal` to the script and returns, so the script is stopped with its temporary file made. */
  async function stoppedBy(signal: string): Promise<Exec> {
    await writeFile(join(wrappers, "chmod"), `#!/bin/sh\nkill -s ${signal} "$PPID"\nexit 0\n`);
    await chmod(join(wrappers, "chmod"), 0o755);
    return withWrappers();
  }

  for (const signal of ["HUP", "INT", "TERM"]) {
    it(`on ${signal} fails, leaves the file as it was and removes the temporary file`, async () => {
      const path = join(dir, "a.txt");
      await writeFile(path, "old");
      const stopped = await stoppedBy(signal);
      await assert.rejects(writeRemoteText(stopped, write(path, "new", "old")));
      assert.equal(await readFile(path, "utf8"), "old");
      assert.deepEqual(await readdir(dir), ["a.txt"]);
    });
  }

  it("on TERM while the temporary file is being made fails, leaves the file as it was and removes the temporary file", async () => {
    const path = join(dir, "a.txt");
    await writeFile(path, "old");
    await writeFile(
      join(wrappers, "mktemp"),
      `#!/bin/sh\nmade=$(PATH=${process.env["PATH"]} mktemp "$@") || exit 1\nkill -s TERM "$PPID"\nsleep 1\nprintf '%s\\n' "$made"\n`,
    );
    await chmod(join(wrappers, "mktemp"), 0o755);
    await assert.rejects(writeRemoteText(withWrappers(), write(path, "new", "old")));
    assert.equal(await readFile(path, "utf8"), "old");
    assert.deepEqual(await readdir(dir), ["a.txt"]);
  });
});

describe("creating a file", () => {
  it("creates an absent file when none was expected", async () => {
    const path = join(dir, "new.txt");
    assert.equal(await writeRemoteText(exec, write(path, "fresh", null)), "written");
    assert.equal(await readFile(path, "utf8"), "fresh");
    assert.deepEqual(await readdir(dir), ["new.txt"]);
  });

  it("creates the file readable by others as the umask allows, not private", async () => {
    const path = join(dir, "new.txt");
    await writeRemoteText(exec, write(path, "fresh", null));
    const umask = spawnSync("sh", ["-c", "umask"], { encoding: "utf8" }).stdout.trim();
    assert.equal((await stat(path)).mode & 0o777, 0o666 & ~parseInt(umask, 8));
  });
});

describe("a link", () => {
  it("writes the file it points to and stays a link", async () => {
    const real = join(dir, "real.txt");
    const link = join(dir, "link.txt");
    await writeFile(real, "old");
    await symlink("real.txt", link);
    assert.equal(await writeRemoteText(exec, write(link, "new", "old")), "written");
    assert.equal((await lstat(link)).isSymbolicLink(), true);
    assert.equal(await readlink(link), "real.txt");
    assert.equal(await readFile(real, "utf8"), "new");
    assert.deepEqual((await readdir(dir)).sort(), ["link.txt", "real.txt"]);
  });

  it("compares the file it points to, not the link", async () => {
    const real = join(dir, "real.txt");
    const link = join(dir, "link.txt");
    await writeFile(real, "changed");
    await symlink("real.txt", link);
    assert.equal(await writeRemoteText(exec, write(link, "new", "old")), "conflict");
    assert.equal(await readFile(real, "utf8"), "changed");
    assert.equal((await lstat(link)).isSymbolicLink(), true);
  });

  it("creates the file a dangling link points to", async () => {
    const real = join(dir, "real.txt");
    const link = join(dir, "link.txt");
    await symlink("real.txt", link);
    assert.equal(await writeRemoteText(exec, write(link, "made", null)), "written");
    assert.equal((await lstat(link)).isSymbolicLink(), true);
    assert.equal(await readFile(real, "utf8"), "made");
  });
});

describe("paths the shell could misread", () => {
  it("writes a path with spaces and quotes", async () => {
    const path = join(dir, `it's "a" $HOME \`x\` b.txt`);
    await writeFile(path, "old");
    assert.equal(await writeRemoteText(exec, write(path, "new", "old")), "written");
    assert.equal(await readFile(path, "utf8"), "new");
    assert.deepEqual(await readdir(dir), [`it's "a" $HOME \`x\` b.txt`]);
  });

  it("writes a relative path that starts with a dash", async () => {
    await writeFile(join(dir, "-rf"), "old");
    assert.equal(await writeRemoteText(exec, write("-rf", "new", "old")), "written");
    assert.equal(await readFile(join(dir, "-rf"), "utf8"), "new");
    assert.deepEqual(await readdir(dir), ["-rf"]);
  });

  it("writes a path that ends in a newline through a link", async () => {
    const real = join(dir, "real\n");
    const link = join(dir, "link.txt");
    await writeFile(real, "old");
    await symlink("real\n", link);
    assert.equal(await writeRemoteText(exec, write(link, "new", "old")), "written");
    assert.equal(await readFile(real, "utf8"), "new");
  });
});

describe("text of different sizes", () => {
  it("writes multibyte text whose base64 crosses a chunk edge", async () => {
    const path = join(dir, "a.txt");
    const text = "héllo wörld ✓ 日本語 😀\n".repeat(5000);
    await writeFile(path, "old");
    assert.equal(await writeRemoteText(exec, write(path, text, "old")), "written");
    assert.equal(await readFile(path, "utf8"), text);
    assert.ok((calls[0]?.args.length ?? 0) > FIXED_ARGUMENTS + 1);
  });

  it("sends text whose base64 fills a chunk exactly as one chunk", async () => {
    const path = join(dir, "a.txt");
    const text = "a".repeat(49152);
    await writeFile(path, "old");
    assert.equal(await writeRemoteText(exec, write(path, text, "old")), "written");
    assert.equal(await readFile(path, "utf8"), text);
    assert.equal(calls[0]?.args.length, FIXED_ARGUMENTS + 1);
  });

  it("sends text one byte over a chunk as two chunks", async () => {
    const path = join(dir, "a.txt");
    const text = "a".repeat(49153);
    await writeFile(path, "old");
    assert.equal(await writeRemoteText(exec, write(path, text, "old")), "written");
    assert.equal(await readFile(path, "utf8"), text);
    assert.equal(calls[0]?.args.length, FIXED_ARGUMENTS + 2);
  });

  it("never sends an argument over 64 KiB", async () => {
    const path = join(dir, "a.txt");
    await writeFile(path, "old");
    await writeRemoteText(exec, write(path, "é".repeat(131072), "old"));
    const chunks = calls[0]?.args.slice(FIXED_ARGUMENTS) ?? [];
    assert.ok(chunks.length > 4);
    for (const chunk of chunks) assert.ok(chunk.length <= 65536);
  });

  it("writes text of 256 KiB", async () => {
    const path = join(dir, "a.txt");
    const text = "line of text\n".repeat(Math.ceil((256 * 1024) / 13)).slice(0, 256 * 1024);
    await writeFile(path, text);
    assert.equal(await writeRemoteText(exec, write(path, text + "x", text)), "written");
    assert.equal(await readFile(path, "utf8"), text + "x");
  });
});

describe("a command that fails", () => {
  it("throws with what the command printed", async () => {
    const path = join(dir, "no-such-folder", "a.txt");
    await assert.rejects(writeRemoteText(exec, write(path, "new", null)), (error: Error) => {
      assert.match(error.message, /no-such-folder/);
      return true;
    });
  });

  it("throws the exit code when the command printed nothing", async () => {
    const quiet: Exec = async () => ({ code: 7, stdout: "", stderr: "  \n" });
    await assert.rejects(writeRemoteText(quiet, write("/a", "new", null)), { message: "the command exited with 7" });
  });

  it("lets an unreachable machine's rejection through", async () => {
    const unreachable: Exec = () => Promise.reject(new Error("no machine box"));
    await assert.rejects(writeRemoteText(unreachable, write("/a", "new", null)), { message: "no machine box" });
  });
});

describe("the checksum of the expected text", () => {
  const cksumOf = (text: string): string =>
    spawnSync("cksum", [], { input: Buffer.from(text, "utf8"), encoding: "utf8" }).stdout.trim();

  for (const [name, text] of [
    ["ASCII text", "abc"],
    ["multibyte text", "héllo ✓ 日本語 😀\n"],
    ["empty text", ""],
    ["a long text", "The quick brown fox jumps over the lazy dog.\n".repeat(3000)],
    ["a text whose length needs three count bytes", "x".repeat(70000)],
  ] as const) {
    it(`matches the cksum command for ${name}`, () => {
      assert.equal(posixCksum(text), cksumOf(text));
    });
  }
});
