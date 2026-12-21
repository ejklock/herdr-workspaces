/**
 * Measures conversation readers against the control on generated transcripts, on this machine and on a machine
 * reached over SSH, in interleaved rounds, and writes a Markdown table with each number's run count, spread and what
 * bounds it.
 *
 * A reader plugs in as a module exporting `createReader({exec, put, files, on, interval, stats, root})` that returns
 * `{open, follow, page, close}` (see control-reader.mjs); `control` and `tail-window` name the reference readers, and
 * any module in the repository is an arm by its path from the repository root. `root` is the scenario's folder and
 * `put` writes a file on the machine; the arms under arms/ that follow with one exec use both. A reader's `close()` may
 * return a promise, which the worker awaits before it reports, and a reader with a `timings()` function has its
 * figures reported (the push arm's first connection). A module may export `ARMS`, naming for each reader how it waits
 * (`{kind, lookStepMs}`), which the table of delays quotes as what bounds them.
 * Each run starts a fresh worker process holding one reader: it opens the scenario's files, pages back once, then
 * follows them while generate.mjs appends lines on the files' machine; the worker reports the time to the latest
 * turns, the delay from each conversation line written to it delivered, bytes and execs per update, and its own peak
 * RSS and CPU.
 *
 *   node measure.mjs --arms control,tail-window --data /perf/out/data --out /perf/out/results.md --remote remote
 */
import { fork, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  createReadStream,
  openSync,
  readFileSync,
  readSync,
  statSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { cpus, loadavg } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { createControlReader, createTailWindowReader } from "./control-reader.mjs";
import { DEFAULT_BUDGET, elideRange, scanUsage } from "./arms/elide-reference.mjs";
import { FOLLOW_WAIT_SECONDS } from "./arms/sh-follow.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..");
const SELF = fileURLToPath(import.meta.url);
const BUILT_IN = {
  control: { create: createControlReader, source: join(HERE, "control-reader.mjs") },
  "tail-window": { create: createTailWindowReader, source: join(HERE, "control-reader.mjs") },
};
const MiB = 1 << 20;
const ARTIFACTS = process.env.PERF_ARTIFACTS ?? `/tmp/claude-${process.getuid()}/perf/artifacts`;
/** Runs the command and reports the user and system CPU it and its children used, to the millisecond, on stderr. */
const TIMED = 'TIMEFORMAT="TIMING %3U %3S"; time "$@"';

/**
 * The reader factory an arm names: a reference reader by its short name, or a module in the repository.
 *
 * @param {string} arm - `control`, `tail-window`, or a path from the repository root to a module exporting
 *   `createReader`; `path#name` takes the factory exported as `name` instead.
 * @returns {Promise<{create: Function, source: string, module?: object}>} The factory, the file its code lives in,
 *   and the module that exports it.
 * @throws {Error} When the module exports no such factory.
 */
async function readerFactory(arm) {
  if (BUILT_IN[arm]) return BUILT_IN[arm];
  const [path, name = "createReader"] = arm.split("#");
  const source = resolve(REPO, path);
  const module = await import(pathToFileURL(source).href);
  if (typeof module[name] !== "function") throw new Error(`${path} exports no ${name}`);
  return { create: module[name], source, module, name };
}

/**
 * How an arm waits for new lines, for the table that says what bounds its delay: the module's `ARMS[name]` when it has
 * one, a long poll with the helper's 200 ms look step for a module with `followRange` that does not (the sh arm), and
 * nothing for a reader that polls on the harness's interval.
 *
 * @param {string} arm - The arm as named on the command line.
 * @returns {Promise<{kind: string, lookStepMs: number}|undefined>} The kind (`push` or `long poll`) and the look step.
 */
async function waitingOf(arm) {
  const { module, name } = await readerFactory(arm);
  if (module?.ARMS?.[name]) return module.ARMS[name];
  return typeof module?.followRange === "function" ? { kind: "long poll", lookStepMs: 200 } : undefined;
}

/** Whether an arm runs the Rust helper, so that its binary and the crate's hash belong in the evidence. */
function usesHelper(arm) {
  return arm.includes("rust-follow") || arm.includes("arms/push");
}

/**
 * The mod's transport, `exec(cmd, args, {on, timeout})`, run as `hc exec [--on machine] --timeout s -- cmd args`,
 * counting execs, stdout bytes and the wall time at least one exec was running. With `measureCpu` each command runs
 * under bash's `time` so that the CPU it and its children used on the machine is counted in `agentCpuMs`.
 *
 * @param {{execs: number, bytes: number, execBusyMs: number, agentCpuMs: number}} stats - Counters this transport
 *   adds to.
 * @param {{measureCpu?: boolean}} [options] - Whether to wrap each command to count its CPU.
 * @returns {(cmd: string, args: string[], options?: {on?: string, timeout?: number}) => Promise<{stdout: Buffer}>}
 *   The transport; it rejects, with the exit status as `code`, when hc exits with another code than 0.
 */
export function createExec(stats, { measureCpu = false } = {}) {
  const busy = { running: 0, since: 0 };
  return async (cmd, args, { on, timeout = 60 } = {}) => {
    const command = measureCpu ? ["bash", "-c", TIMED, "bash", cmd, ...args] : [cmd, ...args];
    const argv = ["exec", ...(on ? ["--on", on] : []), "--timeout", String(timeout), "--", ...command];
    if (busy.running === 0) busy.since = performance.now();
    busy.running += 1;
    const { code, stdout, stderr } = await spawnHc(argv).finally(() => {
      busy.running -= 1;
      if (busy.running === 0) stats.execBusyMs += performance.now() - busy.since;
    });
    stats.execs += 1;
    stats.bytes += stdout.length;
    const timing = measureCpu
      ? /^TIMING (\d+\.\d+) (\d+\.\d+)$/m.exec(stderr.toString("latin1").split("\n").slice(-4).join("\n"))
      : null;
    if (timing) stats.agentCpuMs += (Number(timing[1]) + Number(timing[2])) * 1000;
    if (code !== 0) {
      throw Object.assign(
        new Error(`hc ${argv.slice(0, 6).join(" ")} exited ${code}: ${stderr.toString().slice(0, 300)}`),
        { code, stdout, stderr },
      );
    }
    return { stdout, stderr };
  };
}

/**
 * The transport's file write, `put(path, bytes, {on})`: `hc file write`, which takes the bytes on stdin, keeps them as
 * they are and makes the folders.
 *
 * @returns {(path: string, bytes: Buffer, options?: {on?: string}) => Promise<void>} The write.
 * @throws {Error} When hc exits with another code than 0.
 */
