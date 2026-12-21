import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Exec, ExecResult } from "../../src/kernel/exec.ts";
import { DEFAULT_SEARCH_OPTIONS } from "../../src/search/rg-args.ts";
import type { SearchOptions } from "../../src/search/rg-args.ts";
import { OUTPUT_CAP_BYTES, POLL_BYTES, SearchRun, isRunning } from "../../src/search/run.ts";
import type { SearchOutcome } from "../../src/search/run.ts";

type Call = { command: string; args: string[]; cwd: string | undefined; on: string | null | undefined };
type Shell = { name: string; program: string; prefix: string[] };

/** The shells to run the search script under: each one found on this machine. */
const SHELLS: Shell[] = [
  { name: "dash", program: "/usr/bin/dash", prefix: [] },
  { name: "bash", program: "/usr/bin/bash", prefix: [] },
  { name: "busybox sh", program: "/usr/bin/busybox", prefix: ["sh"] },
].filter((shell) => existsSync(shell.program));

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(what: string, done: () => boolean, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!done()) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
    await sleep(25);
  }
}

/** Whether a process still runs; a process that was killed and is waiting to be reaped is gone. */
function alive(pid: number): boolean {
  const ps = spawnSync("ps", ["-o", "stat=", "-p", String(pid)], { encoding: "utf8" });
  return ps.status === 0 && !ps.stdout.trim().startsWith("Z");
}

/** The process group a process belongs to, undefined when it is gone. */
function groupOf(pid: number): number | undefined {
  const ps = spawnSync("ps", ["-o", "pgid=", "-p", String(pid)], { encoding: "utf8" });
  const group = Number(ps.stdout.trim());
  return ps.status === 0 && ps.stdout.trim() !== "" ? group : undefined;
}

type Setup = { calls?: Call[]; replies?: ExecResult[]; path?: string; tmp?: string; shell?: Shell };

/** An Exec that runs the command for real, in `cwd`, under the given shell, with its own TMPDIR, and records what it was asked and what came back. */
function realExec({ calls = [], replies = [], path, tmp, shell }: Setup = {}): Exec {
  return (command, args = [], options = {}) =>
    new Promise<ExecResult>((resolve, reject) => {
      calls.push({ command, args, cwd: options.cwd, on: options.on });
      const env = {
        ...process.env,
        ...(path === undefined ? {} : { PATH: path }),
        ...(tmp === undefined ? {} : { TMPDIR: tmp }),
      };
      const [program, argv] =
        command === "sh" && shell !== undefined ? [shell.program, [...shell.prefix, ...args]] : [command, args];
      const child = spawn(program, argv, { cwd: options.cwd, env, stdio: ["ignore", "pipe", "pipe"] });
      const out: Buffer[] = [],
        err: Buffer[] = [];
      child.stdout.on("data", (chunk) => out.push(chunk));
      child.stderr.on("data", (chunk) => err.push(chunk));
      child.on("error", reject);
      child.on("close", (code) => {
        const reply = {
          code: code ?? -1,
          stdout: Buffer.concat(out).toString("utf8"),
          stderr: Buffer.concat(err).toString("utf8"),
        };
        replies.push(reply);
        resolve(reply);
      });
    });
}

const results = (outcome: SearchOutcome): Extract<SearchOutcome, { kind: "results" }> => {
  assert.equal(outcome.kind, "results", JSON.stringify(outcome).slice(0, 300));
  return outcome.kind === "results" ? outcome : { kind: "results", files: [], truncated: false, running: false };
};

/** The matched files as `relative path -> [line:startColumn-endColumn]`, sorted by path. */
const summary = (outcome: SearchOutcome, root: string): Record<string, string[]> => {
  const found = results(outcome);
  const entries = found.files.map(
    (file) =>
      [
        file.path.slice(root.length + 1),
        file.matches.flatMap((match) =>
          match.ranges.map(({ source }) => `${source.startLine}:${source.startColumn}-${source.endColumn}`),
        ),
      ] as const,
  );
  return Object.fromEntries(entries.sort(([a], [b]) => a.localeCompare(b)));
};

