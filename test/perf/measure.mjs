/**
 * Measures conversation readers against the control on generated transcripts, on this machine and on a machine
 * reached over SSH, in interleaved rounds, and writes a Markdown table with each number's run count, spread and what
 * bounds it.
 *
 * A reader plugs in as a module exporting `createReader({exec, files, on, interval, stats})` that returns
 * `{open, follow, page, close}` (see control-reader.mjs); `control` and `tail-window` name the reference readers, and
 * any module in the repository is an arm by its path from the repository root.
 * Each run starts a fresh worker process holding one reader: it opens the scenario's files, pages back once, then
 * follows them while generate.mjs appends lines on the files' machine; the worker reports the time to the latest
 * turns, the delay from each conversation line written to it delivered, bytes and execs per update, and its own peak
 * RSS and CPU.
 *
 *   node measure.mjs --arms control,tail-window --data /perf/out/data --out /perf/out/results.md --remote remote
 */
import { fork, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, readFileSync, truncateSync, writeFileSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { createControlReader, createTailWindowReader } from "./control-reader.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..");
const SELF = fileURLToPath(import.meta.url);
const BUILT_IN = {
  control: { create: createControlReader, source: join(HERE, "control-reader.mjs") },
  "tail-window": { create: createTailWindowReader, source: join(HERE, "control-reader.mjs") },
};
const MiB = 1 << 20;

/**
 * The reader factory an arm names: a reference reader by its short name, or a module in the repository.
 *
 * @param {string} arm - `control`, `tail-window`, or a path from the repository root to a module exporting
 *   `createReader`; `path#name` takes the factory exported as `name` instead.
 * @returns {Promise<{create: Function, source: string}>} The factory and the file its code lives in.
 * @throws {Error} When the module exports no such factory.
 */
async function readerFactory(arm) {
  if (BUILT_IN[arm]) return BUILT_IN[arm];
  const [path, name = "createReader"] = arm.split("#");
  const source = resolve(REPO, path);
  const module = await import(pathToFileURL(source).href);
  if (typeof module[name] !== "function") throw new Error(`${path} exports no ${name}`);
  return { create: module[name], source };
}

/**
 * The mod's transport, `exec(cmd, args, {on, timeout})`, run as `hc exec [--on machine] --timeout s -- cmd args`,
 * counting execs, stdout bytes and the wall time at least one exec was running.
 *
 * @param {{execs: number, bytes: number, execBusyMs: number}} stats - Counters this transport adds to.
 * @returns {(cmd: string, args: string[], options?: {on?: string, timeout?: number}) => Promise<{stdout: Buffer}>}
 *   The transport; it rejects when hc exits with another code than 0.
 */
