import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EditorDocument, LIMIT, textToShow, type Host } from "../../src/editor/document.ts";
import { languageFor } from "../../src/editor/language.ts";
import type { ExecResult } from "@herdr-ade/kernel";

const CAP = 1048576;

async function onDisk(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw e;
  }
}

type Probe = { reads: string[]; writes: { path: string; text: string; expected: string | null }[]; execs: string[] };

function realHost(): { host: Host; probe: Probe } {
  const probe: Probe = { reads: [], writes: [], execs: [] };
  const host: Host = {
    async readTextFile(path, options) {
      probe.reads.push(path);
      if (options?.on) throw new Error("remote read unavailable in tests");
      const info = await stat(path).catch((e: NodeJS.ErrnoException) =>
        e.code === "ENOENT" ? null : Promise.reject(e),
      );
      if (!info) return null;
      if (info.isDirectory()) throw new Error("is a directory");
      return (await readFile(path)).subarray(0, CAP).toString("utf8");
    },
    async writeTextFile(path, text, expected) {
      probe.writes.push({ path, text, expected });
      const current = await onDisk(path);
      if (current !== expected) throw new Error("the file changed since it was read");
      const temporary = `${path}.tmp-${process.pid}`;
      await writeFile(temporary, text);
      await rename(temporary, path);
      return null;
    },
    exec(command, args = []) {
      probe.execs.push(command);
      return new Promise((resolve) =>
        execFile(command, args, (error, stdout, stderr) =>
          resolve({ code: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout, stderr }),
        ),
      );
    },
  };
  return { host, probe };
}

let dir = "";
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "editor-doc-"));
});
afterEach(async () => {
  await chmod(dir, 0o755).catch(() => undefined);
  await rm(dir, { recursive: true, force: true });
});

async function opened(name: string, content: string | null, wrap: (host: Host) => Host = (h) => h) {
  const path = join(dir, name);
  if (content !== null) await writeFile(path, content);
  const { host, probe } = realHost();
  const doc = new EditorDocument(wrap(host), path);
  await doc.open();
  return { doc, path, probe };
}

describe("opening", () => {
  it("opens a local UTF-8 file as editable with its full text", async () => {
    const { doc } = await opened("a.txt", "héllo\nworld\n");
    assert.equal(doc.status.kind, "editable");
    assert.equal(doc.snapshot, "héllo\nworld\n");
  });

  it("reports an absent file as not found without an editor", async () => {
    const { doc, path } = await opened("missing.txt", null);
    assert.deepEqual(doc.status, { kind: "unavailable", message: "File not found" });
    await doc.save("anything");
    assert.equal(await onDisk(path), null);
  });

  it("reports a file with a NUL byte as binary", async () => {
    const { doc } = await opened("bin.dat", "ab\0cd");
    assert.deepEqual(doc.status, { kind: "unavailable", message: "Binary file · not editable" });
  });

  it("reports a directory with a folder message", async () => {
    const path = join(dir, "folder");
    await mkdir(path);
    const doc = new EditorDocument(realHost().host, path);
    await doc.open();
    assert.deepEqual(doc.status, { kind: "unavailable", message: "This path is a folder" });
  });

  it("opens a file of 1048575 bytes as editable", async () => {
    const { doc } = await opened("edge.txt", "a".repeat(LIMIT - 1));
    assert.equal(doc.status.kind, "editable");
  });

  it("opens a file of 1048576 bytes read-only as too large", async () => {
    const { doc } = await opened("edge.txt", "a".repeat(LIMIT));
    assert.deepEqual(doc.status, { kind: "readonly", message: "File too large to edit safely · read-only" });
  });

  it("opens a file of 1048577 bytes read-only", async () => {
    const { doc } = await opened("edge.txt", "a".repeat(LIMIT + 1));
    assert.equal(doc.status.kind, "readonly");
  });

  it("opens read-only when the size probe fails", async () => {
    const { doc } = await opened("a.txt", "text", (host) => ({
      ...host,
      exec: async (command, args) =>
        command === "sh" ? { code: 1, stdout: "", stderr: "boom" } : host.exec(command, args),
    }));
    assert.equal(doc.status.kind, "readonly");
  });

  it("opens read-only when the size probe prints something that is not a number", async () => {
    const { doc } = await opened("a.txt", "text", (host) => ({
      ...host,
      exec: async (command, args) =>
        command === "sh" ? { code: 0, stdout: "?\n", stderr: "" } : host.exec(command, args),
    }));
    assert.equal(doc.status.kind, "readonly");
  });

  it("opens read-only when the text holds U+FFFD", async () => {
    const { doc } = await opened("bad.txt", "a�b");
    assert.deepEqual(doc.status, { kind: "readonly", message: "Not valid UTF-8 · read-only" });
  });

  it("opens a file on another machine read-only and runs no local probe", async () => {
    const { host, probe } = realHost();
    const remote: Host = { ...host, readTextFile: async () => "remote text" };
    const doc = new EditorDocument(remote, "/remote/file.txt", "box");
    await doc.open();
    assert.deepEqual(doc.status, { kind: "readonly", message: "File on another machine · read-only" });
    assert.equal(doc.snapshot, "remote text");
    assert.deepEqual(probe.execs, []);
  });

  it("reports a cannot-open message when the read throws for another reason", async () => {
    const { host } = realHost();
    const doc = new EditorDocument(
      {
        ...host,
        readTextFile: async () => {
          throw new Error("denied");
        },
      },
      join(dir, "a.txt"),
    );
    await writeFile(join(dir, "a.txt"), "x");
    await doc.open();
    assert.deepEqual(doc.status, { kind: "unavailable", message: "Cannot open this file (too large or unreadable)" });
  });
});

