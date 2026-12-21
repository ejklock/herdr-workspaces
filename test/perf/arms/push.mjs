/**
 * The push arm: the Rust helper on the agent's machine serves the lines a transcript gains, as records, to one client
 * that holds a token, and the reader waits on that connection instead of asking again with an exec.
 *
 * `open()` and `page()` are the Rust arm's (one exec of `follow`, see rust-follow.mjs). The first `follow()` starts the
 * server in a terminal that outlives every exec (`hc run --bg --rm --no-parent`, since `hc exec` ends everything it
 * started), from the offsets `open()` ended at, so a line written between the two is still delivered. The server writes
 * `<port> <token>\n` to `~/.cache/herdr-workspaces/reader-helper/serve/<pid>.ready` (mode 0600), and the reader learns
 * the pid from `hc get`, reads that file with one exec (the exec's output is the only way the token travels: it is in no
 * argument), and connects with node's `net`: to 127.0.0.1:<port> directly on this machine or, on an SSH machine, to a
 * Unix socket in a folder of this machine's own scratch (mode 0700, made for the connection and removed with it) that
 * `ssh -N -L <folder>/tunnel.sock:127.0.0.1:<port> <host>` forwards to the server, so this machine opens no loopback
 * port. The first line the client sends is the token. `close()` closes the socket, ends the tunnel and kills the
 * terminal.
 *
 * The records are the follow arms' (`L`, `F`, `S`), read by their parser, so every turn comes from the one filter the
 * reference defines. A file that shrank (`S`) is opened again the way the follow arms open it: its latest turns are
 * delivered and the server is started again from where every file's cursor stands.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { budgetFor, createFollowReader, parseFollowOutput, turnsOfLines } from "./sh-follow.mjs";
import { RUN_SCRIPT, createRunner, followRange, helperFolder, installHelper } from "./rust-follow.mjs";

export { followRange };

/** What the harness says about each reader this module exports. */
export const ARMS = {
  createReader: { kind: "push", lookStepMs: 20 },
};

/** The milliseconds between the looks of the server at its files, unless a reader says otherwise. */
const DEFAULT_TICK_MS = 20;

/** The script of `sh -c` that prints a server's ready file; `$1` is the server's pid. */
const READY_SCRIPT = 'cat "$HOME/.cache/herdr-workspaces/reader-helper/serve/$1.ready"';

/** The script of `sh -c` that prints a process's stat line and the clock ticks a second; `$1` is the pid. */
const CPU_SCRIPT = "cat /proc/$1/stat; getconf CLK_TCK";

const READY_LINE = /^(\d+) ([0-9a-f]{64})\n$/;

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs a command with both output streams drained. */
function collect(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    const out = [];
    const err = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    child.on("error", reject);
    child.on("close", (code) =>
      resolve({ code, stdout: Buffer.concat(out).toString("utf8"), stderr: Buffer.concat(err).toString("utf8") }),
    );
  });
}

/** Runs `hc` and returns its JSON answer; rejects, with the exit status as `code`, when it fails. */
async function hcJson(args) {
  const { code, stdout, stderr } = await collect("hc", args);
  if (code !== 0)
    throw Object.assign(
      new Error(`hc ${args.slice(0, 3).join(" ")} exited ${code}: ${stderr.slice(0, 300)}${stdout.slice(0, 300)}`),
      { code },
    );
  return JSON.parse(stdout);
}

/**
 * The terminals the server lives in, through the `hc` command line. Another host of terminals (a test's stand-in) has
 * the same three functions.
 */
