import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { diagramNames, createDiagramRenderer, type DiagramExec, type DiagramWrite } from "../../src/editor/mermaid.ts";

const HOME = "/home/u/.config/herdr-app";
const ok = { code: 0, stdout: "", stderr: "" };

/** A fake host: files that exist, every call in order, and per-command behaviours. */
function host(options: { existing?: string[]; mmdc?: (args: string[]) => ReturnType<DiagramExec>; mkdir?: () => ReturnType<DiagramExec>; mv?: () => ReturnType<DiagramExec>; write?: DiagramWrite } = {}) {
  const files = new Set(options.existing ?? []);
  const calls: string[] = [];
  const exec: DiagramExec = async (command, args = []) => {
    calls.push(`${command} ${args.join(" ")}`);
    if (command === "test") return { ...ok, code: files.has(String(args[1])) ? 0 : 1 };
    if (command === "mkdir") return options.mkdir ? options.mkdir() : ok;
    if (command === "mmdc") return options.mmdc ? options.mmdc(args) : ok;
    if (command === "mv") return options.mv ? options.mv() : ok;
    throw new Error(`unexpected command ${command}`);
  };
  const write: DiagramWrite = async (path, text, expected) => {
    calls.push(`write ${path}`);
    if (options.write) return options.write(path, text, expected);
    files.add(path);
    return null;
  };
  return { exec, write, calls, files };
}

describe("diagram cache", () => {
  const sha = (theme: string, source: string) => createHash("sha256").update(`${theme}\0${source}`).digest("hex");

  it("names the files by the hash of the theme, a NUL and the source", () => {
    assert.deepEqual(diagramNames("graph TD\nA-->B\n", true), {
      svg: `editor-preview/mermaid-${sha("dark", "graph TD\nA-->B\n")}.svg`,
      input: `editor-preview/mermaid-${sha("dark", "graph TD\nA-->B\n")}.mmd`,
    });
    assert.equal(diagramNames("x", false).svg, `editor-preview/mermaid-${sha("default", "x")}.svg`);
  });

  it("gives the dark and light themes two names", () => assert.notEqual(diagramNames("A", true).svg, diagramNames("A", false).svg));

  it("gives a one-character change another name", () => assert.notEqual(diagramNames("graph TD\nA-->B\n", true).svg, diagramNames("graph TD\nA-->C\n", true).svg));

  it("never puts the source in the name", () => assert.match(diagramNames("graph TD\n../../etc\n", true).svg, /^editor-preview\/mermaid-[0-9a-f]{64}\.svg$/));

  it("returns the cached picture without running mmdc or writing", async () => {
    const names = diagramNames("A", false);
    const fake = host({ existing: [`${HOME}/${names.svg}`] });
    const result = await createDiagramRenderer({ appHome: HOME, exec: fake.exec, write: fake.write })("A", false);
    assert.deepEqual(result, { kind: "svg", path: names.svg });
    assert.deepEqual(fake.calls, [`test -s ${HOME}/${names.svg}`]);
  });
});