function createExec(stats) {
  const busy = { running: 0, since: 0 };
  return async (cmd, args, { on, timeout = 60 } = {}) => {
    const argv = ["exec", ...(on ? ["--on", on] : []), "--timeout", String(timeout), "--", cmd, ...args];
    if (busy.running === 0) busy.since = performance.now();
    busy.running += 1;
    const { code, stdout, stderr } = await spawnHc(argv).finally(() => {
      busy.running -= 1;
      if (busy.running === 0) stats.execBusyMs += performance.now() - busy.since;
    });
    stats.execs += 1;
    stats.bytes += stdout.length;
    if (code !== 0) throw new Error(`hc ${argv.slice(0, 6).join(" ")} exited ${code}: ${stderr.toString().slice(0, 300)}`);
    return { stdout };
  };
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
  return { execs: 0, bytes: 0, execBusyMs: 0, parseMs: 0 };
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
 * One run in a worker process: open, one earlier page, then follow until every appended conversation line arrived
 * or the grace time ran out. Messages: in `job`, then `expect` with the lines written; out `opened`, then `result`.
 */
async function runWorker() {
  const job = await nextMessage(process, "job", 60_000);
  const stats = counters();
  const { create } = await readerFactory(job.arm);
  const reader = create({ exec: createExec(stats), files: job.files, on: job.on, interval: job.interval, stats });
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
  const { delivered, updates } = await follow(reader, stats, expectation);
  clearTimeout(deadline);
  const usage = process.resourceUsage();
  process.send({
    type: "result",
    open: { ...open, value: undefined, turns: open.value.length },
    latestFound: job.latest.filter((id) => openedIds.has(id)).length,
    page: { ...page, value: undefined, turns: page.value.length },
    latencies: expectation.writes.filter((write) => delivered.has(write.id)).map((write) => delivered.get(write.id) - write.t),
    expected: expectation.writes.length,
    updates,
    peakRssKiB: usage.maxRSS,
    cpuMs: (usage.userCPUTime + usage.systemCPUTime) / 1000,
    childCpuMs: childCpuMs(job.clockTicks),
  });
}

function hcRun(args, timeoutMs) {
  const result = spawnSync("hc", args, { encoding: "utf8", timeout: timeoutMs, maxBuffer: 64 * MiB });
  if (result.status !== 0) throw new Error(`hc ${args.slice(0, 5).join(" ")} failed: ${result.stderr || result.error}`);
  return result.stdout;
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
  try {
    const files = manifest.files.map((file) => join(dir, file.path));
    const latest = manifest.files.map((file) => file.lastConversationId);
    worker.send({ type: "job", arm: cell.arm, files, on, interval: options.interval, latest, clockTicks: options.clockTicks });
    await nextMessage(worker, "opened", 300_000);
    const append = ["node", join(HERE, "generate.mjs"), "append", "--dir", dir, "--seconds", String(options.seconds), "--rate", String(options.rate), "--seed", String(cell.round)];
    const output = hcRun(["exec", ...(on ? ["--on", on] : []), "--timeout", String(options.seconds + 60), "--", ...append], (options.seconds + 90) * 1000);
    const writes = output.split("\n").filter(Boolean).map((line) => JSON.parse(line));
    worker.send({ type: "expect", writes, graceMs: options.graceMs });
    const result = await nextMessage(worker, "result", options.graceMs + 300_000);
    return { ...cell, ...result };
  } finally {
    worker.kill();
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
  if (median(phases.map((phase) => phase.execs)) === 0) return "no read: what was shown already starts at the file's first line";
  const exec = median(phases.map((phase) => phase.execBusyMs));
  const parse = median(phases.map((phase) => phase.parseMs));
  const moved = `${median(phases.map((phase) => phase.execs))} × hc exec moving ${size(median(phases.map((phase) => phase.bytes)))}`;
  return exec >= parse ? `transfer: ${moved}, ${ms(exec)} ms busy; parse ${ms(parse)} ms` : `parse: ${ms(parse)} ms over ${size(median(phases.map((phase) => phase.bytes)))}; transfer ${ms(exec)} ms (${moved})`;
}

function followBound(updates, interval) {
  if (updates.length === 0) return "no update arrived";
  const work = median(updates.map((update) => update.execBusyMs + update.parseMs));
  if (work < interval) return `poll cadence: one look every ${interval} ms; a look takes ${ms(work)} ms`;
  const parse = median(updates.map((update) => update.parseMs));
  const exec = median(updates.map((update) => update.execBusyMs));
  const what = exec >= parse ? `transfer of ${size(median(updates.map((update) => update.bytes)))} (${ms(exec)} ms)` : `parse (${ms(parse)} ms)`;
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
    return `${cellName(runs)} ${spread(opens.map((open) => open.ms))} | ${found}/${wanted} | ${spread(opens.map((open) => open.turns), String)} | ${spread(opens.map((open) => open.bytes), size)} | ${spread(opens.map((open) => open.execs), String)} | ${readBound(opens)} |`;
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
    return `${cellName(runs)} ${spread(pages.map((page) => page.ms))} | ${spread(pages.map((page) => page.turns), String)} | ${spread(pages.map((page) => page.bytes), size)} | ${spread(pages.map((page) => page.execs), String)} | ${readBound(pages)} |`;
  });
  return [
    "| scenario | machine | arm | time to one earlier page, ms | turns returned | bytes read | execs | bounded by |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
  ];
}

function followTable(groups, interval) {
  const rows = [...groups.values()].map((runs) => {
    const latencies = runs.flatMap((run) => run.latencies);
    const perRunP95 = runs.filter((run) => run.latencies.length > 0).map((run) => quantile(run.latencies, 0.95));
    const delivered = `${latencies.length}/${runs.reduce((sum, run) => sum + run.expected, 0)}`;
    const updates = runs.flatMap((run) => run.updates);
    const bytes = runs.map((run) => mean(run.updates.map((update) => update.bytes)));
    const execs = runs.map((run) => mean(run.updates.map((update) => update.execs)));
    const pooled = latencies.length === 0 ? "none" : `${ms(quantile(latencies, 0.5))} / ${ms(quantile(latencies, 0.95))} / ${ms(quantile(latencies, 0.99))} (n=${latencies.length})`;
    return `${cellName(runs)} ${pooled} | ${spread(perRunP95)} | ${delivered} | ${spread(bytes, size)} | ${spread(execs, (value) => value.toFixed(1))} | ${followBound(updates, interval)} |`;
  });
  return [
    "| scenario | machine | arm | written to delivered p50 / p95 / p99, ms | p95 per run, ms | delivered | bytes per update | execs per update | bounded by |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
  ];
}

