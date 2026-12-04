import type { Exec, ReadFile, Sleep } from "./exec.ts";

/** The operating system the browser is looked up on; anything that is not macOS is Linux. */
export type Platform = "linux" | "darwin";

/** An installed browser to start, or what to tell the user to install when there is none. */
export type Found = { kind: "found"; path: string } | { kind: "none"; advice: string };

/** A started browser: the id of its process group (of its own process alone when no group could be made) and its scratch profile. */
export type Job = { pid: number; profile: string; grouped: boolean };

/** What the process functions need from the host: a command runner, a file reader and a timer. */
export type Ports = { exec: Exec; read: ReadFile; sleep: Sleep };

/** How to start: the browser's path, the window size, how long to wait for it to publish its port and how often to look. */
export type StartOptions = { browser: string; width: number; height: number; timeoutMs?: number; pollMs?: number };

/** A browser that is up, with the debugging port it chose and the path of its browser-level socket, or the reason it did not start. */
export type Launch = { kind: "started"; job: Job; port: number; path: string } | { kind: "failed"; message: string };

/** The file a heartbeat refreshes inside the profile; it holds the process group to kill when the profile is swept. */
const HEARTBEAT_FILE = "herdr-alive";

/** How old a heartbeat may get before its profile is swept, in minutes. */
const STALE_MINUTES = 2;

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_POLL_MS = 50;

/** How long `exec` waits for a script that only reads, writes and signals, in ms. */
const EXEC_TIMEOUT_MS = 30_000;

/** The bytes of the browser's stderr kept for the message of a browser that did not start. */
const STDERR_CAP_BYTES = 100_000;

const LINUX_CANDIDATES = ["google-chrome-stable", "google-chrome", "chromium", "chromium-browser", "microsoft-edge"];
const MAC_APPLICATIONS = ["Google Chrome", "Chromium", "Microsoft Edge"];

const ADVICE: Record<Platform, string> = {
  linux: "No browser found. Install Google Chrome or Chromium.",
  darwin: "No browser found. Install Google Chrome.",
};

/** A string as one shell word, safe for any content: single quotes around it, each inner quote closed, escaped and reopened. */
const shellQuote = (value: string): string => `'${value.replace(/'/g, "'\\''")}'`;

/** A string inside single quotes with `herdr-browser-` broken across adjacent quotes so the shell script's own command line never matches it in `ps`. */
const shellSafeProfile = (value: string): string => shellQuote(value).replaceAll("herdr-browser-", "herdr-''browser-");

/** POSIX shell helpers that send `SIGKILL` to a group or pid only when `ps` confirms the literal profile path appears in its command arguments. */
const KILL_HELPERS = [
  `kill_group() {`,
  `  _target=$1; _dir=$2`,
  `  case $_target in ''|*[!0-9]*) return 0;; esac`,
  `  [ "$_target" -gt 0 ] 2>/dev/null || return 0`,
  `  if if ps -ww -o pid= -p $$ >/dev/null 2>&1; then ps -ww -eo pgid=,args= 2>/dev/null; else ps -o pgid=,args= 2>/dev/null; fi | {`,
  `    while read -r _g _args; do`,
  `      [ "$_g" = "$_target" ] || continue`,
  `      case "$_args" in *"$_dir"*) exit 0;; esac`,
  `    done`,
  `    exit 1`,
  `  }; then`,
  `    kill -KILL "-$_target" >/dev/null 2>&1`,
  `  fi`,
  `}`,
  `kill_pid() {`,
  `  _p=$1; _dir=$2`,
  `  case $_p in ''|*[!0-9]*) return 0;; esac`,
  `  [ "$_p" -gt 0 ] 2>/dev/null || return 0`,
  `  if ps -ww -o pid= -p $$ >/dev/null 2>&1; then`,
  `    case "$(ps -ww -o args= -p "$_p" 2>/dev/null)" in *"$_dir"*) kill -KILL "$_p" >/dev/null 2>&1;; esac`,
  `  elif ps -o pid=,args= 2>/dev/null | {`,
  `    while read -r _pid _args; do`,
  `      [ "$_pid" = "$_p" ] || continue`,
  `      case "$_args" in *"$_dir"*) exit 0;; esac`,
  `    done`,
  `    exit 1`,
  `  }; then`,
  `    kill -KILL "$_p" >/dev/null 2>&1`,
  `  fi`,
  `}`,
  `kill_profile() {`,
  `  _pid=$1; _kind=$2; _dir=$3`,
  `  if [ "$_kind" = group ]; then`,
  `    kill_group "$_pid" "$_dir"`,
  `  elif [ "$_kind" = single ]; then`,
  `    kill_pid "$_pid" "$_dir"`,
  `    if [ -f "$_dir/pid" ]; then`,
  `      _child=; read -r _child <"$_dir/pid" 2>/dev/null`,
  `      kill_pid "$_child" "$_dir"`,
  `    fi`,
  `  fi`,
  `}`,
].join("\n");