export const hcTerminals = {
  /**
   * Starts a program in a terminal that stays after this call and removes itself when the program ends.
   *
   * @param {{name: string, argv: string[], on?: string}} options - A name unique among live terminals, the program and
   *   its arguments, and the machine (this one when absent).
   * @returns {Promise<{address: string, name: string, pid: number}>} The terminal's address and its program's pid.
   */
  async start({ name, argv, on }) {
    const started = await hcJson([
      "run",
      "--bg",
      "--rm",
      "--no-parent",
      "--name",
      name,
      ...(on ? ["--on", on] : []),
      "--",
      ...argv,
    ]);
    const { pid } = await hcJson(["get", started.address, "--json"]);
    return { address: started.address, name, pid };
  },

  /** Ends the terminal's program; a terminal that is already gone is not an error. */
  async stop({ address }) {
    await collect("hc", ["kill", address]);
  },

  /** Whether `hc ls` lists the terminal. */
  async isListed({ address }) {
    const { terminals } = await hcJson(["ls", "--json"]);
    return terminals.some((terminal) => terminal.address === address);
  },
};

let serial = 0;

/** A terminal name that is unique among live terminals: 1 to 32 of a-z 0-9 - _. */
function terminalName() {
  serial += 1;
  return `push-${process.pid}-${serial}-${Math.random().toString(16).slice(2, 6)}`;
}

/**
 * Ends a terminal and waits until the terminal host no longer lists it, killing again once if it still does.
 *
 * @returns {Promise<boolean>} Whether the terminal is gone.
 */
async function stopTerminal(terminals, terminal) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await terminals.stop(terminal);
    for (let wait = 0; wait < 40; wait += 1) {
      if (!(await terminals.isListed(terminal))) return true;
      await pause(50);
    }
  }
  return false;
}

/** The ready file's port and token, read with exec until the server has written them. */
async function readReady({ exec, on, terminals, terminal, timeoutMs }) {
  const deadline = performance.now() + timeoutMs;
  for (let attempt = 0; ; attempt += 1) {
    try {
      const { stdout } = await exec("sh", ["-c", READY_SCRIPT, "reader-helper", String(terminal.pid)], {
        on,
        timeout: 30,
      });
      const found = READY_LINE.exec(stdout.toString("utf8"));
      if (found) return { port: Number(found[1]), token: found[2] };
    } catch {
      // The file does not exist yet.
    }
    if (performance.now() > deadline) throw new Error("the server did not write its ready file in time");
    if (attempt >= 3 && !(await terminals.isListed(terminal))) throw new Error("the server ended before it was ready");
    await pause(20);
  }
}

/**
 * Starts the server in a terminal and reads its port and token.
 *
 * @param {object} options - `exec`, `put` and `on` (the transport, its file write and the machine), `root`, `budget`
 *   and `wanted` (`{path, offset}` for each file, every offset a line start), `terminals` (a host of terminals; `hc`
 *   when absent), `tick` (the milliseconds between the server's looks), `timeoutMs` (how long to wait for the ready
 *   file) and `installed` (true when the machine already holds the binary).
 * @returns {Promise<{port: number, token: string, terminal: object, startedAt: number, serveToReadyMs: number,
 *   stop: () => Promise<boolean>}>} The port and token the server is reached with, its terminal, when the terminal was
 *   asked for (`performance.now()` milliseconds), the milliseconds from then to reading its ready file, and a function
 *   that ends it and says whether it is gone.
 * @throws {Error} When the server does not write its ready file or ends first.
 */
export async function startServer({
  exec,
  put,
  on,
  root,
  budget,
  wanted,
  terminals = hcTerminals,
  tick = DEFAULT_TICK_MS,
  timeoutMs = 15_000,
  installed = false,
}) {
  if (!installed) await installHelper({ exec, put, on });
  const argv = [
    "sh",
    "-c",
    RUN_SCRIPT,
    "reader-helper",
    helperFolder(),
    "serve",
    "--tick",
    String(tick),
    root,
    String(budget),
    ...wanted.flatMap(({ path, offset }) => [path, String(offset)]),
  ];
  const began = performance.now();
  const terminal = await terminals.start({ name: terminalName(), argv, on });
  try {
    const { port, token } = await readReady({ exec, on, terminals, terminal, timeoutMs });
    return {
      port,
      token,
      terminal,
      startedAt: began,
      serveToReadyMs: performance.now() - began,
      stop: () => stopTerminal(terminals, terminal),
    };
  } catch (error) {
    await stopTerminal(terminals, terminal);
    throw error;
  }
}

