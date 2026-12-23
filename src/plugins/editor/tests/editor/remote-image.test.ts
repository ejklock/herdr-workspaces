import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchRemoteImage } from "../../src/editor/remote-image.ts";
import type { Exec, ExecResult } from "@herdr-ade/kernel";

/** The smallest valid PNG, 67 bytes: a 1x1 transparent pixel. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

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
});