/** The scratch profile's folder name: herdr-browser- and letters or digits, under any parent. */
const PROFILE_PATTERN = /^\/(?:[^\n]*\/)?herdr-browser-[A-Za-z0-9]+$/;

/**
 * The `sh -c` script that looks for an installed browser and prints the first that exists and is executable, exiting
 * 1 when there is none. It only looks: no candidate is ever run.
 */
function findScript(platform: Platform): string {
  if (platform === "darwin") {
    const paths = MAC_APPLICATIONS.flatMap((name) => {
      const inside = shellQuote(`/${name}.app/Contents/MacOS/${name}`);
      return [`${shellQuote("/Applications")}${inside}`, `"$HOME"${shellQuote("/Applications")}${inside}`];
    });
    return [`for p in ${paths.join(" ")}; do`, `  if [ -f "$p" ] && [ -x "$p" ]; then printf '%s\\n' "$p"; exit 0; fi`, `done`, `exit 1`].join("\n");
  }
  return [
    `snap=`,
    `set -f`,
    `for c in ${LINUX_CANDIDATES.join(" ")}; do`,
    `  oldifs=$IFS; IFS=:`,
    `  for dir in $PATH; do`,
    `    IFS=$oldifs`,
    `    case $dir in /*) ;; *) continue ;; esac`,
    `    p="\${dir%/}/$c"`,
    `    [ -f "$p" ] && [ -x "$p" ] || continue`,
    `    case $p in`,
    `      /snap/*|*/snap/bin/*) [ -z "$snap" ] && snap=$p ;;`,
    `      *) printf '%s\\n' "$p"; exit 0 ;;`,
    `    esac`,
    `  done`,
    `  IFS=$oldifs`,
    `done`,
    `if [ -n "$snap" ]; then printf '%s\\n' "$snap"; exit 0; fi`,
    `exit 1`,
  ].join("\n");
}

/**
 * Finds an installed browser, trying Google Chrome, Chromium and Microsoft Edge in that order: on Linux the names on
 * PATH, on macOS the executables inside the application folders in /Applications, then in the user's own.
 *
 * @param {Exec} exec - Runs the lookup.
 * @param {Platform} platform - The system the lookup runs on.
 * @returns {Promise<Found>} The first browser that exists and is executable, or what to install when none is; never runs a browser.
 */
export async function findBrowser(exec: Exec, platform: Platform): Promise<Found> {
  const { code, stdout } = await exec("sh", ["-c", findScript(platform)], { timeout: EXEC_TIMEOUT_MS });
  const path = stdout.split("\n")[0] ?? "";
  return code === 0 && path !== "" ? { kind: "found", path } : { kind: "none", advice: ADVICE[platform] };
}

/**
 * What runs in the background for the browser: the profile is its first argument, the browser's own the rest. The
 * browser's process id goes to `pid` (so a stop reaches it when no process group could be made), its stderr through a
 * pipe that keeps the first bytes in `err` and drains the rest (so the browser is never cut off by it), and only after
 * that pipe finishes does `code` get renamed into place, so early-exit stderr is never missed.
 */
