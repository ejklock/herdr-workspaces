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
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Exec, ExecResult } from "@herdr-ade/kernel";
import type { ReadFile } from "../../src/kernel/exec.ts";
import {
  findBrowser,
  heartbeat,
  parseJob,
  readThroughExec,
  serializeJob,
  startBrowser,
  stopBrowser,
  sweepBrowsers,
} from "../../src/kernel/process.ts";
import type { Job, Launch } from "../../src/kernel/process.ts";

type Shell = { name: string; program: string; prefix: string[] };

/** The shells to run the kernel's scripts under: each one found on this machine. */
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
  return ps.status === 0 && ps.stdout.trim() !== "" ? Number(ps.stdout.trim()) : undefined;
}

type Env = { path?: string; tmp?: string; home?: string; cwd?: string };

/** An Exec that runs the command for real, under the given shell, with its own PATH, TMPDIR and HOME. */
function realExec(shell: Shell, { path, tmp, home, cwd }: Env = {}): Exec {
  return (command, args = [], options = {}) =>
    new Promise<ExecResult>((resolve, reject) => {
      const env = {
        ...process.env,
        ...(path === undefined ? {} : { PATH: path }),
        ...(tmp === undefined ? {} : { TMPDIR: tmp }),
        ...(home === undefined ? {} : { HOME: home }),
      };
      const [program, argv] = command === "sh" ? [shell.program, [...shell.prefix, ...args]] : [command, args];
      const child = spawn(program, argv, {
        cwd: options.cwd ?? cwd,
        env,
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const out: Buffer[] = [],
        err: Buffer[] = [];
      child.stdout.on("data", (chunk) => out.push(chunk));
      child.stderr.on("data", (chunk) => err.push(chunk));
      child.on("error", reject);
      child.on("close", (code) =>
        resolve({
          code: code ?? -1,
          stdout: Buffer.concat(out).toString("utf8"),
          stderr: Buffer.concat(err).toString("utf8"),
        }),
      );
    });
}

const read: ReadFile = (path) =>
  readFile(path, "utf8").then(
    (text) => text,
    () => undefined,
  );

/** The folders a run leaves in a TMPDIR. */
const leftIn = (tmp: string): string[] => readdirSync(tmp).filter((name) => name.startsWith("herdr-browser-"));

const started = (launch: Launch): Extract<Launch, { kind: "started" }> => {
  assert.equal(launch.kind, "started", JSON.stringify(launch));
  assert.ok(launch.kind === "started");
  return launch;
};

for (const shell of SHELLS) {
  describe(`browser process under ${shell.name}`, () => {
    let scratch = "";
    let counter = 0;
    const jobs: Job[] = [];
    const pidsToKill: number[] = [];
    let tmp = "";
    before(() => {
      scratch = realpathSync(mkdtempSync(join(tmpdir(), "browser-kernel-")));
    });
    after(() => rmSync(scratch, { recursive: true, force: true }));

    afterEach(async () => {
      for (const job of jobs.splice(0)) await stopBrowser(realExec(shell), job).catch(() => undefined);
      for (const pid of pidsToKill.splice(0)) {
        try {
          if (alive(pid)) process.kill(pid, "SIGKILL");
        } catch {
          // The process already exited between the liveness check and the signal.
        }
      }
    });

    /** Starts an unrelated `sleep` in its own process group and registers it for cleanup. */
    function spawnDecoyGroup(): number {
      const child = spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
      child.unref();
      assert.ok(child.pid !== undefined);
      pidsToKill.push(child.pid);
      return child.pid;
    }

    /** A fresh empty folder, so what a run makes and removes in it is this test's own. */
    function fresh(name: string): string {
      counter += 1;
      const dir = join(scratch, `${name}-${counter}`);
      mkdirSync(dir);
      return dir;
    }

    /** An executable in its own folder, the name `name`, that runs `body` (a sh script) after finding its profile in `$d`. */
    function fakeBrowser(body: string, name = "browser", folder = fresh("bin")): string {
      const file = join(folder, name);
      writeFileSync(
        file,
        `#!/bin/sh\nfor a in "$@"; do case $a in --user-data-dir=*) d=\${a#--user-data-dir=};; esac; done\n${body}\n`,
        { mode: 0o755 },
      );
      return file;
    }

    /** A fake browser that records its pid and its child's, its arguments, then publishes its port and waits. */
    function livingBrowser(pids: string, args: string, name?: string, folder?: string): string {
      return fakeBrowser(
        `echo $$ >'${pids}'\nsleep 60 &\necho $! >>'${pids}'\nprintf '%s\\n' "$@" >'${args}'\nprintf '9222\\n/devtools/browser/abc\\n' >"$d/DevToolsActivePort.tmp"\nmv "$d/DevToolsActivePort.tmp" "$d/DevToolsActivePort"\nwait`,
        name,
        folder,
      );
    }

    const pidsOf = (file: string): number[] => readFileSync(file, "utf8").trim().split("\n").map(Number);

    function launcher(env: Env = {}) {
      tmp = env.tmp ?? fresh("tmp");
      return { exec: realExec(shell, { tmp, cwd: scratch, ...env }), read, sleep };
    }

    async function start(
      browser: string,
      env: Env = {},
      options: {
        width?: number;
        height?: number;
        timeoutMs?: number;
        pollMs?: number;
        watchdogTickSeconds?: number;
        watchdogMissedTicks?: number;
        watchdogSlackSeconds?: number;
      } = {},
    ): Promise<Launch> {
      const launch = await startBrowser(launcher(env), {
        browser,
        width: 1280,
        height: 800,
        timeoutMs: 10_000,
        pollMs: 20,
        ...options,
      });
      if (launch.kind === "started") jobs.push(launch.job);
      return launch;
    }

    /**
     * A PATH that finds only the tools a start needs, none of them `omit`; its `sh` is the shell under test, so a script
     * that starts another `sh -c` runs it under the same shell.
     */
    function toolsWithout(...omit: string[]): string {
      const dir = fresh("tools");
      for (const tool of [
        "sh",
        "mktemp",
        "rm",
        "mv",
        "head",
        "cat",
        "sleep",
        "ps",
        "tr",
        "id",
        "find",
        "printf",
        "touch",
        "date",
        "perl",
        "setsid",
      ]) {
        if (omit.includes(tool)) continue;
        const found =
          tool === "sh"
            ? shell.program
            : String(process.env["PATH"] ?? "")
                .split(":")
                .map((folder) => join(folder, tool))
                .find((file) => existsSync(file));
        if (found !== undefined) symlinkSync(found, join(dir, tool));
      }
      return dir;
    }

    describe("find", () => {
      /** Puts files named `names` in a folder: executable ones, and the ones listed in `plain` without the execute bit. */
      function binWith(names: string[], plain: string[] = []): string {
        const dir = fresh("path");
        for (const name of names) writeFileSync(join(dir, name), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
        for (const name of plain) writeFileSync(join(dir, name), "#!/bin/sh\nexit 0\n", { mode: 0o644 });
        return dir;
      }

      it("returns the first candidate on PATH in the order of the list", async () => {
        const dir = binWith(["microsoft-edge", "chromium", "google-chrome"]);
        const found = await findBrowser(realExec(shell, { path: dir }), "linux");
        assert.deepEqual(found, { kind: "found", path: join(dir, "google-chrome") });
      });

      it("skips a candidate that exists without being executable", async () => {
        const dir = binWith(["chromium"], ["google-chrome-stable", "google-chrome"]);
        assert.deepEqual(await findBrowser(realExec(shell, { path: dir }), "linux"), {
          kind: "found",
          path: join(dir, "chromium"),
        });
      });

      it("prefers a non-snap browser over a snap binary even when snap has an earlier candidate or PATH entry", async () => {
        const snapBin = join(fresh("snap-root"), "snap", "bin");
        const usrBin = fresh("usr-bin");
        mkdirSync(snapBin, { recursive: true });
        writeFileSync(join(snapBin, "google-chrome-stable"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
        writeFileSync(join(snapBin, "chromium"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
        writeFileSync(join(usrBin, "microsoft-edge"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
        const pathEnv = `${snapBin}:${usrBin}`;
        assert.deepEqual(await findBrowser(realExec(shell, { path: pathEnv }), "linux"), {
          kind: "found",
          path: join(usrBin, "microsoft-edge"),
        });
        writeFileSync(join(usrBin, "chromium"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
        assert.deepEqual(await findBrowser(realExec(shell, { path: pathEnv }), "linux"), {
          kind: "found",
          path: join(usrBin, "chromium"),
        });
        assert.deepEqual(await findBrowser(realExec(shell, { path: snapBin }), "linux"), {
          kind: "found",
          path: join(snapBin, "google-chrome-stable"),
        });
      });

      it("never runs the browser it finds", async () => {
        const dir = fresh("path");
        const ran = join(dir, "ran");
        writeFileSync(join(dir, "chromium"), `#!/bin/sh\ntouch '${ran}'\n`, { mode: 0o755 });
        await findBrowser(realExec(shell, { path: dir }), "linux");
        assert.equal(existsSync(ran), false);
      });

      it("finds the executable inside an application folder on macOS, in /Applications or the user's own", async () => {
        const home = fresh("home");
        const inner = join(home, "Applications", "Chromium.app", "Contents", "MacOS");
        mkdirSync(inner, { recursive: true });
        writeFileSync(join(inner, "Chromium"), "#!/bin/sh\n", { mode: 0o755 });
        assert.deepEqual(await findBrowser(realExec(shell, { home }), "darwin"), {
          kind: "found",
          path: join(inner, "Chromium"),
        });
      });

      it("skips an application whose executable is not executable on macOS", async () => {
        const home = fresh("home");
        const chrome = join(home, "Applications", "Google Chrome.app", "Contents", "MacOS");
        const edge = join(home, "Applications", "Microsoft Edge.app", "Contents", "MacOS");
        mkdirSync(chrome, { recursive: true });
        mkdirSync(edge, { recursive: true });
        writeFileSync(join(chrome, "Google Chrome"), "x", { mode: 0o644 });
        writeFileSync(join(edge, "Microsoft Edge"), "x", { mode: 0o755 });
        assert.deepEqual(await findBrowser(realExec(shell, { home }), "darwin"), {
          kind: "found",
          path: join(edge, "Microsoft Edge"),
        });
      });

      it("tells what to install on Linux when no candidate is on PATH", async () => {
        const found = await findBrowser(realExec(shell, { path: binWith([], ["chromium"]) }), "linux");
        assert.equal(found.kind, "none");
        assert.ok(found.kind === "none");
        assert.match(found.advice, /Google Chrome or Chromium/);
      });

      it(
        "tells what to install on macOS when no application is present",
        {
          skip:
            existsSync("/Applications/Google Chrome.app") ||
            existsSync("/Applications/Chromium.app") ||
            existsSync("/Applications/Microsoft Edge.app"),
        },
        async () => {
          const found = await findBrowser(realExec(shell, { home: fresh("home") }), "darwin");
          assert.equal(found.kind, "none");
          assert.ok(found.kind === "none");
          assert.match(found.advice, /Google Chrome/);
          assert.doesNotMatch(found.advice, /Chromium/);
        },
      );
    });

    describe("start and stop", () => {
      it("returns at once with the port and path read from the file the browser wrote", async () => {
        const pids = join(scratch, `pids-${++counter}`);
        const launch = started(await start(livingBrowser(pids, join(scratch, `args-${counter}`))));
        pidsToKill.push(...pidsOf(pids), launch.job.pid);
        assert.equal(launch.port, 9222);
        assert.equal(launch.path, "/devtools/browser/abc");
        assert.ok(alive(launch.job.pid));
      });

      it("makes a private scratch profile named herdr-browser-* in TMPDIR and records nothing outside it", async () => {
        const pids = join(scratch, `pids-${++counter}`);
        const tmpDir = fresh("tmp");
        const launch = started(await start(livingBrowser(pids, join(scratch, `args-${counter}`)), { tmp: tmpDir }));
        pidsToKill.push(...pidsOf(pids), launch.job.pid);
        assert.deepEqual(leftIn(tmpDir), [launch.job.profile.slice(tmpDir.length + 1)]);
        assert.equal(statSync(launch.job.profile).mode & 0o777, 0o700);
        assert.deepEqual(readdirSync(tmpDir), leftIn(tmpDir));
      });

      it("passes every flag, with the profile and the window size, and never --no-sandbox", async () => {
        const pids = join(scratch, `pids-${++counter}`),
          args = join(scratch, `args-${counter}`);
        const launch = started(await start(livingBrowser(pids, args), {}, { width: 1280, height: 800 }));
        pidsToKill.push(...pidsOf(pids), launch.job.pid);
        const given = readFileSync(args, "utf8").trim().split("\n");
        assert.deepEqual(given, [
          "--headless=new",
          "--remote-debugging-port=0",
          "--remote-debugging-address=127.0.0.1",
          `--user-data-dir=${launch.job.profile}`,
          "--no-first-run",
          "--no-default-browser-check",
          "--window-size=1280,800",
          "about:blank",
        ]);
        assert.equal(
          given.some((arg) => arg.includes("no-sandbox")),
          false,
        );
      });

      it("puts the browser and what it starts in one process group of their own", async () => {
        const pids = join(scratch, `pids-${++counter}`);
        const launch = started(await start(livingBrowser(pids, join(scratch, `args-${counter}`))));
        const [browser = 0, child = 0] = pidsOf(pids);
        pidsToKill.push(browser, child, launch.job.pid);
        assert.equal(launch.job.grouped, true);
        assert.deepEqual(
          [groupOf(launch.job.pid), groupOf(browser), groupOf(child)],
          [launch.job.pid, launch.job.pid, launch.job.pid],
        );
        assert.notEqual(groupOf(launch.job.pid), groupOf(process.pid));
      });

      it("runs nothing a path, a TMPDIR or a window size holds, whatever quote, bracket or substitution it carries", async () => {
        const pids = join(scratch, `pids-${++counter}`),
          args = join(scratch, `args-${counter}`);
        const clean = fresh("clean");
        const tmpDir = join(fresh("tmp"), "it's $(touch marker-a) `touch marker-b` [x] a\\e");
        mkdirSync(tmpDir);
        const folder = join(fresh("bin"), "it's $(touch marker-c) [d]");
        mkdirSync(folder);
        const browser = livingBrowser(pids, args, "my 'browser'", folder);
        const exec = realExec(shell, { tmp: tmpDir, cwd: clean });
        const launch = started(
          await start(
            browser,
            { tmp: tmpDir, cwd: clean },
            { width: "1; touch marker-d" as unknown as number, height: 800 },
          ),
        );
        pidsToKill.push(...pidsOf(pids), launch.job.pid);
        assert.ok(readFileSync(args, "utf8").includes("--window-size=1; touch marker-d,800"));
        assert.ok(readFileSync(args, "utf8").includes(`--user-data-dir=${launch.job.profile}`));
        assert.equal(launch.job.profile.startsWith(`${tmpDir}/herdr-browser-`), true);
        await stopBrowser(exec, launch.job);
        await waitFor(
          "every hostile-path process to be gone",
          () => [...pidsOf(pids), launch.job.pid].every((pid) => !alive(pid)),
          5000,
        );
        assert.deepEqual(leftIn(tmpDir), []);
        assert.deepEqual(readdirSync(clean), []);
      });

      it("ignores a DevToolsActivePort whose path does not start with /devtools/browser/", async () => {
        const pids = join(scratch, `pids-${++counter}`);
        const tmpDir = fresh("tmp");
        const body = `echo $$ >'${pids}'\nprintf '9222\\n/other/path\\n' >"$d/DevToolsActivePort"\nwhile :; do sleep 0.1; done`;
        const launch = await start(fakeBrowser(body), { tmp: tmpDir }, { timeoutMs: 250 });
        if (existsSync(pids)) pidsToKill.push(...pidsOf(pids));
        assert.equal(launch.kind, "failed");
        if (existsSync(pids))
          await waitFor("the browser to be gone", () => pidsOf(pids).every((pid) => !alive(pid)), 5000);
        assert.deepEqual(leftIn(tmpDir), []);
      });

      it("reports a browser that exits before it writes the file, with what it printed, and leaves no profile", async () => {
        const tmpDir = fresh("tmp");
        const launch = await start(fakeBrowser("echo 'boom: cannot start' >&2\nexit 3"), { tmp: tmpDir });
        assert.equal(launch.kind, "failed");
        assert.ok(launch.kind === "failed");
        assert.match(launch.message, /boom: cannot start/);
        assert.match(launch.message, /3/);
        assert.deepEqual(leftIn(tmpDir), []);
      });

      it("captures early-exit stderr completely before observing the exit code, and drains output past the cap", async () => {
        const tmpDir = fresh("tmp");
        const payload = join(scratch, `stderr-${++counter}`);
        writeFileSync(payload, `${"x".repeat(60_000)}\ntail-marker\n`);
        const launch = await start(fakeBrowser(`cat '${payload}' >&2\nexit 4`), { tmp: tmpDir }, { pollMs: 1 });
        assert.equal(launch.kind, "failed");
        assert.ok(launch.kind === "failed");
        assert.match(launch.message, /tail-marker/);
        assert.match(launch.message, /4/);
        assert.deepEqual(leftIn(tmpDir), []);

        const largePayload = join(scratch, `stderr-${++counter}`);
        writeFileSync(largePayload, `${"y".repeat(130_000)}\n`);
        const largeLaunch = await start(
          fakeBrowser(`cat '${largePayload}' >&2\nexit 5`),
          { tmp: tmpDir },
          { pollMs: 1 },
        );
        assert.equal(largeLaunch.kind, "failed");
        assert.ok(largeLaunch.kind === "failed");
        assert.match(largeLaunch.message, /5/);
        assert.deepEqual(leftIn(tmpDir), []);
      });

      it("gives up when the file never appears, kills the browser and leaves no profile", async () => {
        const pids = join(scratch, `pids-${++counter}`);
        const tmpDir = fresh("tmp");
        const launch = await start(
          fakeBrowser(`echo $$ >'${pids}'\nexec sleep 60`),
          { tmp: tmpDir },
          { timeoutMs: 400 },
        );
        pidsToKill.push(...pidsOf(pids));
        assert.equal(launch.kind, "failed");
        await waitFor("the browser to be gone", () => pidsOf(pids).every((pid) => !alive(pid)), 5000);
        assert.deepEqual(leftIn(tmpDir), []);
      });

      it("stops the browser and what it started, removes the profile, and stops twice or after the browser exited without failing", async () => {
        const pids = join(scratch, `pids-${++counter}`);
        const tmpDir = fresh("tmp");
        const launch = started(await start(livingBrowser(pids, join(scratch, `args-${counter}`)), { tmp: tmpDir }));
        const [browser = 0, child = 0] = pidsOf(pids);
        pidsToKill.push(browser, child, launch.job.pid);
        assert.ok(alive(browser) && alive(child) && alive(launch.job.pid));
        const exec = realExec(shell, { tmp: tmpDir });
        await stopBrowser(exec, launch.job);
        await waitFor(
          "every process to be gone",
          () => !alive(browser) && !alive(child) && !alive(launch.job.pid),
          5000,
        );
        assert.deepEqual(leftIn(tmpDir), []);
        await stopBrowser(exec, launch.job);
        assert.deepEqual(leftIn(tmpDir), []);
      });

      it("removes the profile of a browser that already exited", async () => {
        const tmpDir = fresh("tmp");
        const launch = started(
          await start(fakeBrowser(`printf '9222\\n/devtools/browser/abc\\n' >"$d/DevToolsActivePort"`), {
            tmp: tmpDir,
          }),
        );
        await waitFor("the browser to exit", () => !alive(launch.job.pid), 5000);
        await stopBrowser(realExec(shell, { tmp: tmpDir }), launch.job);
        assert.deepEqual(leftIn(tmpDir), []);
      });

      it(
        "stops by process id when neither setsid nor perl can make a group",
        {
          skip:
            shell.name === "dash" ? false : "this shell makes the group itself, through job control or its own setsid",
        },
        async () => {
          const pids = join(scratch, `pids-${++counter}`);
          const tmpDir = fresh("tmp");
          const body = `echo $$ >'${pids}'\nprintf '9222\\n/devtools/browser/abc\\n' >"$d/DevToolsActivePort"\nwhile :; do sleep 0.1; done`;
          const launch = started(
            await start(fakeBrowser(body), { tmp: tmpDir, path: `${toolsWithout("setsid", "perl")}` }),
          );
          const [browser = 0] = pidsOf(pids);
          pidsToKill.push(browser, launch.job.pid);
          assert.equal(launch.job.grouped, false);
          assert.ok(alive(browser) && alive(launch.job.pid));
          await stopBrowser(realExec(shell, { tmp: tmpDir }), launch.job);
          await waitFor("the browser and its runner to be gone", () => !alive(browser) && !alive(launch.job.pid), 5000);
          assert.deepEqual(leftIn(tmpDir), []);
        },
      );

      it("leaves an unrelated process group alive when stopping a profile that does not exist", async () => {
        const tmpDir = fresh("tmp");
        const decoyPid = spawnDecoyGroup();
        await waitFor("the decoy group to start", () => groupOf(decoyPid) === decoyPid, 5000);
        await stopBrowser(realExec(shell, { tmp: tmpDir }), {
          pid: decoyPid,
          profile: join(tmpDir, "herdr-browser-missing1"),
          grouped: true,
        });
        await sleep(50);
        assert.ok(alive(decoyPid));
      });

      it("removes an existing profile without killing an unrelated process group or pid", async () => {
        const tmpDir = fresh("tmp");
        const decoyGroup = spawnDecoyGroup();
        const decoySingle = spawnDecoyGroup();
        const decoyChild = spawnDecoyGroup();
        await waitFor(
          "decoy groups to start",
          () => [decoyGroup, decoySingle, decoyChild].every((pid) => groupOf(pid) === pid),
          5000,
        );

        const groupedDir = join(tmpDir, "herdr-browser-staleG1");
        mkdirSync(groupedDir);
        await stopBrowser(realExec(shell, { tmp: tmpDir }), { pid: decoyGroup, profile: groupedDir, grouped: true });

        const singleDir = join(tmpDir, "herdr-browser-staleS1");
        mkdirSync(singleDir);
        writeFileSync(join(singleDir, "pid"), `${decoyChild}\n`);
        await stopBrowser(realExec(shell, { tmp: tmpDir }), { pid: decoySingle, profile: singleDir, grouped: false });

        await sleep(50);
        assert.deepEqual(leftIn(tmpDir), []);
        assert.ok(alive(decoyGroup) && alive(decoySingle) && alive(decoyChild));
      });
    });

    describe("sweep and heartbeat", () => {
      const minutesAgo = (minutes: number): Date => new Date(Date.now() - minutes * 60_000);

      async function twoBrowsers(tmpDir: string) {
        const pidsA = join(scratch, `pids-${++counter}`),
          pidsB = join(scratch, `pids-${++counter}`);
        const a = started(await start(livingBrowser(pidsA, join(scratch, `args-${counter}`)), { tmp: tmpDir }));
        const b = started(await start(livingBrowser(pidsB, join(scratch, `args-${counter}`)), { tmp: tmpDir }));
        pidsToKill.push(...pidsOf(pidsA), ...pidsOf(pidsB), a.job.pid, b.job.pid);
        return { a: a.job, b: b.job, pidsA: pidsOf(pidsA), pidsB: pidsOf(pidsB) };
      }

      /** A folder named like a profile that nothing holds, last changed `minutes` ago. */
      function leftover(tmpDir: string, name: string, minutes: number): string {
        const folder = join(tmpDir, `herdr-browser-${name}`);
        mkdirSync(folder);
        writeFileSync(join(folder, "herdr-alive"), "1 group\n");
        utimesSync(folder, minutesAgo(minutes), minutesAgo(minutes));
        return folder;
      }

      /** A PATH whose `ps` is the script `body`, and which has every other tool a sweep needs. */
      function pathWithPs(body: string | undefined): string {
        const tools = toolsWithout("ps");
        if (body !== undefined) writeFileSync(join(tools, "ps"), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
        return tools;
      }

      it("removes and prints a folder no process holds that is older than a few minutes, and keeps a younger one, a held one however old, and other folders", async () => {
        const tmpDir = fresh("tmp");
        const { a, pidsA } = await twoBrowsers(tmpDir);
        utimesSync(join(a.profile, "herdr-alive"), minutesAgo(30), minutesAgo(30));
        utimesSync(a.profile, minutesAgo(30), minutesAgo(30));
        const old = leftover(tmpDir, "oldFree", 30);
        const young = leftover(tmpDir, "newFree", 0);
        const other = join(tmpDir, "other-folder");
        mkdirSync(other);
        utimesSync(other, minutesAgo(30), minutesAgo(30));
        assert.deepEqual(await sweepBrowsers(realExec(shell, { tmp: tmpDir })), [old]);
        assert.equal(existsSync(old), false);
        assert.ok(existsSync(young) && existsSync(other) && existsSync(a.profile));
        assert.ok([...pidsA, a.pid].every(alive));
      });

      it("keeps the profile of a browser that has had no beat for any time while a process holds its path", async () => {
        const tmpDir = fresh("tmp");
        const { a, b, pidsA, pidsB } = await twoBrowsers(tmpDir);
        for (const job of [a, b]) {
          rmSync(join(job.profile, "herdr-alive"));
          utimesSync(job.profile, minutesAgo(300), minutesAgo(300));
        }
        assert.deepEqual(await sweepBrowsers(realExec(shell, { tmp: tmpDir })), []);
        assert.ok(existsSync(a.profile) && existsSync(b.profile) && [...pidsA, ...pidsB, a.pid, b.pid].every(alive));
      });

      it("keeps a held profile when the sweep reaches its TMPDIR through another path, such as a symlink", async () => {
        const tmpDir = fresh("tmp");
        const { a, pidsA } = await twoBrowsers(tmpDir);
        utimesSync(a.profile, minutesAgo(30), minutesAgo(30));
        const alias = join(fresh("alias"), "tmp");
        symlinkSync(tmpDir, alias);
        assert.deepEqual(await sweepBrowsers(realExec(shell, { tmp: alias })), []);
        assert.ok(existsSync(a.profile) && [...pidsA, a.pid].every(alive));
      });

      /** busybox's shell runs its own `ps` whatever PATH holds, so no PATH can take `ps` away from it or replace it. */
      const ownPs = shell.name.startsWith("busybox") ? "this shell runs its own ps applet, whatever PATH holds" : false;

      it("touches nothing when ps is not there to ask", { skip: ownPs }, async () => {
        const tmpDir = fresh("tmp");
        const old = leftover(tmpDir, "oldFree", 30);
        assert.deepEqual(await sweepBrowsers(realExec(shell, { tmp: tmpDir, path: toolsWithout("ps") })), []);
        assert.ok(existsSync(old));
      });

      it(
        "touches nothing when ps lists nothing, fails, or does not list the sweep itself",
        { skip: ownPs },
        async () => {
          const tmpDir = fresh("tmp");
          const old = leftover(tmpDir, "oldFree", 30);
          for (const body of [
            "exit 0",
            "echo nothing >&2; exit 1",
            "echo '    1 /sbin/init'; echo '  2 other'",
            "echo '1 /sbin/init'; exit 3",
          ]) {
            assert.deepEqual(await sweepBrowsers(realExec(shell, { tmp: tmpDir, path: pathWithPs(body) })), [], body);
            assert.ok(existsSync(old), body);
          }
        },
      );

      it("writes the process and kind the watchdog reads when the owner beats", async () => {
        const tmpDir = fresh("tmp");
        const { a } = await twoBrowsers(tmpDir);
        rmSync(join(a.profile, "herdr-alive"));
        await heartbeat(realExec(shell, { tmp: tmpDir }), a);
        assert.equal(readFileSync(join(a.profile, "herdr-alive"), "utf8"), `${a.pid} group\n`);
      });

      it("does not fail on a heartbeat for a profile that is gone", async () => {
        const tmpDir = fresh("tmp");
        await heartbeat(realExec(shell, { tmp: tmpDir }), {
          pid: 1234567,
          profile: join(tmpDir, "herdr-browser-gone01"),
          grouped: true,
        });
        assert.deepEqual(readdirSync(tmpDir), []);
      });

      it("removes a leftover folder without killing any process, whatever its heartbeat file names", async () => {
        const tmpDir = fresh("tmp");
        const decoyGroup = spawnDecoyGroup();
        const decoyRunner = spawnDecoyGroup();
        const decoyChild = spawnDecoyGroup();
        await waitFor(
          "decoy groups to start",
          () => [decoyGroup, decoyRunner, decoyChild].every((pid) => groupOf(pid) === pid),
          5000,
        );

        const ofGroup = leftover(tmpDir, "decoyG1", 30);
        writeFileSync(join(ofGroup, "herdr-alive"), `${decoyGroup} group\n`);
        utimesSync(ofGroup, minutesAgo(30), minutesAgo(30));
        const ofProcess = leftover(tmpDir, "decoyS1", 30);
        writeFileSync(join(ofProcess, "herdr-alive"), `${decoyRunner} single\n`);
        writeFileSync(join(ofProcess, "pid"), `${decoyChild}\n`);
        utimesSync(ofProcess, minutesAgo(30), minutesAgo(30));

        const removed = await sweepBrowsers(realExec(shell, { tmp: tmpDir }));
        await sleep(50);
        assert.deepEqual([...removed].sort(), [ofGroup, ofProcess].sort());
        assert.deepEqual(leftIn(tmpDir), []);
        assert.ok(alive(decoyGroup) && alive(decoyRunner) && alive(decoyChild));
      });

      it("sweeps with quotes, spaces, substitutions and brackets in the folder path: removes the leftover, keeps the held profile", async () => {
        const pids = join(scratch, `pids-${++counter}`);
        const clean = fresh("clean");
        const tmpDir = join(fresh("tmp"), "it's $(touch marker-a) `touch marker-b` [x] a\\e");
        mkdirSync(tmpDir);
        const launch = started(
          await start(livingBrowser(pids, join(scratch, `args-${counter}`)), { tmp: tmpDir, cwd: clean }),
        );
        pidsToKill.push(...pidsOf(pids), launch.job.pid);
        utimesSync(launch.job.profile, minutesAgo(30), minutesAgo(30));
        const old = leftover(tmpDir, "oldFree", 30);
        assert.deepEqual(await sweepBrowsers(realExec(shell, { tmp: tmpDir, cwd: clean })), [old]);
        assert.ok(existsSync(launch.job.profile) && [...pidsOf(pids), launch.job.pid].every(alive));
        assert.deepEqual(readdirSync(clean), []);
      });

      it(
        "keeps the profile an ungrouped browser holds, however old",
        {
          skip:
            shell.name === "dash" ? false : "this shell makes the group itself, through job control or its own setsid",
        },
        async () => {
          const pids = join(scratch, `pids-${++counter}`);
          const tmpDir = fresh("tmp");
          const body = `echo $$ >'${pids}'\nprintf '9222\\n/devtools/browser/abc\\n' >"$d/DevToolsActivePort"\nwhile :; do sleep 0.1; done`;
          const launch = started(
            await start(fakeBrowser(body), { tmp: tmpDir, path: `${toolsWithout("setsid", "perl")}` }),
          );
          const [browser = 0] = pidsOf(pids);
          pidsToKill.push(browser, launch.job.pid);
          assert.equal(launch.job.grouped, false);
          utimesSync(launch.job.profile, minutesAgo(30), minutesAgo(30));
          assert.deepEqual(await sweepBrowsers(realExec(shell, { tmp: tmpDir })), []);
          assert.ok(alive(browser) && alive(launch.job.pid) && existsSync(launch.job.profile));
        },
      );
    });

    describe("the watchdog that counts its own ticks without a heartbeat", () => {
      const TICK_SECONDS = 1;
      const MISSED_TICKS = 3;
      const SLACK_SECONDS = 2;
      const tickMs = TICK_SECONDS * 1000;
      /** A sleep of the machine, as the watchdog sees it: it is stopped for longer than the ticks that would end the browser, plus two. */
      const asleepMs = (MISSED_TICKS + 2) * tickMs + 200;

      /** The browser's group, runner and every process of the profile hold the path; this one is the one whose child is the tick's `sleep`. */
      async function watchdogOf(profile: string): Promise<number> {
        let found: number | undefined;
        await waitFor(
          "the watchdog sleeping between two ticks",
          () => {
            const rows = spawnSync("ps", ["-ww", "-eo", "pid=,ppid=,args="], { encoding: "utf8" })
              .stdout.split("\n")
              .flatMap((line) => {
                const [, pid = "", ppid = "", args = ""] = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line) ?? [];
                return pid === "" ? [] : [{ pid: Number(pid), ppid: Number(ppid), args }];
              });
            const holder = rows.find(
              (row) =>
                row.args.startsWith("sh -c") &&
                row.args.includes(profile) &&
                rows.some((child) => child.ppid === row.pid && /^(\S*\/)?sleep 1$/.test(child.args)),
            );
            found = holder?.pid;
            return found !== undefined;
          },
          5000,
        );
        assert.ok(found !== undefined);
        return found;
      }

      /** A watched browser under the shell being tested: in a group of its own, or, with `ungrouped`, with neither setsid nor perl to make one. */
      async function watched(tmpDir: string, ungrouped = false) {
        const pids = join(scratch, `pids-${++counter}`);
        const path = toolsWithout(...(ungrouped ? ["setsid", "perl"] : []));
        const body = `echo $$ >'${pids}'\nprintf '9222\\n/devtools/browser/abc\\n' >"$d/DevToolsActivePort"\nwhile :; do sleep 0.1; done`;
        const browser = ungrouped ? fakeBrowser(body) : livingBrowser(pids, join(scratch, `args-${counter}`));
        const launch = started(
          await start(
            browser,
            { tmp: tmpDir, path },
            {
              watchdogTickSeconds: TICK_SECONDS,
              watchdogMissedTicks: MISSED_TICKS,
              watchdogSlackSeconds: SLACK_SECONDS,
            },
          ),
        );
        const members = pidsOf(pids);
        pidsToKill.push(...members, launch.job.pid);
        assert.equal(launch.job.grouped, !ungrouped);
        const all = [...members, launch.job.pid];
        const exec = realExec(shell, { tmp: tmpDir });
        const watchdog = await watchdogOf(launch.job.profile);
        return {
          job: launch.job,
          watchdog,
          living: () => all.every(alive) && existsSync(launch.job.profile),
          gone: () => all.every((pid) => !alive(pid)) && !existsSync(launch.job.profile),
          /** The owner's beat. */
          beat: () => heartbeat(exec, launch.job),
          /** The machine sleeps with no beat from its owner: once the watchdog took the starting beat, it stops for `asleepMs`. */
          async sleepThrough(ms = asleepMs) {
            await waitFor(
              "the watchdog to take the starting beat",
              () => !existsSync(join(launch.job.profile, "herdr-alive")),
              2 * tickMs + 1000,
            );
            process.kill(watchdog, "SIGSTOP");
            await sleep(ms);
            process.kill(watchdog, "SIGCONT");
          },
          /** The machine sleeps again, without a beat. */
          async sleepAgain(ms = asleepMs) {
            process.kill(watchdog, "SIGSTOP");
            await sleep(ms);
            process.kill(watchdog, "SIGCONT");
          },
        };
      }

      /** Beats every two ticks for `ms`, asserting the browser lives after each. */
      async function beatingFor(box: Awaited<ReturnType<typeof watched>>, ms: number): Promise<void> {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          await box.beat();
          await sleep(2 * tickMs);
          assert.ok(box.living(), "the browser died while its owner kept beating");
        }
      }

      /** The moment at which the watchdog has had `ticks` of its own ticks, plus half a tick: the last one that cannot end the browser. */
      const justBeforeTheEnd = async (since: number): Promise<void> =>
        sleep(Math.max(0, since + (MISSED_TICKS - 1) * tickMs + tickMs / 2 - Date.now()));

      for (const ungrouped of [false, true]) {
        const kind = ungrouped ? "an ungrouped browser" : "a browser";
        const skip =
          ungrouped && shell.name !== "dash"
            ? "this shell makes the group itself, through job control or its own setsid"
            : false;

        it(
          `keeps ${kind} that was asleep with no beat, over the ticks that follow, and while the beats then resume`,
          { skip },
          async () => {
            const box = await watched(fresh("tmp"), ungrouped);
            await box.sleepThrough();
            const woke = Date.now();
            await justBeforeTheEnd(woke);
            assert.ok(box.living(), "the browser died in the ticks after the machine woke");
            await beatingFor(box, 2 * MISSED_TICKS * tickMs);
            assert.ok(box.living());
          },
        );

        it(
          `keeps ${kind} through two sleeps with a short wake between them, over the ticks that follow, and while the beats then resume`,
          { skip },
          async () => {
            const box = await watched(fresh("tmp"), ungrouped);
            await box.sleepThrough();
            await sleep(1.5 * tickMs);
            await box.sleepAgain();
            const woke = Date.now();
            await justBeforeTheEnd(woke);
            assert.ok(box.living(), "the browser died in the ticks after the second wake");
            await beatingFor(box, 2 * MISSED_TICKS * tickMs);
            assert.ok(box.living());
          },
        );

        it(
          `ends ${kind} with no beat after two sleeps only once its own awake ticks reach the count, from the second wake`,
          { skip },
          async () => {
            const box = await watched(fresh("tmp"), ungrouped);
            await box.sleepThrough();
            await sleep(1.5 * tickMs);
            await box.sleepAgain();
            const woke = Date.now();
            await justBeforeTheEnd(woke);
            assert.ok(box.living(), "the browser died before the count of ticks since the second wake");
            await waitFor("the orphaned browser to stop itself", box.gone, 2 * tickMs + 3000);
            assert.ok(Date.now() - woke >= (MISSED_TICKS - 1) * tickMs);
          },
        );
      }
    });

    describe("the watchdog that stops a browser whose owner stopped beating", () => {
      const TICK_SECONDS = 1;
      const MISSED_TICKS = 3;
      const SLACK_SECONDS = 2;
      const tickMs = TICK_SECONDS * 1000;
      const minutesAgo = (minutes: number): Date => new Date(Date.now() - minutes * 60_000);

      /** The lines of `ps` whose arguments hold the profile path. */
      const holdingProfile = (profile: string): string[] =>
        spawnSync("ps", ["-ww", "-eo", "pid=,args="], { encoding: "utf8" })
          .stdout.split("\n")
          .filter((line) => line.includes(profile));

      /** A watched browser under the shell being tested; `without` names tools its PATH lacks. */
      async function watched(tmpDir: string, without: string[] = []) {
        const pids = join(scratch, `pids-${++counter}`);
        const launch = started(
          await start(
            livingBrowser(pids, join(scratch, `args-${counter}`)),
            { tmp: tmpDir, path: toolsWithout(...without) },
            {
              watchdogTickSeconds: TICK_SECONDS,
              watchdogMissedTicks: MISSED_TICKS,
              watchdogSlackSeconds: SLACK_SECONDS,
            },
          ),
        );
        const members = pidsOf(pids);
        pidsToKill.push(...members, launch.job.pid);
        return { job: launch.job, members, begun: Date.now() };
      }

      /** The options of a fake browser that lives with no child of its own and so leaves nothing holding the profile once it is killed. */
      async function watchedUngrouped(tmpDir: string) {
        const pids = join(scratch, `pids-${++counter}`);
        const body = `echo $$ >'${pids}'\nprintf '9222\\n/devtools/browser/abc\\n' >"$d/DevToolsActivePort"\nwhile :; do sleep 0.1; done`;
        const path = toolsWithout("setsid", "perl");
        const { job } = started(
          await start(
            fakeBrowser(body),
            { tmp: tmpDir, path },
            {
              watchdogTickSeconds: TICK_SECONDS,
              watchdogMissedTicks: MISSED_TICKS,
              watchdogSlackSeconds: SLACK_SECONDS,
            },
          ),
        );
        const [browser = 0] = pidsOf(pids);
        pidsToKill.push(browser, job.pid);
        assert.equal(job.grouped, false);
        return { job, browser, path, begun: Date.now() };
      }

      it("keeps a browser whose owner beats every other tick for over twice the count of ticks, whatever age the heartbeat file claims", async () => {
        const tmpDir = fresh("tmp");
        const { job, members } = await watched(tmpDir);
        const exec = realExec(shell, { tmp: tmpDir });
        for (let beats = 0; beats < MISSED_TICKS + 1; beats++) {
          await heartbeat(exec, job);
          utimesSync(join(job.profile, "herdr-alive"), minutesAgo(30), minutesAgo(30));
          await sleep(2 * tickMs);
          assert.ok(
            [...members, job.pid].every(alive) && existsSync(job.profile),
            `the browser died after ${beats + 1} beats`,
          );
        }
      });

      it("takes each beat it finds: the heartbeat file is gone by the next tick", async () => {
        const tmpDir = fresh("tmp");
        const { job } = await watched(tmpDir);
        const exec = realExec(shell, { tmp: tmpDir });
        for (let beats = 0; beats < 2; beats++) {
          await heartbeat(exec, job);
          assert.ok(existsSync(join(job.profile, "herdr-alive")));
          await waitFor(
            "the watchdog to take the beat",
            () => !existsSync(join(job.profile, "herdr-alive")),
            2 * tickMs + 500,
          );
        }
      });

      it("keeps a browser with no beat for one tick less than the count, and ends it with its profile within one tick more", async () => {
        const tmpDir = fresh("tmp");
        const { job, members, begun } = await watched(tmpDir);
        await sleep(Math.max(0, begun + (MISSED_TICKS - 1) * tickMs - Date.now()));
        assert.ok(
          [...members, job.pid].every(alive) && existsSync(job.profile),
          "the browser ended before the count of ticks",
        );
        await waitFor(
          "the orphaned browser to stop itself",
          () => [...members, job.pid].every((pid) => !alive(pid)) && !existsSync(job.profile),
          2 * tickMs + 3000,
        );
        assert.deepEqual(leftIn(tmpDir), []);
        assert.deepEqual(holdingProfile(job.profile), []);
      });

      it("leaves a process outside the browser's group, whose arguments do not hold the profile path, running", async () => {
        const tmpDir = fresh("tmp");
        const decoy = spawnDecoyGroup();
        const { job, members } = await watched(tmpDir);
        await waitFor(
          "the orphaned browser to stop itself",
          () => members.every((pid) => !alive(pid)) && !existsSync(job.profile),
          (MISSED_TICKS + 2) * tickMs + 3000,
        );
        assert.ok(alive(decoy));
      });

      it(
        "stops an orphaned browser removing the profile first, when it can make no group of its own but its shell can",
        { skip: shell.name === "bash" ? false : "only bash makes the group through job control with no terminal" },
        async () => {
          const tmpDir = fresh("tmp");
          const { job, members } = await watched(tmpDir, ["setsid", "perl"]);
          assert.equal(job.grouped, true);
          await waitFor(
            "the orphaned browser to stop itself",
            () => [...members, job.pid].every((pid) => !alive(pid)) && !existsSync(job.profile),
            (MISSED_TICKS + 2) * tickMs + 3000,
          );
          assert.deepEqual(leftIn(tmpDir), []);
          assert.deepEqual(holdingProfile(job.profile), []);
        },
      );

      it("exits within two ticks, leaving no process that holds the profile path, once the browser exited on its own", async () => {
        const tmpDir = fresh("tmp");
        const launch = started(
          await start(
            fakeBrowser(`printf '9222\\n/devtools/browser/abc\\n' >"$d/DevToolsActivePort"\nsleep 1`),
            { tmp: tmpDir, path: toolsWithout() },
            { watchdogTickSeconds: TICK_SECONDS },
          ),
        );
        pidsToKill.push(launch.job.pid);
        await waitFor(
          "the browser and the watchdog to be gone",
          () => holdingProfile(launch.job.profile).length === 0,
          2 * tickMs + 2500,
        );
        assert.ok(existsSync(launch.job.profile));
      });

      it("exits within two ticks once stopBrowser removed the profile", async () => {
        const tmpDir = fresh("tmp");
        const { job } = await watched(tmpDir);
        await stopBrowser(realExec(shell, { tmp: tmpDir }), job);
        await waitFor(
          "no process to hold the profile path",
          () => holdingProfile(job.profile).length === 0,
          2 * tickMs + 1500,
        );
        assert.deepEqual(leftIn(tmpDir), []);
      });

      it("still returns at once with the same three lines, whatever the watchdog does", async () => {
        const tmpDir = fresh("tmp");
        const pids = join(scratch, `pids-${++counter}`);
        const browser = livingBrowser(pids, join(scratch, `args-${counter}`));
        const inner = realExec(shell, { tmp: tmpDir, cwd: scratch, path: toolsWithout() });
        const runs: { ms: number; code: number; stdout: string }[] = [];
        const exec: Exec = async (command, args, options) => {
          const begun = Date.now();
          const result = await inner(command, args, options);
          runs.push({ ms: Date.now() - begun, code: result.code, stdout: result.stdout });
          return result;
        };
        const launch = started(
          await startBrowser(
            { exec, read, sleep },
            { browser, width: 1280, height: 800, timeoutMs: 10_000, pollMs: 20, watchdogTickSeconds: TICK_SECONDS },
          ),
        );
        jobs.push(launch.job);
        pidsToKill.push(...pidsOf(pids), launch.job.pid);
        const [start] = runs;
        assert.ok(start !== undefined && start.ms < 2000, `the start script took ${start?.ms} ms`);
        assert.equal(start.code, 0);
        assert.equal(start.stdout, `${launch.job.pid}\n${launch.job.profile}\ngroup\n`);
      });

      it(
        "stops an ungrouped orphaned browser by process id and removes the profile, keeping it until the count of ticks",
        {
          skip:
            shell.name === "dash" ? false : "this shell makes the group itself, through job control or its own setsid",
        },
        async () => {
          const tmpDir = fresh("tmp");
          const { job, browser, begun } = await watchedUngrouped(tmpDir);
          await sleep(Math.max(0, begun + (MISSED_TICKS - 1) * tickMs - Date.now()));
          assert.ok(
            alive(browser) && alive(job.pid) && existsSync(job.profile),
            "the browser ended before the count of ticks",
          );
          await waitFor(
            "the orphaned ungrouped browser to stop itself",
            () => !alive(browser) && !alive(job.pid) && !existsSync(job.profile),
            2 * tickMs + 3000,
          );
          await waitFor(
            "no process to hold the profile path",
            () => holdingProfile(job.profile).length === 0,
            tickMs + 1500,
          );
        },
      );

      it(
        "leaves no profile of an ungrouped orphaned browser whose runner writes a last file during the removal",
        {
          skip:
            shell.name === "dash" ? false : "this shell makes the group itself, through job control or its own setsid",
        },
        async () => {
          const tmpDir = fresh("tmp");
          const { job, path } = await watchedUngrouped(tmpDir);
          const rm = join(path, "rm");
          const real = `${rm}.real`;
          await waitFor(
            "the watchdog to take the starting beat",
            () => !existsSync(join(job.profile, "herdr-alive")),
            2 * tickMs + 1000,
          );
          renameSync(rm, real);
          // The first removal finds the file the runner writes once its browser is dead, and so leaves the folder.
          writeFileSync(rm, `#!/bin/sh\necho 137 >"$2/code.tmp"\nmv '${real}' '${rm}'\n`, { mode: 0o755 });
          await waitFor("the first removal", () => !existsSync(real), (MISSED_TICKS + 1) * tickMs + 3000);
          await waitFor(
            "no process to hold the profile path",
            () => holdingProfile(job.profile).length === 0,
            tickMs + 1500,
          );
          assert.deepEqual(leftIn(tmpDir), []);
        },
      );

      it(
        "exits within two ticks once stopBrowser removed the profile of an ungrouped browser",
        {
          skip:
            shell.name === "dash" ? false : "this shell makes the group itself, through job control or its own setsid",
        },
        async () => {
          const tmpDir = fresh("tmp");
          const { job, path } = await watchedUngrouped(tmpDir);
          await stopBrowser(realExec(shell, { tmp: tmpDir, path }), job);
          assert.equal(existsSync(job.profile), false);
          await waitFor(
            "no process to hold the profile path",
            () => holdingProfile(job.profile).length === 0,
            2 * tickMs + 1500,
          );
          assert.deepEqual(leftIn(tmpDir), []);
        },
      );
    });
  });
}

describe("job record", () => {
  const job: Job = { pid: 4242, profile: "/tmp/herdr-browser-aB3xYz", grouped: true };

  it("serializes to text and parses back to the same job", () => {
    assert.deepEqual(parseJob(serializeJob(job)), job);
    assert.deepEqual(parseJob(serializeJob({ ...job, grouped: false })), { ...job, grouped: false });
  });

  it("parses a malformed record to none", () => {
    const bad = [
      "",
      "not json",
      "null",
      "[]",
      "42",
      JSON.stringify({ pid: 4242, profile: job.profile }),
      JSON.stringify({ pid: 4242, grouped: true }),
      JSON.stringify({ profile: job.profile, grouped: true }),
      JSON.stringify({ ...job, pid: -4242 }),
      JSON.stringify({ ...job, pid: 0 }),
      JSON.stringify({ ...job, pid: 1.5 }),
      JSON.stringify({ ...job, pid: "4242" }),
      JSON.stringify({ ...job, grouped: "yes" }),
      JSON.stringify({ ...job, profile: "/home/user/documents" }),
      JSON.stringify({ ...job, profile: "/tmp/herdr-browser-" }),
      JSON.stringify({ ...job, profile: "/tmp/herdr-browser-ab/../.." }),
      JSON.stringify({ ...job, profile: "herdr-browser-abc" }),
    ];
    for (const text of bad) assert.equal(parseJob(text), undefined, text);
  });
});

const REAL_CHROME = process.env["HERDR_TEST_CHROME"];

describe("a real browser", { skip: REAL_CHROME === undefined ? "HERDR_TEST_CHROME names no browser" : false }, () => {
  it("starts, reports a port, and stops without leaving a profile", async () => {
    const tmpDir = realpathSync(mkdtempSync(join(tmpdir(), "browser-real-")));
    const shell: Shell = { name: "sh", program: "/bin/sh", prefix: [] };
    const exec = realExec(shell, { tmp: tmpDir });
    try {
      const launch = started(
        await startBrowser(
          { exec, read, sleep },
          { browser: REAL_CHROME ?? "", width: 800, height: 600, timeoutMs: 20_000, pollMs: 50 },
        ),
      );
      assert.ok(launch.port > 0);
      assert.match(launch.path, /^\/devtools\/browser\//);
      await stopBrowser(exec, launch.job);
      assert.deepEqual(leftIn(tmpDir), []);
    } finally {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("starting a browser with injected ports", () => {
  const profile = "/tmp/herdr-browser-aB3xYz";
  const ok = (stdout: string): ExecResult => ({ code: 0, stdout, stderr: "" });

  /** An Exec that answers the start script with a job and records every stop script it is given. */
  function fakeExec(startResult: ExecResult = ok(`4242\n${profile}\ngroup\n`)): { exec: Exec; stops: string[] } {
    const stops: string[] = [];
    const exec: Exec = async (_command, args = []) => {
      const script = args[1] ?? args[0] ?? "";
      if (script.includes("kill_profile") && !script.includes("mktemp -d")) {
        stops.push(script);
        return ok("");
      }
      return startResult;
    };
    return { exec, stops };
  }

  const noSleep = async (): Promise<void> => undefined;

  it("stops the browser and fails with the message when a read throws after the browser started", async () => {
    const { exec, stops } = fakeExec();
    const launch = await startBrowser(
      { exec, read: async () => Promise.reject(new Error("outside every granted read root")), sleep: noSleep },
      { browser: "chromium", width: 800, height: 600 },
    );
    assert.deepEqual(launch, { kind: "failed", message: "outside every granted read root" });
    assert.equal(stops.length, 1);
    assert.ok(stops[0]?.includes("herdr-''browser-aB3xYz") && stops[0].includes("kill_profile 4242 group"));
  });

  it("stops the browser and fails with the message when the wait between reads throws", async () => {
    const { exec, stops } = fakeExec();
    const launch = await startBrowser(
      { exec, read: async () => undefined, sleep: async () => Promise.reject(new Error("the pane closed")) },
      { browser: "chromium", width: 800, height: 600 },
    );
    assert.deepEqual(launch, { kind: "failed", message: "the pane closed" });
    assert.equal(stops.length, 1);
  });

  it("stops nothing when the start script itself fails, since no browser was launched", async () => {
    const { exec, stops } = fakeExec({ code: 1, stdout: "", stderr: "no such browser" });
    const launch = await startBrowser(
      { exec, read: async () => Promise.reject(new Error("never read")), sleep: noSleep },
      { browser: "chromium", width: 800, height: 600 },
    );
    assert.deepEqual(launch, { kind: "failed", message: "no such browser" });
    assert.equal(stops.length, 0);
  });

  it("still returns the port a browser published, without stopping it", async () => {
    const { exec, stops } = fakeExec();
    const read: ReadFile = async (path) =>
      path === `${profile}/DevToolsActivePort` ? "9222\n/devtools/browser/abc\n" : undefined;
    const launch = await startBrowser({ exec, read, sleep: noSleep }, { browser: "chromium", width: 800, height: 600 });
    assert.deepEqual(launch, {
      kind: "started",
      job: { pid: 4242, profile, grouped: true },
      port: 9222,
      path: "/devtools/browser/abc",
    });
    assert.equal(stops.length, 0);
  });

  it("stops a browser that exited first and reports its stderr", async () => {
    const { exec, stops } = fakeExec();
    const files: Record<string, string> = { [`${profile}/code`]: "3\n", [`${profile}/err`]: "boom\n" };
    const launch = await startBrowser(
      { exec, read: async (path) => files[path], sleep: noSleep },
      { browser: "chromium", width: 800, height: 600 },
    );
    assert.deepEqual(launch, { kind: "failed", message: "the browser exited with code 3 before it was ready: boom" });
    assert.equal(stops.length, 1);
  });

  it("stops a browser that does not publish in time", async () => {
    const { exec, stops } = fakeExec();
    const launch = await startBrowser(
      { exec, read: async () => undefined, sleep: noSleep },
      { browser: "chromium", width: 800, height: 600, timeoutMs: 0, pollMs: 1 },
    );
    assert.deepEqual(launch, { kind: "failed", message: "the browser did not publish its debugging port in time" });
    assert.equal(stops.length, 1);
  });

  /** An Exec that answers the start script with a job and rejects every stop script. */
  const execRejectingStop: Exec = async (_command, args = []) => {
    const script = args[1] ?? args[0] ?? "";
    if (script.includes("kill_profile") && !script.includes("mktemp -d")) throw new Error("the stop was denied");
    return ok(`4242\n${profile}\ngroup\n`);
  };

  it("keeps the exit message when the stop of a browser that exited first rejects", async () => {
    const files: Record<string, string> = { [`${profile}/code`]: "3\n", [`${profile}/err`]: "boom\n" };
    const launch = await startBrowser(
      { exec: execRejectingStop, read: async (path) => files[path], sleep: noSleep },
      { browser: "chromium", width: 800, height: 600 },
    );
    assert.deepEqual(launch, { kind: "failed", message: "the browser exited with code 3 before it was ready: boom" });
  });

  it("keeps the timeout message when the stop of a browser that did not publish rejects", async () => {
    const launch = await startBrowser(
      { exec: execRejectingStop, read: async () => undefined, sleep: noSleep },
      { browser: "chromium", width: 800, height: 600, timeoutMs: 0, pollMs: 1 },
    );
    assert.deepEqual(launch, { kind: "failed", message: "the browser did not publish its debugging port in time" });
  });
});

describe("starting a browser reads a file through exec", () => {
  it("gives what cat printed when it exits 0, running cat with the path as one argument", async () => {
    const calls: Array<[string, string[] | undefined]> = [];
    const path = `/tmp/it's a "profile"/DevToolsActivePort`;
    const exec: Exec = async (command, args) => {
      calls.push([command, args]);
      return { code: 0, stdout: "9222\n", stderr: "" };
    };
    assert.equal(await readThroughExec(exec)(path), "9222\n");
    assert.deepEqual(calls, [["cat", [path]]]);
  });

  it("gives undefined when cat exits with another code", async () => {
    assert.equal(await readThroughExec(async () => ({ code: 1, stdout: "", stderr: "No such file" }))("/x"), undefined);
  });

  it("gives undefined when exec rejects", async () => {
    assert.equal(await readThroughExec(() => Promise.reject(new Error("denied")))("/x"), undefined);
  });
});