describe("saving", () => {
  it("writes nothing when there are no edits and the disk is unchanged", async () => {
    const { doc, path, probe } = await opened("a.txt", "one\n");
    const before = (await stat(path)).mtimeMs;
    await doc.save("one\n");
    assert.deepEqual(probe.writes, []);
    assert.equal((await stat(path)).mtimeMs, before);
    assert.equal(doc.conflict, undefined);
  });

  it("shows a conflict and writes nothing when there are no edits but the disk changed", async () => {
    const { doc, path, probe } = await opened("a.txt", "one\n");
    await writeFile(path, "external\n");
    await doc.save("one\n");
    assert.deepEqual(doc.conflict, { disk: "external\n" });
    assert.deepEqual(probe.writes, []);
    assert.equal(await onDisk(path), "external\n");
  });

  it("writes an edit when the disk is unchanged and clears the dirty flag", async () => {
    const { doc, path } = await opened("a.txt", "one\n");
    assert.equal(doc.dirty("one\n"), false);
    assert.equal(doc.dirty("two\n"), true);
    await doc.save("two\n");
    assert.equal(await onDisk(path), "two\n");
    assert.equal(doc.snapshot, "two\n");
    assert.equal(doc.dirty("two\n"), false);
  });

  it("rejects an edit when the disk changed and keeps the external content in a conflict", async () => {
    const { doc, path } = await opened("a.txt", "one\n");
    await writeFile(path, "external\n");
    await doc.save("two\n");
    assert.equal(await onDisk(path), "external\n");
    assert.deepEqual(doc.conflict, { disk: "external\n" });
    assert.equal(doc.snapshot, "one\n");
    assert.equal(doc.dirty("two\n"), true);
  });

  it("overwrites during a conflict using the conflict's disk text as expected", async () => {
    const { doc, path, probe } = await opened("a.txt", "one\n");
    await writeFile(path, "external\n");
    await doc.save("two\n");
    await doc.overwrite("two\n");
    assert.equal(probe.writes.at(-1)?.expected, "external\n");
    assert.equal(await onDisk(path), "two\n");
    assert.equal(doc.conflict, undefined);
    assert.equal(doc.dirty("two\n"), false);
  });

  it("refreshes the conflict and leaves the disk alone when it changed again before the overwrite", async () => {
    const { doc, path } = await opened("a.txt", "one\n");
    await writeFile(path, "external\n");
    await doc.save("two\n");
    await writeFile(path, "newer\n");
    await doc.overwrite("two\n");
    assert.equal(await onDisk(path), "newer\n");
    assert.deepEqual(doc.conflict, { disk: "newer\n" });
  });

  it("ignores an overwrite when there is no conflict", async () => {
    const { doc, path, probe } = await opened("a.txt", "one\n");
    await doc.overwrite("two\n");
    assert.deepEqual(probe.writes, []);
    assert.equal(await onDisk(path), "one\n");
  });

  it("discards edits and takes the disk text on reload during a conflict", async () => {
    const { doc, path } = await opened("a.txt", "one\n");
    await writeFile(path, "external\n");
    await doc.save("two\n");
    await doc.open();
    assert.equal(doc.snapshot, "external\n");
    assert.equal(doc.conflict, undefined);
    assert.equal(doc.dirty("external\n"), false);
  });

  it("does nothing on a read-only file", async () => {
    const { doc, path, probe } = await opened("big.txt", "a".repeat(LIMIT));
    await doc.save("changed");
    assert.deepEqual(probe.writes, []);
    assert.equal((await readFile(path)).length, LIMIT);
    assert.equal(doc.dirty("changed"), false);
  });

  it("does nothing on a binary file", async () => {
    const { doc, path, probe } = await opened("bin.dat", "a\0b");
    await doc.save("changed");
    assert.deepEqual(probe.writes, []);
    assert.equal(await onDisk(path), "a\0b");
  });

  it("ignores a second save while one is in flight", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { doc, path, probe } = await opened("a.txt", "one\n", (host) => ({
      ...host,
      writeTextFile: async (p, t, e) => {
        await gate;
        return host.writeTextFile(p, t, e);
      },
    }));
    const first = doc.save("two\n");
    const second = doc.save("three\n");
    await new Promise((resolve) => setImmediate(resolve));
    release();
    await Promise.all([first, second]);
    assert.equal(probe.writes.length, 1);
    assert.equal(await onDisk(path), "two\n");
  });

  it("reports a failure and keeps the snapshot when the write fails with the disk unchanged", async () => {
    const { doc, path } = await opened("a.txt", "one\n");
    await chmod(dir, 0o555);
    await doc.save("two\n");
    await chmod(dir, 0o755);
    assert.match(doc.failure ?? "", /^Could not save: /);
    assert.equal(doc.snapshot, "one\n");
    assert.equal(doc.dirty("two\n"), true);
    assert.equal(doc.conflict, undefined);
    assert.equal(await onDisk(path), "one\n");
  });

  it("treats a rejected write as saved when the disk already equals the text", async () => {
    const { doc, path } = await opened("a.txt", "one\n", (host) => ({
      ...host,
      writeTextFile: async () => {
        await writeFile(join(dir, "a.txt"), "two\n");
        throw new Error("stale");
      },
    }));
    await doc.save("two\n");
    assert.equal(doc.snapshot, "two\n");
    assert.equal(doc.conflict, undefined);
    assert.equal(doc.failure, undefined);
    assert.equal(await onDisk(path), "two\n");
  });
});

describe("symlink", () => {
  it("saves through one link to its target and keeps the link", async () => {
    const target = join(dir, "target.txt");
    await writeFile(target, "one\n");
    const link = join(dir, "link.txt");
    await symlink(target, link);
    const { host } = realHost();
    const doc = new EditorDocument(host, link);
    await doc.open();
    assert.equal(doc.snapshot, "one\n");
    await doc.save("two\n");
    assert.equal(await readFile(target, "utf8"), "two\n");
    assert.equal((await lstat(link)).isSymbolicLink(), true);
  });

  it("saves through a chain of links to the final target and keeps every link", async () => {
    const c = join(dir, "c.txt"),
      b = join(dir, "b.txt"),
      a = join(dir, "a.txt");
    await writeFile(c, "one\n");
    await symlink(c, b);
    await symlink(b, a);
    const doc = new EditorDocument(realHost().host, a);
    await doc.open();
    await doc.save("two\n");
    assert.equal(await readFile(c, "utf8"), "two\n");
    assert.equal((await lstat(a)).isSymbolicLink(), true);
    assert.equal((await lstat(b)).isSymbolicLink(), true);
    assert.equal(await readlink(a), b);
    assert.equal((await lstat(c)).isSymbolicLink(), false);
  });

  it("reports a dangling link as not found", async () => {
    const link = join(dir, "dangling.txt");
    await symlink(join(dir, "nowhere.txt"), link);
    const doc = new EditorDocument(realHost().host, link);
    await doc.open();
    assert.deepEqual(doc.status, { kind: "unavailable", message: "File not found" });
  });

  it("opens and saves a name with a space and non-ASCII letters", async () => {
    const { doc, path } = await opened("ação teste.md", "# oi\n");
    assert.equal(doc.status.kind, "editable");
    await doc.save("# olá\n");
    assert.equal(await onDisk(path), "# olá\n");
  });

  it("saves a link whose name holds a space and non-ASCII letters", async () => {
    const target = join(dir, "alvo final.md");
    await writeFile(target, "x\n");
    const link = join(dir, "ação teste.md");
    await symlink(target, link);
    const doc = new EditorDocument(realHost().host, link);
    await doc.open();
    await doc.save("y\n");
    assert.equal(await readFile(target, "utf8"), "y\n");
    assert.equal((await lstat(link)).isSymbolicLink(), true);
  });
});