const RUNNER = `dir=$1; shift; { "$@" >/dev/null & echo $! >"$dir/pid"; wait $!; echo $? >"$dir/code.tmp"; } 2>&1 | { head -c ${STDERR_CAP_BYTES} >"$dir/err"; cat >/dev/null; }; mv "$dir/code.tmp" "$dir/code"`;

/**
 * The `sh -c` script that starts the browser and returns at once, printing the process group id, the profile and
 * `group` or `single`. The browser gets a process group of its own, whose id is its process id, through `setsid`
 * (which needs no terminal), else perl's `setpgrp`, else the shell's job control, which needs a terminal in some
 * shells and so is used only when `ps` confirms the group; failing all three it runs in the shell's group and only its
 * own process can be stopped. The profile is made private (mode 700) and holds everything the start records.
 */
function startScript(browser: string, width: number, height: number): string {
  const args = ["--headless=new", "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1"].map(shellQuote);
  const rest = ["--no-first-run", "--no-default-browser-check", `--window-size=${width},${height}`, "about:blank"].map(shellQuote);
  const run = `sh -c "$runner" sh "$dir" ${shellQuote(browser)} ${args.join(" ")} "--user-data-dir=$dir" ${rest.join(" ")} >/dev/null 2>&1 </dev/null &`;
  return [
    `base="\${TMPDIR:-/tmp}"; base="\${base%/}"`,
    `dir=$(umask 077; mktemp -d "$base/herdr-browser-XXXXXX") || exit 1`,
    `runner=${shellQuote(RUNNER)}`,
    `kind=single`,
    `if command -v setsid >/dev/null 2>&1; then`,
    `  setsid ${run}`,
    `  kind=group`,
    `elif command -v perl >/dev/null 2>&1; then`,
    `  perl -e 'setpgrp(0, 0); exec @ARGV' ${run}`,
    `  kind=group`,
    `else`,
    `  set -m 2>/dev/null`,
    `  ${run}`,
    `  if [ "$(ps -o pgid= -p $! 2>/dev/null | tr -d ' ')" = "$!" ]; then kind=group; fi`,
    `fi`,
    `printf '%s %s\\n' "$!" "$kind" >"$dir/${HEARTBEAT_FILE}"`,
    `printf '%s\\n' "$!" "$dir" "$kind"`,
  ].join("\n");
}

/** The job a start script printed, or undefined for anything else. */
function parseStart(stdout: string): Job | undefined {
  const [pid = "", profile = "", kind = ""] = stdout.split("\n");
  if (!/^\d+$/.test(pid) || Number(pid) < 1 || !PROFILE_PATTERN.test(profile) || (kind !== "group" && kind !== "single")) return undefined;
  return { pid: Number(pid), profile, grouped: kind === "group" };
}

/** The port and the browser-socket path a browser wrote to `DevToolsActivePort`: the port on the first line, the path on the second; undefined until both are valid. */
function parseActivePort(text: string): { port: number; path: string } | undefined {
  const [port = "", path = ""] = text.split("\n");
  return /^\d+$/.test(port) && Number(port) > 0 && path.startsWith("/devtools/browser/") ? { port: Number(port), path } : undefined;
}

/** How a started browser ended before it published its port, with what it printed. */
async function exitMessage(read: ReadFile, job: Job, code: string): Promise<string> {
  const stderr = ((await read(`${job.profile}/err`)) ?? "").trim();
  return `the browser exited with code ${code.trim()} before it was ready${stderr === "" ? "" : `: ${stderr}`}`;
}

/**
 * Starts a browser headless in its own process group with a scratch profile and a free debugging port, and waits for
 * it to publish them. The script returns at once; the port and path come from `DevToolsActivePort` in the profile.
 * A browser that exits first, does not publish within the timeout, or whose profile cannot be read, is stopped and reported.
 *
 * @param {Ports} ports - Runs the start, reads the profile's files and waits between reads.
 * @param {StartOptions} options - The browser to start, the window size and the wait.
 * @returns {Promise<Launch>} The job, port and socket path of a browser that is up; else the reason, with the browser's stderr when it exited.
 */