export function createPut() {
  return (path, bytes, { on } = {}) =>
    new Promise((done, fail) => {
      const child = spawn("hc", ["file", "write", ...(on ? ["--on", on] : []), path], {
        stdio: ["pipe", "ignore", "pipe"],
      });
      const err = [];
      child.stderr.on("data", (chunk) => err.push(chunk));
      child.on("error", fail);
      child.on("close", (code) =>
        code === 0
          ? done()
          : fail(new Error(`hc file write exited ${code}: ${Buffer.concat(err).toString().slice(0, 300)}`)),
      );
      child.stdin.on("error", () => {});
      child.stdin.end(bytes);
    });
}

/**
 * Runs hc with both output streams drained while it runs.
 *
 * @param {string[]} argv - hc's arguments.
 * @returns {Promise<{code: number, stdout: Buffer, stderr: Buffer}>} Its exit code and output.
 * @throws {Error} When hc cannot start.
 */
function spawnHc(argv) {
  return new Promise((done, fail) => {
    const child = spawn("hc", argv, { stdio: ["ignore", "pipe", "pipe"] });
    const out = [];
    const err = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    child.on("error", fail);
    child.on("close", (code) => done({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err) }));
  });
}

function counters() {
  return { execs: 0, bytes: 0, execBusyMs: 0, parseMs: 0, agentCpuMs: 0 };
}

function since(before, after) {
  return Object.fromEntries(Object.keys(after).map((key) => [key, after[key] - before[key]]));
}

function childCpuMs(clockTicks) {
  const fields = readFileSync("/proc/self/stat", "ascii").split(") ")[1].split(" ");
  return ((Number(fields[13]) + Number(fields[14])) * 1000) / clockTicks;
}

function nextMessage(target, type, timeoutMs) {
  return new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`no ${type} message in ${timeoutMs} ms`)), timeoutMs);
    const listen = (message) => {
      if (message.type === "error") fail(new Error(message.error));
      if (message.type !== type) return;
      clearTimeout(timer);
      target.off("message", listen);
      done(message);
    };
    target.on("message", listen);
  });
}

async function timed(stats, action) {
  const before = { ...stats };
  const started = performance.now();
  const value = await action();
  return { value, ms: performance.now() - started, ...since(before, { ...stats }) };
}

async function follow(reader, stats, expectation) {
  const delivered = new Map();
  const updates = [];
  let mark = { ...stats };
  let markAt = performance.now();
  const settle = () => {
    if (expectation.writes && expectation.writes.every((write) => delivered.has(write.id))) reader.close();
  };
  expectation.onArrive = settle;
  for (let turns = await reader.follow(); turns.length > 0; turns = await reader.follow()) {
    const now = Date.now();
    for (const turn of turns) if (!delivered.has(turn.id)) delivered.set(turn.id, now);
    const current = { ...stats };
    updates.push({ ms: performance.now() - markAt, turns: turns.length, ...since(mark, current) });
    mark = current;
    markAt = performance.now();
    settle();
  }
  return { delivered, updates };
}

/**
 * Runs an action and closes the reader after it, whether the action returned or threw, so that a run that fails
 * leaves no server, tunnel or terminal of the reader behind.
 *
 * @param {{close: () => unknown}} reader - The reader the action uses.
 * @param {() => Promise<unknown>} action - The work.
 * @returns {Promise<unknown>} What the action returned, after the reader closed.
 */
export async function closingAfter(reader, action) {
  try {
    return await action();
  } finally {
    await reader.close();
  }
}

/** Opens, pages once and follows until every appended line arrived or the grace time ran out. */
async function measureReader(reader, job, stats) {
  const open = await timed(stats, () => reader.open());
  const openedIds = new Set(open.value.map((turn) => turn.id));
  const page = await timed(stats, () => reader.page(job.files[0]));
  process.send({ type: "opened" });
  const expectation = {};
  let deadline;
  process.on("message", (message) => {
    if (message.type !== "expect") return;
    expectation.writes = message.writes;
    deadline = setTimeout(() => reader.close(), message.graceMs);
    expectation.onArrive?.();
  });
  try {
    const { delivered, updates } = await follow(reader, stats, expectation);
    return {
      open: { ...open, value: undefined, turns: open.value.length },
      latestFound: job.latest.filter((id) => openedIds.has(id)).length,
      page: { ...page, value: undefined, turns: page.value.length },
      latencies: expectation.writes
        .filter((write) => delivered.has(write.id))
        .map((write) => delivered.get(write.id) - write.t),
      expected: expectation.writes.length,
      updates,
    };
  } finally {
    clearTimeout(deadline);
  }
}

/**
 * One run in a worker process: open, one earlier page, then follow until every appended conversation line arrived
 * or the grace time ran out. Messages: in `job`, then `expect` with the lines written, or `abort` to close the reader
 * and say so; out `opened`, then `result` (or `error` after the reader closed), or `closed` after an `abort`.
 */
async function runWorker() {
  const job = await nextMessage(process, "job", 60_000);
  const stats = counters();
  const { create } = await readerFactory(job.arm);
  const reader = create({
    exec: createExec(stats, { measureCpu: true }),
    put: createPut(),
    files: job.files,
    on: job.on,
    interval: job.interval,
    stats,
    root: job.root,
  });
  process.on("message", async (message) => {
    if (message.type !== "abort") return;
    await Promise.resolve(reader.close()).catch(() => {});
    process.send({ type: "closed" });
  });
  const measured = await closingAfter(reader, () => measureReader(reader, job, stats));
  const usage = process.resourceUsage();
  process.send({
    type: "result",
    ...measured,
    channel: reader.timings?.(),
    peakRssKiB: usage.maxRSS,
    cpuMs: (usage.userCPUTime + usage.systemCPUTime) / 1000,
    childCpuMs: childCpuMs(job.clockTicks),
  });
}

/**
 * Ends a worker. One that did not send its result is asked to close its reader first, and given a while to say so
 * (or to disconnect), so that its server, tunnel and terminal do not outlive it; then it is killed.
 */
async function endWorker(worker, finished) {
  try {
    if (!finished && worker.connected) {
      const closed = nextMessage(worker, "closed", 30_000);
      closed.catch(() => {});
      const disconnected = new Promise((resolve) => worker.once("disconnect", resolve));
      worker.send({ type: "abort" }, () => {});
      await Promise.race([closed, disconnected]);
    }
  } catch {
    // The worker is killed below either way.
  } finally {
    worker.kill();
  }
}

