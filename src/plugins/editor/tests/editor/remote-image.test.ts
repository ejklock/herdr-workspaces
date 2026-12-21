import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchRemoteImage } from "../../src/editor/remote-image.ts";
import type { Exec, ExecResult } from "../../src/kernel/exec.ts";

type Call = { command: string; args: string[]; on: string | null | undefined; timeout: number | undefined };

/** The smallest valid PNG, 67 bytes: a 1x1 transparent pixel. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

/**
 * An exec that runs the command on this computer's real `sh` in the test folder, standing in for the machine "box"
 * and its home, and records each call; a call for any other machine rejects as an unreachable one does.
 */
function shellExec(): { exec: Exec; calls: Call[] } {
  const calls: Call[] = [];
  const exec: Exec = (command, args = [], options) => {
    calls.push({ command, args, on: options?.on, timeout: options?.timeout });
    if (options?.on !== "box") return Promise.reject(new Error(`no machine ${String(options?.on)}`));
    return new Promise((resolve) => {
      execFile(command, args, { cwd: dir, maxBuffer: 64 * 1024 * 1024, encoding: "utf8" }, (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
        resolve({ code, stdout, stderr });
      });
    });
  };
  return { exec, calls };
}

/** An exec that answers every call with `result`. */
const answering =
  (result: ExecResult): Exec =>
  async () =>
    result;

/** A writeFile that keeps what it was given, by path. */
function memoryFiles(): {
  writeFile: (path: string, contents: Uint8Array) => Promise<void>;
  written: Map<string, Uint8Array>;
} {
  const written = new Map<string, Uint8Array>();
  return {
    writeFile: async (path, contents) => {
      written.set(path, contents);
    },
    written,
  };
}

let dir = "";
before(() => {
  dir = mkdtempSync(join(tmpdir(), "remote-image-"));
});
after(() => rmSync(dir, { recursive: true, force: true }));

const TARGET = "/home/app/editor-preview/x.png.tmp";

