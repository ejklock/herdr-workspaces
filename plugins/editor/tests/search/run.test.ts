import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Exec, ExecResult } from "../../src/kernel/exec.ts";
import { DEFAULT_SEARCH_OPTIONS } from "../../src/search/rg-args.ts";
import type { SearchOptions } from "../../src/search/rg-args.ts";
import { runSearch } from "../../src/search/run.ts";
import type { SearchOutcome } from "../../src/search/run.ts";

/** An Exec that runs the command for real, in `cwd`, and records what it was asked. */
function realExec(calls: { command: string; args: string[]; cwd: string | undefined; on: string | null | undefined }[] = [], path?: string): Exec {
  return (command, args = [], options = {}) =>
    new Promise<ExecResult>((resolve, reject) => {
      calls.push({ command, args, cwd: options.cwd, on: options.on });
      // With a PATH of its own the child still finds sh by its absolute path
      const [program, env] = path === undefined ? [command, process.env] : [command === "sh" ? "/bin/sh" : command, { ...process.env, PATH: path }];
      const child = spawn(program, args, { cwd: options.cwd, env, stdio: ["ignore", "pipe", "pipe"] });
      const out: Buffer[] = [], err: Buffer[] = [];
      child.stdout.on("data", chunk => out.push(chunk));
      child.stderr.on("data", chunk => err.push(chunk));
      child.on("error", reject);
      child.on("close", code => resolve({ code: code ?? -1, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8") }));
    });
}

const results = (outcome: SearchOutcome) => {
  assert.equal(outcome.kind, "results", JSON.stringify(outcome).slice(0, 300));
  return outcome.kind === "results" ? outcome : { files: [], truncated: false };
};

let root = "";
const search = (query: Parameters<typeof runSearch>[2], options: SearchOptions = DEFAULT_SEARCH_OPTIONS, exec: Exec = realExec()): Promise<SearchOutcome> =>
  runSearch(exec, root, query, options, null);

/** The matched files as `relative path -> [line:startColumn-endColumn]`, sorted by path. */
const summary = (outcome: SearchOutcome): Record<string, string[]> => {
  const found = results(outcome);
  const entries = found.files.map(file => [file.path.slice(root.length + 1), file.matches.flatMap(match => match.ranges.map(({ source }) => `${source.startLine}:${source.startColumn}-${source.endColumn}`))] as const);
  return Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b)));
};