function hcRun(args, timeoutMs) {
  const result = spawnSync("hc", args, { encoding: "utf8", timeout: timeoutMs, maxBuffer: 64 * MiB });
  if (result.status !== 0) throw new Error(`hc ${args.slice(0, 5).join(" ")} failed: ${result.stderr || result.error}`);
  return result.stdout;
}

/**
 * The CPU the machine's container has used so far, from its cgroup's cpu.stat; it covers every process in the
 * container, so the appender and, over SSH, sshd count in it.
 *
 * @param {string|undefined} on - The machine, or none for this one.
 * @returns {number|undefined} Milliseconds, or none when the cgroup cannot be read.
 */
function cgroupCpuMs(on) {
  try {
    const text = on
      ? hcRun(["exec", "--on", on, "--", "cat", "/sys/fs/cgroup/cpu.stat"], 30_000)
      : readFileSync("/sys/fs/cgroup/cpu.stat", "utf8");
    const match = /^usage_usec (\d+)/m.exec(text);
    return match ? Number(match[1]) / 1000 : undefined;
  } catch {
    return undefined;
  }
}

function resetFiles(dir, manifest) {
  for (const file of manifest.files) truncateSync(join(dir, file.path), file.bytes);
}

/**
 * One measured run of one arm on one scenario and machine.
 *
 * @param {{arm: string, scenario: string, machine: string, round: number}} cell - What runs.
 * @param {object} options - The harness options (data folder, remote name, appender load, interval, grace).
 * @returns {Promise<object>} The worker's result, with the cell and the number of lines written.
 * @throws {Error} When the worker or the appender fails or stalls.
 */
async function runOnce(cell, options) {
  const dir = join(options.data, cell.scenario);
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  const on = cell.machine === "local" ? undefined : options.remote;
  resetFiles(dir, manifest);
  const worker = fork(SELF, ["--worker"], { stdio: ["ignore", "inherit", "inherit", "ipc"] });
  let finished = false;
  try {
    const cgroupBefore = cgroupCpuMs(on);
    const files = manifest.files.map((file) => join(dir, file.path));
    const latest = manifest.files.map((file) => file.lastConversationId);
    worker.send({
      type: "job",
      arm: cell.arm,
      files,
      on,
      root: dir,
      interval: options.interval,
      latest,
      clockTicks: options.clockTicks,
    });
    await nextMessage(worker, "opened", 300_000);
    const append = [
      "node",
      join(HERE, "generate.mjs"),
      "append",
      "--dir",
      dir,
      "--seconds",
      String(options.seconds),
      "--rate",
      String(options.rate),
      "--seed",
      String(cell.round),
    ];
    const output = hcRun(
      ["exec", ...(on ? ["--on", on] : []), "--timeout", String(options.seconds + 60), "--", ...append],
      (options.seconds + 90) * 1000,
    );
    const writes = output
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    worker.send({ type: "expect", writes, graceMs: options.graceMs });
    const result = await nextMessage(worker, "result", options.graceMs + 300_000);
    finished = true;
    const cgroupAfter = cgroupCpuMs(on);
    const cgroupCpu = cgroupBefore === undefined || cgroupAfter === undefined ? undefined : cgroupAfter - cgroupBefore;
    return { ...cell, ...result, agentCgroupCpuMs: cgroupCpu };
  } finally {
    await endWorker(worker, finished);
    resetFiles(dir, manifest);
  }
}

function sorted(values) {
  return values.toSorted((a, b) => a - b);
}

function quantile(values, q) {
  const ordered = sorted(values);
  return ordered[Math.max(0, Math.ceil(q * ordered.length) - 1)];
}

function median(values) {
  return quantile(values, 0.5);
}

function ms(value) {
  return value < 10 ? value.toFixed(1) : String(Math.round(value));
}

function size(bytes) {
  if (bytes >= MiB) return `${(bytes / MiB).toFixed(1)} MiB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${Math.round(bytes)} B`;
}

function spread(values, format = ms) {
  if (values.length === 0) return "none";
  return `${format(median(values))} [${format(Math.min(...values))}–${format(Math.max(...values))}] (n=${values.length})`;
}