describe("fetchRemoteImage", () => {
  it("copies a 67-byte PNG byte for byte through one exec on the machine", async () => {
    const source = join(dir, "pixel.png");
    writeFileSync(source, PNG);
    const { exec, calls } = shellExec();
    const files = memoryFiles();
    assert.equal(
      await fetchRemoteImage({ exec, writeFile: files.writeFile }, { machine: "box", path: source, target: TARGET }),
      undefined,
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.on, "box");
    assert.deepEqual([...files.written.keys()], [TARGET]);
    assert.deepEqual(Buffer.from(files.written.get(TARGET) ?? []), PNG);
  });

  it("fetches an image of exactly 6,000,000 bytes", async () => {
    const source = join(dir, "limit.gif");
    const bytes = Buffer.alloc(6_000_000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31) & 0xff;
    writeFileSync(source, bytes);
    const files = memoryFiles();
    assert.equal(
      await fetchRemoteImage(
        { exec: shellExec().exec, writeFile: files.writeFile },
        { machine: "box", path: source, target: TARGET },
      ),
      undefined,
    );
    assert.ok(Buffer.from(files.written.get(TARGET) ?? []).equals(bytes));
  });

  it("refuses an image of 6,000,001 bytes with a notice naming the 6 MB limit, writing nothing", async () => {
    const source = join(dir, "over.png");
    writeFileSync(source, Buffer.alloc(6_000_001, 7));
    const files = memoryFiles();
    const inner = shellExec().exec;
    let printed = "";
    const exec: Exec = async (command, args, options) => {
      const result = await inner(command, args, options);
      printed = result.stdout;
      return result;
    };
    const notice = await fetchRemoteImage(
      { exec, writeFile: files.writeFile },
      { machine: "box", path: source, target: TARGET },
    );
    assert.match(notice ?? "", /6 MB/);
    assert.match(notice ?? "", /6000001 bytes/);
    assert.equal(files.written.size, 0);
    // The machine stops after the size line, so an oversized image never crosses the link.
    assert.equal(printed, "6000001\n");
  });

  it("gives the fetch two minutes, so a 6 MB image on a slow link is not cut at the 30 s default", async () => {
    const source = join(dir, "slow.png");
    writeFileSync(source, PNG);
    const shell = shellExec();
    await fetchRemoteImage(
      { exec: shell.exec, writeFile: memoryFiles().writeFile },
      { machine: "box", path: source, target: TARGET },
    );
    assert.equal(shell.calls[0]?.timeout, 120_000);
  });

  it("gives a notice carrying the machine's error for a missing file, writing nothing", async () => {
    const files = memoryFiles();
    const notice = await fetchRemoteImage(
      { exec: shellExec().exec, writeFile: files.writeFile },
      { machine: "box", path: join(dir, "absent.png"), target: TARGET },
    );
    assert.match(notice ?? "", /absent\.png/);
    assert.match(notice ?? "", /No such file|nonexistent|can't open|cannot open/i);
    assert.equal(files.written.size, 0);
  });

  it(
    "gives a notice carrying the machine's error for an unreadable file",
    { skip: process.getuid?.() === 0 ? "root reads every file" : false },
    async () => {
      const source = join(dir, "locked.png");
      writeFileSync(source, PNG);
      chmodSync(source, 0o000);
      const files = memoryFiles();
      const notice = await fetchRemoteImage(
        { exec: shellExec().exec, writeFile: files.writeFile },
        { machine: "box", path: source, target: TARGET },
      );
      assert.match(notice ?? "", /Permission denied/i);
      assert.equal(files.written.size, 0);
    },
  );

  it("gives a notice, never a throw, when the machine cannot be reached", async () => {
    const files = memoryFiles();
    const unreachable: Exec = () => Promise.reject(new Error("ssh: connect to host box port 22: Connection refused"));
    const notice = await fetchRemoteImage(
      { exec: unreachable, writeFile: files.writeFile },
      { machine: "box", path: "/p/a.png", target: TARGET },
    );
    assert.match(notice ?? "", /Connection refused/);
    assert.equal(files.written.size, 0);
  });

  it("gives a notice when the command exits non-zero, also with nothing on stderr", async () => {
    const files = memoryFiles();
    const notice = await fetchRemoteImage(
      { exec: answering({ code: 127, stdout: "", stderr: "" }), writeFile: files.writeFile },
      { machine: "box", path: "/p/a.png", target: TARGET },
    );
    assert.match(notice ?? "", /127/);
    assert.equal(files.written.size, 0);
  });

  for (const name of ["my pic.png", "it's.png", "$HOME.png", "-n.png", 'a"b`c`;x.png'])
    it(`reads ${JSON.stringify(name)} as the script's argument, never as shell text`, async () => {
      writeFileSync(join(dir, name), PNG);
      const { exec, calls } = shellExec();
      const files = memoryFiles();
      assert.equal(
        await fetchRemoteImage({ exec, writeFile: files.writeFile }, { machine: "box", path: name, target: TARGET }),
        undefined,
      );
      assert.deepEqual(Buffer.from(files.written.get(TARGET) ?? []), PNG);
      assert.equal(calls[0]?.command, "sh");
      assert.equal(calls[0]?.args[0], "-c");
      assert.ok(!(calls[0]?.args[1] ?? "").includes(name));
      assert.ok(calls[0]?.args.slice(2).includes(name));
    });

  it("gives a notice when the machine prints something that is not base64", async () => {
    const files = memoryFiles();
    const notice = await fetchRemoteImage(
      { exec: answering({ code: 0, stdout: "3\n@@@!\n", stderr: "" }), writeFile: files.writeFile },
      { machine: "box", path: "/p/a.png", target: TARGET },
    );
    assert.match(notice ?? "", /base64/);
    assert.equal(files.written.size, 0);
  });

  it("gives a notice when fewer bytes arrive than the file holds", async () => {
    const files = memoryFiles();
    const notice = await fetchRemoteImage(
      {
        exec: answering({ code: 0, stdout: `67\n${PNG.subarray(0, 30).toString("base64")}\n`, stderr: "" }),
        writeFile: files.writeFile,
      },
      { machine: "box", path: "/p/a.png", target: TARGET },
    );
    assert.match(notice ?? "", /30 of 67 bytes/);
    assert.equal(files.written.size, 0);
  });

  it("decodes base64 wrapped at 76 columns", async () => {
    const bytes = Buffer.from(Array.from({ length: 300 }, (_, i) => (i * 7) & 0xff));
    const wrapped = bytes.toString("base64").replace(/.{76}/g, "$&\n");
    const files = memoryFiles();
    assert.equal(
      await fetchRemoteImage(
        { exec: answering({ code: 0, stdout: `300\n${wrapped}\n`, stderr: "" }), writeFile: files.writeFile },
        { machine: "box", path: "/p/a.png", target: TARGET },
      ),
      undefined,
    );
    assert.ok(Buffer.from(files.written.get(TARGET) ?? []).equals(bytes));
  });

  for (const length of [1, 2, 3, 4, 5, 256])
    it(`decodes ${length} bytes whatever padding their base64 ends with`, async () => {
      const bytes = Buffer.from(Array.from({ length }, (_, i) => 255 - i));
      const files = memoryFiles();
      const exec = answering({ code: 0, stdout: `${length}\n${bytes.toString("base64")}\n`, stderr: "" });
      assert.equal(
        await fetchRemoteImage(
          { exec, writeFile: files.writeFile },
          { machine: "box", path: "/p/a.png", target: TARGET },
        ),
        undefined,
      );
      assert.ok(Buffer.from(files.written.get(TARGET) ?? []).equals(bytes));
    });

  for (const body of ["QQ=A", "Q===", "QQ", "QUJDé"])
    it(`refuses ${JSON.stringify(body)} as base64`, async () => {
      const files = memoryFiles();
      const exec = answering({ code: 0, stdout: `1\n${body}\n`, stderr: "" });
      assert.match(
        (await fetchRemoteImage(
          { exec, writeFile: files.writeFile },
          { machine: "box", path: "/p/a.png", target: TARGET },
        )) ?? "",
        /not base64/,
      );
      assert.equal(files.written.size, 0);
    });

  it("gives a notice, never a throw, when the local copy cannot be written", async () => {
    const source = join(dir, "ok.png");
    writeFileSync(source, PNG);
    const refusing = async (): Promise<void> => {
      throw new Error("EACCES: permission denied");
    };
    const notice = await fetchRemoteImage(
      { exec: shellExec().exec, writeFile: refusing },
      { machine: "box", path: source, target: TARGET },
    );
    assert.match(notice ?? "", /EACCES/);
  });
});