/** The `ssh` destination of an `hc` machine, from `hc machine ls`. */
async function sshTarget(on) {
  const { machines } = await hcJson(["machine", "ls", "--json"]);
  const machine = machines.find((candidate) => candidate.name === on);
  if (!machine?.target) throw new Error(`hc knows no machine named ${on}`);
  return machine.target;
}

/** The arguments of the `ssh` that forwards a Unix socket here to the server's loopback port there. */
function tunnelArguments(socketPath, port, host) {
  return ["-N", "-o", "ExitOnForwardFailure=yes", "-o", "BatchMode=yes", "-L", `${socketPath}:127.0.0.1:${port}`, host];
}

/** Starts the `ssh` of a tunnel and tracks its end: the tunnel's `exited` turns true when the process ends. */
function spawnTunnel(args, tunnel) {
  const child = spawn("ssh", args, { stdio: ["ignore", "ignore", "pipe"] });
  tunnel.pid = child.pid;
  child.stderr.on("data", (chunk) => {
    tunnel.stderr = (tunnel.stderr + chunk.toString("utf8")).slice(-300);
  });
  const ended = new Promise((resolve) => {
    const finish = () => {
      tunnel.exited = true;
      resolve();
    };
    child.once("exit", finish);
    child.once("error", finish);
  });
  return { child, ended };
}

/**
 * Forwards a Unix socket on this machine to the server's loopback port on an SSH machine, with an `ssh -N -L` of its
 * own beside the one `hc` keeps. The socket lives in a folder made for the tunnel (mode 0700) under this machine's
 * scratch folder, so no other user can reach it and no loopback port is opened here; closing removes the folder.
 *
 * @param {{on: string, port: number, sshHost?: string}} options - The `hc` machine, the server's port there, and the
 *   `ssh` destination (read from `hc machine ls` when absent).
 * @returns {Promise<{path: string, pid: number, exited: boolean, stderr: string, close: () => Promise<void>}>} The
 *   socket's path; `exited` turns true if the ssh process ends by itself.
 */
export async function openTunnel({ on, port, sshHost }) {
  const host = sshHost ?? (await sshTarget(on));
  const folder = mkdtempSync(join(tmpdir(), "push-tunnel-"));
  const path = join(folder, "tunnel.sock");
  const tunnel = { path, pid: undefined, exited: false, stderr: "" };
  const { child, ended } = spawnTunnel(tunnelArguments(path, port, host), tunnel);
  tunnel.close = async () => {
    if (!tunnel.exited) child.kill("SIGTERM");
    await ended;
    rmSync(folder, { recursive: true, force: true });
  };
  return tunnel;
}

/** One connection attempt, to a Unix socket path or to a loopback port. */
function tryConnect({ path, port }) {
  return new Promise((resolve, reject) => {
    const socket = path === undefined ? net.connect(port, "127.0.0.1") : net.connect(path);
    socket.once("connect", () => resolve(socket));
    socket.once("error", reject);
  });
}

/**
 * Connects to the server (retrying while a tunnel's local end is not listening yet) and sends the token.
 *
 * @param {{port?: number, path?: string, token: string, tunnel?: {exited: boolean, stderr: string}, timeoutMs?:
 *   number}} options - The loopback port, or the Unix socket path of a tunnel, to connect to on this machine, the
 *   token, the tunnel the socket belongs to, and how long to keep trying.
 * @returns {Promise<{socket: net.Socket, connectedAt: number, tokenSentAt: number}>} The connected socket and when it
 *   connected and when the token was sent (`performance.now()` milliseconds).
 * @throws {Error} When no connection could be made in time or the tunnel ended.
 */