function mean(values) {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function readBound(phases) {
  if (median(phases.map((phase) => phase.execs)) === 0)
    return "no read: what was shown already starts at the file's first line";
  const exec = median(phases.map((phase) => phase.execBusyMs));
  const parse = median(phases.map((phase) => phase.parseMs));
  const moved = `${median(phases.map((phase) => phase.execs))} × hc exec moving ${size(median(phases.map((phase) => phase.bytes)))}`;
  return exec >= parse
    ? `transfer: ${moved}, ${ms(exec)} ms busy; parse ${ms(parse)} ms`
    : `parse: ${ms(parse)} ms over ${size(median(phases.map((phase) => phase.bytes)))}; transfer ${ms(exec)} ms (${moved})`;
}

function followBound(updates, interval, waiting, trips, machine, options) {
  if (updates.length === 0) return "no update arrived";
  if (waiting?.kind === "push") {
    const path =
      machine === "ssh"
        ? `${options.delay} of added delay one way on the agent machine's interface, then the tunnel's two ssh hops`
        : "the loopback";
    return `push: the server on the agent machine looks at each file every ${waiting.lookStepMs} ms and writes at once, so a line waits for that step plus the way to the reader (${path}); no exec in the wait`;
  }
  if (waiting?.kind === "long poll") {
    const round = median(trips[machine]);
    return `long poll: one exec waits on the agent machine, which looks at the file every ${waiting.lookStepMs} ms, so a line waits for that step plus the exec's round trip (${ms(round)} ms for \`hc exec true\`); at least 100 ms pass between the starts of two execs`;
  }
  const work = median(updates.map((update) => update.execBusyMs + update.parseMs));
  if (work < interval) return `poll cadence: one look every ${interval} ms; a look takes ${ms(work)} ms`;
  const parse = median(updates.map((update) => update.parseMs));
  const exec = median(updates.map((update) => update.execBusyMs));
  const what =
    exec >= parse
      ? `transfer of ${size(median(updates.map((update) => update.bytes)))} (${ms(exec)} ms)`
      : `parse (${ms(parse)} ms)`;
  return `each update's re-read: ${what}, longer than the ${interval} ms cadence`;
}

function groupRuns(runs) {
  return Map.groupBy(runs, (run) => `${run.scenario}\u0000${run.machine}\u0000${run.arm}`);
}

function cellName(runs) {
  return `| ${runs[0].scenario} | ${runs[0].machine} | ${runs[0].arm} |`;
}

function openTable(groups) {
  const rows = [...groups.values()].map((runs) => {
    const opens = runs.map((run) => run.open);
    const found = runs.reduce((sum, run) => sum + run.latestFound, 0);
    const wanted = runs.reduce((sum, run) => sum + run.latestWanted, 0);
    return `${cellName(runs)} ${spread(opens.map((open) => open.ms))} | ${found}/${wanted} | ${spread(
      opens.map((open) => open.turns),
      String,
    )} | ${spread(
      opens.map((open) => open.bytes),
      size,
    )} | ${spread(
      opens.map((open) => open.execs),
      String,
    )} | ${readBound(opens)} |`;
  });
  return [
    "| scenario | machine | arm | time to latest turns, ms | latest turn shown | turns returned | bytes read | execs | bounded by |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
  ];
}

function pageTable(groups) {
  const rows = [...groups.values()].map((runs) => {
    const pages = runs.map((run) => run.page);
    return `${cellName(runs)} ${spread(pages.map((page) => page.ms))} | ${spread(
      pages.map((page) => page.turns),
      String,
    )} | ${spread(
      pages.map((page) => page.bytes),
      size,
    )} | ${spread(
      pages.map((page) => page.execs),
      String,
    )} | ${readBound(pages)} |`;
  });
  return [
    "| scenario | machine | arm | time to one earlier page, ms | turns returned | bytes read | execs | bounded by |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
  ];
}

function followTable(groups, interval, waitings, trips, options) {
  const rows = [...groups.values()].map((runs) => {
    const latencies = runs.flatMap((run) => run.latencies);
    const perRunP95 = runs.filter((run) => run.latencies.length > 0).map((run) => quantile(run.latencies, 0.95));
    const delivered = `${latencies.length}/${runs.reduce((sum, run) => sum + run.expected, 0)}`;
    const updates = runs.flatMap((run) => run.updates);
    const bytes = runs.map((run) => mean(run.updates.map((update) => update.bytes)));
    const execs = runs.map((run) => mean(run.updates.map((update) => update.execs)));
    const pooled =
      latencies.length === 0
        ? "none"
        : `${ms(quantile(latencies, 0.5))} / ${ms(quantile(latencies, 0.95))} / ${ms(quantile(latencies, 0.99))} (n=${latencies.length})`;
    return `${cellName(runs)} ${pooled} | ${spread(perRunP95)} | ${delivered} | ${spread(bytes, size)} | ${spread(execs, (value) => value.toFixed(1))} | ${followBound(updates, interval, waitings.get(runs[0].arm), trips, runs[0].machine, options)} |`;
  });
  return [
    "| scenario | machine | arm | written to delivered p50 / p95 / p99, ms | p95 per run, ms | delivered | bytes per update | execs per update | bounded by |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
  ];
}

function processTable(groups) {
  const rows = [...groups.values()].map((runs) => {
    const largest = runs.map((run) =>
      Math.max(run.open.bytes, run.page.bytes, ...run.updates.map((update) => update.bytes)),
    );
    const parseShare = runs.map(
      (run) => run.open.parseMs + run.page.parseMs + run.updates.reduce((sum, update) => sum + update.parseMs, 0),
    );
    return `${cellName(runs)} ${spread(
      runs.map((run) => run.peakRssKiB * 1024),
      size,
    )} | ${spread(runs.map((run) => run.cpuMs))} | ${spread(runs.map((run) => run.childCpuMs))} | RSS: largest read held at once ${size(median(largest))}; CPU: parse ${ms(median(parseShare))} ms of it |`;
  });
  return [
    "| scenario | machine | arm | peak RSS of the reading process | CPU of the reading process, ms | CPU of its hc exec clients, ms | bounded by |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
  ];
}

function agentTable(groups, trips) {
  const rows = [...groups.values()].map((runs) => {
    const machine = runs[0].machine;
    const served = runs.map((run) => run.channel?.serveCpuMs).filter((value) => value !== undefined);
    const perUpdate = runs.map(
      (run) =>
        mean(run.updates.map((update) => update.agentCpuMs)) +
        (run.channel?.serveCpuMs ?? 0) / Math.max(run.updates.length, 1),
    );
    const execsPerUpdate = runs.map((run) => mean(run.updates.map((update) => update.execs)));
    const clients = runs.filter((run) => run.updates.length > 0).map((run) => run.childCpuMs / run.updates.length);
    const container = runs.map((run) => run.agentCgroupCpuMs).filter((value) => value !== undefined);
    const perExec = median(perUpdate) / Math.max(median(execsPerUpdate), 1e-9);
    const timer = median(trips.timerCpu[machine]);
    const bound = runs[0].channel
      ? `the server's own CPU over the whole run (${spread(served)} ms, read from its /proc entry before it is stopped) divided over the updates, plus the start-up execs; no exec waits for a line`
      : `${ms(perExec)} ms of CPU per exec; the update waits on the file, so the CPU is the cost of the execs that look for it (a plain \`true\` under the timer reports ${ms(timer)} ms)`;
    return `${cellName(runs)} ${spread(perUpdate, (value) => value.toFixed(1))} | ${spread(execsPerUpdate, (value) => value.toFixed(1))} | ${spread(clients, (value) => value.toFixed(1))} | ${spread(container, (value) => String(Math.round(value)))} | ${bound} |`;
  });
  return [
    "| scenario | machine | arm | agent-machine CPU per update, ms | execs per update | hc client CPU per update (reading side), ms | whole run's CPU of the agent machine's container, ms | bounded by |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
  ];
}

/**
 * The push arm's first connection: per scenario and machine, how long the server took to come up, to be reached and to
 * send its first record, whether the tunnel was up, and whether closing left nothing behind.
 */
function channelTable(groups, options) {
  const rows = [...groups.values()]
    .filter((runs) => runs[0].channel)
    .map((runs) => {
      const channels = runs.map((run) => run.channel);
      const figure = (key) => spread(channels.map((channel) => channel[key]).filter((value) => value !== undefined));
      const up = channels.filter((channel) => channel.tunnel === "up").length;
      const tunnel =
        runs[0].machine === "ssh"
          ? `up in ${up} of ${channels.length} runs`
          : "none: the local machine is reached directly";
      const stopped = channels.filter((channel) => channel.stopped === true).length;
      const bound =
        runs[0].machine === "ssh"
          ? `the server's start is one \`hc run\`, one \`hc get\` and polled \`cat\` execs over ssh (each a round trip with ${options.delay} on the way back); connecting starts the tunnel's ssh process, one handshake, and then connects through its socket`
          : "the server's start is one `hc run`, one `hc get` and polled `cat` execs; the first record waits for the first line the appender writes";
      return `${cellName(runs)} ${figure("serveToReadyMs")} | ${figure("connectMs")} | ${figure("startToFirstByteMs")} | ${figure("tokenToFirstRecordMs")} | ${tunnel} | ${stopped} of ${channels.length} | ${figure("tunnelCpuMs")} | ${bound} |`;
    });
  return [
    "| scenario | machine | arm | start of serve to its ready file, ms | connect (the tunnel's start included on ssh), ms | start of serve to first byte, ms | token sent to first record, ms | tunnel | runs whose close left no terminal | ssh tunnel CPU on the reading side, ms | bounded by |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
  ];
}

function usageTable(usage) {
  const groups = Map.groupBy(usage.runs, (run) => `${run.machine}\u0000${run.method}`);
  const rows = [...groups.values()].map((runs) => {
    const move =
      runs[0].method === "reading-side scan"
        ? "moves the whole file through hc exec"
        : runs[0].method === "rust usage"
          ? "scans where the file is and returns one line; its first exec also hashes the binary"
          : "scans where the file is and returns one line";
    return `| ${runs[0].machine} | ${runs[0].method} | ${spread(runs.map((run) => run.ms))} | ${spread(
      runs.map((run) => run.bytes),
      size,
    )} | ${spread(
      runs.map((run) => run.execs),
      String,
    )} | ${spread(runs.map((run) => run.agentCpuMs))} | ${spread(runs.map((run) => run.parseMs))} | ${move}; file ${size(runs[0].size)} |`;
  });
  return [
    "| machine | method | time for the whole file, ms | bytes over hc exec | execs | agent-machine CPU, ms | parse CPU on the reading side, ms | bounded by |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
  ];
}

function sendTable(send) {
  const groups = Map.groupBy(send.runs, (run) => run.machine);
  const rows = [...groups.values()].map(
    (runs) =>
      `| ${runs[0].machine} | ${spread(runs.map((run) => run.firstMs))} | ${spread(runs.map((run) => run.checkMs))} | ${spread(
        runs.map((run) => run.firstExecs),
        String,
      )} | ${spread(runs.map((run) => run.agentCpuMs))} | the ${size(send.size)} binary through \`hc file write\`; the check is one exec and a hash |`,
  );
  return [
    "| machine | first send (hash, write, chmod, hash), ms | check of a binary already there, ms | execs of the first send | agent-machine CPU of the first send, ms | bounded by |",
    "| --- | --- | --- | --- | --- | --- |",
    ...rows,
  ];
}

async function sha256(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

/**
 * Twenty `hc exec true` per machine, plain and under the CPU timer, so the tables can say what one exec costs and
 * what a bare command reports under the timer.
 *
 * @param {string} remote - The SSH machine's name.
 * @returns {Promise<{local: number[], ssh: number[], timerCpu: {local: number[], ssh: number[]}}>} The wall times, ms,
 *   and the CPU the timed `true` reported, ms.
 */
async function roundTrips(remote) {
  const result = { timerCpu: {} };
  for (const [machine, on] of [
    ["local", undefined],
    ["ssh", remote],
  ]) {
    const exec = createExec(counters());
    const samples = [];
    for (let index = 0; index < 20; index += 1) {
      const started = performance.now();
      await exec("true", [], { on });
      samples.push(performance.now() - started);
    }
    result[machine] = samples;
    const timed = [];
    for (let index = 0; index < 20; index += 1) {
      const stats = counters();
      await createExec(stats, { measureCpu: true })("true", [], { on });
      timed.push(stats.agentCpuMs);
    }
    result.timerCpu[machine] = timed;
  }
  return result;
}

function readSlice(path, from, to) {
  const buffer = Buffer.alloc(Math.max(0, to - from));
  const fd = openSync(path, "r");
  try {
    readSync(fd, buffer, 0, buffer.length, from);
  } finally {
    closeSync(fd);
  }
  return buffer;
}

const shownLines = (lines) => lines.map((line) => `${line.start}:${line.end}:${line.text.toString("latin1")}`);

/**
 * Compares what a follow arm delivers for the last megabyte of every file of every scenario, on every machine, with
 * what the reference filter gives for the same bytes; an arm that differs on any file is named with the first
 * difference and gets no numbers.
 *
 * @param {object} options - The harness options (arms, data folder, scenarios, remote name).
 * @returns {Promise<Map<string, string>>} The arms that differ, each with its first difference.
 */
async function checkParity(options) {
  const failed = new Map();
  for (const arm of options.arms) {
    const { module } = await readerFactory(arm);
    if (typeof module?.followRange !== "function") continue;
    const difference = await firstDifference(module, options);
    if (difference) failed.set(arm, difference);
  }
  return failed;
}

/** The first difference of an arm's last-megabyte answer from the reference, over every scenario and machine. */
async function firstDifference(module, options) {
  for (const scenario of options.scenarios) {
    const dir = join(options.data, scenario);
    const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    const paths = manifest.files.map((file) => join(dir, file.path));
    for (const on of [undefined, options.remote]) {
      const difference = await differenceOnMachine(module, { dir, paths, on });
      if (difference) return `${scenario} ${on ?? "local"} ${difference}`;
    }
  }
  return undefined;
}

/** The first file on which the arm's last-megabyte answer differs from the reference, with how, or none. */
async function differenceOnMachine(module, { dir, paths, on }) {
  const exec = createExec(counters());
  const wanted = paths.map((path) => ({ path, where: `tail:${MiB}` }));
  const got = await module.followRange({
    exec,
    put: createPut(),
    on,
    root: dir,
    seconds: 0,
    budget: DEFAULT_BUDGET,
    wanted,
  });
  for (const [index, path] of paths.entries()) {
    const difference = fileDifference(got, index, path);
    if (difference) return `${path}: ${difference}`;
  }
  return undefined;
}

/** How the arm's answer for the last megabyte of one file differs from the reference, or none when it does not. */
function fileDifference(got, index, path) {
  const size = statSync(path).size;
  const start = Math.max(0, size - MiB);
  const from = start > 0 ? start - 1 : 0;
  const want = elideRange(readSlice(path, from, size), { base: from, alignStart: start > 0, budget: DEFAULT_BUDGET });
  const file = got.files.find((candidate) => candidate.index === index);
  if (file && sameAnswer(file, want, size)) return undefined;
  return `delivered ${file?.lines.length ?? "nothing"} lines, the reference ${want.lines.length}`;
}

function sameAnswer(file, want, size) {
  return (
    file.next === want.next &&
    file.first === want.first &&
    file.more === want.more &&
    file.size === size &&
    JSON.stringify(shownLines(file.lines)) === JSON.stringify(shownLines(want.lines))
  );
}

const USAGE_KEYS = [
  "messages",
  "input_tokens",
  "output_tokens",
  "cache_creation_input_tokens",
  "cache_read_input_tokens",
];

/**
 * The reading side's scan: the transcript read in ranges of `chunk` bytes through `dd`, each scanned here for usage,
 * the keys of the last messages carried from one range to the next.
 */
async function readingSideUsage({ exec, on, path, size, stats }) {
  const total = Object.fromEntries(USAGE_KEYS.map((key) => [key, 0]));
  let offset = 0;
  let recent = [];
  let chunk = 2 * MiB;
  while (offset < size) {
    const { stdout } = await exec(
      "dd",
      [`if=${path}`, "iflag=skip_bytes,count_bytes", `skip=${offset}`, `count=${chunk}`, "bs=1048576", "status=none"],
      { on, timeout: 120 },
    );
    const started = performance.now();
    const part = scanUsage(stdout, { base: offset, recent });
    stats.parseMs += performance.now() - started;
    if (part.next === offset) {
      if (offset + chunk >= size) break;
      chunk *= 2;
      continue;
    }
    for (const key of USAGE_KEYS) total[key] += part[key];
    offset = part.next;
    recent = part.recent;
  }
  return { ...total, next: offset };
}

/**
 * The first usage scan of the long session, three ways, each on both machines and every round: the Rust helper's
 * `usage` (one exec, the file read where it is), the awk program's (the same in POSIX sh and awk), and the reading
 * side's (the file moved in 2 MiB ranges and scanned in this process). Each answer must equal a scan of the whole file
 * here, or the numbers are not reported.
 *
 * @param {object} options - The harness options (data folder, remote name, rounds, arms).
 * @returns {Promise<{runs: object[], mismatch?: string}>} One entry per method, machine and round; `mismatch` names the
 *   first method whose totals differ from the oracle.
 */
async function usageScans(options) {
  const dir = join(options.data, "long");
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  const path = join(dir, manifest.files[0].path);
  const size = statSync(path).size;
  const oracle = scanUsage(readFileSync(path), { base: 0, recent: [] });
  const rust = await import(pathToFileURL(join(HERE, "arms", "rust-follow.mjs")).href);
  const sh = await import(pathToFileURL(join(HERE, "arms", "sh-follow.mjs")).href);
  const methods = {
    "rust usage": ({ exec, put, on }) => rust.usageScan({ exec, put, on, root: dir, path, offset: 0, recent: [] }),
    "awk usage": ({ exec, put, on }) => sh.usageScan({ exec, put, on, root: dir, path, offset: 0, recent: [] }),
    "reading-side scan": ({ exec, on, stats }) => readingSideUsage({ exec, on, path, size, stats }),
  };
  const runs = [];
  for (let round = 1; round <= options.usageRounds; round += 1) {
    const names = round % 2 === 1 ? Object.keys(methods) : Object.keys(methods).reverse();
    for (const [machine, on] of [
      ["local", undefined],
      ["ssh", options.remote],
    ]) {
      for (const method of names) {
        const stats = counters();
        const started = performance.now();
        const answer = await methods[method]({
          exec: createExec(stats, { measureCpu: true }),
          put: createPut(),
          on,
          stats,
        });
        const ms = performance.now() - started;
        const differs = USAGE_KEYS.filter((key) => answer[key] !== oracle[key]);
        if (differs.length > 0)
          return {
            runs,
            mismatch: `${method} on ${machine}: ${differs.map((key) => `${key} ${answer[key]} against ${oracle[key]}`).join(", ")}`,
          };
        runs.push({ method, machine, round, ms, size, ...stats });
      }
    }
  }
  return { runs, oracle: Object.fromEntries(USAGE_KEYS.map((key) => [key, oracle[key]])) };
}

/**
 * The cost of the first send of the Rust binary: its size, and per machine the time to install it on a machine that
 * holds none (hash check, write, chmod, hash check) and the time to check one already there.
 *
 * @param {object} options - The harness options (remote name, first-send samples).
 * @returns {Promise<{size: number, sha256: string, runs: object[]}>} The binary and the samples.
 */
async function firstSends(options) {
  const rust = await import(pathToFileURL(join(HERE, "arms", "rust-follow.mjs")).href);
  const { size, sha256: hash } = rust.helperInfo();
  const runs = [];
  for (let index = 0; index < options.sendRuns; index += 1) {
    for (const [machine, on] of [
      ["local", undefined],
      ["ssh", options.remote],
    ]) {
      const plain = createExec(counters());
      await plain("sh", ["-c", 'rm -rf "$HOME/.cache/herdr-workspaces/reader-helper"'], { on });
      const stats = counters();
      const exec = createExec(stats, { measureCpu: true });
      let started = performance.now();
      await rust.installHelper({ exec, put: createPut(), on });
      const first = performance.now() - started;
      const again = counters();
      started = performance.now();
      await rust.installHelper({ exec: createExec(again), put: createPut(), on });
      runs.push({
        machine,
        round: index + 1,
        firstMs: first,
        checkMs: performance.now() - started,
        firstExecs: stats.execs,
        agentCpuMs: stats.agentCpuMs,
      });
    }
  }
  return { size, sha256: hash, runs };
}

function machineText() {
  const governor = spawnSync("cat", ["/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor"], { encoding: "utf8" });
  return {
    cpu: cpus()[0]?.model ?? "unknown",
    cores: cpus().length,
    governor: governor.status === 0 ? governor.stdout.trim() : "not readable in the container",
  };
}

function artifactLines(arm) {
  const text = (name) => {
    try {
      return readFileSync(join(ARTIFACTS, name), "utf8").trim().split("\n").join("; ");
    } catch {
      return "not found";
    }
  };
  if (usesHelper(arm)) {
    const binary = join(ARTIFACTS, "reader-helper");
    const binaryHash = createHash("sha256").update(readFileSync(binary)).digest("hex");
    const built = new Map(
      text("reader-helper.build.txt")
        .split("; ")
        .map((line) => line.split(/: (.*)/s).slice(0, 2)),
    );
    const crateNow = process.env.PERF_CRATE_HASH ?? "";
    const state = process.env.PERF_ARTIFACT_STATE || "not recorded";
    const sources =
      crateNow === ""
        ? "the crate's sources were not hashed for this run"
        : built.get("crate") === crateNow
          ? `the crate's sources hash ${crateNow} matches the build file's`
          : `the crate's sources hash ${crateNow} DIFFERS from the build file's ${built.get("crate")}`;
    const binaryMatches =
      built.get("sha256") === binaryHash
        ? "matches the build file's"
        : `DIFFERS from the build file's ${built.get("sha256")}`;
    return [
      `- Binary: \`${binary}\`, sha256 ${binaryHash} (${binaryMatches}), ${statSync(binary).size} bytes`,
      `- Binary build: ${text("reader-helper.build.txt")}`,
      `- Binary ${state} for this run: ${sources}`,
    ];
  }
  return [];
}

async function evidence(options, arms, startLoad) {
  const lines = ["## Evidence record per arm", ""];
  const machine = machineText();
  const hc = hcRun(["--version"], 10_000).trim();
  for (const arm of arms) {
    const { source } = await readerFactory(arm);
    lines.push(
      `### ${arm}`,
      "",
      `- Reader code: \`${source}\`, sha256 ${await sha256(source)}`,
      ...artifactLines(arm),
      `- Harness code (the revision does not hold test/perf while it is uncommitted): ${(await Promise.all(["measure.mjs", "generate.mjs", "run.sh"].map(async (name) => `\`${name}\` sha256 ${await sha256(join(HERE, name))}`))).join(", ")}`,
      `- Repository revision: ${process.env.PERF_REVISION ?? "unknown"}; dirty: ${process.env.PERF_DIRTY ?? "unknown"}`,
      `- Toolchain: Node ${process.version}, ${hc}, image ${process.env.PERF_IMAGE ?? "unknown"}`,
      `- Command: \`${process.env.PERF_COMMAND ?? process.argv.join(" ")}\``,
      `- Machine: ${machine.cpu}, ${machine.cores} cores, governor ${machine.governor}; no isolation: the containers share the host with its other work (load average ${startLoad.map((value) => value.toFixed(1)).join(" ")} at start, ${loadavg()
        .map((value) => value.toFixed(1))
        .join(" ")} at end)`,
      `- Rounds: ${options.rounds}, interleaved; medians with [min–max] and n in the tables above`,
      "",
    );
  }
  return lines;
}

