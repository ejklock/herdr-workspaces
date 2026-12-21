// Inside the container: binds a Herdr terminal running Claude Code to its session the way the agents plugin does, and
// compares the answer with the transcript Claude Code wrote.
//
// It reads the terminal from `hc get --json`, then asks the reader helper through the plugin's own code: the helper
// runner (`createHelperRunners`, src/helper/runner.ts) and `TerminalBinder` (src/bind/bind.ts), run by Node's type
// stripping. The runner runs the helper from a scratch app home that this script fills from the helper built on the
// host (`sh src/plugins/agents/helper/bin/build`).
//
// usage: node --experimental-strip-types bind-check.mjs <terminal> <transcript> [--after-turn N] [--not SESSION]
//   <terminal>       the terminal's address, as `hc ls` lists it (t7)
//   (a terminal is read with `hc get`, because only it holds the `foreground`)
//   <transcript>     the file the harness found Claude Code writing, which the answer must name
//   --after-turn N   wait until the terminal's turn is above N before asking, as the plugin asks at each turn
//   --not SESSION    the answer must be a different session than this one (after /clear)
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile, chmod } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const repo = process.env.REPO_ROOT ?? new URL("../..", import.meta.url).pathname;
const { createHelperRunners } = await import(`${repo}/src/plugins/agents/src/helper/runner.ts`);
const { HELPER_VERSION } = await import(`${repo}/src/plugins/agents/src/helper/version.ts`);
const { TerminalBinder } = await import(`${repo}/src/plugins/agents/src/bind/bind.ts`);

/** Prints one line of what the check found. */
const say = (text) => process.stdout.write(`${text}\n`);

const fail = (message) => {
  process.stderr.write(`bind-check: ${message}\n`);
  process.exit(1);
};

const [terminalId, expectedTranscript, ...options] = process.argv.slice(2);
if (terminalId === undefined || expectedTranscript === undefined)
  fail("usage: bind-check.mjs <terminal> <transcript> [--after-turn N] [--not SESSION]");
const option = (name) => {
  const at = options.indexOf(name);
  return at === -1 ? undefined : options[at + 1];
};
const afterTurn = Number(option("--after-turn") ?? "-1");
const notSession = option("--not");

/** Runs a program as Herdr's `exec` does for this computer: the exit status and both outputs, never a rejection for a non-zero exit. */
async function exec(command, args = [], opts = {}) {
  if (opts.on !== undefined && opts.on !== null)
    throw new Error(`this check reaches no machine but this one: ${opts.on}`);
  try {
    const { stdout, stderr } = await run(command, args, {
      timeout: opts.timeout,
      encoding: "utf8",
      maxBuffer: 16 << 20,
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    if (typeof error.code !== "number") throw error;
    return { code: error.code, stdout: error.stdout ?? "", stderr: error.stderr ?? "" };
  }
}

/**
 * A scratch app home holding the helper the host built, laid out as the installer lays it out: one folder per target
 * under `helpers/reader-helper/<version>/` and a manifest of their hashes. The runner names the Linux binary by its
 * musl target, so a host build of another libc is placed under that name.
 */
async function installHelper() {
  const built = join(repo, "build/agents/helper");
  const arch = (await exec("uname", ["-m"])).stdout.trim();
  const choices = (await readdir(built).catch(() => [])).filter((name) => name.startsWith(`${arch}-unknown-linux-`));
  const chosen = choices.find((name) => name.endsWith("-musl")) ?? choices[0];
  if (chosen === undefined)
    fail(`no helper built for ${arch} under ${built}: run sh src/plugins/agents/helper/bin/build on the host first`);
  const target = `${arch}-unknown-linux-musl`;
  const home = await mkdtemp(join(tmpdir(), "bind-check-"));
  const folder = join(home, "helpers/reader-helper", HELPER_VERSION);
  await mkdir(join(folder, target), { recursive: true });
  const binary = join(folder, target, "reader-helper");
  await copyFile(join(built, chosen, "reader-helper"), binary);
  await chmod(binary, 0o755);
  const sha256 = createHash("sha256")
    .update(await readFile(binary))
    .digest("hex");
  await writeFile(
    join(folder, "manifest.json"),
    JSON.stringify({ version: HELPER_VERSION, binaries: { [target]: { sha256 } } }),
  );
  say(`helper: built for ${chosen}, installed as ${target}`);
  return home;
}

/** The terminal in full as `hc get --json` describes it (`hc ls --json` lists only a short form with no `foreground`). */
async function listedTerminal() {
  const answer = await exec("hc", ["get", terminalId, "--json"], { timeout: 10_000 });
  if (answer.code !== 0) fail(`hc get ${terminalId} failed: ${answer.stderr.trim()}`);
  return JSON.parse(answer.stdout);
}

async function waitForTurnAbove(turn) {
  for (let second = 0; second < 90; second += 1) {
    const terminal = await listedTerminal();
    if (terminal !== undefined && terminal.turn > turn) return terminal;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return fail(`terminal ${terminalId} never got past turn ${turn}`);
}

const terminal = await waitForTurnAbove(afterTurn);
const { foreground, turn } = terminal;
if (foreground === null) fail(`terminal ${terminalId} has no foreground process`);
say(
  `terminal ${terminalId}: foreground pid ${foreground.pid}, name ${foreground.name}, argv ${JSON.stringify(foreground.argv)}, turn ${turn}`,
);

const home = await installHelper();
const host = {
  exec,
  hc: (args) => exec("hc", args, { timeout: 10_000 }),
  appHome: () => home,
  readTextFile: (path) => readFile(path, "utf8").catch(() => null),
};
try {
  const binder = new TerminalBinder(createHelperRunners(host));
  const binding = await binder.bindTerminal({ terminal: terminalId, machine: null, local: true, foreground, turn });
  if (binding.kind !== "bound") fail(`the plugin could not tell: ${binding.reason}`);
  say(`bound: session ${binding.sessionId}`);
  say(`bound: transcript ${binding.transcript}`);
  const lines = (await readFile(expectedTranscript, "utf8")).split("\n").filter((line) => line !== "");
  const own = lines.map((line) => JSON.parse(line).sessionId).find((id) => id !== undefined);
  if (binding.transcript !== expectedTranscript)
    fail(`the transcript is ${binding.transcript}, not ${expectedTranscript}`);
  if (own !== binding.sessionId) fail(`the transcript's own sessionId is ${own}, not ${binding.sessionId}`);
  if (!expectedTranscript.endsWith(`/${binding.sessionId}.jsonl`))
    fail(`the transcript file is not named after session ${binding.sessionId}`);
  if (notSession !== undefined && binding.sessionId === notSession) fail(`the session is still ${notSession}`);
  say(
    `bind check passed: the answer equals the transcript's own sessionId and file${notSession === undefined ? "" : `, and differs from ${notSession}`}`,
  );
} finally {
  await rm(home, { recursive: true, force: true });
}