export async function connectChannel({ port, path, token, tunnel, timeoutMs = 15_000 }) {
  const deadline = performance.now() + timeoutMs;
  for (;;) {
    try {
      const socket = await tryConnect({ port, path });
      const connectedAt = performance.now();
      socket.setNoDelay(true);
      socket.write(`${token}\n`);
      return { socket, connectedAt, tokenSentAt: performance.now() };
    } catch (error) {
      if (tunnel?.exited) throw new Error(`the ssh tunnel ended: ${tunnel.stderr.trim()}`);
      if (performance.now() > deadline)
        throw new Error(`could not connect to ${path ?? `127.0.0.1:${port}`}: ${error.message}`);
      await pause(10);
    }
  }
}

/** What arrives on a socket, as a queue that a reader waits on; `undefined` once the socket has closed. */
function inboxOf(socket, stats, onFirstByte) {
  const queue = [];
  let waiting;
  let ended = false;
  const wake = () => {
    waiting?.();
    waiting = undefined;
  };
  socket.on("data", (chunk) => {
    if (queue.length === 0) onFirstByte();
    if (stats) stats.bytes += chunk.length;
    queue.push(chunk);
    wake();
  });
  socket.on("close", () => {
    ended = true;
    wake();
  });
  socket.on("error", () => {});
  return {
    async next() {
      while (queue.length === 0 && !ended) await new Promise((resolve) => (waiting = resolve));
      return queue.shift();
    },
  };
}

/** The CPU a process used, in milliseconds, from its stat line (user plus system time, in clock ticks). */
function cpuMsOfStat(stat, ticksPerSecond) {
  const fields = stat.slice(stat.lastIndexOf(") ") + 2).split(" ");
  return ((Number(fields[11]) + Number(fields[12])) * 1000) / ticksPerSecond;
}

let clockTicks;

/** The clock ticks a second of this machine, from `getconf`, read once. */
function clockTicksHere() {
  clockTicks ??= collect("getconf", ["CLK_TCK"]).then(({ stdout }) => Number(stdout.trim()));
  return clockTicks;
}

/**
 * Wraps a runner so that it notes where each file's cursor stands after every `follow` it answers: the end of the last
 * whole line, which is where the server must start. Windows that look backwards (`before:`) move no cursor.
 */
function noteCursors(run, cursors) {
  const note = (args, stdout) => {
    const parsed = parseFollowOutput(stdout);
    for (const entry of parsed.files) {
      const path = args[4 + 2 * entry.index];
      const where = args[5 + 2 * entry.index];
      if (where.startsWith("before:")) continue;
      const width = where.startsWith("tail:") ? Number(where.slice(5)) : 0;
      cursors.set(path, entry.first === undefined && entry.size > width ? entry.size : entry.next);
    }
  };
  const wrapped = async (args, options) => {
    const answer = await run(args, options);
    if (args[0] === "follow") note(args, answer.stdout);
    return answer;
  };
  wrapped.check = run.check;
  return wrapped;
}

/** What one push reader holds: its settings, the cursor of every file, the channel and what it holds. */
function createSession(options) {
  const { exec, put, on, root, stats, tick = DEFAULT_TICK_MS, terminals = hcTerminals, sshHost } = options;
  const cursors = new Map();
  const makeRunner = async (made) => noteCursors(await createRunner(made), cursors);
  return {
    exec,
    put,
    on,
    root,
    stats,
    tick,
    terminals,
    sshHost,
    options,
    cursors,
    makeRunner,
    files: [...options.files],
    base: createFollowReader(options, makeRunner),
    closed: false,
    opened: false,
    channel: undefined,
    closing: undefined,
    held: {},
    leaked: false,
    timings: { tunnel: on ? "not up" : "none", stopped: undefined },
  };
}

function refuseWhenClosed(session) {
  if (session.closed) throw new Error("the reader closed while its channel was starting");
}

