// Runs the reader helper for one terminal: from the app home on this computer, and on another machine after sending
// the binary for that machine's system and CPU once, checking its sha256 and installing it into a folder only the user
// can open.
import type { Exec, ExecResult } from "../reader/read.ts";
import { HELPER_VERSION } from "./version.ts";

/** What the runner needs of Herdr's mod API. */
export type HelperHost = {
  exec: Exec;
  hc: (args: string[]) => Promise<ExecResult>;
  appHome: () => string;
  readTextFile: (path: string) => Promise<string | null>;
};

/**
 * A terminal whose agent the helper reads and the machine it runs on. `local` is true for this computer, and for a core
 * that shares this computer's files (a machine whose target is `sh -c`); `machine` is null for this computer itself.
 */
export type HelperTarget = { terminal: string; machine: string | null; local: boolean };

/** What one run came to: the helper ran, the machine has no binary for its system or CPU, or the run could not be made. */
export type HelperRun = ({ kind: "ran" } & ExecResult) | { kind: "unsupported"; message: string } | { kind: "failed"; message: string };

/** One terminal's helper runs. */
export type HelperRunner = {
  /**
   * Runs `reader-helper <args…>` on the terminal's machine.
   *
   * @param {string[]} args - The helper's command and its arguments; each reaches it as its own argument.
   * @param {{timeout: number}} options - How long, in milliseconds, the helper may run once it is installed.
   * @returns {Promise<HelperRun>} The helper's exit status and output, the answer that the machine has no binary, or
   *   the reason the run could not be made; never rejects.
   */
  run(args: string[], options: { timeout: number }): Promise<HelperRun>;
};

/** What a person sees when the machine's system or CPU has no binary. */
export const UNSUPPORTED_MESSAGE = "can't read conversations on this machine";

const NOT_INSTALLED_MESSAGE = "the reader helper is not installed; run the installer";

/**
 * The binaries the release builds, in the order the scripts take their hashes: the target's name, the system and the
 * CPU names `uname -s` and `uname -m` give for it.
 */
const TARGETS = [
  { target: "x86_64-unknown-linux-musl", system: "Linux", cpus: ["x86_64"] },
  { target: "aarch64-unknown-linux-musl", system: "Linux", cpus: ["aarch64", "arm64"] },
  { target: "x86_64-apple-darwin", system: "Darwin", cpus: ["x86_64"] },
  { target: "aarch64-apple-darwin", system: "Darwin", cpus: ["arm64", "aarch64"] },
] as const;

type TargetName = (typeof TARGETS)[number]["target"];

/** The hash of each target's binary the manifest lists; a target it lacks is absent. */
type Hashes = Partial<Record<TargetName, string>>;

/**
 * The statuses the machine-side scripts answer with. The helper's own statuses are 0 to 4, and 126 and 127 are the
 * shell's for a binary it cannot run, so these never mean anything else.
 */
const INTERRUPTED = 95;
const HASH_REFUSED = 96;
const NOT_INSTALLED = 97;
const NO_BINARY = 98;
const INSTALL_FAILED = 99;

/** How much longer than a plain run the exec that also installs the binary may take. */
const INSTALL_ALLOWANCE_MS = 30_000;

const SYSTEM_QUESTION = ["-s", "-m"];
const SHA256_PATTERN = /^[0-9a-f]{64}$/;