describe("language", () => {
  it("maps extensions the editor does not know to a known grammar and falls back to the extension", () => {
    assert.equal(languageFor("/x/main.ts"), "js");
    assert.equal(languageFor("/x/Cargo.toml"), "yaml");
    assert.equal(languageFor("/x/notes.md"), "md");
    assert.equal(languageFor("/x/Makefile"), "txt");
  });
});

describe("resolving", () => {
  async function linked(wrap: (host: Host) => Host) {
    const target = join(dir, "target.txt");
    await writeFile(target, "one\n");
    const link = join(dir, "link.txt");
    await symlink(target, link);
    const { host, probe } = realHost();
    const doc = new EditorDocument(wrap(host), link);
    await doc.open();
    return { doc, target, link, probe };
  }
  const notResolved = (host: Host, answer: () => Promise<{ code: number; stdout: string; stderr: string }>): Host => ({
    ...host,
    exec: (command, args) => (command === "realpath" ? answer() : host.exec(command, args)),
  });

  async function assertNeverWritten(doc: EditorDocument, target: string, link: string, probe: Probe) {
    assert.equal(doc.status.kind, "readonly");
    assert.match((doc.status as { message: string }).message, /./);
    await doc.save("two\n");
    assert.deepEqual(probe.writes, []);
    assert.equal(await readFile(target, "utf8"), "one\n");
    assert.equal((await lstat(link)).isSymbolicLink(), true);
  }

  it("opens read-only and never writes when realpath exits 1 on a live link", async () => {
    const { doc, target, link, probe } = await linked((host) =>
      notResolved(host, async () => ({ code: 1, stdout: "", stderr: "" })),
    );
    await assertNeverWritten(doc, target, link, probe);
  });

  it("opens read-only and never writes when realpath throws", async () => {
    const { doc, target, link, probe } = await linked((host) =>
      notResolved(host, async () => {
        throw new Error("no realpath");
      }),
    );
    await assertNeverWritten(doc, target, link, probe);
  });

  it("opens read-only and never writes when realpath prints nothing", async () => {
    const { doc, target, link, probe } = await linked((host) =>
      notResolved(host, async () => ({ code: 0, stdout: "\n", stderr: "" })),
    );
    await assertNeverWritten(doc, target, link, probe);
  });

  it("opens editable and saves to the target when realpath succeeds", async () => {
    const { doc, target, link } = await linked((host) => host);
    assert.equal(doc.status.kind, "editable");
    await doc.save("two\n");
    assert.equal(await readFile(target, "utf8"), "two\n");
    assert.equal((await lstat(link)).isSymbolicLink(), true);
  });
});

describe("racing", () => {
  const tick = () => new Promise((resolve) => setImmediate(resolve));

  it("takes the reload's text and reports a conflict on the next save when a save is in flight during a reload", async () => {
    const held = gate();
    const { doc, path, probe } = await opened("a.txt", "one\n", (host) => ({
      ...host,
      writeTextFile: async (p, t, e) => {
        await held.promise;
        return host.writeTextFile(p, t, e);
      },
    }));
    const save = doc.save("two\n");
    await tick();
    await doc.open();
    held.open();
    await save;
    assert.equal(doc.snapshot, "one\n");
    assert.equal(doc["saving"], false);
    assert.equal(await onDisk(path), "two\n");
    await doc.save("one\n");
    assert.deepEqual(doc.conflict, { disk: "two\n" });
    assert.equal(probe.writes.length, 1);
    assert.equal(await onDisk(path), "two\n");
  });

  it("takes the reload's text and reports a conflict on the next save when an overwrite is in flight during a reload", async () => {
    const held = gate();
    let armed = false;
    const { doc, path, probe } = await opened("a.txt", "one\n", (host) => ({
      ...host,
      writeTextFile: async (p, t, e) => {
        if (armed) await held.promise;
        return host.writeTextFile(p, t, e);
      },
    }));
    await writeFile(path, "external\n");
    await doc.save("two\n");
    assert.deepEqual(doc.conflict, { disk: "external\n" });
    armed = true;
    const overwrite = doc.overwrite("two\n");
    await tick();
    await doc.open();
    held.open();
    await overwrite;
    assert.equal(doc.snapshot, "external\n");
    assert.equal(doc.conflict, undefined);
    assert.equal(doc["saving"], false);
    assert.equal(await onDisk(path), "two\n");
    await doc.save("external\n");
    assert.deepEqual(doc.conflict, { disk: "two\n" });
    assert.equal(probe.writes.length, 2);
  });

  it("shows the latest reload's text when two reloads finish in reverse order", async () => {
    const held = gate();
    const reached = gate();
    let armed = false;
    const { doc, path } = await opened("a.txt", "one\n", (host) => ({
      ...host,
      readTextFile: async (p, o) => {
        const text = await host.readTextFile(p, o);
        if (armed) {
          armed = false;
          reached.open();
          await held.promise;
        }
        return text;
      },
    }));
    armed = true;
    const first = doc.open();
    await reached.promise;
    await writeFile(path, "two\n");
    await doc.open();
    held.open();
    await first;
    assert.equal(doc.snapshot, "two\n");
    assert.equal(doc.status.kind, "editable");
  });

  it("shows no conflict from a save with no edits whose disk read finished after a reload", async () => {
    const held = gate();
    const reached = gate();
    let armed = false;
    const { doc, path } = await opened("a.txt", "one\n", (host) => ({
      ...host,
      readTextFile: async (p, o) => {
        const text = await host.readTextFile(p, o);
        if (armed) {
          armed = false;
          reached.open();
          await held.promise;
        }
        return text;
      },
    }));
    armed = true;
    const save = doc.save("one\n");
    await reached.promise;
    await writeFile(path, "external\n");
    await doc.open();
    held.open();
    await save;
    assert.equal(doc.snapshot, "external\n");
    assert.equal(doc.conflict, undefined);
  });

  it("keeps ignoring a save while a newer save runs after an older save finished across a reload", async () => {
    const first = gate();
    const second = gate();
    const writes: Promise<void>[] = [first.promise, second.promise];
    const { doc, probe } = await opened("a.txt", "one\n", (host) => ({
      ...host,
      writeTextFile: async (p, t, e) => {
        await writes.shift();
        return host.writeTextFile(p, t, e);
      },
    }));
    const older = doc.save("two\n");
    await new Promise((resolve) => setImmediate(resolve));
    await doc.open();
    const newer = doc.save("three\n");
    await new Promise((resolve) => setImmediate(resolve));
    first.open();
    await older;
    await doc.save("four\n");
    second.open();
    await newer;
    assert.equal(probe.writes.length, 2);
  });

  it("shows no conflict from a write that failed after a reload took the disk text", async () => {
    const held = gate();
    const { doc, path } = await opened("a.txt", "one\n", (host) => ({
      ...host,
      writeTextFile: async (p, t, e) => {
        await held.promise;
        return host.writeTextFile(p, t, e);
      },
    }));
    const save = doc.save("two\n");
    await new Promise((resolve) => setImmediate(resolve));
    await writeFile(path, "external\n");
    await doc.open();
    held.open();
    await save;
    assert.equal(doc.snapshot, "external\n");
    assert.equal(doc.conflict, undefined);
    assert.equal(doc.failure, undefined);
  });
});