export async function startBrowser(ports: Ports, options: StartOptions): Promise<Launch> {
  const { exec, read, sleep } = ports;
  const { code, stdout, stderr } = await exec("sh", ["-c", startScript(options.browser, options.width, options.height)], { timeout: EXEC_TIMEOUT_MS });
  const job = code === 0 ? parseStart(stdout) : undefined;
  if (job === undefined) return { kind: "failed", message: stderr.trim() || "the browser could not be started" };
  try {
    return await waitForPort(ports, job, options);
  } catch (error) {
    await stopBrowser(exec, job).catch(() => undefined);
    return { kind: "failed", message: error instanceof Error ? error.message : String(error) };
  }
}

/** Polls the profile until the browser publishes its port, exits, or the wait ends; a failing read or sleep rejects. */
async function waitForPort({ exec, read, sleep }: Ports, job: Job, options: StartOptions): Promise<Launch> {
  const pollMs = options.pollMs ?? DEFAULT_POLL_MS;
  const end = Date.now() + (options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  for (;;) {
    const published = parseActivePort((await read(`${job.profile}/DevToolsActivePort`)) ?? "");
    if (published !== undefined) return { kind: "started", job, ...published };
    const exited = await read(`${job.profile}/code`);
    if (exited !== undefined) {
      const message = await exitMessage(read, job, exited);
      await stopBrowser(exec, job).catch(() => undefined);
      return { kind: "failed", message };
    }
    if (Date.now() > end) {
      await stopBrowser(exec, job).catch(() => undefined);
      return { kind: "failed", message: "the browser did not publish its debugging port in time" };
    }
    await sleep(pollMs);
  }
}

/**
 * The script that stops a browser: exits immediately if the profile folder is gone, otherwise verifies via `ps` that
 * the target process group (or runner and `$profile/pid` individually in single mode) still holds the profile path
 * before sending `SIGKILL`, then removes the profile. The folder is removed again while it is still there, since a
 * browser being killed may write one last file.
 */
function stopScript(job: Job): string {
  if (!PROFILE_PATTERN.test(job.profile)) throw new Error("the profile is not a scratch profile of this browser");
  return [
    `d=${shellSafeProfile(job.profile)}`,
    `[ -d "$d" ] || exit 0`,
    KILL_HELPERS,
    `kill_profile ${job.pid} ${job.grouped ? "group" : "single"} "$d"`,
    `for i in 1 2 3 4 5; do rm -rf "$d" >/dev/null 2>&1; [ -e "$d" ] || break; sleep 0.1; done`,
    `exit 0`,
  ].join("\n");
}

/**
 * Stops a browser and removes its profile. A process or profile that is already gone is no failure, so it can run twice.
 *
 * @param {Exec} exec - Runs the stop.
 * @param {Job} job - The started browser.
 * @returns {Promise<void>} Resolves once the stop script ran.
 * @throws {Error} When the job's profile is not a `herdr-browser-*` folder, so a bad record never removes another folder.
 */
export async function stopBrowser(exec: Exec, job: Job): Promise<void> {
  await exec("sh", ["-c", stopScript(job)], { timeout: EXEC_TIMEOUT_MS });
}

/**
 * The script of one heartbeat: rewrites the heartbeat file of a profile that still exists with the job's group, so its
 * modification time says the browser's owner is alive.
 */
function heartbeatScript(job: Job): string {
  const profile = shellQuote(job.profile);
  return [`if [ -d ${profile} ]; then printf '%s %s\\n' ${job.pid} ${job.grouped ? "group" : "single"} >${shellQuote(`${job.profile}/${HEARTBEAT_FILE}`)}; fi`, `exit 0`].join("\n");
}

/**
 * Says the browser's owner is alive: refreshes the heartbeat a sweep reads. Call it about every minute while the browser runs.
 *
 * @param {Exec} exec - Runs the heartbeat.
 * @param {Job} job - The started browser.
 * @returns {Promise<void>} Resolves once the script ran; a profile that is gone is no failure.
 */
export async function heartbeat(exec: Exec, job: Job): Promise<void> {
  if (!PROFILE_PATTERN.test(job.profile)) throw new Error("the profile is not a scratch profile of this browser");
  await exec("sh", ["-c", heartbeatScript(job)], { timeout: EXEC_TIMEOUT_MS });
}

/**
 * The script of a sweep. For each of the user's own `herdr-browser-*` folders in TMPDIR whose heartbeat is older than
 * two minutes (or, with no heartbeat, the folder itself), it verifies the recorded group or process still belongs to
 * the profile before sending `SIGKILL`, removes the folder and prints its path.
 */
function sweepScript(): string {
  return [
    KILL_HELPERS,
    `base="\${TMPDIR:-/tmp}"; base="\${base%/}"`,
    `find "$base/" -maxdepth 1 -type d -name 'herdr-browser-*' -user "$(id -u)" 2>/dev/null | while IFS= read -r d; do`,
    `  f="$d/${HEARTBEAT_FILE}"`,
    `  if [ -f "$f" ]; then probe="$f"; else probe="$d"; fi`,
    `  [ -n "$(find "$probe" -maxdepth 0 -mmin +${STALE_MINUTES} 2>/dev/null)" ] || continue`,
    `  pid=; kind=; read -r pid kind <"$f" 2>/dev/null`,
    `  kill_profile "$pid" "$kind" "$d"`,
    `  for i in 1 2 3 4 5; do rm -rf "$d" >/dev/null 2>&1; [ -e "$d" ] || break; sleep 0.1; done`,
    `  printf '%s\\n' "$d"`,
    `done`,
    `exit 0`,
  ].join("\n");
}

/**
 * Removes the scratch profiles an earlier run left (a crash, or a reload that did not stop its browser): each of the
 * user's own `herdr-browser-*` folders whose heartbeat is older than two minutes, after killing the group recorded in it.
 *
 * @param {Exec} exec - Runs the sweep.
 * @returns {Promise<string[]>} The folders removed.
 */
export async function sweepBrowsers(exec: Exec): Promise<string[]> {
  const { stdout } = await exec("sh", ["-c", sweepScript()], { timeout: EXEC_TIMEOUT_MS });
  return stdout.split("\n").filter((line) => PROFILE_PATTERN.test(line));
}

/**
 * A job as text, to keep it where a reloaded copy of the mod can read it.
 *
 * @param {Job} job - The started browser.
 * @returns {string} JSON that `parseJob` reads back.
 */
export function serializeJob(job: Job): string {
  return JSON.stringify({ pid: job.pid, profile: job.profile, grouped: job.grouped });
}

/**
 * The job a text holds, only when it is whole and safe to act on.
 *
 * @param {string} text - A record `serializeJob` wrote, or anything else.
 * @returns {Job | undefined} The job, or undefined for text that is not JSON, lacks a field, holds a pid that is not a positive integer or a profile that is not a `herdr-browser-*` folder.
 */
export function parseJob(text: string): Job | undefined {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof value !== "object" || value === null) return undefined;
  const { pid, profile, grouped } = value as Record<string, unknown>;
  const whole = typeof pid === "number" && Number.isInteger(pid) && pid > 0 && typeof profile === "string" && PROFILE_PATTERN.test(profile) && typeof grouped === "boolean";
  return whole ? { pid, profile, grouped } : undefined;
}

/**
 * A reader of files through `exec` with `cat`, for folders the host does not let the mod read directly, such as the
 * scratch profile of a browser.
 *
 * @param {Exec} exec - Runs `cat`.
 * @returns {ReadFile} Reads a file: its text when `cat` exits 0; undefined when it exits otherwise or `exec` rejects.
 */
export function readThroughExec(exec: Exec): ReadFile {
  return async (path) => {
    try {
      const { code, stdout } = await exec("cat", [path], { timeout: EXEC_TIMEOUT_MS });
      return code === 0 ? stdout : undefined;
    } catch {
      return undefined;
    }
  };
}
