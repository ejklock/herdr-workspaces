/**
 * The Rust arm: the same reader as the sh arm, with the work on the agent's machine done by a small static binary
 * (the crate in `/tmp/claude-<uid>/reader-helper`, built by `sh test/perf/run.sh build`). The binary is sent to the
 * machine once, with the transport's file write, to a path that names its version and its sha256. Every call is one
 * exec that resolves the path from `$HOME`; a runner's first call also hashes the machine's copy in that exec, and the
 * copy is sent again, and the call repeated, when it is missing or differs. The binary's commands are
 * `follow` (the sh script's contract), `serve` (the push arm, see push.mjs), `usage`, `bind` and `image`. A runner made
 * with a `tick` asks every `follow` to look at its files every `tick` milliseconds while it waits (`--tick`); without
 * one the binary's own 200 ms applies.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createFollowReader, followRange as followRangeWith, usageScan as usageScanWith } from "./sh-follow.mjs";

/** The helper's version, the one in its Cargo.toml. */
export const HELPER_VERSION = "0.1.0";

/**
 * Where the built artifacts are: the helper binary.
 *
 * @returns {string} The folder, `PERF_ARTIFACTS` or `/tmp/claude-<uid>/perf/artifacts`.
 */
export function artifactsFolder() {
  return process.env.PERF_ARTIFACTS ?? `/tmp/claude-${process.getuid()}/perf/artifacts`;
}

/**
 * The binary this arm sends.
 *
 * @returns {{version: string, path: string, bytes: Buffer, sha256: string, size: number}} Its version, where it is
 *   built, its bytes, their sha256 and their size.
 */
export function helperInfo() {
  const path = join(artifactsFolder(), "reader-helper");
  const bytes = readFileSync(path);
  return {
    version: HELPER_VERSION,
    path,
    bytes,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    size: bytes.length,
  };
}

/** Where the binary lives on a machine, below its `$HOME`, in a folder that names its version and hash. */
const CACHE = ".cache/herdr-workspaces/reader-helper";

/** The status the check script answers when the machine's copy is missing or is not the binary this arm holds. */
const NOT_INSTALLED = 97;

/**
 * Hashes the machine's copy and, when it is the binary, runs it with the remaining arguments, or only answers that it
 * is there when the mode is `check`. `$1` is the version folder, `$2` the sha256 the copy must have, `$3` the mode;
 * the arguments reach the binary as positional parameters and are never spliced into the script.
 */
const CHECK_AND_RUN = `dir="$HOME/${CACHE}/$1"; want=$2; mode=$3; shift 3
file="$dir/reader-helper"
if [ -x "$file" ] && [ "$(sha256sum "$file" | cut -d' ' -f1)" = "$want" ]; then
  if [ "$mode" = check ]; then exit 0; fi
  exec "$file" "$@"
fi
exit ${NOT_INSTALLED}`;

/**
 * The script of `sh -c` that runs the binary with the arguments after the version folder, with no hash check: the one
 * that follows the first call. The arguments reach the binary as positional parameters and are never spliced in.
 */
export const RUN_SCRIPT = `dir="$HOME/${CACHE}/$1"; shift
exec "$dir/reader-helper" "$@"`;

/**
 * The folder, below the cache, that holds the binary this arm sends.
 *
 * @param {{version: string, sha256: string}} [info] - The binary this arm sends; read from the built file when absent.
 * @returns {string} The version and the first 16 hexadecimal digits of the binary's sha256.
 */
export function helperFolder({ version, sha256 } = helperInfo()) {
  return `${version}-${sha256.slice(0, 16)}`;
}

/**
 * Sends the binary where this machine keeps it and makes it executable.
 *
 * @param {{exec: Function, put: Function, on?: string, folder: string}} options - The transport, its file write, the
 *   machine and the version folder.
 * @returns {Promise<void>}
 */
async function sendHelper({ exec, put, on, folder }) {
  const { bytes } = helperInfo();
  const { stdout: home } = await exec("sh", ["-c", 'printf %s "$HOME"'], { on, timeout: 30 });
  const target = `${home.toString("utf8")}/${CACHE}/${folder}/reader-helper`;
  await put(target, bytes, { on });
  await exec("chmod", ["755", target], { on, timeout: 30 });
}

/**
 * The runner of the Rust arm. Each call is one exec of `sh -c` that resolves the binary under `$HOME` and runs it with
 * the arguments. The runner's first call also hashes the machine's copy inside that exec; when the copy is missing or
 * differs it is sent and the same call runs again, and a copy that has gone missing since is handled the same way.
 *
 * @param {{exec: Function, put: Function, on?: string, tick?: number}} options - The transport, its file write, the
 *   machine, and the milliseconds between the looks of every `follow` that waits (the binary's own when absent).
 * @returns {Promise<(args: string[], options?: {timeout?: number}) => Promise<{stdout: Buffer}>>} A function that runs
 *   the binary with `args` (the command word first) and rejects, with the exit status as `code`, when it fails; its
 *   `check()` only makes sure the machine holds the binary.
 * @throws {Error} When the machine's copy still differs after it was sent.
 */