const matchLine = (padding: number, path = "./a.txt", line = 1): string =>
  JSON.stringify({
    type: "match",
    data: {
      path: { text: path },
      lines: { text: "x".repeat(padding) + "\n" },
      line_number: line,
      absolute_offset: 0,
      submatches: [{ match: { text: "x" }, start: 0, end: 1 }],
    },
  });

/** The folders a run leaves in a TMPDIR. */
const leftIn = (tmp: string): string[] => readdirSync(tmp).filter((name) => name.startsWith("herdr-search-"));

for (const shell of SHELLS) {
  describe(`search run under ${shell.name}`, () => {
    let root = "",
      scratch = "";
    const live: SearchRun[] = [];
    const killed: number[] = [];
    let tmp = "",
      bin = "";
    let counter = 0;
    before(() => {
      root = realpathSync(mkdtempSync(join(tmpdir(), "search-run-")));
      scratch = realpathSync(mkdtempSync(join(tmpdir(), "search-scratch-")));
      bin = join(scratch, "bin");
      mkdirSync(bin);
      for (const dir of ["src", "docs", "node_modules", "many"]) mkdirSync(join(root, dir));
      writeFileSync(join(root, "src/a.txt"), "hello world\nsecond hello\n");
      writeFileSync(join(root, "src/b.js"), "const x = 'hello js';\n");
      writeFileSync(join(root, "docs/c.md"), "# hello md\n");
      writeFileSync(join(root, "ignored.log"), "hello ignored\n");
      writeFileSync(join(root, ".gitignore"), "*.log\n");
      writeFileSync(join(root, "node_modules/x.js"), "hello node_modules\n");
      writeFileSync(join(root, "quotes.txt"), 'it\'s $(touch marker) `x` "y"\nnext line\n');
      writeFileSync(join(root, "dashes.txt"), "a --help flag and -e foo\n");
      writeFileSync(join(root, "many/needles.txt"), "needle\n".repeat(20001));
      writeFileSync(join(root, "long.txt"), "a".repeat(3000) + "needle\n");
    });
    after(() => {
      rmSync(root, { recursive: true, force: true });
      rmSync(scratch, { recursive: true, force: true });
    });

    /** A fresh TMPDIR for one test, so the folders a run makes and the old ones it removes are this test's own. */
    function freshTmp(): string {
      counter += 1;
      tmp = join(scratch, `tmp-${counter}`);
      mkdirSync(tmp);
      return tmp;
    }

    afterEach(async () => {
      for (const run of live.splice(0)) await run.stop();
      for (const pid of killed.splice(0)) if (alive(pid)) process.kill(pid, "SIGKILL");
    });

    /** Puts an executable `rg` that runs `body` (a sh script) in its own folder and returns a PATH that finds it first. */
    function fakeRg(body: string, base: string = process.env["PATH"] ?? "/usr/bin:/bin"): string {
      counter += 1;
      const dir = join(bin, `rg-${counter}`);
      mkdirSync(dir);
      writeFileSync(join(dir, "rg"), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
      return `${dir}:${base}`;
    }

    /** A PATH that finds only the tools a search needs, none of them `omit`. */
    function toolsWithout(...omit: string[]): string {
      counter += 1;
      const dir = join(bin, `tools-${counter}`);
      mkdirSync(dir);
      for (const tool of [
        "sh",
        "find",
        "id",
        "mktemp",
        "rm",
        "mv",
        "head",
        "cat",
        "wc",
        "tail",
        "tr",
        "sleep",
        "ps",
        "perl",
        "setsid",
      ]) {
        if (omit.includes(tool)) continue;
        const found = (process.env["PATH"] ?? "")
          .split(":")
          .map((folder) => join(folder, tool))
          .find((file) => existsSync(file));
        if (found !== undefined) symlinkSync(found, join(dir, tool));
      }
      return dir;
    }

    /** The tools a search needs but no `setsid` and no `perl`, whose `mv` waits a second before it renames, so a rename started by the runner is still running when the search is stopped. */
    function slowMvTools(): string {
      const tools = toolsWithout("setsid", "perl");
      const realMv = (process.env["PATH"] ?? "")
        .split(":")
        .map((folder) => join(folder, "mv"))
        .find((file) => existsSync(file));
      assert.ok(realMv !== undefined, "no mv was found on the PATH to run after the wait");
      rmSync(join(tools, "mv"));
      writeFileSync(join(tools, "mv"), `#!/bin/sh\nsleep 1\nexec '${realMv}' "$@"\n`, { mode: 0o755 });
      return tools;
    }

    /** The command lines of the live processes that name a folder. */
    const processesNaming = (dir: string): string[] =>
      spawnSync("ps", ["-A", "-o", "args="], { encoding: "utf8" })
        .stdout.split("\n")
        .filter((line) => line.includes(dir));

    const open = (
      setup: Setup = {},
      query: {
        pattern: string;
        isRegExp?: boolean;
        isCaseSensitive?: boolean;
        isWordMatch?: boolean;
        isMultiline?: boolean;
      } = { pattern: "x" },
      options: SearchOptions = DEFAULT_SEARCH_OPTIONS,
      on: string | null = null,
    ): SearchRun => {
      const run = new SearchRun(realExec({ tmp: freshTmp(), shell, ...setup }), { root, on }, { query, options });
      live.push(run);
      return run;
    };

    /** Starts the run and polls until it has ended. */
    async function finish(run: SearchRun): Promise<SearchOutcome> {
      let outcome = await run.start();
      const end = Date.now() + 60_000;
      while (isRunning(outcome)) {
        assert.ok(Date.now() < end, "the search did not end");
        await sleep(20);
        outcome = await run.poll();
      }
      return outcome;
    }

    const search = (
      query: Parameters<typeof open>[1],
      options: SearchOptions = DEFAULT_SEARCH_OPTIONS,
      setup: Setup = {},
    ): Promise<SearchOutcome> => finish(open(setup, query, options));

    it("finds a literal in the expected files, lines and columns, skipping the default excludes and ignored files", async () => {
      const found = summary(
        await search(
          { pattern: "hello" },
          { ...DEFAULT_SEARCH_OPTIONS, includes: ["src/**", "docs/**", "node_modules/**"] },
        ),
        root,
      );
      assert.deepEqual(found, { "docs/c.md": ["0:2-7"], "src/a.txt": ["0:0-5", "1:7-12"], "src/b.js": ["0:11-16"] });
    });

    it("skips .gitignore'd files while ignore files are used, and finds them when they are not", async () => {
      assert.deepEqual(Object.keys(summary(await search({ pattern: "hello ignored" }), root)), []);
      const notUsed = await search(
        { pattern: "hello ignored" },
        { ...DEFAULT_SEARCH_OPTIONS, useIgnoreFiles: { local: false, parent: false } },
      );
      assert.deepEqual(Object.keys(summary(notUsed, root)), ["ignored.log"]);
    });

    it("filters files with an include and an exclude glob", async () => {
      const options = { ...DEFAULT_SEARCH_OPTIONS, includes: ["src/**"], excludes: ["**/*.js"] };
      assert.deepEqual(Object.keys(summary(await search({ pattern: "hello" }, options), root)), ["src/a.txt"]);
      assert.deepEqual(
        Object.keys(
          summary(
            await search({ pattern: "hello" }, { ...DEFAULT_SEARCH_OPTIONS, includes: ["{docs,src}/*.{md,js}"] }),
            root,
          ),
        ),
        ["docs/c.md", "src/b.js"],
      );
    });

    it("returns an empty result that is no longer running, not an error, when nothing matches", async () => {
      assert.deepEqual(await search({ pattern: "no such text anywhere" }), {
        kind: "results",
        files: [],
        truncated: false,
        running: false,
      });
    });

    it("groups the matches of a file together and gives each line a preview", async () => {
      const found = results(await search({ pattern: "hello" }, { ...DEFAULT_SEARCH_OPTIONS, includes: ["src/a.txt"] }));
      assert.deepEqual(
        found.files.map((file) => [file.path, file.matches.map((match) => match.previewText)]),
        [[`${root}/src/a.txt`, ["hello world", "second hello"]]],
      );
    });

    it("honours match case and whole word", async () => {
      const options = { ...DEFAULT_SEARCH_OPTIONS, includes: ["src/**"] };
      assert.deepEqual(
        Object.keys(summary(await search({ pattern: "HELLO", isCaseSensitive: true }, options), root)),
        [],
      );
      assert.deepEqual(Object.keys(summary(await search({ pattern: "HELLO" }, options), root)), [
        "src/a.txt",
        "src/b.js",
      ]);
      assert.deepEqual(Object.keys(summary(await search({ pattern: "hell", isWordMatch: true }, options), root)), []);
      assert.deepEqual(Object.keys(summary(await search({ pattern: "hello", isWordMatch: true }, options), root)), [
        "src/a.txt",
        "src/b.js",
      ]);
    });

    it("matches a regular expression, with a \\n reaching a line break", async () => {
      const options = { ...DEFAULT_SEARCH_OPTIONS, includes: ["src/a.txt"] };
      assert.deepEqual(summary(await search({ pattern: "hel+o w\\w+", isRegExp: true }, options), root), {
        "src/a.txt": ["0:0-11"],
      });
      assert.deepEqual(
        summary(await search({ pattern: "world\\nsecond", isRegExp: true, isMultiline: true }, options), root),
        { "src/a.txt": ["0:6-6"] },
      );
    });

    it("gives rg's message, worded as VS Code words it, for an invalid regular expression and an invalid glob", async () => {
      assert.deepEqual(await search({ pattern: "(", isRegExp: true }), {
        kind: "error",
        message: "Regex parse error: missing closing parenthesis",
      });
      assert.deepEqual(await search({ pattern: "a" }, { ...DEFAULT_SEARCH_OPTIONS, includes: ["["] }), {
        kind: "error",
        message: "Error parsing glob '/[': unclosed character class; missing ']'",
      });
    });

    it("gives rg's message, worded as VS Code words it, for a literal with a line break and no multiline", async () => {
      assert.deepEqual(await search({ pattern: "a\nb" }), {
        kind: "error",
        message: 'The literal "\\n" is not allowed in a regex',
      });
    });

    it("keeps a long line short for a literal and whole for a regular expression", async () => {
      const options = { ...DEFAULT_SEARCH_OPTIONS, includes: ["long.txt"] };
      const literal = results(await search({ pattern: "needle" }, options)).files[0]?.matches[0]?.previewText ?? "";
      const regexp =
        results(await search({ pattern: "needl[e]", isRegExp: true }, options)).files[0]?.matches[0]?.previewText ?? "";
      assert.ok(literal.startsWith("⟪ ") && literal.length < 1100, `${literal.length}`);
      assert.equal(regexp, "a".repeat(3000) + "needle");
    });

    it("finds a pattern with a quote, $() and a newline by its literal text and runs nothing", async () => {
      const options = { ...DEFAULT_SEARCH_OPTIONS, includes: ["quotes.txt"] };
      assert.deepEqual(
        summary(await search({ pattern: 'it\'s $(touch marker) `x` "y"\nnext', isMultiline: true }, options), root),
        { "quotes.txt": ["0:0-4"] },
      );
      assert.deepEqual(summary(await search({ pattern: "it's $(touch marker)" }, options), root), {
        "quotes.txt": ["0:0-20"],
      });
      assert.equal(existsSync(join(root, "marker")), false);
      assert.equal(existsSync("marker"), false);
    });

    it("finds a pattern that starts with a dash by its literal text", async () => {
      const options = { ...DEFAULT_SEARCH_OPTIONS, includes: ["dashes.txt"] };
      assert.deepEqual(summary(await search({ pattern: "--help" }, options), root), { "dashes.txt": ["0:2-8"] });
      assert.deepEqual(summary(await search({ pattern: "-e foo" }, options), root), { "dashes.txt": ["0:18-24"] });
      assert.deepEqual(summary(await search({ pattern: "--" }, options), root), { "dashes.txt": ["0:2-4"] });
    });

    it("reports a regular expression JavaScript cannot parse under whole word as an error, running nothing", async () => {
      const calls: Call[] = [];
      const outcome = await search({ pattern: "(", isRegExp: true, isWordMatch: true }, DEFAULT_SEARCH_OPTIONS, {
        calls,
      });
      assert.equal(outcome.kind, "error");
      assert.equal(calls.length, 0);
    });

    it("runs nothing for an empty pattern", async () => {
      const calls: Call[] = [];
      assert.deepEqual(await search({ pattern: "" }, DEFAULT_SEARCH_OPTIONS, { calls }), {
        kind: "results",
        files: [],
        truncated: false,
        running: false,
      });
      assert.equal(calls.length, 0);
    });

    it("reports a missing rg as its own outcome, running nothing more", async () => {
      const calls: Call[] = [];
      assert.deepEqual(await search({ pattern: "x" }, DEFAULT_SEARCH_OPTIONS, { calls, path: "/nonexistent-folder" }), {
        kind: "no-rg",
      });
      assert.equal(calls.length, 1);
    });

    it("reports an exec that cannot start as an error with its message", async () => {
      const run = new SearchRun(
        () => Promise.reject(new Error("machine unreachable")),
        { root, on: null },
        { query: { pattern: "x" }, options: DEFAULT_SEARCH_OPTIONS },
      );
      assert.deepEqual(await run.start(), { kind: "error", message: "machine unreachable" });
    });

    it("sends every command to the folder and machine searched", async () => {
      const calls: Call[] = [];
      const outcome = await finish(
        open({ calls }, { pattern: "hello" }, { ...DEFAULT_SEARCH_OPTIONS, includes: ["src/a.txt"] }, "devbox"),
      );
      assert.equal(results(outcome).files.length, 1);
      assert.ok(calls.length >= 3, `${calls.length} calls: start, at least one poll and the removal`);
      for (const call of calls)
        assert.deepEqual([call.command, call.args[0], call.cwd, call.on], ["sh", "-c", root, "devbox"]);
      assert.equal(calls[0]?.on, "devbox");
    });

    it("returns from start at once while a slow rg still runs, then shows its output as it grows, then its end", async () => {
      const path = fakeRg(
        `printf '%s\\n' '${matchLine(3, "./first.txt")}'\nsleep 2\nprintf '%s\\n' '${matchLine(3, "./second.txt")}'`,
      );
      const run = open({ path });
      const started = await run.start();
      assert.deepEqual(started, { kind: "results", files: [], truncated: false, running: true });
      const pid = run.job?.pid ?? 0;
      assert.ok(pid > 0 && alive(pid), "rg still runs after start returned");
      let seen: SearchOutcome = await run.poll();
      while (seen.kind === "results" && seen.files.length === 0) {
        await sleep(50);
        seen = await run.poll();
      }
      assert.deepEqual(
        results(seen).files.map((file) => file.path),
        [`${root}/first.txt`],
      );
      assert.equal(results(seen).running, true);
      assert.ok(alive(pid));
      while (isRunning(seen)) {
        await sleep(50);
        seen = await run.poll();
      }
      assert.deepEqual(
        results(seen).files.map((file) => file.path),
        [`${root}/first.txt`, `${root}/second.txt`],
      );
      assert.equal(results(seen).running, false);
      assert.equal(leftIn(tmp).length, 0);
    });

    it("stops rg and the processes it started, and removes its folder", async () => {
      const pids = join(scratch, `pids-${++counter}`);
      const path = fakeRg(
        `echo $$ >'${pids}'\nsleep 60 &\necho $! >>'${pids}'\nprintf '%s\\n' '${matchLine(3)}'\nsleep 60`,
      );
      const run = open({ path });
      await run.start();
      await waitFor(
        "the fake rg's processes",
        () => existsSync(pids) && readFileSync(pids, "utf8").trim().split("\n").length === 2,
      );
      const [rgPid = 0, childPid = 0] = readFileSync(pids, "utf8").trim().split("\n").map(Number);
      killed.push(rgPid, childPid);
      const leader = run.job?.pid ?? 0;
      killed.push(leader);
      assert.ok(alive(rgPid) && alive(childPid) && alive(leader));
      assert.equal(run.job?.grouped, true);
      assert.deepEqual(
        [groupOf(leader), groupOf(rgPid), groupOf(childPid)],
        [leader, leader, leader],
        "the runner, rg and what rg started share one group led by the runner",
      );
      assert.notEqual(groupOf(leader), groupOf(process.pid));
      assert.equal(leftIn(tmp).length, 1);
      await run.stop();
      await waitFor("every process to be gone", () => !alive(rgPid) && !alive(childPid) && !alive(leader), 5000);
      assert.equal(leftIn(tmp).length, 0);
    });

    it("puts rg in its own process group without setsid, so stopping reaches what rg started", async () => {
      const pids = join(scratch, `pids-${++counter}`);
      const path = fakeRg(`sleep 60 &\necho $! >'${pids}'\nwait`, toolsWithout("setsid"));
      const run = open({ path });
      await run.start();
      assert.equal(run.job?.grouped, true);
      await waitFor("the fake rg's child", () => existsSync(pids) && readFileSync(pids, "utf8").trim() !== "");
      const child = Number(readFileSync(pids, "utf8"));
      const leader = run.job?.pid ?? 0;
      killed.push(child, leader);
      assert.deepEqual([groupOf(leader), groupOf(child)], [leader, leader]);
      await run.stop();
      await waitFor("the child to be gone", () => !alive(child), 5000);
    });

    it(
      "falls back to job control, used only when it really makes the group, and then stops what rg started",
      { skip: shell.name === "bash" ? false : "this shell needs a terminal for job control" },
      async () => {
        const pids = join(scratch, `pids-${++counter}`);
        const path = fakeRg(`sleep 60 &\necho $! >'${pids}'\nwait`, toolsWithout("setsid", "perl"));
        const run = open({ path });
        await run.start();
        assert.equal(run.job?.grouped, true);
        await waitFor("the fake rg's child", () => existsSync(pids) && readFileSync(pids, "utf8").trim() !== "");
        const child = Number(readFileSync(pids, "utf8"));
        const leader = run.job?.pid ?? 0;
        killed.push(child, leader);
        assert.deepEqual([groupOf(leader), groupOf(child)], [leader, leader]);
        await run.stop();
        await waitFor("the child to be gone", () => !alive(child), 5000);
      },
    );

    it(
      "stops the runner and rg by their ids when no process group can be made",
      {
        skip:
          shell.name === "dash" ? false : "this shell makes the group itself, through job control or its own setsid",
      },
      async () => {
        const pids = join(scratch, `pids-${++counter}`);
        const path = fakeRg(`echo $$ >'${pids}'\nexec sleep 60`, toolsWithout("setsid", "perl"));
        const run = open({ path });
        await run.start();
        assert.equal(run.job?.grouped, false);
        await waitFor("the fake rg", () => existsSync(pids) && readFileSync(pids, "utf8").trim() !== "");
        const rgPid = Number(readFileSync(pids, "utf8"));
        const leader = run.job?.pid ?? 0;
        killed.push(leader, rgPid);
        assert.ok(alive(leader) && alive(rgPid));
        await run.stop();
        await waitFor("the runner and rg to be gone", () => !alive(leader) && !alive(rgPid), 5000);
        assert.equal(leftIn(tmp).length, 0);
      },
    );

    it(
      "stops what the runner started by their ids, so nothing writes into the folder as it is removed, when no process group can be made",
      {
        skip:
          shell.name === "dash" ? false : "this shell makes the group itself, through job control or its own setsid",
      },
      async () => {
        const pids = join(scratch, `pids-${++counter}`);
        const path = fakeRg(`echo $$ >'${pids}'\nexec sleep 60`, slowMvTools());
        const run = open({ path });
        await run.start();
        assert.equal(run.job?.grouped, false);
        await waitFor("the fake rg", () => existsSync(pids) && readFileSync(pids, "utf8").trim() !== "");
        const rgPid = Number(readFileSync(pids, "utf8"));
        const leader = run.job?.pid ?? 0;
        const dir = run.job?.dir ?? "";
        killed.push(leader, rgPid);
        await run.stop();
        assert.deepEqual(processesNaming(dir), [], "a process of the search is still alive");
        assert.ok(!alive(leader) && !alive(rgPid));
        await sleep(1500);
        assert.equal(leftIn(tmp).length, 0);
      },
    );

    it(
      "stops a process that rg's exit code was handed to, by their ids, so it cannot rename into the folder as it is removed, when no process group can be made",
      {
        skip:
          shell.name === "dash" ? false : "this shell makes the group itself, through job control or its own setsid",
      },
      async () => {
        const run = open({ path: fakeRg("exit 0", slowMvTools()) });
        await run.start();
        assert.equal(run.job?.grouped, false);
        const dir = run.job?.dir ?? "";
        killed.push(run.job?.pid ?? 0);
        await waitFor("the rename of rg's exit code to start", () =>
          processesNaming(dir).some((line) => line.endsWith(`${dir}/code.tmp ${dir}/code`)),
        );
        await run.stop();
        assert.deepEqual(processesNaming(dir), [], "a process of the search is still alive");
        await sleep(1500);
        assert.equal(leftIn(tmp).length, 0);
      },
    );

    it("keeps rg's output on disk to the byte limit and one poll's read when nothing polls, so rg ends by itself", async () => {
      const lines = join(scratch, `flood-${++counter}`);
      writeFileSync(lines, (matchLine(100_000) + "\n").repeat(120));
      const run = open({ path: fakeRg(`cat '${lines}'`) });
      await run.start();
      const dir = run.job?.dir ?? "";
      await waitFor("rg to end", () => existsSync(join(dir, "code")), 10_000);
      assert.ok(
        statSync(join(dir, "out")).size <= OUTPUT_CAP_BYTES + POLL_BYTES,
        `${statSync(join(dir, "out")).size} bytes on disk`,
      );
      // 153 is death by SIGXFSZ, whose default action dumps core into the searched folder
      assert.notEqual(readFileSync(join(dir, "code"), "utf8").trim(), "153", "rg was killed by the file size signal");
    });

    it("keeps no older process after a newer search starts, and a stop twice is not an error", async () => {
      const first = open({ path: fakeRg("sleep 60") });
      await first.start();
      const older = first.job?.pid ?? 0;
      killed.push(older);
      assert.ok(alive(older));
      await first.stop();
      const second = open({ path: fakeRg("sleep 60") });
      await second.start();
      const newer = second.job?.pid ?? 0;
      killed.push(newer);
      await waitFor("the older search to be gone", () => !alive(older), 5000);
      assert.ok(alive(newer));
      await first.stop();
      await second.stop();
      await waitFor("the newer search to be gone", () => !alive(newer), 5000);
    });

    it("cleans up a search stopped before its start returned", async () => {
      const run = open({ path: fakeRg("sleep 60") });
      const started = run.start();
      await run.stop();
      await started;
      const pid = run.job?.pid;
      if (pid !== undefined) killed.push(pid);
      await waitFor(
        "the folder and process to be gone",
        () => leftIn(tmp).length === 0 && (pid === undefined || !alive(pid)),
        5000,
      );
    });

    it("removes its folder when rg ends on its own, and a folder already gone is not an error", async () => {
      const run = open({ path: fakeRg(`printf '%s\\n' '${matchLine(3)}'`) });
      const outcome = await finish(run);
      assert.equal(results(outcome).files.length, 1);
      assert.equal(leftIn(tmp).length, 0);
      await run.stop();
    });

    it("removes the user's own folders older than a day at start and keeps newer ones and other names", async () => {
      const own = freshTmp();
      const old = (name: string, ageMs: number): string => {
        const dir = join(own, name);
        mkdirSync(dir);
        writeFileSync(join(dir, "out"), "stale");
        const when = new Date(Date.now() - ageMs);
        utimesSync(dir, when, when);
        return dir;
      };
      const stale = old("herdr-search-stale1", 3 * 86_400_000),
        fresh = old("herdr-search-fresh1", 3_600_000),
        other = old("other-stale1", 3 * 86_400_000);
      const run = new SearchRun(
        realExec({ tmp: own, shell, path: fakeRg("sleep 60") }),
        { root, on: null },
        { query: { pattern: "x" }, options: DEFAULT_SEARCH_OPTIONS },
      );
      live.push(run);
      await run.start();
      assert.equal(existsSync(stale), false);
      assert.equal(existsSync(fresh), true);
      assert.equal(existsSync(other), true);
      await run.stop();
      assert.deepEqual(leftIn(own), ["herdr-search-fresh1"]);
    });

    it("stops at 20,000 results, marks the result truncated, and leaves no process or folder", async () => {
      const lines = join(scratch, `lines-${++counter}`);
      writeFileSync(lines, (matchLine(0) + "\n").repeat(25_000));
      const run = open({ path: fakeRg(`echo $$ >'${lines}.pid'\ncat '${lines}'\nsleep 60`) });
      const outcome = await finish(run);
      const found = results(outcome);
      assert.equal(found.files.flatMap((file) => file.matches).length, 20_000);
      assert.equal(found.truncated, true);
      const pid = Number(readFileSync(`${lines}.pid`, "utf8"));
      killed.push(pid);
      await waitFor("rg to be gone", () => !alive(pid), 5000);
      assert.equal(leftIn(tmp).length, 0);
    });

    it("stops once 7,000,000 bytes were read, marks the result truncated, reads at most 1,000,000 bytes per poll, and leaves nothing", async () => {
      const lines = join(scratch, `wide-${++counter}`);
      writeFileSync(lines, (matchLine(100_000) + "\n").repeat(100));
      const replies: ExecResult[] = [];
      const run = open({ replies, path: fakeRg(`echo $$ >'${lines}.pid'\ncat '${lines}'\nsleep 60`) });
      const found = results(await finish(run));
      const count = found.files.flatMap((file) => file.matches).length;
      assert.equal(found.truncated, true);
      assert.ok(count >= 60 && count < 100, `read ${count} matches`);
      assert.ok(
        Math.max(...replies.map((reply) => reply.stdout.length)) <= 1_000_200,
        "a poll read more than 1,000,000 bytes",
      );
      const pid = Number(readFileSync(`${lines}.pid`, "utf8"));
      killed.push(pid);
      await waitFor("rg to be gone", () => !alive(pid), 5000);
      assert.equal(leftIn(tmp).length, 0);
    });

    it("stops with the result truncated when one line is longer than a poll reads", async () => {
      const lines = join(scratch, `huge-${++counter}`);
      writeFileSync(lines, matchLine(1_200_000) + "\n" + matchLine(3) + "\n");
      const run = open({ path: fakeRg(`cat '${lines}'\nsleep 60`) });
      const found = results(await finish(run));
      assert.equal(found.truncated, true);
      assert.equal(leftIn(tmp).length, 0);
    });

    it("gives rg's message when its stderr is far over the 1,000,000 bytes kept, and reads no more than that", async () => {
      const replies: ExecResult[] = [];
      const path = fakeRg(
        `echo "rg: error parsing glob 'x': boom" >&2\nhead -c 3000000 /dev/zero | tr '\\0' e >&2\nexit 2`,
      );
      assert.deepEqual(await search({ pattern: "x" }, DEFAULT_SEARCH_OPTIONS, { replies, path }), {
        kind: "error",
        message: "Error parsing glob 'x': boom",
      });
      const biggest = Math.max(...replies.map((reply) => reply.stdout.length));
      assert.ok(biggest > 900_000 && biggest <= 1_000_200, `${biggest}`);
    });

    it("returns the results of a run whose stderr is far over its cap", async () => {
      const path = fakeRg(`printf '%s\\n' '${matchLine(5)}'\nhead -c 3000000 /dev/zero | tr '\\0' e >&2`);
      assert.equal(results(await search({ pattern: "x" }, DEFAULT_SEARCH_OPTIONS, { path })).files.length, 1);
    });

    it("reports an exec that fails while polling as an error and stops the run", async () => {
      const real = realExec({ tmp: freshTmp(), shell, path: fakeRg("sleep 60") });
      let count = 0;
      const exec: Exec = (...args) =>
        ++count === 2 ? Promise.reject(new Error("machine unreachable")) : real(...args);
      const run = new SearchRun(exec, { root, on: null }, { query: { pattern: "x" }, options: DEFAULT_SEARCH_OPTIONS });
      live.push(run);
      await run.start();
      const pid = run.job?.pid ?? 0;
      killed.push(pid);
      assert.deepEqual(await run.poll(), { kind: "error", message: "machine unreachable" });
      await waitFor("the process to be gone", () => !alive(pid), 5000);
      assert.equal(leftIn(tmp).length, 0);
    });
  });
}