/** Starts the server from where every file's cursor stands. */
async function startServerFor(session) {
  const { exec, put, on, root, terminals, tick, files, cursors, timings } = session;
  const wanted = files.map((path) => {
    if (!cursors.has(path)) throw new Error("open() comes before follow()");
    return { path, offset: cursors.get(path) };
  });
  const server = await startServer({
    exec,
    put,
    on,
    root,
    budget: budgetFor(files.length),
    wanted,
    terminals,
    tick,
    installed: session.opened,
  });
  session.held.server = server;
  timings.serveToReadyMs ??= server.serveToReadyMs;
  return server;
}

/** Opens the tunnel (on an SSH machine), connects to the server and sends the token. */
async function reachServer(session, server) {
  const { on, held, timings } = session;
  const connecting = performance.now();
  held.tunnel = on ? await openTunnel({ on, port: server.port, sshHost: session.sshHost }) : undefined;
  refuseWhenClosed(session);
  const target = held.tunnel ? { path: held.tunnel.path } : { port: server.port };
  const { socket, connectedAt, tokenSentAt } = await connectChannel({
    ...target,
    token: server.token,
    tunnel: held.tunnel,
  });
  held.socket = socket;
  timings.connectMs ??= connectedAt - connecting;
  if (held.tunnel) timings.tunnel = "up";
  return { socket, tokenSentAt };
}

/** A connected channel: the queue of what the server sends, and the bytes of a record not yet whole. */
async function startChannel(session) {
  const server = await startServerFor(session);
  refuseWhenClosed(session);
  const { socket, tokenSentAt } = await reachServer(session, server);
  const { timings } = session;
  const inbox = inboxOf(socket, session.stats, () => {
    const now = performance.now();
    timings.tokenToFirstRecordMs ??= now - tokenSentAt;
    timings.startToFirstByteMs ??= now - server.startedAt;
  });
  return { inbox, carry: Buffer.alloc(0) };
}

/** Adds the CPU the server and the tunnel used so far to the reader's figures; they stay unknown when it cannot be read. */
async function addCpu(session, held) {
  const { exec, on, timings } = session;
  try {
    if (held.server) {
      const { stdout } = await exec("sh", ["-c", CPU_SCRIPT, "reader-helper", String(held.server.terminal.pid)], {
        on,
        timeout: 30,
      });
      const [stat, ticks] = stdout.toString("utf8").trim().split("\n");
      timings.serveCpuMs = (timings.serveCpuMs ?? 0) + cpuMsOfStat(stat, Number(ticks));
    }
    if (held.tunnel && !held.tunnel.exited) {
      const stat = readFileSync(`/proc/${held.tunnel.pid}/stat`, "latin1");
      timings.tunnelCpuMs = (timings.tunnelCpuMs ?? 0) + cpuMsOfStat(stat, await clockTicksHere());
    }
  } catch {
    // The figures stay unknown when the processes are already gone.
  }
}

/** Ends the socket, the tunnel and the server the session holds; says whether the server's terminal is gone. */
async function stopChannel(session) {
  const { held } = session;
  session.held = {};
  await addCpu(session, held);
  held.socket?.destroy();
  await held.tunnel?.close();
  return held.server ? held.server.stop() : true;
}

/** The turns of a file opened again after it shrank, as the follow arms open it: its latest window, drained. */
async function reopenFile(session, file) {
  const reader = createFollowReader({ ...session.options, files: [file] }, session.makeRunner);
  try {
    return await reader.open();
  } finally {
    reader.close();
  }
}

/** Starts the channel again from the cursors, which now say where each file's reading stands. */
async function restartChannel(session) {
  if (!(await stopChannel(session))) session.leaked = true;
  refuseWhenClosed(session);
  session.channel = startChannel(session);
  await session.channel;
}

/** Opens the shrunk files again and restarts the channel from the new cursors; returns the turns they gave. */
async function reopenShrunk(session, shrunk) {
  const turns = [];
  for (const { index } of shrunk) turns.push(...(await reopenFile(session, session.files[index])));
  await restartChannel(session);
  return turns;
}