function gate() {
  let open = () => {};
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

const HOME_PATH = "/usr/bin:/bin";

/** Gives each test its own TMPDIR, HOME and PATH, restoring the host's afterwards; returns the TMPDIR the code under test must clean. */
function isolatedEnv(): () => string {
  let tmp = "";
  let home = "";
  const saved = { TMPDIR: process.env["TMPDIR"], HOME: process.env["HOME"], PATH: process.env["PATH"] };
  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), "editor-fmt-tmp-"));
    home = await mkdtemp(join(tmpdir(), "editor-fmt-home-"));
    process.env["TMPDIR"] = tmp;
    process.env["HOME"] = home;
    process.env["PATH"] = HOME_PATH;
  });
  afterEach(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(tmp, { recursive: true, force: true });
    await rm(home, { recursive: true, force: true });
  });
  return () => tmp;
}

async function fakePrettier(body: string): Promise<void> {
  await mkdir(join(dir, "node_modules/.bin"), { recursive: true });
  await writeFile(join(dir, "node_modules/.bin/prettier"), `#!/bin/sh\n${body}\n`);
  await chmod(join(dir, "node_modules/.bin/prettier"), 0o755);
  await writeFile(join(dir, ".prettierrc"), "{}\n");
}

describe("pane text after saving", () => {
  isolatedEnv();
  type Pane = { text: string; replaced?: number };

  /** What the pane does with a save: sends its text, then shows the text the save reports unless it was edited meanwhile. */
  async function persist(pane: Pane, write: (text: string) => Promise<string | undefined>): Promise<void> {
    const sent = pane.text;
    const written = await write(sent);
    const next = textToShow(sent, pane.text, written);
    if (next === undefined) return;
    pane.text = next;
    pane.replaced = (pane.replaced ?? 0) + 1;
  }

  it("shows the written text when a formatted save landed", async () => {
    await fakePrettier("tr a-z A-Z");
    const { doc } = await opened("a.ts", "one\n");
    const pane = { text: "two\n" };
    await persist(pane, (t) => doc.save(t));
    assert.equal(pane.text, "TWO\n");
  });

  it("leaves the pane untouched when an unformatted save landed", async () => {
    const { doc, path } = await opened("a.txt", "one\n");
    const pane = { text: "two\n", replaced: 0 };
    await persist(pane, (t) => doc.save(t));
    assert.equal(pane.text, "two\n");
    assert.equal(pane.replaced, 0);
    assert.equal(await onDisk(path), "two\n");
  });

  it("keeps the typed text when the write failed", async () => {
    const { doc, path } = await opened("a.txt", "one\n");
    await chmod(dir, 0o555);
    const pane = { text: "two\n" };
    await persist(pane, (t) => doc.save(t));
    assert.match(doc.failure ?? "", /Could not save/);
    assert.equal(pane.text, "two\n");
    await chmod(dir, 0o755);
    assert.equal(await onDisk(path), "one\n");
  });

  it("keeps the typed text for a second save while one is running, and a save without edits afterwards writes nothing", async () => {
    const held = gate();
    const { doc, path, probe } = await opened("a.txt", "one\n", (host) => ({
      ...host,
      writeTextFile: async (p, t, e) => {
        await held.promise;
        return host.writeTextFile(p, t, e);
      },
    }));
    const pane = { text: "two\n" };
    const first = persist(pane, (t) => doc.save(t));
    await new Promise((resolve) => setImmediate(resolve));
    await persist(pane, (t) => doc.save(t));
    assert.equal(pane.text, "two\n");
    held.open();
    await first;
    await persist(pane, (t) => doc.save(t));
    assert.equal(pane.text, "two\n");
    assert.equal(await onDisk(path), "two\n");
    assert.equal(probe.writes.length, 1);
  });

  it("keeps the typed text when an overwrite finds no conflict", async () => {
    const { doc, path } = await opened("a.txt", "one\n");
    const pane = { text: "two\n" };
    await persist(pane, (t) => doc.overwrite(t));
    assert.equal(pane.text, "two\n");
    assert.equal(await onDisk(path), "one\n");
  });

  it("keeps the typed text when the save is rejected into a conflict", async () => {
    await fakePrettier("tr a-z A-Z");
    const { doc, path } = await opened("a.ts", "one\n");
    await writeFile(path, "external\n");
    const pane = { text: "two\n" };
    await persist(pane, (t) => doc.save(t));
    assert.ok(doc.conflict);
    assert.equal(pane.text, "two\n");
  });

  it("keeps the newer text when the pane was edited while the formatter ran", async () => {
    await fakePrettier("tr a-z A-Z");
    const pane = { text: "two\n" };
    const { doc, path } = await opened("a.ts", "one\n", (host) => ({
      ...host,
      writeTextFile: async (p, t, e) => {
        pane.text = "three\n";
        return host.writeTextFile(p, t, e);
      },
    }));
    await persist(pane, (t) => doc.save(t));
    assert.equal(await onDisk(path), "TWO\n");
    assert.equal(pane.text, "three\n");
  });
});