export async function createRunner({ exec, put, on, tick }) {
  const info = helperInfo();
  const machine = { exec, put, on, folder: helperFolder(info), sha256: info.sha256 };
  let checked = false;
  const run = async (asked, { timeout = 60 } = {}) => {
    const args = withTick(tick, asked);
    if (!checked) {
      const answer = await checkAndRun(machine, args, timeout);
      checked = true;
      return answer;
    }
    return runInstalled(machine, args, timeout, () => {
      checked = false;
    });
  };
  run.check = async () => {
    await checkAndRun(machine, [], 30, "check");
    checked = true;
  };
  return run;
}

/** The arguments of a call, with `--tick` after `follow` when a look step was asked for. */
function withTick(tick, args) {
  return tick !== undefined && args[0] === "follow" ? ["follow", "--tick", String(tick), ...args.slice(1)] : args;
}

/** Hashes the machine's copy and runs it; sends the binary first when the copy is missing or differs. */
async function checkAndRun(machine, args, timeout, mode = "run") {
  const { exec, put, on, folder, sha256 } = machine;
  const ask = () => exec("sh", ["-c", CHECK_AND_RUN, "reader-helper", folder, sha256, mode, ...args], { on, timeout });
  try {
    return await ask();
  } catch (error) {
    if (error.code !== NOT_INSTALLED) throw error;
  }
  await sendHelper({ exec, put, on, folder });
  try {
    return await ask();
  } catch (error) {
    if (error.code === NOT_INSTALLED) throw new Error(`the helper on the machine does not match sha256 ${sha256}`);
    throw error;
  }
}

/** Runs the binary without a hash check; a binary that has gone missing since the last check is sent again. */
async function runInstalled(machine, args, timeout, forgetCheck) {
  const { exec, on, folder } = machine;
  try {
    return await exec("sh", ["-c", RUN_SCRIPT, "reader-helper", folder, ...args], { on, timeout });
  } catch (error) {
    if (error.code !== 126 && error.code !== 127) throw error;
    forgetCheck();
    return checkAndRun(machine, args, timeout);
  }
}

/**
 * Makes sure the machine holds the binary: one exec when it does, and a send and a second exec when it does not.
 *
 * @param {{exec: Function, put: Function, on?: string}} options - The transport, its file write and the machine.
 * @returns {Promise<void>}
 * @throws {Error} When the machine's copy still differs after it was sent.
 */
export async function installHelper(options) {
  const run = await createRunner(options);
  await run.check();
}

/** One follow exec of the binary, parsed; see sh-follow.mjs. `options.tick` sets the look step of the wait. */
export function followRange(options) {
  return followRangeWith({ ...options, makeRunner: (made) => createRunner({ ...made, tick: options.tick }) });
}

/** The usage totals of a transcript from an offset on, scanned by the binary; see sh-follow.mjs. */
export function usageScan(options) {
  return usageScanWith({ ...options, makeRunner: createRunner });
}

/**
 * The session id of a process, when its session file and its start time agree.
 *
 * @param {{exec: Function, put: Function, on?: string, pid: number, root: string}} options - The transport, the
 *   process and the agent's config folder (the one holding `sessions/`).
 * @returns {Promise<string|undefined>} The session id, or none when the binary "can't tell".
 */
export async function bindSession({ exec, put, on, pid, root }) {
  const run = await createRunner({ exec, put, on });
  const { stdout } = await run(["bind", String(pid), root]);
  const answer = stdout.toString("utf8").trim();
  return answer === "can't tell" ? undefined : answer;
}

/**
 * The base64 text of one image, fetched from its byte range in chunks.
 *
 * @param {{exec: Function, put: Function, on?: string, root: string, path: string, start: number, end: number}}
 *   options - The transport and the range a reference gave.
 * @returns {Promise<Buffer>} The bytes of the range.
 */
export async function readImage({ exec, put, on, root, path, start, end }) {
  const run = await createRunner({ exec, put, on });
  const chunks = [];
  for (let at = start; at < end;) {
    const { stdout } = await run(["image", root, path, String(at), String(end)], { timeout: 120 });
    if (stdout.length === 0) throw new Error("the helper returned no bytes for a non-empty range");
    chunks.push(stdout);
    at += stdout.length;
  }
  return Buffer.concat(chunks);
}

/**
 * The Rust arm's reader.
 *
 * @param {object} options - See createFollowReader in sh-follow.mjs.
 * @returns {ReturnType<typeof createFollowReader>} The reader.
 */
export function createReader(options) {
  return createFollowReader(options, createRunner);
}

/**
 * The Rust arm's reader with the helper looking every 20 ms instead of every 200 ms while it waits.
 *
 * @param {object} options - See createFollowReader in sh-follow.mjs.
 * @returns {ReturnType<typeof createFollowReader>} The reader.
 */
export function createReaderTick20(options) {
  return createFollowReader(options, (made) => createRunner({ ...made, tick: 20 }));
}

/**
 * What the harness says about each reader this module exports: how it waits and the look step of the helper on the
 * agent's machine, which bounds a delivered line's delay.
 */
export const ARMS = {
  createReader: { kind: "long poll", lookStepMs: 200 },
  createReaderTick20: { kind: "long poll", lookStepMs: 20 },
};