describe("diagram render", () => {
  const names = diagramNames("A-->B\n", true);
  const render = (fake: ReturnType<typeof host>, dark = true) => createDiagramRenderer({ appHome: HOME, exec: fake.exec, write: fake.write })("A-->B\n", dark);

  const stagedOf = (fake: ReturnType<typeof host>): string => {
    const call = fake.calls.find(c => c.startsWith("mmdc "));
    return String(call?.match(/ -o (\S+) /)?.[1]);
  };

  it("makes the folder, writes the source, draws to a staged name and moves it over the picture", async () => {
    const fake = host();
    assert.deepEqual(await render(fake), { kind: "svg", path: names.svg });
    const staged = stagedOf(fake);
    assert.match(staged, new RegExp(`^${HOME}/editor-preview/mermaid-[0-9a-f]{64}\\.[0-9a-z]+\\.svg$`));
    assert.notEqual(staged, `${HOME}/${names.svg}`);
    assert.deepEqual(fake.calls, [
      `test -s ${HOME}/${names.svg}`,
      `mkdir -p -- ${HOME}/editor-preview`,
      `write ${HOME}/${names.input}`,
      `mmdc -i ${HOME}/${names.input} -o ${staged} -t dark -b transparent`,
      `mv -f -- ${staged} ${HOME}/${names.svg}`,
    ]);
  });

  it("uses another staged name for each render of the same source", async () => {
    const first = host();
    const second = host();
    await render(first);
    await render(second);
    assert.notEqual(stagedOf(first), stagedOf(second));
  });

  it("fails when the staged picture cannot be moved", async () => {
    const fake = host({ mv: async () => ({ code: 1, stdout: "", stderr: "mv: denied" }) });
    assert.deepEqual(await render(fake), { kind: "failed", message: "mv: denied" });
  });

  it("fails when the move rejects", async () => {
    const fake = host({ mv: async () => { throw new Error("no shell"); } });
    assert.deepEqual(await render(fake), { kind: "failed", message: "no shell" });
  });

  it("does not move anything when mmdc fails", async () => {
    const fake = host({ mmdc: async () => ({ code: 1, stdout: "", stderr: "bad" }) });
    await render(fake);
    assert.ok(!fake.calls.some(call => call.startsWith("mv ")));
  });

  it("reports mmdc as missing when the shell says command not found", async () => {
    const fake = host({ mmdc: async () => { throw new Error("mmdc: command not found"); } });
    assert.deepEqual(await render(fake), { kind: "missing" });
  });

  it("fails, not missing, when mmdc times out", async () => {
    const fake = host({ mmdc: async () => { throw new Error("timed out after 120000 ms"); } });
    assert.deepEqual(await render(fake), { kind: "failed", message: "timed out after 120000 ms" });
  });

  it("runs mmdc with the default theme for a light app", async () => {
    const fake = host();
    await render(fake, false);
    assert.ok(fake.calls.find(call => call.startsWith("mmdc "))?.includes(" -t default -b transparent"));
  });

  it("writes the source only when the file is new", async () => {
    let seen: unknown[] = [];
    const fake = host({ write: async (...args) => { seen = args; return null; } });
    await render(fake);
    assert.deepEqual(seen, [`${HOME}/${names.input}`, "A-->B\n", null]);
  });

  it("is not an error when the input file already exists", async () => {
    const fake = host({ existing: [`${HOME}/${names.input}`], write: async () => { throw new Error("file exists"); } });
    assert.deepEqual(await render(fake), { kind: "svg", path: names.svg });
  });

  it("reports mmdc as missing when it cannot start", async () => {
    const fake = host({ mmdc: async () => { throw new Error("spawn mmdc ENOENT"); } });
    assert.deepEqual(await render(fake), { kind: "missing" });
  });

  it("reports mmdc as missing when the shell exits 127", async () => {
    const fake = host({ mmdc: async () => ({ code: 127, stdout: "", stderr: "mmdc: not found" }) });
    assert.deepEqual(await render(fake), { kind: "missing" });
  });

  it("fails with mmdc's trimmed stderr on another non-zero exit", async () => {
    const fake = host({ mmdc: async () => ({ code: 1, stdout: "out", stderr: "  Parse error on line 2\n" }) });
    assert.deepEqual(await render(fake), { kind: "failed", message: "Parse error on line 2" });
  });

  it("falls back to stdout when stderr is empty", async () => {
    const fake = host({ mmdc: async () => ({ code: 2, stdout: " bad diagram \n", stderr: "" }) });
    assert.deepEqual(await render(fake), { kind: "failed", message: "bad diagram" });
  });

  it("fails without running mmdc when the folder cannot be made", async () => {
    const fake = host({ mkdir: async () => ({ code: 1, stdout: "", stderr: "mkdir: denied" }) });
    const result = await render(fake);
    assert.equal(result.kind, "failed");
    assert.ok(!fake.calls.some(call => call.startsWith("mmdc")));
  });

  it("fails without running mmdc when the folder step rejects", async () => {
    const fake = host({ mkdir: async () => { throw new Error("no shell"); } });
    assert.deepEqual(await render(fake), { kind: "failed", message: "no shell" });
    assert.ok(!fake.calls.some(call => call.startsWith("mmdc")));
  });

  it("fails without running mmdc when the source cannot be written", async () => {
    const fake = host({ write: async () => { throw new Error("disk full"); } });
    assert.deepEqual(await render(fake), { kind: "failed", message: "disk full" });
    assert.ok(!fake.calls.some(call => call.startsWith("mmdc")));
  });
});

describe("failure line", () => {
  const render = (message: string) => {
    const fake = host({ mmdc: async () => ({ code: 3, stdout: "", stderr: message }) });
    return createDiagramRenderer({ appHome: HOME, exec: fake.exec, write: fake.write })("A-->B\n", true);
  };

  it("shows the first non-empty line of a stack trace", async () => {
    assert.deepEqual(await render("\n\nError: Parse error on line 2\n    at x (y.js:1)\n"), { kind: "failed", message: "Error: Parse error on line 2" });
  });

  it("keeps a one-line message", async () => assert.deepEqual(await render("boom"), { kind: "failed", message: "boom" }));

  it("names the exit code when the message is empty", async () => assert.deepEqual(await render("  \n"), { kind: "failed", message: "mmdc exited with 3" }));
});