describe("formatting on save", () => {
  const tmpDir = isolatedEnv();
  const prettier = fakePrettier;
  const UPPER = "tr a-z A-Z";
  const clean = async (): Promise<void> => {
    assert.deepEqual(await readdir(tmpDir()), []);
  };

  it("writes the formatter's output with the old snapshot as expected and takes it as the snapshot", async () => {
    await prettier(UPPER);
    const { doc, path, probe } = await opened("a.ts", "one\n");
    await doc.save("two\n");
    assert.equal(await onDisk(path), "TWO\n");
    assert.deepEqual(probe.writes.map((w) => w.expected).slice(-1), ["one\n"]);
    assert.equal(doc.snapshot, "TWO\n");
    assert.equal(doc.dirty("TWO\n"), false);
    assert.equal(doc.notice, undefined);
    await clean();
    assert.deepEqual((await readdir(dir)).sort(), [".prettierrc", "a.ts", "node_modules"]);
  });

  it("writes the text as typed with a notice naming the formatter when it exits non-zero", async () => {
    await prettier("echo syntax error >&2; exit 2");
    const { doc, path } = await opened("a.ts", "one\n");
    await doc.save("two (\n");
    assert.equal(await onDisk(path), "two (\n");
    assert.equal(doc.snapshot, "two (\n");
    assert.match(doc.notice ?? "", /prettier/);
    assert.match(doc.notice ?? "", /syntax error/);
    await clean();
  });

  it("writes the text as typed, never an empty file, when the formatter prints nothing", async () => {
    await prettier("cat >/dev/null");
    const { doc, path } = await opened("a.ts", "one\n");
    await doc.save("two\n");
    assert.equal(await onDisk(path), "two\n");
    assert.match(doc.notice ?? "", /prettier/);
    await clean();
  });

  it("writes the text as typed with a notice when the formatter run throws", async () => {
    await prettier(UPPER);
    const { doc, path } = await opened("a.ts", "one\n", (host) => ({
      ...host,
      exec: (command, args, options) =>
        options?.cwd !== undefined ? Promise.reject(new Error("timed out")) : host.exec(command, args, options),
    }));
    await doc.save("two\n");
    assert.equal(await onDisk(path), "two\n");
    assert.match(doc.notice ?? "", /prettier/);
    await clean();
  });

  it("neither formats nor writes when there are no edits", async () => {
    const marks = await mkdtemp(join(process.env["HOME"] ?? tmpdir(), "marks-"));
    try {
      await prettier(`echo run >> "${marks}/runs"; ${UPPER}`);
      const { doc, path } = await opened("a.ts", "one\n");
      const before = (await stat(path)).mtimeMs;
      await doc.save("one\n");
      assert.equal(await onDisk(path), "one\n");
      assert.equal((await stat(path)).mtimeMs, before);
      assert.equal(doc.notice, undefined);
      assert.deepEqual(await readdir(marks), []);
      await doc.save("two\n");
      assert.equal(await readFile(`${marks}/runs`, "utf8"), "run\n");
      await clean();
    } finally {
      await rm(marks, { recursive: true, force: true });
    }
  });

  it("rejects the formatted write and shows a conflict when the disk changed", async () => {
    await prettier(UPPER);
    const { doc, path } = await opened("a.ts", "one\n");
    await writeFile(path, "external\n");
    await doc.save("two\n");
    assert.equal(await onDisk(path), "external\n");
    assert.deepEqual(doc.conflict, { disk: "external\n" });
    await clean();
  });

  it("writes the formatted text with the conflict's disk text as expected on overwrite", async () => {
    await prettier(UPPER);
    const { doc, path, probe } = await opened("a.ts", "one\n");
    await writeFile(path, "external\n");
    await doc.save("two\n");
    await doc.overwrite("two\n");
    assert.equal(await onDisk(path), "TWO\n");
    assert.deepEqual(
      probe.writes.slice(-1).map((w) => w.expected),
      ["external\n"],
    );
    assert.equal(doc.snapshot, "TWO\n");
    assert.equal(doc.conflict, undefined);
    await clean();
  });

  it("writes the text as typed with no notice in a project with no formatter", async () => {
    const { doc, path } = await opened("a.ts", "one\n");
    await doc.save("two\n");
    assert.equal(await onDisk(path), "two\n");
    assert.equal(doc.notice, undefined);
    await clean();
  });

  it("clears an earlier notice on the next save, which writes the formatter's output", async () => {
    await prettier("exit 2");
    const { doc, path } = await opened("a.ts", "one\n");
    await doc.save("two\n");
    assert.ok(doc.notice);
    assert.equal(await onDisk(path), "two\n");
    await prettier(UPPER);
    await doc.save("three\n");
    assert.equal(doc.notice, undefined);
    assert.equal(await onDisk(path), "THREE\n");
    assert.equal(doc.snapshot, "THREE\n");
  });
});

