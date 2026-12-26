import type { Exec } from "@herdr-ade/kernel";
import type { ReadFile, Sleep } from "./exec.ts";

/** The operating system the browser is looked up on; anything that is not macOS is Linux. */
export type Platform = "linux" | "darwin";

/** An installed browser to start, or what to tell the user to install when there is none. */
export type Found = { kind: "found"; path: string } | { kind: "none"; advice: string };

/** A started browser: the id of its process group (of its own process alone when no group could be made) and its scratch profile. */
export type Job = { pid: number; profile: string; grouped: boolean };

/** What the process functions need from the host: a command runner, a file reader and a timer. */
export type Ports = { exec: Exec; read: ReadFile; sleep: Sleep };

/**
 * How to start: the browser's path, the window size, how long to wait for it to publish its port and how often to look,
 * and the watchdog beside the browser: how long a tick is, in whole seconds (20 by default), how many consecutive ticks
 * with no heartbeat end the browser (9 by default) and how many seconds beyond a tick a tick may take before the
 * watchdog takes it for a sleep or a clock jump and starts its count again (10 by default).
 */
export type StartOptions = {
  browser: string;
  width: number;
  height: number;
  timeoutMs?: number;
  pollMs?: number;
  watchdogTickSeconds?: number;
  watchdogMissedTicks?: number;
  watchdogSlackSeconds?: number;
};

/** A browser that is up, with the debugging port it chose and the path of its browser-level socket, or the reason it did not start. */
export type Launch = { kind: "started"; job: Job; port: number; path: string } | { kind: "failed"; message: string };

/**
 * The file a heartbeat writes inside the profile: the process (group) of the browser and its kind. The watchdog takes
 * each one it finds as a beat, reading the identity from it and deleting it.
 */
const HEARTBEAT_FILE = "herdr-alive";

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_POLL_MS = 50;

/** How often the watchdog beside a browser looks for a beat, in seconds. */
const DEFAULT_WATCHDOG_TICK_SECONDS = 20;

/**
 * How many consecutive ticks with no beat end the browser: nine ticks of twenty seconds, three of the pane's
 * one-minute beats missed.
 */
const DEFAULT_WATCHDOG_MISSED_TICKS = 9;

/** How many seconds beyond a tick a tick may take before the watchdog counts the time as slept through. */
const DEFAULT_WATCHDOG_SLACK_SECONDS = 10;

/** How old a leftover folder must be before a sweep may remove it, in minutes: a start's `mktemp` makes the folder before the runner shows in `ps`. */
const SWEEP_MIN_AGE_MINUTES = 5;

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
    return [
      `for p in ${paths.join(" ")}; do`,
      `  if [ -f "$p" ] && [ -x "$p" ]; then printf '%s\\n' "$p"; exit 0; fi`,
      `done`,
      `exit 1`,
    ].join("\n");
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

/** What the watchdog's finisher runs: it stops the browser with the ps-verified kill and removes the profile. The profile, pid and kind are its arguments. */
const FINISHER = [
  KILL_HELPERS,
  `kill_profile "$2" "$3" "$1"`,
  `for i in 1 2 3 4 5; do rm -rf "$1" >/dev/null 2>&1; [ -e "$1" ] || break; sleep 0.1; done`,
].join("\n");

/** How the watchdog counts: the length of a tick, the consecutive ticks with no beat that end the browser, and the seconds a tick may overrun. */
type WatchdogCount = { tickSeconds: number; missedTicks: number; slackSeconds: number };

/**
 * The watchdog that runs beside a browser, in the browser's group and with its stdio detached. It alone decides that
 * the browser's owner is gone, and keeps what it knows only in its own shell variables. Every tick of `tickSeconds`
 * it ends when the profile is gone or the browser has exited. A beat is the heartbeat file: when it exists the
 * watchdog reads the browser's identity from it, deletes it and starts its count again; when it does not, the tick
 * counts as one more tick with no beat, unless the wall-clock gap since the previous tick is shorter than a tick or
 * longer than a tick plus `slackSeconds` (the machine slept, the watchdog was stopped or the clock jumped), in which
 * case the count starts again. The clock only ever starts the count again, it never ends a browser: the browser
 * ends after `missedTicks` consecutive ticks with no beat, that is that much continuous awake time. It is stopped with
 * the ps-verified kill, through a finisher in a group of its own (the browser's group, the watchdog included, dies with
 * the kill, and the profile must still be removed), or, with no way to make a group, the profile is removed first and
 * the kill follows when the browser has a group (the kill takes the watchdog too), and the kill comes first when it has
 * not (the kill reads the browser's pid from the profile, and does not reach the watchdog); the profile is then removed
 * again while it is still there, since the runner writes one last file once its browser is dead. A group is killed only when
 * one of its members holds the profile path, and the kill reaches every member of the group. An orphaned browser
 * therefore ends within `missedTicks + 1` ticks of awake time after its last beat.
 */