async function scenarioText(options) {
  const lines = [
    "| scenario | files | lines | bytes | sha256 of the main transcript |",
    "| --- | --- | --- | --- | --- |",
  ];
  for (const scenario of options.scenarios) {
    const dir = join(options.data, scenario);
    const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    const total = (key) => manifest.files.reduce((sum, file) => sum + file[key], 0);
    lines.push(
      `| ${scenario} (${manifest.agent}, seed ${manifest.seed}) | ${manifest.files.length} | ${total("lines")} | ${size(total("bytes"))} | ${(await sha256(join(dir, manifest.files[0].path))).slice(0, 16)} |`,
    );
  }
  return lines;
}

async function report({ runs, usage, send, parity, roundLoads, leftovers }, options, arms, trips, startLoad) {
  const groups = groupRuns(runs);
  const waitings = new Map();
  for (const arm of arms) waitings.set(arm, await waitingOf(arm));
  const pushed = arms.filter((arm) => waitings.get(arm)?.kind === "push");
  const date = new Date().toISOString().slice(0, 10);
  const trip = (samples) =>
    `${ms(median(samples))} ms median [${ms(Math.min(...samples))}–${ms(Math.max(...samples))}], p95 ${ms(quantile(samples, 0.95))} ms (n=${samples.length})`;
  return [
    `# Conversation readers measured, ${date}`,
    "",
    "## Load shape",
    "",
    ...(await scenarioText(options)),
    "",
    `- Arms: ${arms.join(", ")}; rounds: ${options.rounds}, each round runs every scenario × machine × arm in that order, the arms alternating.`,
    `- Machines: local (hc exec on the reading container's own core) and ssh (\`hc exec --on ${options.remote}\`, a second container reached over SSH with \`tc netem delay ${options.delay}\` on its interface).`,
    `- A run: a fresh worker process opens every file of the scenario, pages back once on the main transcript, then follows while \`generate.mjs append\` writes ${options.rate} lines a second to each file for ${options.seconds} s on the files' machine; it stops once every conversation line written has arrived, or ${options.graceMs / 1000} s after the writing ends.`,
    `- Readers poll at most once every ${options.interval} ms. \`hc exec\` keeps 8 MiB of stdout, so the control reads each file in 8 MiB pieces.`,
    `- One \`hc exec true\`: local ${trip(trips.local)}; ssh ${trip(trips.ssh)}.`,
    "- An update is one `follow()` that returned turns; its bytes, execs and CPU include the empty polls before it.",
    "- Every exec of every arm runs under bash's `time` on the machine (`TIMEFORMAT` with user and system CPU to the millisecond), which is how the agent machine's CPU is counted; the timer counts the command and its children, not the bash that runs it.",
    `- Arms checked for parity before any run: the last 1 MiB of every file of every scenario, on both machines, against the reference filter.${parity.size === 0 ? " Every follow arm matched." : " Failed, no numbers: " + [...parity].map(([arm, why]) => `${arm} (${why})`).join("; ")}`,
    `- The sh arm and the Rust arms follow with one exec of at most ${FOLLOW_WAIT_SECONDS} s, at most one every 100 ms; they ignore the poll interval. The helper's look step while it waits is 200 ms, and 20 ms in the arm that names \`createReaderTick20\`.`,
    ...(pushed.length === 0
      ? []
      : [
          `- ${pushed.join(", ")}: the helper's \`serve\` runs in a terminal started with \`hc run --bg\` (looking every ${waitings.get(pushed[0]).lookStepMs} ms), the reader connects to its loopback port with node's \`net\` and sends a token read from the server's 0600 ready file; on ssh the port is reached through an \`ssh -N -L\` started on the reading machine. The server starts on the first \`follow()\`, from the offsets \`open()\` ended at, so \`open\` and \`page\` are the Rust arm's and lines written before the connection are delivered from the file. The Herdr host's own \`net\` client is not measured here; its figures come from the feasibility spike.`,
          `- After the runs: ${leftovers}.`,
        ]),
    "- Page cache: the transcripts stay in the host's page cache between runs; no run reads them cold.",
    `- Cores: ${process.env.PERF_CPUSETS ?? "not pinned"}. Docker pins the containers to those cores and does not keep the host's other work off them.`,
    `- Host load before the run: ${process.env.PERF_LOAD_NOTE ?? "not checked"}.`,
    `- One-minute load average at the start and the end of each round (the load of a round includes the measurement's own): ${[...roundLoads].map(([round, load]) => `${round}: ${load.start.toFixed(1)} → ${load.end.toFixed(1)}`).join("; ")}.`,
    "",
    "## Opening: time to the latest turns",
    "",
    ...openTable(groups),
    "",
    "## Paging back once",
    "",
    ...pageTable(groups),
    "",
    "## Following a working agent",
    "",
    ...followTable(groups, options.interval, waitings, trips, options),
    "",
    "## The reading process",
    "",
    ...processTable(groups),
    "",
    "## The agent machine: CPU and bytes per update",
    "",
    ...agentTable(groups, trips),
    "",
    ...(pushed.length === 0
      ? []
      : [
          "## The push channel: first connection",
          "",
          'The server starts on the first `follow()`. "Start of serve" is the moment `hc run` is asked for; "first byte" and "first record" wait for the first line the appender writes, so they include that wait. Each cell is a median with [min–max] and n.',
          "",
          ...channelTable(groups, options),
          "",
        ]),
    "## First usage scan of the long session",
    "",
    ...(usage.mismatch
      ? [`Not reported: ${usage.mismatch}`]
      : [`Totals equal a scan of the whole file here: ${JSON.stringify(usage.oracle)}.`, "", ...usageTable(usage)]),
    "",
    "## The Rust binary: size and first send",
    "",
    ...(send
      ? [`Binary ${send.size} bytes (${size(send.size)}), sha256 ${send.sha256}.`, "", ...sendTable(send)]
      : ["Not measured: the Rust arm is not among the arms."]),
    "",
    ...(await evidence(options, arms, startLoad)),
  ].join("\n");
}