describe("handing off to another editor", () => {
  isolatedEnv();

  it("may open a clean file whose disk is unchanged, writing nothing", async () => {
    const { doc, path, probe } = await opened("a.txt", "one\n");
    const before = (await stat(path)).mtimeMs;
    const result = await doc.handOff("one\n");
    assert.equal(result.open, true);
    assert.equal(probe.writes.length, 0);
    assert.equal((await stat(path)).mtimeMs, before);
  });

  it("saves edited text first and may open, with the disk holding the written text", async () => {
    const { doc, path } = await opened("a.txt", "one\n");
    const result = await doc.handOff("two\n");
    assert.equal(result.open, true);
    assert.equal(await onDisk(path), "two\n");
  });

  it("saves through the project's formatter and reports the text the pane should show", async () => {
    await fakePrettier("tr a-z A-Z");
    const { doc, path } = await opened("a.ts", "one\n");
    const result = await doc.handOff("two\n");
    assert.equal(await onDisk(path), "TWO\n");
    assert.equal(result.open, true);
    assert.equal(result.shown, "TWO\n");
  });

  it("may not open when the pane was edited while the save ran", async () => {
    const pane = { text: "two\n" };
    const { doc, path } = await opened("a.txt", "one\n", (host) => ({
      ...host,
      writeTextFile: async (p, t, e) => {
        pane.text = "three\n";
        return host.writeTextFile(p, t, e);
      },
    }));
    const result = await doc.handOff(pane.text, () => pane.text);
    assert.equal(await onDisk(path), "two\n");
    assert.equal(result.open, false);
  });

  it("may not open when a formatted save ran while the pane was edited, and shows nothing", async () => {
    await fakePrettier("tr a-z A-Z");
    const pane = { text: "two\n" };
    const { doc, path } = await opened("a.ts", "one\n", (host) => ({
      ...host,
      writeTextFile: async (p, t, e) => {
        pane.text = "three\n";
        return host.writeTextFile(p, t, e);
      },
    }));
    const result = await doc.handOff(pane.text, () => pane.text);
    assert.equal(await onDisk(path), "TWO\n");
    assert.equal(result.open, false);
    assert.equal(result.shown, undefined);
  });

  it("may not open when the write fails after the pane went back to the saved text", async () => {
    const pane = { text: "two\n" };
    const { doc, path } = await opened("a.txt", "one\n", (host) => ({
      ...host,
      writeTextFile: async () => {
        pane.text = "one\n";
        throw new Error("disk full");
      },
    }));
    const result = await doc.handOff(pane.text, () => pane.text);
    assert.equal(result.open, false);
    assert.match(doc.failure ?? "", /Could not save/);
    assert.equal(await onDisk(path), "one\n");
  });

  it("may not open a clean pane whose disk changed meanwhile, and keeps the external content", async () => {
    const { doc, path } = await opened("a.txt", "one\n");
    await writeFile(path, "external\n");
    const result = await doc.handOff("one\n");
    assert.equal(result.open, false);
    assert.deepEqual(doc.conflict, { disk: "external\n" });
    assert.equal(await onDisk(path), "external\n");
  });

  it("may not open edited text whose disk changed meanwhile, and keeps the external content", async () => {
    const { doc, path } = await opened("a.txt", "one\n");
    await writeFile(path, "external\n");
    const result = await doc.handOff("two\n");
    assert.equal(result.open, false);
    assert.deepEqual(doc.conflict, { disk: "external\n" });
    assert.equal(await onDisk(path), "external\n");
  });

  it("may not open when the write fails, and the disk keeps the old text", async () => {
    const { doc, path } = await opened("a.txt", "one\n");
    await chmod(dir, 0o555);
    const result = await doc.handOff("two\n");
    await chmod(dir, 0o755);
    assert.equal(result.open, false);
    assert.match(doc.failure ?? "", /Could not save/);
    assert.equal(await onDisk(path), "one\n");
  });

  it("may not open and writes nothing while a save is in flight", async () => {
    const held = gate();
    const { doc, path, probe } = await opened("a.txt", "one\n", (host) => ({
      ...host,
      writeTextFile: async (p, t, e) => {
        await held.promise;
        return host.writeTextFile(p, t, e);
      },
    }));
    const first = doc.save("two\n");
    await new Promise((resolve) => setImmediate(resolve));
    const result = await doc.handOff("one\n");
    assert.equal(result.open, false);
    held.open();
    await first;
    assert.equal(probe.writes.length, 1);
    assert.equal(await onDisk(path), "two\n");
  });

  it("may not open and writes nothing while a conflict is showing", async () => {
    const { doc, path, probe } = await opened("a.txt", "one\n");
    await writeFile(path, "external\n");
    await doc.save("two\n");
    const writes = probe.writes.length;
    const result = await doc.handOff("two\n");
    assert.equal(result.open, false);
    assert.equal(probe.writes.length, writes);
    assert.equal(await onDisk(path), "external\n");
  });

  it("may open a read-only local file over the size limit, writing nothing", async () => {
    const { doc, path, probe } = await opened("big.txt", "x".repeat(LIMIT + 10));
    assert.equal(doc.status.kind, "readonly");
    const result = await doc.handOff(doc.snapshot);
    assert.equal(result.open, true);
    assert.equal(probe.writes.length, 0);
    assert.equal((await stat(path)).size, LIMIT + 10);
  });

  it("may not open a missing file, a folder or a binary file", async () => {
    const missing = await opened("missing.txt", null);
    assert.equal((await missing.doc.handOff("")).open, false);
    await mkdir(join(dir, "folder"));
    const folder = await opened("folder", null);
    assert.equal((await folder.doc.handOff("")).open, false);
    const binary = await opened("b.bin", "a\0b");
    assert.equal((await binary.doc.handOff("a\0b")).open, false);
  });

  it("may not open a file on another machine", async () => {
    const path = join(dir, "remote.txt");
    await writeFile(path, "one\n");
    const { host } = realHost();
    const doc = new EditorDocument(
      { ...host, readTextFile: async (p, o) => host.readTextFile(p, { ...o, on: null }) },
      path,
      "other",
    );
    await doc.open();
    assert.equal(doc.status.kind, "readonly");
    assert.equal((await doc.handOff("one\n")).open, false);
    assert.equal(doc.canHandOff(), false);
  });

  it("offers the hand-off only for an editable or a local read-only file", async () => {
    assert.equal((await opened("a.txt", "one\n")).doc.canHandOff(), true);
    assert.equal((await opened("big.txt", "x".repeat(LIMIT + 10))).doc.canHandOff(), true);
    assert.equal((await opened("missing.txt", null)).doc.canHandOff(), false);
  });
});

type RemoteCall = { command: string; args: string[]; on: string | null | undefined };