/** A Herdr terminal of another core, `<machine>/<id>`, where neither part could be read as an option or a path. */
const REMOTE_TERMINAL = /^[A-Za-z0-9_][A-Za-z0-9_.-]*\/[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/** The target for a `uname -s -m` answer. */
function targetOfUname(answer: string): TargetName | undefined {
  const [system, cpu, ...rest] = answer.trim().split(/\s+/);
  if (rest.length > 0) return undefined;
  return TARGETS.find(entry => entry.system === system && (entry.cpus as readonly (string | undefined)[]).includes(cpu))?.target;
}

/**
 * The shell that picks the target from the machine's own `uname`, each arm taking its value from the positional
 * parameter of its slot (`$1` to `$4`, in the order of the targets) and leaving it as `want`; a machine of any other
 * system or CPU exits with the status that says it has no binary.
 */
const PICK_TARGET = [
  'case "$(uname -s) $(uname -m)" in',
  ...TARGETS.map(
    (entry, slot) =>
      `  ${entry.cpus.map(cpu => `"${entry.system} ${cpu}"`).join("|")}) target=${entry.target}; want=$${slot + 1} ;;`,
  ),
  `  *) exit ${NO_BINARY} ;;`,
  "esac",
].join("\n");

/** The shell function that prints a file's sha256: Linux has `sha256sum`, macOS has `shasum`. */
const SHA256_OF = `sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d ' ' -f 1
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d ' ' -f 1
  else return 1
  fi
}`;

const CACHE = ".cache/herdr-workspaces/reader-helper";

/** The folders and the file a script walks through, each of which may be no symlink. */
const CACHE_PATHS = '"$HOME/.cache" "$HOME/.cache/herdr-workspaces" "$base" "$dir" "$file"';

/** The test that is true when the group or anyone else has a permission on the folder `$dir`. */
const OTHERS_CAN_OPEN = `[ -n "$(find "$dir" -prune \\( -perm -040 -o -perm -020 -o -perm -010 -o -perm -004 -o -perm -002 -o -perm -001 \\) -print)" ]`;

/**
 * The first exec on a machine: picks its target, finds the binary in the cache folder that names the version and the
 * first 16 hexadecimal digits of its sha256, checks the file's hash and runs it. Arguments: the version, one sha256
 * per target (empty for a target with no binary) in the order of the targets, then the helper's arguments. Exits 98
 * for a system or CPU with no binary, and 97, printing the target, when the file is missing, is no regular
 * executable, sits behind a symlink (`$HOME/.cache` and each folder below it included), belongs to another user, lies
 * in a folder the group or others can open, or has another hash. Every value arrives as a positional parameter, never
 * in the text.
 */
export const CHECK_AND_RUN_SCRIPT = `${SHA256_OF}
version=$1; shift
${PICK_TARGET}
shift 4
[ -n "$want" ] || exit ${NO_BINARY}
base="$HOME/${CACHE}"
dir="$base/$version-$(printf %.16s "$want")"
file="$dir/reader-helper"
for path in ${CACHE_PATHS}; do
  if [ -L "$path" ]; then printf %s "$target"; exit ${NOT_INSTALLED}; fi
done
if [ -O "$dir" ] && [ -O "$file" ] && ! ${OTHERS_CAN_OPEN} && [ -f "$file" ] && [ -x "$file" ] && [ "$(sha256_of "$file")" = "$want" ]; then
  exec "$file" "$@"
fi
printf %s "$target"
exit ${NOT_INSTALLED}`;

/**
 * The exec that follows a send: copies the landed file to a temporary dot-name inside the cache folder (created for
 * the user alone), checks the sha256 of that copy, makes it executable, renames it into place, removes the landed
 * file and runs the binary. Arguments: the landed file, its expected sha256, the version, then the helper's
 * arguments. Exits 96 for another hash, 95 when a hangup, interrupt or termination signal stopped it, and 99, saying
 * why on standard error, for a symlink in the way (`$HOME/.cache` and each folder below it included), a folder of
 * another user or a file it cannot write; the landed file and the temporary file are removed in every case and
 * nothing is renamed into place on a failure.
 */
export const INSTALL_SCRIPT = `${SHA256_OF}
landed=$1; want=$2; version=$3; shift 3
tmp=
trap 'rm -f "$landed" "$tmp"' EXIT
trap 'exit ${INTERRUPTED}' HUP INT TERM
fail() { echo "$1" >&2; exit ${INSTALL_FAILED}; }
base="$HOME/${CACHE}"
dir="$base/$version-$(printf %.16s "$want")"
file="$dir/reader-helper"
for path in ${CACHE_PATHS}; do
  if [ -L "$path" ]; then fail "refusing $path: it is a symlink"; fi
done
for path in "$base" "$dir"; do
  if [ -e "$path" ] && [ ! -O "$path" ]; then fail "refusing $path: it belongs to another user"; fi
done
mkdir -p "$base" && chmod 700 "$base" && mkdir -p "$dir" && chmod 700 "$dir" || fail "cannot create $dir"
tmp="$dir/.reader-helper.$$"
cp "$landed" "$tmp" || fail "cannot copy $landed into $dir"
sha256_of "$tmp" >/dev/null || fail "neither sha256sum nor shasum is installed to check the helper"
got=$(sha256_of "$tmp")
if [ "$got" != "$want" ]; then
  echo "the helper sent here has sha256 $got, not $want" >&2
  exit ${HASH_REFUSED}
fi
chmod 755 "$tmp" && mv -f "$tmp" "$file" || fail "cannot install $file"
rm -f "$landed"
exec "$file" "$@"`;

/**
 * Every exec after the first: picks the target and runs the binary in the cache folder for it, with no hash check.
 * Arguments: the cache folder name of each target (empty for a target with no binary) in the order of the targets,
 * then the helper's arguments. Exits 127 when the binary has gone, which asks the caller to check again.
 */
export const RUN_SCRIPT = `${PICK_TARGET}
shift 4
[ -n "$want" ] || exit ${NO_BINARY}
exec "$HOME/${CACHE}/$want/reader-helper" "$@"`;

/** Herdr's `exec` result as a run's answer. */
const ran = (result: ExecResult): HelperRun => ({ kind: "ran", code: result.code, stdout: result.stdout, stderr: result.stderr });
const failed = (message: string): HelperRun => ({ kind: "failed", message });
const unsupported: HelperRun = { kind: "unsupported", message: UNSUPPORTED_MESSAGE };
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * The hashes in the manifest the installer wrote for this version.
 *
 * @param {HelperHost} host - Reads the file.
 * @returns {Promise<Hashes | undefined>} Each target's sha256; undefined when the file is missing, is no manifest or
 *   is for another version.
 */
async function readManifest(host: HelperHost): Promise<Hashes | undefined> {
  const text = await host.readTextFile(`${binariesFolder(host)}/manifest.json`);
  if (text === null) return undefined;
  try {
    return hashesOf(JSON.parse(text));
  } catch {
    return undefined;
  }
}

/** The own property `key` of a parsed JSON value that is an object; undefined for anything else. */
function member(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined;
}

/** The listed targets' hashes of a parsed manifest; undefined when it is for another version or lists no binaries. */
function hashesOf(manifest: unknown): Hashes | undefined {
  const binaries = member(manifest, "binaries");
  if (member(manifest, "version") !== HELPER_VERSION || typeof binaries !== "object" || binaries === null) return undefined;
  const hashes: Hashes = {};
  for (const { target } of TARGETS) {
    const sha256 = member(member(binaries, target), "sha256");
    if (typeof sha256 === "string" && SHA256_PATTERN.test(sha256)) hashes[target] = sha256;
  }
  return hashes;
}

/** The app home's folder of this version's binaries and manifest. */
function binariesFolder(host: HelperHost): string {
  return `${host.appHome().replace(/\/+$/, "")}/helpers/reader-helper/${HELPER_VERSION}`;
}

/** Where the installer put the binary of one target. */
function binaryPath(host: HelperHost, target: TargetName): string {
  return `${binariesFolder(host)}/${target}/reader-helper`;
}

/** Runs the helper from the app home, where the installer put it, on this computer. */
class LocalHelperRunner implements HelperRunner {
  private readonly host: HelperHost;
  private target: TargetName | undefined;
  private path: string | undefined;

  constructor(host: HelperHost) {
    this.host = host;
  }

  async run(args: string[], options: { timeout: number }): Promise<HelperRun> {
    try {
      const path = this.path ?? (await this.locate());
      if (typeof path !== "string") return path;
      return ran(await this.host.exec(path, args, { timeout: options.timeout }));
    } catch (error) {
      return failed(reasonOf(error));
    }
  }

  /** Finds this computer's binary: the installed manifest has to list its system and CPU, asked once. */
  private async locate(): Promise<string | HelperRun> {
    const hashes = await readManifest(this.host);
    if (hashes === undefined) return failed(NOT_INSTALLED_MESSAGE);
    if (this.target === undefined) {
      const answer = await this.host.exec("uname", SYSTEM_QUESTION);
      this.target = answer.code === 0 ? targetOfUname(answer.stdout) : undefined;
    }
    if (this.target === undefined || hashes[this.target] === undefined) return unsupported;
    this.path = binaryPath(this.host, this.target);
    return this.path;
  }
}

/** What the runners of one machine share, so a machine is checked, sent to and refused once however many terminals it has. */
type MachineState = {
  hashes: Hashes | undefined;
  /** True once a check found the binary there, until a run finds it gone. */
  checked: boolean;
  /** True once the machine said its system or CPU has no binary. */
  noBinary: boolean;
  /** The send and install under way, which a run that needs one waits for. */
  installing: Promise<HelperRun> | undefined;
  /** How many sends and installs have finished, whatever their outcome. */
  installsFinished: number;
  /** Why an install cannot succeed on this machine however often it is sent, once one has said so. */
  installFailure: string | undefined;
};

const newMachineState = (): MachineState => ({
  hashes: undefined,
  checked: false,
  noBinary: false,
  installing: undefined,
  installsFinished: 0,
  installFailure: undefined,
});

/** Runs the helper on another machine, sending it there first when the machine does not hold it. */
class RemoteHelperRunner implements HelperRunner {
  private readonly host: HelperHost;
  private readonly terminal: string;
  private readonly machine: string;
  private readonly state: MachineState;

  constructor(host: HelperHost, terminal: string, machine: string, state: MachineState) {
    this.host = host;
    this.terminal = terminal;
    this.machine = machine;
    this.state = state;
  }

  async run(args: string[], options: { timeout: number }): Promise<HelperRun> {
    const state = this.state;
    try {
      if (state.noBinary) return unsupported;
      if (state.installFailure !== undefined) return failed(state.installFailure);
      if (state.checked) {
        const answer = await this.runChecked(args, options.timeout);
        if (answer !== undefined) return answer;
        state.checked = false;
      }
      state.hashes ??= await readManifest(this.host);
      if (state.hashes === undefined) return failed(NOT_INSTALLED_MESSAGE);
      return await this.checkAndRun(state.hashes, args, options.timeout);
    } catch (error) {
      return failed(reasonOf(error));
    }
  }

  /** Runs the binary the earlier check found, without checking it again; undefined when it has gone. */
  private async runChecked(args: string[], timeout: number): Promise<HelperRun | undefined> {
    const folders = TARGETS.map(entry => {
      const sha256 = this.state.hashes?.[entry.target];
      return sha256 === undefined ? "" : `${HELPER_VERSION}-${sha256.slice(0, 16)}`;
    });
    const result = await this.host.exec("sh", ["-c", RUN_SCRIPT, "reader-helper", ...folders, ...args], { on: this.machine, timeout });
    if (result.code === 126 || result.code === 127) return undefined;
    return this.answerOf(result);
  }

  /**
   * The first exec on the machine, or the first after its copy went missing: checks the copy and runs it. A check
   * that finds no copy checks once more when an install finished since it began, since that install may have put the
   * copy there, and waits for an install still under way; only then does it send.
   */
  private async checkAndRun(hashes: Hashes, args: string[], timeout: number): Promise<HelperRun> {
    const state = this.state;
    const finishedBefore = state.installsFinished;
    const given = TARGETS.map(entry => hashes[entry.target] ?? "");
    const result = await this.host.exec("sh", ["-c", CHECK_AND_RUN_SCRIPT, "reader-helper", HELPER_VERSION, ...given, ...args], {
      on: this.machine,
      timeout,
    });
    if (result.code !== NOT_INSTALLED) {
      state.checked = result.code !== NO_BINARY;
      return this.answerOf(result);
    }
    if (state.installFailure !== undefined) return failed(state.installFailure);
    if (state.installing !== undefined) {
      await state.installing;
      return this.checkAndRun(hashes, args, timeout);
    }
    if (state.installsFinished !== finishedBefore) return this.checkAndRun(hashes, args, timeout);
    const installation = this.sendAndRun(hashes, result.stdout.trim(), args, timeout).finally(() => {
      state.installing = undefined;
      state.installsFinished += 1;
    });
    state.installing = installation;
    return installation;
  }

  /** Sends the binary of the machine's target, then installs and runs it in one exec. */
  private async sendAndRun(hashes: Hashes, target: string, args: string[], timeout: number): Promise<HelperRun> {
    try {
      const entry = TARGETS.find(candidate => candidate.target === target);
      const sha256 = entry === undefined ? undefined : hashes[entry.target];
      if (entry === undefined || sha256 === undefined) return failed(`the machine answered with a target this plugin does not know: ${target}`);
      if (!REMOTE_TERMINAL.test(this.terminal) || !this.terminal.startsWith(`${this.machine}/`)) {
        return failed(`cannot send the reader helper: ${this.terminal} is not a terminal of ${this.machine}`);
      }
      const landed = await this.send(binaryPath(this.host, entry.target));
      if (typeof landed !== "string") return landed;
      const result = await this.host.exec("sh", ["-c", INSTALL_SCRIPT, "reader-helper", landed, sha256, HELPER_VERSION, ...args], {
        on: this.machine,
        timeout: timeout + INSTALL_ALLOWANCE_MS,
      });
      return this.answerOfInstall(result, sha256);
    } catch (error) {
      return failed(reasonOf(error));
    }
  }

  /** The answer of the install exec: the helper's run, or why the install did not happen; a failure that stays is remembered. */
  private answerOfInstall(result: ExecResult, sha256: string): HelperRun {
    const reason = result.stderr.trim();
    switch (result.code) {
      case HASH_REFUSED:
        return failed(`the reader helper sent to ${this.machine} does not match sha256 ${sha256}: ${reason}`);
      case INTERRUPTED:
        return failed(`installing the reader helper on ${this.machine} was interrupted`);
      case INSTALL_FAILED:
        this.state.installFailure = `installing the reader helper on ${this.machine} failed: ${reason}`;
        return failed(this.state.installFailure);
      default:
        this.state.checked = true;
        return ran(result);
    }
  }

  /** Sends one file beside the terminal with `hc put`; the path it landed at on the machine, or the failure. */
  private async send(file: string): Promise<string | HelperRun> {
    const result = await this.host.hc(["put", "--json", this.terminal, file]);
    if (result.code !== 0) return failed(`hc put could not send the reader helper to ${this.machine}: ${result.stderr.trim()}`);
    const landed = landedPath(result.stdout);
    return landed ?? failed(`hc put did not say where the reader helper landed on ${this.machine}`);
  }

  private answerOf(result: ExecResult): HelperRun {
    if (result.code !== NO_BINARY) return ran(result);
    this.state.noBinary = true;
    return unsupported;
  }
}

/**
 * Where `hc put --json` says the file landed.
 *
 * @param {string} stdout - What `hc put --json` printed.
 * @returns {string | undefined} The absolute path in its `path` field; undefined for any other answer.
 */
export function landedPath(stdout: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(stdout);
    const path = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>).path : undefined;
    return typeof path === "string" && path.startsWith("/") ? path : undefined;
  } catch {
    return undefined;
  }
}