function parseOptions(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      arms: { type: "string" },
      rounds: { type: "string", default: "10" },
      data: { type: "string" },
      out: { type: "string" },
      remote: { type: "string", default: "remote" },
      delay: { type: "string", default: "50ms" },
      seconds: { type: "string", default: "8" },
      rate: { type: "string", default: "8" },
      interval: { type: "string", default: "500" },
      grace: { type: "string", default: "60" },
      scenarios: { type: "string", default: "short,long,subagents" },
      "usage-rounds": { type: "string", default: "5" },
      "send-runs": { type: "string", default: "10" },
    },
  });
  const clockTicks = Number(spawnSync("getconf", ["CLK_TCK"], { encoding: "utf8" }).stdout.trim()) || 100;
  return {
    arms: values.arms.split(","),
    rounds: Number(values.rounds),
    data: values.data,
    out: values.out,
    remote: values.remote,
    delay: values.delay,
    seconds: Number(values.seconds),
    rate: Number(values.rate),
    interval: Number(values.interval),
    graceMs: Number(values.grace) * 1000,
    scenarios: values.scenarios.split(","),
    usageRounds: Number(values["usage-rounds"]),
    sendRuns: Number(values["send-runs"]),
    clockTicks,
  };
}

/**
 * Every cell in the order the rounds run them: each round walks scenario × machine × arm, the arms' order flipping
 * from one round to the next.
 *
 * @param {object} options - The harness options (arms, rounds, scenarios).
 * @returns {{arm: string, scenario: string, machine: string, round: number}[]} The cells, in run order.
 */