function processTable(groups) {
  const rows = [...groups.values()].map((runs) => {
    const largest = runs.map((run) => Math.max(run.open.bytes, run.page.bytes, ...run.updates.map((update) => update.bytes)));
    const parseShare = runs.map((run) => run.open.parseMs + run.page.parseMs + run.updates.reduce((sum, update) => sum + update.parseMs, 0));
    return `${cellName(runs)} ${spread(runs.map((run) => run.peakRssKiB * 1024), size)} | ${spread(runs.map((run) => run.cpuMs))} | ${spread(runs.map((run) => run.childCpuMs))} | RSS: largest read held at once ${size(median(largest))}; CPU: parse ${ms(median(parseShare))} ms of it |`;
  });
  return [
    "| scenario | machine | arm | peak RSS of the reading process | CPU of the reading process, ms | CPU of its hc exec clients, ms | bounded by |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...rows,
  ];
}

async function sha256(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function roundTrips(remote) {
  const result = {};
  for (const [machine, on] of [["local", undefined], ["ssh", remote]]) {
    const exec = createExec(counters());
    const samples = [];
    for (let index = 0; index < 20; index += 1) {
      const started = performance.now();
      await exec("true", [], { on });
      samples.push(performance.now() - started);
    }
    result[machine] = samples;
  }
  return result;
}

function machineText() {
  const governor = spawnSync("cat", ["/sys/devices/system/cpu/cpu0/cpufreq/scaling_governor"], { encoding: "utf8" });
  return {
    cpu: cpus()[0]?.model ?? "unknown",
    cores: cpus().length,
    governor: governor.status === 0 ? governor.stdout.trim() : "not readable in the container",
  };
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
      `- Harness code (the revision does not hold test/perf while it is uncommitted): ${(await Promise.all(["measure.mjs", "generate.mjs", "run.sh"].map(async (name) => `\`${name}\` sha256 ${await sha256(join(HERE, name))}`))).join(", ")}`,
      `- Repository revision: ${process.env.PERF_REVISION ?? "unknown"}; dirty: ${process.env.PERF_DIRTY ?? "unknown"}`,
      `- Toolchain: Node ${process.version}, ${hc}, image ${process.env.PERF_IMAGE ?? "unknown"}`,
      `- Command: \`${process.env.PERF_COMMAND ?? process.argv.join(" ")}\``,
      `- Machine: ${machine.cpu}, ${machine.cores} cores, governor ${machine.governor}; no isolation: the containers share the host with its other work (load average ${startLoad.map((value) => value.toFixed(1)).join(" ")} at start, ${loadavg().map((value) => value.toFixed(1)).join(" ")} at end)`,
      `- Rounds: ${options.rounds}, interleaved; medians with [min–max] and n in the tables above`,
      "",
    );
  }
  return lines;
}

async function scenarioText(options) {
  const lines = ["| scenario | files | lines | bytes | sha256 of the main transcript |", "| --- | --- | --- | --- | --- |"];
  for (const scenario of options.scenarios) {
    const dir = join(options.data, scenario);
    const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
    const total = (key) => manifest.files.reduce((sum, file) => sum + file[key], 0);
    lines.push(`| ${scenario} (${manifest.agent}, seed ${manifest.seed}) | ${manifest.files.length} | ${total("lines")} | ${size(total("bytes"))} | ${(await sha256(join(dir, manifest.files[0].path))).slice(0, 16)} |`);
  }
  return lines;
}

async function report(runs, options, arms, trips, startLoad) {
  const groups = groupRuns(runs);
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
    "- An update is one `follow()` that returned turns; its bytes and execs include the empty polls before it.",
    "- Page cache: the transcripts stay in the host's page cache between runs; no run reads them cold.",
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
    ...followTable(groups, options.interval),
    "",
    "## The reading process",
    "",
    ...processTable(groups),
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

async function main(argv) {
  const options = parseOptions(argv);
  for (const arm of options.arms) await readerFactory(arm);
  const startLoad = loadavg();
  const trips = await roundTrips(options.remote);
  const runs = [];
  for (const cell of schedule(options)) {
    const started = performance.now();
    const run = await runOnce(cell, options);
    runs.push({ ...run, latestWanted: JSON.parse(readFileSync(join(options.data, cell.scenario, "manifest.json"), "utf8")).files.length });
    process.stderr.write(`round ${cell.round} ${cell.scenario} ${cell.machine} ${cell.arm}: ${ms(performance.now() - started)} ms\n`);
  }
  writeFileSync(options.out.replace(/\.md$/, ".json"), JSON.stringify(runs));
  writeFileSync(options.out, `${await report(runs, options, options.arms, trips, startLoad)}\n`);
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