/** What a fake machine "box" holds, and what was asked of it. */
type Machine = {
  disk: string | null;
  readFails: boolean;
  reads: { path: string; on: string | null | undefined }[];
  localWrites: string[];
  calls: RemoteCall[];
};

/** The base64 chunks of a write call, decoded back to the text it carries. */
const sentText = (call: RemoteCall | undefined): string =>
  Buffer.from((call?.args ?? []).slice(5).join(""), "base64").toString("utf8");

const succeeded = (machine: Machine, call: RemoteCall) => {
  machine.disk = sentText(call);
  return { code: 0, stdout: "", stderr: "" };
};

/** A host whose machine "box" holds `disk`; `answer` decides what each exec there returns, by default a successful write. */
async function openedRemote(
  disk: string | null,
  answer: (machine: Machine, call: RemoteCall, number: number) => Promise<ExecResult> | ExecResult = succeeded,
) {
  const machine: Machine = { disk, readFails: false, reads: [], localWrites: [], calls: [] };
  const host: Host = {
    async readTextFile(path, options) {
      machine.reads.push({ path, on: options?.on });
      if (machine.readFails || options?.on !== "box") throw new Error("machine unreachable");
      return machine.disk;
    },
    async writeTextFile(path) {
      machine.localWrites.push(path);
      return null;
    },
    async exec(command, args = [], options) {
      const call = { command, args, on: options?.on };
      machine.calls.push(call);
      return answer(machine, call, machine.calls.length);
    },
  };
  const doc = new EditorDocument(host, "/srv/app/file.txt", "box");
  await doc.open();
  return { doc, machine };
}

describe("unlocking a file on another machine", () => {
  it("makes a valid file editable with the text it was opened with", async () => {
    const { doc } = await openedRemote("abc");
    assert.equal(doc.unlock(), true);
    assert.deepEqual(doc.status, { kind: "editable" });
    assert.equal(doc.snapshot, "abc");
    assert.equal(doc.dirty("abcd"), true);
    assert.equal(doc.dirty("abc"), false);
  });

  it("unlocks a file of exactly 256 KiB", async () => {
    const { doc } = await openedRemote("a".repeat(262144));
    assert.equal(doc.unlock(), true);
  });

  it("counts bytes, not characters: 256 KiB of two-byte characters unlocks", async () => {
    const { doc } = await openedRemote("é".repeat(131072));
    assert.equal(doc.unlock(), true);
  });

  it("does not unlock a file one byte over 256 KiB and says it is too large to edit", async () => {
    const { doc } = await openedRemote("a".repeat(262145));
    assert.equal(doc.unlock(), false);
    assert.deepEqual(doc.status, {
      kind: "readonly",
      message: "File too large to edit on another machine · read-only",
    });
  });

  it("does not unlock 256 KiB and one byte of multibyte text", async () => {
    const { doc } = await openedRemote("é".repeat(131072) + "a");
    assert.equal(doc.unlock(), false);
    assert.equal(doc.status.kind, "readonly");
  });

  it("does not unlock a file that is not valid UTF-8", async () => {
    const { doc } = await openedRemote("a�b");
    assert.equal(doc.unlock(), false);
    assert.deepEqual(doc.status, { kind: "readonly", message: "Not valid UTF-8 · read-only" });
  });

  it("does not unlock a file that is absent, binary, or not opened yet", async () => {
    const absent = await openedRemote(null);
    assert.equal(absent.doc.unlock(), false);
    assert.equal(absent.doc.status.kind, "unavailable");
    const binary = await openedRemote("a\0b");
    assert.equal(binary.doc.unlock(), false);
    assert.equal(binary.doc.status.kind, "unavailable");
    const fresh = new EditorDocument(realHost().host, "/x", "box");
    assert.equal(fresh.unlock(), false);
    assert.deepEqual(fresh.status, { kind: "loading" });
  });

  it("does not unlock a read-only file on this machine", async () => {
    const { doc } = await opened("big.txt", "x".repeat(LIMIT + 10));
    assert.equal(doc.status.kind, "readonly");
    assert.equal(doc.unlock(), false);
    assert.equal(doc.status.kind, "readonly");
  });

  it("returns false and changes nothing for a document that is already editable", async () => {
    const { doc } = await opened("a.txt", "one\n");
    assert.equal(doc.unlock(), false);
    assert.deepEqual(doc.status, { kind: "editable" });
    const remote = await openedRemote("abc");
    remote.doc.unlock();
    assert.equal(remote.doc.unlock(), false);
    assert.deepEqual(remote.doc.status, { kind: "editable" });
  });

  it("does not offer an unlocked file to another program", async () => {
    const { doc } = await openedRemote("abc");
    doc.unlock();
    assert.equal(doc.canHandOff(), false);
    assert.deepEqual(await doc.handOff("abc"), { open: false, shown: undefined });
  });
});

describe("whether a file on another machine can be unlocked", () => {
  it("is true for a valid text file read from another machine, until it is unlocked", async () => {
    const { doc } = await openedRemote("abc");
    assert.equal(doc.canUnlock(), true);
    doc.unlock();
    assert.equal(doc.canUnlock(), false);
  });

  it("is false for a file that is not valid UTF-8, one that is too large, one that is absent or binary, and one that is not opened yet", async () => {
    assert.equal((await openedRemote("a\uFFFDb")).doc.canUnlock(), false);
    assert.equal((await openedRemote("a".repeat(262145))).doc.canUnlock(), false);
    assert.equal((await openedRemote(null)).doc.canUnlock(), false);
    assert.equal((await openedRemote("a\0b")).doc.canUnlock(), false);
    assert.equal(new EditorDocument(realHost().host, "/x", "box").canUnlock(), false);
  });

  it("is false for files on this machine, read-only or editable", async () => {
    assert.equal((await opened("big.txt", "x".repeat(LIMIT + 10))).doc.canUnlock(), false);
    assert.equal((await opened("a.txt", "one\n")).doc.canUnlock(), false);
  });

  it("is false for a small valid text file on this machine that is read-only because its path cannot be resolved", async () => {
    const { doc } = await opened("a.txt", "one\n", (host) => ({
      ...host,
      exec: (command, args) =>
        command === "realpath" ? Promise.resolve({ code: 1, stdout: "", stderr: "" }) : host.exec(command, args),
    }));
    assert.deepEqual(doc.status, { kind: "readonly", message: "Could not resolve the file path · read-only" });
    assert.equal(doc.canUnlock(), false);
    assert.equal(doc.unlock(), false);
    assert.deepEqual(doc.status, { kind: "readonly", message: "Could not resolve the file path · read-only" });
  });
});