function schedule(options) {
  const cells = [];
  for (let round = 1; round <= options.rounds; round += 1) {
    const arms = round % 2 === 1 ? options.arms : options.arms.toReversed();
    for (const scenario of options.scenarios) {
      for (const machine of ["local", "ssh"]) cells.push(...arms.map((arm) => ({ arm, scenario, machine, round })));
    }
  }
  return cells;
}

/**
 * What the runs left behind, counted on each machine: the terminals `hc ls` lists, the `serve` processes and, on the
 * reading machine, the `ssh -N` tunnels.
 *
 * @param {string} remote - The SSH machine's name.
 * @returns {string} A sentence with the counts.
 */
function leftoversAfterRuns(remote) {
  const count = (on, command) =>
    Number(hcRun(["exec", ...(on ? ["--on", on] : []), "--", "sh", "-c", command], 30_000).trim() || 0);
  const terminals = JSON.parse(hcRun(["ls", "--json"], 30_000)).terminals.length;
  const serve = "pgrep -f '[r]eader-helper.* serve' | wc -l";
  const tunnels = "pgrep -f '[s]sh -N' | wc -l";
  return `terminals that \`hc ls\` lists: ${terminals}; \`serve\` processes: ${count(undefined, serve)} here, ${count(remote, serve)} on ${remote}; \`ssh -N\` tunnels here: ${count(undefined, tunnels)}`;
}