describe("search through rg", () => {
  before(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "search-run-")));
    for (const dir of ["src", "docs", "node_modules", "many"]) mkdirSync(join(root, dir));
    writeFileSync(join(root, "src/a.txt"), "hello world\nsecond hello\n");
    writeFileSync(join(root, "src/b.js"), "const x = 'hello js';\n");
    writeFileSync(join(root, "docs/c.md"), "# hello md\n");
    writeFileSync(join(root, "ignored.log"), "hello ignored\n");
    writeFileSync(join(root, ".gitignore"), "*.log\n");
    writeFileSync(join(root, "node_modules/x.js"), "hello node_modules\n");
    writeFileSync(join(root, "quotes.txt"), "it's $(touch marker) `x` \"y\"\nnext line\n");
    writeFileSync(join(root, "many/needles.txt"), "needle\n".repeat(20001));
    writeFileSync(join(root, "many/wide.txt"), ("needle " + "w".repeat(100_000) + "\n").repeat(120));
    writeFileSync(join(root, "long.txt"), "a".repeat(3000) + "needle\n");
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  it("finds a literal in the expected files, lines and columns, skipping the default excludes and ignored files", async () => {
    const found = summary(await search({ pattern: "hello" }, { ...DEFAULT_SEARCH_OPTIONS, includes: ["src/**", "docs/**", "node_modules/**"] }));
    assert.deepEqual(found, { "docs/c.md": ["0:2-7"], "src/a.txt": ["0:0-5", "1:7-12"], "src/b.js": ["0:11-16"] });
  });

  it("skips .gitignore'd files while ignore files are used, and finds them when they are not", async () => {
    const used = Object.keys(summary(await search({ pattern: "hello ignored" })));
    assert.deepEqual(used, []);
    const notUsed = Object.keys(summary(await search({ pattern: "hello ignored" }, { ...DEFAULT_SEARCH_OPTIONS, useIgnoreFiles: { local: false, parent: false } })));
    assert.deepEqual(notUsed, ["ignored.log"]);
  });

  it("filters files with an include and an exclude glob", async () => {
    const options = { ...DEFAULT_SEARCH_OPTIONS, includes: ["src/**"], excludes: ["**/*.js"] };
    assert.deepEqual(Object.keys(summary(await search({ pattern: "hello" }, options))), ["src/a.txt"]);
    assert.deepEqual(Object.keys(summary(await search({ pattern: "hello" }, { ...DEFAULT_SEARCH_OPTIONS, includes: ["{docs,src}/*.{md,js}"] }))), ["docs/c.md", "src/b.js"]);
  });

  it("returns an empty result, not an error, when nothing matches", async () => {
    assert.deepEqual(await search({ pattern: "no such text anywhere" }), { kind: "results", files: [], truncated: false });
  });

  it("groups the matches of a file together and gives each line a preview", async () => {
    const found = results(await search({ pattern: "hello" }, { ...DEFAULT_SEARCH_OPTIONS, includes: ["src/a.txt"] }));
    assert.deepEqual(found.files.map(file => [file.path, file.matches.map(match => match.previewText)]), [[`${root}/src/a.txt`, ["hello world", "second hello"]]]);
  });

  it("honours match case and whole word", async () => {
    const options = { ...DEFAULT_SEARCH_OPTIONS, includes: ["src/**"] };
    assert.deepEqual(Object.keys(summary(await search({ pattern: "HELLO", isCaseSensitive: true }, options))), []);
    assert.deepEqual(Object.keys(summary(await search({ pattern: "HELLO" }, options))), ["src/a.txt", "src/b.js"]);
    assert.deepEqual(Object.keys(summary(await search({ pattern: "hell", isWordMatch: true }, options))), []);
    assert.deepEqual(Object.keys(summary(await search({ pattern: "hello", isWordMatch: true }, options))), ["src/a.txt", "src/b.js"]);
  });

  it("matches a regular expression, with a \\n reaching a line break", async () => {
    const options = { ...DEFAULT_SEARCH_OPTIONS, includes: ["src/a.txt"] };
    assert.deepEqual(summary(await search({ pattern: "hel+o w\\w+", isRegExp: true }, options)), { "src/a.txt": ["0:0-11"] });
    assert.deepEqual(summary(await search({ pattern: "world\\nsecond", isRegExp: true, isMultiline: true }, options)), { "src/a.txt": ["0:6-6"] });
  });

  it("gives rg's message, worded as VS Code words it, for an invalid regular expression and an invalid glob", async () => {
    assert.deepEqual(await search({ pattern: "(", isRegExp: true }), { kind: "error", message: "Regex parse error: missing closing parenthesis" });
    assert.deepEqual(await search({ pattern: "a" }, { ...DEFAULT_SEARCH_OPTIONS, includes: ["["] }), { kind: "error", message: "Error parsing glob '/[': unclosed character class; missing ']'" });
  });

  it("reports a missing rg as its own outcome when the check exits 127", async () => {
    const calls: { command: string; args: string[] }[] = [];
    const exec: Exec = async (command, args = []) => {
      calls.push({ command, args });
      return { code: 127, stdout: "", stderr: "" };
    };
    assert.deepEqual(await search({ pattern: "x" }, DEFAULT_SEARCH_OPTIONS, exec), { kind: "no-rg" });
    assert.equal(calls.length, 1);
  });

  it("reports an exec that fails as an error with its message", async () => {
    const exec: Exec = () => Promise.reject(new Error("machine unreachable"));
    assert.deepEqual(await search({ pattern: "x" }, DEFAULT_SEARCH_OPTIONS, exec), { kind: "error", message: "machine unreachable" });
  });

  it("reports a regular expression JavaScript cannot parse under whole word as an error, running nothing", async () => {
    const calls: unknown[] = [];
    const exec: Exec = async () => {
      calls.push(1);
      return { code: 0, stdout: "", stderr: "" };
    };
    const outcome = await search({ pattern: "(", isRegExp: true, isWordMatch: true }, DEFAULT_SEARCH_OPTIONS, exec);
    assert.equal(outcome.kind, "error");
    assert.equal(calls.length, 0);
  });

  it("stops at 20,000 results and marks the result truncated", async () => {
    const found = results(await search({ pattern: "needle" }, { ...DEFAULT_SEARCH_OPTIONS, includes: ["many/needles.txt"] }));
    assert.equal(found.files.flatMap(file => file.matches).length, 20_000);
    assert.equal(found.truncated, true);
  });

  it("marks the result truncated when the output is cut at the byte cap, and stops rg early", async () => {
    const started = Date.now();
    const found = results(await search({ pattern: "needle" }, { ...DEFAULT_SEARCH_OPTIONS, includes: ["many/wide.txt"] }));
    const count = found.files.flatMap(file => file.matches).length;
    assert.equal(found.truncated, true);
    assert.ok(count > 0 && count < 120, `read ${count} matches`);
    assert.ok(Date.now() - started < 20_000);
  });

  it("keeps a long line short for a literal and whole for a regular expression", async () => {
    const options = { ...DEFAULT_SEARCH_OPTIONS, includes: ["long.txt"] };
    const literal = results(await search({ pattern: "needle" }, options)).files[0]?.matches[0]?.previewText ?? "";
    const regexp = results(await search({ pattern: "needl[e]", isRegExp: true }, options)).files[0]?.matches[0]?.previewText ?? "";
    assert.ok(literal.startsWith("⟪ ") && literal.length < 1100, `${literal.length}`);
    assert.equal(regexp, "a".repeat(3000) + "needle");
  });

  it("runs sh -c with the user parts single-quote escaped, in the folder, on the given machine", async () => {
    const calls: { command: string; args: string[]; cwd: string | undefined; on: string | null | undefined }[] = [];
    await runSearch(realExec(calls), root, { pattern: "it's $(id)\n" }, DEFAULT_SEARCH_OPTIONS, "devbox");
    assert.equal(calls.length, 1);
    const call = calls[0];
    assert.equal(call?.command, "sh");
    assert.equal(call?.args[0], "-c");
    assert.equal(call?.args.length, 2);
    assert.ok(call?.args[1]?.includes("'it'\\''s $(id)\n'"), call?.args[1]);
    assert.equal(call?.cwd, root);
    assert.equal(call?.on, "devbox");
    const local = calls.splice(0);
    await runSearch(realExec(calls), root, { pattern: "x" }, DEFAULT_SEARCH_OPTIONS, null);
    assert.equal(calls[0]?.on, null);
    assert.equal(local.length, 1);
  });

  it("finds a pattern with a quote, $() and a newline by its literal text and runs nothing", async () => {
    const options = { ...DEFAULT_SEARCH_OPTIONS, includes: ["quotes.txt"] };
    const found = summary(await search({ pattern: "it's $(touch marker) `x` \"y\"\nnext", isMultiline: true }, options));
    assert.deepEqual(found, { "quotes.txt": ["0:0-4"] });
    assert.deepEqual(summary(await search({ pattern: "it's $(touch marker)" }, options)), { "quotes.txt": ["0:0-20"] });
    assert.equal(existsSync(join(root, "marker")), false);
    assert.equal(existsSync("marker"), false);
  });

  it("gives rg's message, worded as VS Code words it, for a literal with a line break and no multiline", async () => {
    const outcome = await search({ pattern: "a\nb" });
    assert.deepEqual(outcome, { kind: "error", message: 'The literal "\\n" is not allowed in a regex' });
  });
});