describe("saving a file on another machine", () => {
  it("writes through exec on that machine, never writeTextFile, and the snapshot becomes the text", async () => {
    const { doc, machine } = await openedRemote("abc");
    doc.unlock();
    assert.equal(await doc.save("héllo ✓"), "héllo ✓");
    assert.equal(machine.localWrites.length, 0);
    assert.equal(machine.calls.length, 1);
    assert.equal(machine.calls[0]?.command, "sh");
    assert.equal(machine.calls[0]?.on, "box");
    assert.equal(machine.calls[0]?.args[3], "/srv/app/file.txt");
    assert.equal(machine.calls[0]?.args[4], "1219131554 3");
    assert.equal(sentText(machine.calls[0]), "héllo ✓");
    assert.equal(doc.snapshot, "héllo ✓");
    assert.equal(doc.dirty("héllo ✓"), false);
    assert.equal(doc.conflict, undefined);
    assert.equal(doc.failure, undefined);
  });

  it("writes the text as typed, with no formatter run", async () => {
    const { doc, machine } = await openedRemote("a=1");
    doc.unlock();
    await doc.save("a  =  2");
    assert.equal(machine.calls.length, 1);
    assert.equal(sentText(machine.calls[0]), "a  =  2");
    assert.equal(doc.notice, undefined);
  });

  it("expects the file to be absent when it was deleted and a conflict is overwritten", async () => {
    const { doc, machine } = await openedRemote("abc", (m, call, number) =>
      number === 1 ? { code: 75, stdout: "", stderr: "" } : succeeded(m, call),
    );
    doc.unlock();
    machine.disk = null;
    await doc.save("new");
    assert.deepEqual(doc.conflict, { disk: null });
    await doc.overwrite("new");
    assert.equal(machine.calls[1]?.args[4], "");
    assert.equal(doc.conflict, undefined);
    assert.equal(doc.snapshot, "new");
  });

  it("reads the file on that machine after a conflict answer and sets the conflict", async () => {
    const { doc, machine } = await openedRemote("abc", () => ({ code: 75, stdout: "", stderr: "" }));
    doc.unlock();
    machine.disk = "theirs";
    assert.equal(await doc.save("mine"), undefined);
    assert.deepEqual(doc.conflict, { disk: "theirs" });
    assert.equal(doc.failure, undefined);
    assert.equal(doc.snapshot, "abc");
    assert.deepEqual(machine.reads.at(-1), { path: "/srv/app/file.txt", on: "box" });
  });

  it("overwrites a conflict by writing with the disk text as expected", async () => {
    const { doc, machine } = await openedRemote("abc", (m, call, number) =>
      number === 1 ? { code: 75, stdout: "", stderr: "" } : succeeded(m, call),
    );
    doc.unlock();
    machine.disk = "theirs";
    await doc.save("mine");
    assert.equal(await doc.overwrite("mine"), "mine");
    assert.equal(machine.calls.length, 2);
    assert.equal(machine.calls[1]?.args[4], "634228237 6");
    assert.equal(sentText(machine.calls[1]), "mine");
    assert.equal(machine.localWrites.length, 0);
    assert.equal(doc.conflict, undefined);
    assert.equal(doc.snapshot, "mine");
    assert.equal(machine.disk, "mine");
  });

  it("sets a failure with the reason when the machine cannot be reached", async () => {
    const { doc, machine } = await openedRemote("abc", () => Promise.reject(new Error("no route to box")));
    doc.unlock();
    machine.readFails = true;
    assert.equal(await doc.save("new"), undefined);
    assert.equal(doc.failure, "Could not save: no route to box");
    assert.equal(doc.conflict, undefined);
    assert.equal(doc.snapshot, "abc");
  });

  it("sets a failure with what the command printed when it exits with another code", async () => {
    const { doc } = await openedRemote("abc", () => ({ code: 1, stdout: "", stderr: "mktemp: Permission denied\n" }));
    doc.unlock();
    assert.equal(await doc.save("new"), undefined);
    assert.equal(doc.failure, "Could not save: mktemp: Permission denied");
    assert.equal(doc.conflict, undefined);
    assert.equal(doc.snapshot, "abc");
  });

  it("counts a lost reply as saved when the machine now holds the text", async () => {
    const { doc, machine } = await openedRemote("abc", (m, call) => {
      m.disk = sentText(call);
      return Promise.reject(new Error("timed out"));
    });
    doc.unlock();
    assert.equal(await doc.save("new"), "new");
    assert.equal(doc.failure, undefined);
    assert.equal(doc.snapshot, "new");
    assert.equal(machine.disk, "new");
  });

  it("writes nothing for a second save while one is running", async () => {
    let release: (result: ExecResult) => void = () => undefined;
    const { doc, machine } = await openedRemote("abc", (m, call) => {
      m.disk = sentText(call);
      return new Promise<ExecResult>((resolve) => {
        release = resolve;
      });
    });
    doc.unlock();
    const first = doc.save("one");
    const second = await doc.save("two");
    assert.equal(second, undefined);
    release({ code: 0, stdout: "", stderr: "" });
    assert.equal(await first, "one");
    assert.equal(machine.calls.length, 1);
  });

  it("reports a conflict when nothing was edited and the file changed on that machine", async () => {
    const { doc, machine } = await openedRemote("abc");
    doc.unlock();
    machine.disk = "changed";
    await doc.save("abc");
    assert.deepEqual(doc.conflict, { disk: "changed" });
    assert.equal(machine.calls.length, 0);
    assert.deepEqual(machine.reads.at(-1), { path: "/srv/app/file.txt", on: "box" });
  });

  it("still saves a file on this machine through writeTextFile", async () => {
    const { doc, path, probe } = await opened("a.txt", "one\n");
    assert.equal(await doc.save("two\n"), "two\n");
    assert.deepEqual(
      probe.writes.map((write) => write.text),
      ["two\n"],
    );
    assert.equal(await onDisk(path), "two\n");
  });
});