/** Moves a file's cursor to the end of what its records delivered or looked past; a cursor never moves back here. */
function advanceCursor(session, file, entry) {
  const delivered = entry.lines.at(-1)?.end ?? 0;
  session.cursors.set(file, Math.max(session.cursors.get(file) ?? 0, entry.next, delivered));
}

/** The turns of whole records, moving the cursors; a file that shrank is opened again first. */
async function readRecords(session, bytes) {
  const parsed = parseFollowOutput(bytes);
  const turns = [];
  for (const entry of parsed.files) {
    const file = session.files[entry.index];
    advanceCursor(session, file, entry);
    turns.push(...turnsOfLines(file, entry.lines, session.stats));
  }
  if (parsed.shrunk.length > 0) turns.push(...(await reopenShrunk(session, parsed.shrunk)));
  return turns;
}

/** The turns of the next chunk the channel delivers; none when the chunk ends in the middle of a record. */
async function turnsOfNextChunk(session, channel) {
  const chunk = await channel.inbox.next();
  if (chunk === undefined) {
    if (session.closed) return [];
    throw new Error("the push channel closed: the server or the tunnel ended");
  }
  const bytes = Buffer.concat([channel.carry, chunk]);
  const cut = bytes.lastIndexOf(0x0a);
  channel.carry = cut === -1 ? bytes : Buffer.from(bytes.subarray(cut + 1));
  return cut === -1 ? [] : readRecords(session, bytes.subarray(0, cut + 1));
}

/** The session's channel once it is up; `undefined` when the reader closed while it was starting. */
async function channelOf(session) {
  try {
    return await session.channel;
  } catch (error) {
    if (session.closed) return undefined;
    throw error;
  }
}

/** Waits until a turn arrives on the channel (starting it on the first call); empty once the reader closed. */
async function followSession(session) {
  if (session.closed) return [];
  if (!session.cursors.size) throw new Error("open() comes before follow()");
  session.channel ??= startChannel(session);
  while (!session.closed) {
    const channel = await channelOf(session);
    if (!channel) return [];
    const turns = await turnsOfNextChunk(session, channel);
    if (turns.length > 0) return turns;
  }
  return [];
}

/** Ends the channel once, after a start in progress has settled, and the follow arm's reader under it. */
async function teardown(session) {
  await session.channel?.catch(() => {});
  const gone = await stopChannel(session);
  session.timings.stopped = gone && !session.leaked;
  session.base.close();
}

/** Closes the reader: wakes a pending `follow()` and tears the channel down. */
function closeSession(session) {
  session.closed = true;
  session.held.socket?.destroy();
  session.closing ??= teardown(session);
  return session.closing;
}

/**
 * The push arm's reader.
 *
 * @param {object} options - The harness's `{exec, put, files, on, stats, root}`, plus `tick` (the server's look step in
 *   milliseconds, 20 by default), `terminals` (a host of terminals; `hc` when absent) and `sshHost` (the destination
 *   of the tunnel on an SSH machine; read from `hc machine ls` when absent), and what createFollowReader takes.
 * @returns {{open: () => Promise<object[]>, follow: () => Promise<object[]>, page: (file: string) => Promise<object[]>,
 *   close: () => Promise<void>, timings: () => object}} The reader. `follow()` starts the server on its first call and
 *   rejects when the connection ends by itself; `close()` returns after the server, the tunnel and the socket are
 *   gone; `timings()` reports the first connection's figures.
 */
export function createReader(options) {
  const session = createSession(options);
  return {
    async open() {
      const turns = await session.base.open();
      session.opened = true;
      return turns;
    },
    follow: () => followSession(session),
    page: (file) => session.base.page(file),
    close: () => closeSession(session),
    timings: () => ({ ...session.timings }),
  };
}