function watchdogScript({ tickSeconds, missedTicks, slackSeconds }: WatchdogCount): string {
  const finish = [
    `if command -v setsid >/dev/null 2>&1; then`,
    `  setsid sh -c ${shellQuote(FINISHER)} sh "$d" "$pid" "$kind" >/dev/null 2>&1 </dev/null &`,
    `elif command -v perl >/dev/null 2>&1; then`,
    `  perl -e 'setpgrp(0, 0); exec @ARGV' sh -c ${shellQuote(FINISHER)} sh "$d" "$pid" "$kind" >/dev/null 2>&1 </dev/null &`,
    `elif [ "$kind" = group ]; then`,
    `  rm -rf "$d" >/dev/null 2>&1; kill_profile "$pid" "$kind" "$d"`,
    `else`,
    `  kill_profile "$pid" "$kind" "$d"`,
    `  for i in 1 2 3 4 5; do rm -rf "$d" >/dev/null 2>&1; [ -e "$d" ] || break; sleep 0.1; done`,
    `fi`,
    `exit 0`,
  ];
  return [
    `(`,
    `d=$dir; f="$d/${HEARTBEAT_FILE}"`,
    KILL_HELPERS,
    `n=0; pid=; kind=; prev=$(date +%s 2>/dev/null)`,
    `case $prev in ''|*[!0-9]*) prev= ;; esac`,
    `while :; do`,
    `  sleep ${tickSeconds}`,
    `  [ -d "$d" ] || exit 0`,
    `  [ -e "$d/code" ] && exit 0`,
    `  now=$(date +%s 2>/dev/null)`,
    `  case $now in ''|*[!0-9]*) now= ;; esac`,
    `  case "$prev:$now" in ?*:?*) gap=$((now - prev)) ;; *) gap= ;; esac`,
    `  prev=$now`,
    `  if [ -e "$f" ]; then`,
    `    p=; k=; read -r p k <"$f" 2>/dev/null`,
    `    if [ -n "$p" ] && [ -n "$k" ]; then pid=$p; kind=$k; fi`,
    `    rm -f "$f" 2>/dev/null`,
    `    n=0`,
    `  elif [ -n "$gap" ] && [ "$gap" -ge ${tickSeconds} ] && [ "$gap" -le ${tickSeconds + slackSeconds} ]; then`,
    `    n=$((n + 1))`,
    `  else`,
    `    n=0`,
    `  fi`,
    `  [ "$n" -ge ${missedTicks} ] || continue`,
    ...finish.map((line) => `  ${line}`),
    `done`,
    `) >/dev/null 2>&1 </dev/null &`,
  ].join("\n");
}

/**
 * What runs in the background for the browser: the profile is its first argument, the browser's own the rest. First the
 * watchdog, whose script the start hands over in the environment so the runner's own arguments stay short enough for
 * `ps` to show the profile path in full, starts beside it. The browser's process id goes to `pid` (so a stop reaches it
 * when no process group could be made), its stderr through a pipe that keeps the first bytes in `err` and drains the
 * rest (so the browser is never cut off by it), and only after that pipe finishes does `code` get renamed into place,
 * so early-exit stderr is never missed.
 */
const RUNNER = `dir=$1; shift; eval "$HERDR_WATCHDOG"; unset HERDR_WATCHDOG; { "$@" >/dev/null & echo $! >"$dir/pid"; wait $!; echo $? >"$dir/code.tmp"; } 2>&1 | { head -c ${STDERR_CAP_BYTES} >"$dir/err"; cat >/dev/null; }; mv "$dir/code.tmp" "$dir/code"`;

/**
 * The `sh -c` script that starts the browser and returns at once, printing the process group id, the profile and
 * `group` or `single`. The browser gets a process group of its own, whose id is its process id, through `setsid`
 * (which needs no terminal), else perl's `setpgrp`, else the shell's job control, which needs a terminal in some
 * shells and so is used only when `ps` confirms the group; failing all three it runs in the shell's group and only its
 * own process can be stopped. The profile is made private (mode 700) and holds everything the start records.
 */