async function main(argv) {
  const options = parseOptions(argv);
  for (const arm of options.arms) await readerFactory(arm);
  const startLoad = loadavg();
  const trips = await roundTrips(options.remote);
  const parity = await checkParity(options);
  for (const [arm, why] of parity) process.stderr.write(`parity failed, no numbers for ${arm}: ${why}\n`);
  const measured = options.arms.filter((arm) => !parity.has(arm));
  const runs = [];
  const roundLoads = new Map();
  for (const cell of schedule({ ...options, arms: measured })) {
    const started = performance.now();
    if (!roundLoads.has(cell.round))
      roundLoads.set(cell.round, { start: loadavg()[0], end: undefined, at: new Date().toISOString() });
    const run = await runOnce(cell, options);
    roundLoads.get(cell.round).end = loadavg()[0];
    runs.push({
      ...run,
      latestWanted: JSON.parse(readFileSync(join(options.data, cell.scenario, "manifest.json"), "utf8")).files.length,
    });
    process.stderr.write(
      `round ${cell.round} ${cell.scenario} ${cell.machine} ${cell.arm}: ${ms(performance.now() - started)} ms\n`,
    );
  }
  const leftovers = leftoversAfterRuns(options.remote);
  const usage =
    options.scenarios.includes("long") && measured.some(usesHelper)
      ? await usageScans(options)
      : { runs: [], mismatch: "needs the long scenario and the Rust arm" };
  const send = measured.some(usesHelper) ? await firstSends(options) : undefined;
  const results = { runs, usage, send, parity: [...parity], trips, roundLoads: [...roundLoads], leftovers };
  writeFileSync(options.out.replace(/\.md$/, ".json"), JSON.stringify(results));
  writeFileSync(options.out, `${await report({ ...results, parity }, options, measured, trips, startLoad)}\n`);
  process.stderr.write(`wrote ${options.out}\n`);
}

if (process.argv.includes("--worker")) {
  try {
    await runWorker();
  } catch (error) {
    process.send({ type: "error", error: String(error?.stack ?? error) });
  }
  process.disconnect();
} else if (process.argv[1] === SELF) {
  await main(process.argv.slice(2));
}