describe("search output limits", () => {
  const STDOUT_CAP = 7_000_000, STDERR_CAP = 1_000_000;
  const matchLine = (padding: number): string => JSON.stringify({
    type: "match",
    data: { path: { text: "./a.txt" }, lines: { text: "x".repeat(padding) + "\n" }, line_number: 1, absolute_offset: 0, submatches: [{ match: { text: "x" }, start: 0, end: 1 }] },
  }) + "\n";
  const fake = (stdout: string, stderr = "", code = 0): Exec => async () => ({ code, stdout, stderr });
  const query = { pattern: "x" };
  let bin = "", noRg = "";

  before(() => {
    bin = realpathSync(mkdtempSync(join(tmpdir(), "search-bin-")));
    noRg = join(bin, "no-rg");
    mkdirSync(noRg);
    // The pipeline's own tools stay reachable, so only the rg check can turn a missing rg into exit 127
    for (const tool of ["head", "cat"]) {
      const found = ["/usr/bin", "/bin"].map(dir => join(dir, tool)).find(file => existsSync(file));
      assert.ok(found, `${tool} not found in /usr/bin or /bin`);
      symlinkSync(found, join(noRg, tool));
    }
  });
  after(() => rmSync(bin, { recursive: true, force: true }));

  /** Puts an executable `rg` that runs `body` (a sh script) in its own folder and returns the folder. */
  function fakeRg(name: string, body: string): string {
    const dir = join(bin, name);
    mkdirSync(dir);
    writeFileSync(join(dir, "rg"), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return `${dir}:/usr/bin:/bin`;
  }

  it("marks the result truncated when the output is exactly the byte cap and ends on a line break", async () => {
    const base = matchLine(0).length;
    const output = matchLine(STDOUT_CAP - base);
    assert.equal(new TextEncoder().encode(output).length, STDOUT_CAP);
    const outcome = await runSearch(fake(output), "/r", query, DEFAULT_SEARCH_OPTIONS, null);
    assert.equal(results(outcome).truncated, true);
    const shorter = await runSearch(fake(matchLine(STDOUT_CAP - base - 1)), "/r", query, DEFAULT_SEARCH_OPTIONS, null);
    assert.equal(results(shorter).truncated, false);
  });

  it("returns the results of a run whose stderr is far over its cap, keeping stderr under the cap", async () => {
    const line = matchLine(5).trim();
    const path = fakeRg("noisy", `printf '%s\\n' '${line}'\nhead -c 3000000 /dev/zero | tr '\\0' e >&2`);
    const seen: ExecResult[] = [];
    const exec = realExec([], path);
    const outcome = await runSearch(async (...args) => { const result = await exec(...args); seen.push(result); return result; }, "/", query, DEFAULT_SEARCH_OPTIONS, null);
    assert.equal(results(outcome).files.length, 1);
    assert.equal(seen[0]?.stderr.length, STDERR_CAP);
  });

  it("returns rg's message when its stderr is far over the cap", async () => {
    const path = fakeRg("loud", `echo "rg: error parsing glob 'x': boom" >&2\nhead -c 3000000 /dev/zero | tr '\\0' e >&2\nexit 2`);
    assert.deepEqual(await runSearch(realExec([], path), "/", query, DEFAULT_SEARCH_OPTIONS, null), { kind: "error", message: "Error parsing glob 'x': boom" });
  });

  it("keeps stdout under its cap while stderr is also written", async () => {
    const path = fakeRg("both", `head -c 9000000 /dev/zero | tr '\\0' o\nhead -c 100 /dev/zero | tr '\\0' e >&2`);
    const seen: ExecResult[] = [];
    const exec = realExec([], path);
    await runSearch(async (...args) => { const result = await exec(...args); seen.push(result); return result; }, "/", query, DEFAULT_SEARCH_OPTIONS, null).catch(() => undefined);
    assert.equal(seen[0]?.stdout.length, STDOUT_CAP);
    assert.equal(seen[0]?.stderr.length, 100);
  });

  it("reports a missing rg through the real shell when head and cat are present but rg is not", async () => {
    assert.deepEqual(await runSearch(realExec([], noRg), "/", query, DEFAULT_SEARCH_OPTIONS, null), { kind: "no-rg" });
  });

  it("passes the default timeout, and an explicit one, to exec", async () => {
    const seen: (number | undefined)[] = [];
    const exec: Exec = async (_command, _args, options) => {
      seen.push(options?.timeout);
      return { code: 0, stdout: "", stderr: "" };
    };
    await runSearch(exec, "/r", query, DEFAULT_SEARCH_OPTIONS, null);
    await runSearch(exec, "/r", query, DEFAULT_SEARCH_OPTIONS, null, 5000);
    assert.deepEqual(seen, [600_000, 5000]);
  });
});