function startScript(browser: string, width: number, height: number, count: WatchdogCount): string {
  const args = ["--headless=new", "--remote-debugging-port=0", "--remote-debugging-address=127.0.0.1"].map(shellQuote);
  const rest = ["--no-first-run", "--no-default-browser-check", `--window-size=${width},${height}`, "about:blank"].map(
    shellQuote,
  );
  const run = `sh -c "$runner" sh "$dir" ${shellQuote(browser)} ${args.join(" ")} "--user-data-dir=$dir" ${rest.join(" ")} >/dev/null 2>&1 </dev/null &`;
  return [
    `base="\${TMPDIR:-/tmp}"; base="\${base%/}"`,
    `dir=$(umask 077; mktemp -d "$base/herdr-browser-XXXXXX") || exit 1`,
    `runner=${shellQuote(RUNNER)}`,
    `HERDR_WATCHDOG=${shellQuote(watchdogScript(count))}; export HERDR_WATCHDOG`,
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

/** A whole number of seconds that is at least `least`, else the fallback, so no option can put anything but digits into a script. */
const wholeSeconds = (value: number | undefined, least: number, fallback: number): number =>
  value !== undefined && Number.isInteger(value) && value >= least ? value : fallback;

/** The job a start script printed, or undefined for anything else. */
function parseStart(stdout: string): Job | undefined {
  const [pid = "", profile = "", kind = ""] = stdout.split("\n");
  if (
    !/^\d+$/.test(pid) ||
    Number(pid) < 1 ||
    !PROFILE_PATTERN.test(profile) ||
    (kind !== "group" && kind !== "single")
  )
    return undefined;
  return { pid: Number(pid), profile, grouped: kind === "group" };
}

/** The port and the browser-socket path a browser wrote to `DevToolsActivePort`: the port on the first line, the path on the second; undefined until both are valid. */
function parseActivePort(text: string): { port: number; path: string } | undefined {
  const [port = "", path = ""] = text.split("\n");
  return /^\d+$/.test(port) && Number(port) > 0 && path.startsWith("/devtools/browser/")
    ? { port: Number(port), path }
    : undefined;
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
  const { exec } = ports;
  const tickSeconds = wholeSeconds(options.watchdogTickSeconds, 1, DEFAULT_WATCHDOG_TICK_SECONDS);
  const count: WatchdogCount = {
    tickSeconds,
    missedTicks: wholeSeconds(options.watchdogMissedTicks, 1, DEFAULT_WATCHDOG_MISSED_TICKS),
    slackSeconds: wholeSeconds(options.watchdogSlackSeconds, 0, DEFAULT_WATCHDOG_SLACK_SECONDS),
  };
  const { code, stdout, stderr } = await exec(
    "sh",
    ["-c", startScript(options.browser, options.width, options.height, count)],
    { timeout: EXEC_TIMEOUT_MS },
  );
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
 * The script of one heartbeat: writes the heartbeat file of a profile that still exists with the job's group. The
 * watchdog takes the file's presence as the beat and deletes it; it never reads the file's age.
 */
function heartbeatScript(job: Job): string {
  const profile = shellQuote(job.profile);
  return [
    `if [ -d ${profile} ]; then printf '%s %s\\n' ${job.pid} ${job.grouped ? "group" : "single"} >${shellQuote(`${job.profile}/${HEARTBEAT_FILE}`)}; fi`,
    `exit 0`,
  ].join("\n");
}

/**
 * Says the browser's owner is alive: writes the beat the watchdog beside the browser takes. Call it about every minute while the browser runs.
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
 * The script of a sweep. It makes no judgement about time or about who is alive: it lists the processes with their
 * arguments, and ends having touched nothing unless the listing is whole (it names the sweep's own process). It then
 * removes each of the user's own `herdr-browser-*` folders in TMPDIR that is older than `SWEEP_MIN_AGE_MINUTES` and whose
 * unique folder name no process holds in its arguments, and prints its path. It matches the name, not the whole path, so
 * a TMPDIR reached through a symlink or a different spelling still finds the browser that holds it. It kills nothing.
 */
function sweepScript(): string {
  return [
    `base="\${TMPDIR:-/tmp}"; base="\${base%/}"`,
    `if ps -ww -o pid= -p $$ >/dev/null 2>&1; then list=$(ps -ww -eo pid=,args= 2>/dev/null); else list=$(ps -o pid=,args= 2>/dev/null); fi`,
    `whole=$(printf '%s\\n' "$list" | while read -r p _; do if [ "$p" = "$$" ]; then echo 1; break; fi; done)`,
    `[ -n "$whole" ] || exit 0`,
    `find "$base/" -maxdepth 1 -type d -name 'herdr-browser-*' -user "$(id -u)" -mmin +${SWEEP_MIN_AGE_MINUTES} 2>/dev/null | while IFS= read -r d; do`,
    `  case "$list" in *"\${d##*/}"*) continue ;; esac`,
    `  for i in 1 2 3 4 5; do rm -rf "$d" >/dev/null 2>&1; [ -e "$d" ] || break; sleep 0.1; done`,
    `  printf '%s\\n' "$d"`,
    `done`,
    `exit 0`,
  ].join("\n");
}

/**
 * Removes the scratch profile folders an earlier run left that no process holds any more (a stop that failed to remove
 * the folder, or a kill that came before the removal): each of the user's own `herdr-browser-*` folders in TMPDIR that
 * is older than a few minutes and whose path appears in no process's arguments, judged from a `ps` listing that must
 * show the sweep itself; with no usable listing nothing is removed. It judges nothing about time or liveness and kills
 * nothing: a browser whose owner is gone is ended by the watchdog started with it.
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
  const whole =
    typeof pid === "number" &&
    Number.isInteger(pid) &&
    pid > 0 &&
    typeof profile === "string" &&
    PROFILE_PATTERN.test(profile) &&
    typeof grouped === "boolean";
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