/** The helper runners of every terminal a mod reads, which share what is learned about each machine. */
export type HelperRunners = {
  /**
   * The runner of one terminal.
   *
   * @param {HelperTarget} target - The terminal, its machine and whether that is this computer.
   * @returns {HelperRunner} A runner that shares its machine's state with the runners of the machine's other terminals.
   */
  runnerFor(target: HelperTarget): HelperRunner;
};

/**
 * The helper runners of a mod. On this computer a runner runs the binary the installer put in the app home. On another
 * machine one exec checks and runs the copy in the user's cache folder; when the copy is missing or differs, the
 * binary for the machine's system and CPU is sent beside the terminal with `hc put`, and one exec installs and runs
 * it. Later runs are one exec each, and a run that finds the copy gone checks again. The runners of one machine's
 * terminals share what was checked, so the machine is sent the binary once however many terminals ask together; an
 * install that failed for a reason that stays is answered again without sending until the runners are made anew.
 *
 * @param {HelperHost} host - Herdr's `exec`, `hc`, `appHome` and `readTextFile`.
 * @returns {HelperRunners} The runner of each terminal; this computer, however it is named, has one shared state.
 */
export function createHelperRunners(host: HelperHost): HelperRunners {
  const machines = new Map<string, MachineState>();
  const local = new LocalHelperRunner(host);
  return {
    runnerFor(target) {
      if (target.local) return local;
      if (target.machine === null) return { run: async () => failed("the terminal's machine is not known") };
      let state = machines.get(target.machine);
      if (state === undefined) {
        state = newMachineState();
        machines.set(target.machine, state);
      }
      return new RemoteHelperRunner(host, target.terminal, target.machine, state);
    },
  };
}

/**
 * The helper runner of one terminal alone: `createHelperRunners(host).runnerFor(target)`, for a caller that reads one
 * terminal.
 *
 * @param {HelperHost} host - Herdr's `exec`, `hc`, `appHome` and `readTextFile`.
 * @param {HelperTarget} target - The terminal, its machine and whether that is this computer.
 * @returns {HelperRunner} The runner, which shares nothing with any other runner made this way.
 */
export function createHelperRunner(host: HelperHost, target: HelperTarget): HelperRunner {
  return createHelperRunners(host).runnerFor(target);
}
