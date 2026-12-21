// Runs the reader helper for one terminal: from the app home on this computer, and on another machine after sending
// the binary for that machine's system and CPU once, checking its sha256 and installing it into a folder only the user
// can open. A Unix machine does that with `sh` scripts; a Windows machine with PowerShell, started directly with no
// shell, and `icacls`.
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
export type HelperRun =
  | ({ kind: "ran" } & ExecResult)
  | { kind: "unsupported"; message: string }
  | { kind: "failed"; message: string };

/** What a machine runs: a Unix system (Linux or macOS) or Windows, which tell how its paths are written and how the helper is installed. */
export type MachineSystem = "unix" | "windows";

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

  /**
   * The system of the terminal's machine, asked of the machine once.
   *
   * @returns {Promise<MachineSystem | undefined>} Unix or Windows; undefined when the machine could not be asked or is
   *   neither; never rejects. A runner that cannot tell leaves this out.
   */
  system?(): Promise<MachineSystem | undefined>;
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

/** The Windows binary the release builds; its file is `reader-helper.exe`. */
const WINDOWS_TARGET = "x86_64-pc-windows-msvc";

type TargetName = (typeof TARGETS)[number]["target"] | typeof WINDOWS_TARGET;

const TARGET_NAMES: readonly TargetName[] = [...TARGETS.map((entry) => entry.target), WINDOWS_TARGET];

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

/** How long the questions that find out a machine's system may take, PowerShell's start-up included. */
const PROBE_TIMEOUT_MS = 15_000;

/** A path that starts at a drive's root, written `C:` or `C:/`; `C:name` and a UNC path do not. */
const WINDOWS_DRIVE_PATH = /^[A-Za-z]:[\\/]/;
const CONTROL_CHARACTER = /\p{Cc}/u;

/** What `uname -s` says on Windows: in a Unix shell that runs there, such as Git for Windows', or in busybox-w32 or GnuWin32. */
const WINDOWS_SHELL = /^(MINGW|MSYS|CYGWIN|Windows_?NT)/;

/** How a rejected start says that the program is not there, as opposed to a timeout, an unreachable machine or a refusal. */
const PROGRAM_NOT_FOUND = /ENOENT|not found|no such file|cannot find|can't find|os error [23]\b/i;

/** A Herdr terminal of another core, `<machine>/<id>`, where neither part could be read as an option or a path. */
const REMOTE_TERMINAL = /^[A-Za-z0-9_][A-Za-z0-9_.-]*\/[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/** The target for a `uname -s -m` answer. */
function targetOfUname(answer: string): TargetName | undefined {
  const [system, cpu, ...rest] = answer.trim().split(/\s+/);
  if (rest.length > 0) return undefined;
  return TARGETS.find(
    (entry) => entry.system === system && (entry.cpus as readonly (string | undefined)[]).includes(cpu),
  )?.target;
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
      `  ${entry.cpus.map((cpu) => `"${entry.system} ${cpu}"`).join("|")}) target=${entry.target}; want=$${slot + 1} ;;`,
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

const POWERSHELL = "powershell.exe";

/** PowerShell's options for a script given as text: no profile, no prompt; the script and its arguments follow `-Command`. */
const POWERSHELL_OPTIONS = ["-NoProfile", "-NonInteractive", "-NoLogo", "-Command"];

/** What a Windows machine's PowerShell prints for its system and CPU, such as `Windows_NT X64`. */
const WINDOWS_PROBE_SCRIPT =
  "[Console]::Out.Write($env:OS + ' ' + [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture)";
const WINDOWS_PROBE_ANSWER = /^Windows_NT (\S+)$/;

/**
 * The PowerShell every script of a Windows machine starts with, written in single quotes only so the command line
 * carries no double quote. PowerShell reads the text after `-Command` as one script, arguments included, so a value
 * is never given as itself: each arrives as `v` and the hexadecimal digits of its UTF-8 bytes, which no part of the
 * language reads as anything but one word, and `Decode` turns it back into text. A script prints a path the same way
 * (`Encode`), since a pipe's code page is not UTF-8. `Fail` removes the files the script was to clean up, says why on
 * standard error and exits with the status. The access functions walk the folders by their security identifiers:
 * `OnlyTrusted` is true for a path whose owner is the user, SYSTEM or the administrators and whose entries name the user
 * and SYSTEM alone, and `Restrict` resets a folder and gives it those two entries only, with inheritance off.
 */
const WINDOWS_PRELUDE = String.raw`param($first, $second, $third)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$landed = $null
$tmp = $null
function Fail([string]$message, [int]$status) {
  if ($tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
  if ($landed) { Remove-Item -LiteralPath $landed -Force -ErrorAction SilentlyContinue }
  [Console]::Error.WriteLine($message)
  exit $status
}
function Decode([string]$text) {
  if ($text -cnotmatch '^v([0-9a-f]{2})*$') { Fail 'an argument was not given in the encoded form' 99 }
  $digits = $text.Substring(1)
  $bytes = New-Object byte[] ([int]($digits.Length / 2))
  for ($index = 0; $index -lt $bytes.Length; $index++) { $bytes[$index] = [Convert]::ToByte($digits.Substring(2 * $index, 2), 16) }
  return [Text.Encoding]::UTF8.GetString($bytes)
}
function Encode([string]$text) {
  return -join ([Text.Encoding]::UTF8.GetBytes($text) | ForEach-Object { $_.ToString('x2') })
}
$me = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$trusted = @($me, 'S-1-5-18')
$owners = @($me, 'S-1-5-18', 'S-1-5-32-544')
function IsLink([string]$path) {
  return [bool]((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)
}
function OwnedByTrusted([string]$path) {
  return $owners -contains (Get-Acl -LiteralPath $path).GetOwner([Security.Principal.SecurityIdentifier]).Value
}
function OnlyTrusted([string]$path, [bool]$mustBeProtected) {
  $acl = Get-Acl -LiteralPath $path
  if ($mustBeProtected -and -not $acl.AreAccessRulesProtected) { return $false }
  if ($owners -notcontains $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value) { return $false }
  foreach ($rule in $acl.Access) {
    if ($trusted -notcontains $rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value) { return $false }
  }
  return $true
}
function Restrict([string]$path) {
  $icacls = Join-Path $env:SystemRoot 'System32\icacls.exe'
  & $icacls $path /reset | Out-Null
  if ($LASTEXITCODE -ne 0) { Fail ('cannot reset the access to ' + $path) 99 }
  & $icacls $path /inheritance:r /grant:r ('*' + $me + ':(OI)(CI)F') '*S-1-5-18:(OI)(CI)F' | Out-Null
  if ($LASTEXITCODE -ne 0) { Fail ('cannot restrict the access to ' + $path) 99 }
}`;

/** The folders a script walks through, from the version and the sha256 the script was given: `$root`, `$base`, `$dir` and `$file`. */
const WINDOWS_FOLDERS = String.raw`if ($version -cnotmatch '^[0-9A-Za-z][0-9A-Za-z.+-]*$') { Fail 'the version is not a plain version' 99 }
if ($want -cnotmatch '^[0-9a-f]{64}$') { Fail 'the sha256 is not 64 lowercase hexadecimal digits' 99 }
$local = $env:LOCALAPPDATA
if ($local -cnotmatch '^[A-Za-z]:[\\/]') { Fail 'LOCALAPPDATA does not name an absolute folder' 99 }
$root = Join-Path $local 'herdr-workspaces'
$base = Join-Path $root 'reader-helper'
$dir = Join-Path $base ($version + '-' + $want.Substring(0, 16))
$file = Join-Path $dir 'reader-helper.exe'`;

/**
 * The first exec on a Windows machine: finds the binary in the user's local application data folder that names the
 * version and the first 16 hexadecimal digits of its sha256, and checks it with `Get-FileHash`. Arguments, each
 * encoded: the version and the sha256. Prints the binary's path (hexadecimal, as `Encode` writes it) and exits 0; exits
 * 97 when the file is missing, any folder on the way is a link (a symlink or junction), the folders or the file are
 * owned by or open to anyone but the user, SYSTEM and the administrators, or the hash differs; exits 99, saying why on
 * standard error, for anything it cannot tell. It writes nothing. The binary is run by another exec, which the folder
 * that only the user and SYSTEM can write keeps safe between the check and the run.
 */
export const WINDOWS_CHECK_SCRIPT = [
  "& {",
  WINDOWS_PRELUDE,
  "try {",
  "  $version = Decode $first",
  "  $want = Decode $second",
  WINDOWS_FOLDERS,
  `  foreach ($path in @($root, $base, $dir, $file)) {
    if (-not (Test-Path -LiteralPath $path)) { exit ${NOT_INSTALLED} }
    if (IsLink $path) { exit ${NOT_INSTALLED} }
  }
  if (-not (OnlyTrusted $base $true)) { exit ${NOT_INSTALLED} }
  if (-not (OnlyTrusted $dir $true)) { exit ${NOT_INSTALLED} }
  if (-not (OnlyTrusted $file $false)) { exit ${NOT_INSTALLED} }
  if ((Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLowerInvariant() -ne $want) { exit ${NOT_INSTALLED} }
  [Console]::Out.Write((Encode $file))
  exit 0
} catch { Fail $_.Exception.Message ${INSTALL_FAILED} }
}`,
].join("\n");

/**
 * The exec that follows a send on a Windows machine: copies the landed file to a temporary dot-name inside the install
 * folder (created for the user and SYSTEM alone with `icacls`), checks the sha256 of that copy with `Get-FileHash`,
 * moves it into place and removes the landed file. Arguments, each encoded: the landed file, its expected sha256 and the
 * version. Prints the installed binary's path as `Encode` writes it and exits 0. Exits 96 for another hash and 99,
 * saying why on standard error, for a landed path that is no drive path, a link in the way, a folder of another user or
 * a file it cannot write; the landed file and the temporary file are removed in every case and nothing is moved into
 * place on a failure.
 */
export const WINDOWS_INSTALL_SCRIPT = [
  "& {",
  WINDOWS_PRELUDE,
  "try {",
  "  $candidate = Decode $first",
  "  if ($candidate -cnotmatch '^[A-Za-z]:[\\\\/]') { Fail 'the sent file is not given as a drive path' 99 }",
  "  $landed = $candidate",
  "  $want = Decode $second",
  "  $version = Decode $third",
  WINDOWS_FOLDERS,
  `  if (-not (Test-Path -LiteralPath $landed -PathType Leaf)) { Fail ('the sent file is missing: ' + $landed) ${INSTALL_FAILED} }
  foreach ($path in @($root, $base, $dir)) {
    if (-not (Test-Path -LiteralPath $path)) { continue }
    if (IsLink $path) { Fail ('refusing ' + $path + ': it is a link') ${INSTALL_FAILED} }
    if (-not (OwnedByTrusted $path)) { Fail ('refusing ' + $path + ': it belongs to another user') ${INSTALL_FAILED} }
  }
  New-Item -ItemType Directory -Force -Path $base | Out-Null
  Restrict $base
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  Restrict $dir
  $tmp = Join-Path $dir ('.reader-helper.' + [Guid]::NewGuid().ToString('N') + '.tmp')
  Copy-Item -LiteralPath $landed -Destination $tmp
  $got = (Get-FileHash -Algorithm SHA256 -LiteralPath $tmp).Hash.ToLowerInvariant()
  if ($got -ne $want) { Fail ('the helper sent here has sha256 ' + $got + ', not ' + $want) ${HASH_REFUSED} }
  Move-Item -LiteralPath $tmp -Destination $file -Force
  $tmp = $null
  Remove-Item -LiteralPath $landed -Force
  [Console]::Out.Write((Encode $file))
  exit 0
} catch { Fail $_.Exception.Message ${INSTALL_FAILED} }
}`,
].join("\n");

/**
 * The text of a PowerShell exec: the options, the script and the values after it, each as `v` and the hexadecimal
 * digits of its UTF-8 bytes. A value is never part of the script, and each is one word that PowerShell cannot read as
 * anything else, whatever characters the value holds.
 *
 * @param {string} script - One of the constant scripts.
 * @param {readonly string[]} values - The values the script is to read, in the order of its parameters.
 * @returns {string[]} The arguments for `powershell.exe`.
 */
const powershellArguments = (script: string, values: readonly string[]): string[] => [
  ...POWERSHELL_OPTIONS,
  script,
  ...values.map((value) => `v${hexOf(value)}`),
];

/** The UTF-8 bytes of a text as lowercase hexadecimal digits; throws for a text that is no Unicode. */
const hexOf = (text: string): string =>
  encodeURIComponent(text).replace(
    /%([0-9A-F]{2})|[^%]/g,
    (match, pair: string | undefined) => pair?.toLowerCase() ?? match.charCodeAt(0).toString(16).padStart(2, "0"),
  );

/** The text whose UTF-8 bytes are these hexadecimal digits; undefined when they are no UTF-8 text. */
function textOfHex(digits: string): string | undefined {
  try {
    return decodeURIComponent(digits.replace(/../g, (pair) => `%${pair}`));
  } catch {
    return undefined;
  }
}

/**
 * The binary's path a Windows script printed.
 *
 * @param {string} stdout - What the script printed.
 * @returns {string | undefined} The drive path its hexadecimal digits spell; undefined for any other output.
 */
function printedPathOf(stdout: string): string | undefined {
  const digits = stdout.trim();
  if (!/^([0-9a-f]{2})+$/.test(digits)) return undefined;
  const path = textOfHex(digits);
  return path !== undefined && isWindowsAbsolutePath(path) ? path : undefined;
}

/** Herdr's `exec` result as a run's answer. */
const ran = (result: ExecResult): HelperRun => ({
  kind: "ran",
  code: result.code,
  stdout: result.stdout,
  stderr: result.stderr,
});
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
  const text = await host.readTextFile(inBinaries(host, "manifest.json"));
  if (text === null) return undefined;
  try {
    return hashesOf(JSON.parse(text));
  } catch {
    return undefined;
  }
}

/** The own property `key` of a parsed JSON value that is an object; undefined for anything else. */
function member(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

/** The listed targets' hashes of a parsed manifest; undefined when it is for another version or lists no binaries. */
function hashesOf(manifest: unknown): Hashes | undefined {
  const binaries = member(manifest, "binaries");
  if (member(manifest, "version") !== HELPER_VERSION || typeof binaries !== "object" || binaries === null)
    return undefined;
  const hashes: Hashes = {};
  for (const target of TARGET_NAMES) {
    const sha256 = member(member(binaries, target), "sha256");
    if (typeof sha256 === "string" && SHA256_PATTERN.test(sha256)) hashes[target] = sha256;
  }
  return hashes;
}

/**
 * A path inside the app home's folder of this version's binaries and manifest, written with the separator the app home
 * itself is written with: backslashes when it starts at a drive.
 */
function inBinaries(host: HelperHost, ...parts: string[]): string {
  const home = host.appHome();
  const onWindows = WINDOWS_DRIVE_PATH.test(home);
  return [home.replace(onWindows ? /[\\/]+$/ : /\/+$/, ""), "helpers", "reader-helper", HELPER_VERSION, ...parts].join(
    onWindows ? "\\" : "/",
  );
}

/** Where the installer put the binary of one target. */
function binaryPath(host: HelperHost, target: TargetName): string {
  return inBinaries(host, target, target === WINDOWS_TARGET ? "reader-helper.exe" : "reader-helper");
}

/** What a machine runs and the binary it can run: the system tells how it is installed, the target which binary. */
type Machine = { system: MachineSystem | undefined; target: TargetName | undefined };

const UNKNOWN_MACHINE: Machine = { system: undefined, target: undefined };

/** The machine a PowerShell answer such as `Windows_NT X64` describes. */
function windowsMachineOf(answer: string): Machine {
  const cpu = WINDOWS_PROBE_ANSWER.exec(answer.trim())?.[1];
  if (cpu === undefined) return UNKNOWN_MACHINE;
  return { system: "windows", target: cpu === "X64" ? WINDOWS_TARGET : undefined };
}

/**
 * Finds out a machine's system and CPU with no shell: `uname` is started as a program of its own, and where it cannot
 * start, fails, or is the Unix shell that comes with Git for Windows, PowerShell is asked instead.
 *
 * @param {Exec} exec - Herdr's `exec`.
 * @param {string | null} on - The machine to ask; null for this computer.
 * @returns {Promise<Machine>} The machine; its target is undefined for a system or CPU the release has no binary for,
 *   and the whole machine is unknown when neither question gave an answer.
 * @throws {Error} The reason `uname` could not start, when PowerShell could not start either.
 */
async function probeMachine(exec: Exec, on: string | null): Promise<Machine> {
  const options = on === null ? { timeout: PROBE_TIMEOUT_MS } : { on, timeout: PROBE_TIMEOUT_MS };
  let unameDidNotStart: { reason: unknown } | undefined;
  try {
    const answer = await exec("uname", SYSTEM_QUESTION, options);
    if (answer.code === 0 && !WINDOWS_SHELL.test(answer.stdout.trim()))
      return { system: "unix", target: targetOfUname(answer.stdout) };
  } catch (error) {
    unameDidNotStart = { reason: error };
  }
  try {
    const answer = await exec(POWERSHELL, [...POWERSHELL_OPTIONS, WINDOWS_PROBE_SCRIPT], options);
    return answer.code === 0 ? windowsMachineOf(answer.stdout) : UNKNOWN_MACHINE;
  } catch {
    if (unameDidNotStart !== undefined) throw unameDidNotStart.reason;
    return UNKNOWN_MACHINE;
  }
}

/** One machine's system and CPU, asked of it once; a question that could not be asked is asked again next time. */
class MachineProbe {
  private readonly exec: Exec;
  private readonly on: string | null;
  private answer: Promise<Machine> | undefined;

  constructor(exec: Exec, on: string | null) {
    this.exec = exec;
    this.on = on;
  }

  /**
   * @returns {Promise<Machine>} The machine.
   * @throws {Error} When the machine could not be asked.
   */
  ask(): Promise<Machine> {
    this.answer ??= probeMachine(this.exec, this.on).catch((error: unknown) => {
      this.answer = undefined;
      throw error;
    });
    return this.answer;
  }

  /** The machine's system; undefined when it could not be asked or is of neither kind. */
  async system(): Promise<MachineSystem | undefined> {
    try {
      return (await this.ask()).system;
    } catch {
      return undefined;
    }
  }
}

/** Runs the helper from the app home, where the installer put it, on this computer. */
class LocalHelperRunner implements HelperRunner {
  private readonly host: HelperHost;
  private readonly probe: MachineProbe;
  private path: string | undefined;

  constructor(host: HelperHost) {
    this.host = host;
    this.probe = new MachineProbe(host.exec, null);
  }

  system(): Promise<MachineSystem | undefined> {
    return this.probe.system();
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
    const { target } = await this.probe.ask();
    if (target === undefined || hashes[target] === undefined) return unsupported;
    this.path = binaryPath(this.host, target);
    return this.path;
  }
}

/** What a check found: no copy of the helper to run, on a machine that named this target. */
type Missing = { kind: "missing"; target: string };

/** What the runners of one machine share, so a machine is checked, sent to and refused once however many terminals it has. */
type MachineState = {
  /** Asks the machine for its system and CPU once. */
  probe: MachineProbe;
  hashes: Hashes | undefined;
  /** True once a check found the binary on a Unix machine, until a run finds it gone. */
  checked: boolean;
  /** Where the last check or install found the binary on a Windows machine, until a run finds it gone. */
  windowsBinary: string | undefined;
  /** True once the machine said its system or CPU has no binary. */
  noBinary: boolean;
  /** The send and install under way, which a run that needs one waits for. */
  installing: Promise<HelperRun> | undefined;
  /** How many sends and installs have finished, whatever their outcome. */
  installsFinished: number;
  /** Why an install cannot succeed on this machine however often it is sent, once one has said so. */
  installFailure: string | undefined;
};

const newMachineState = (host: HelperHost, machine: string): MachineState => ({
  probe: new MachineProbe(host.exec, machine),
  hashes: undefined,
  checked: false,
  windowsBinary: undefined,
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

  system(): Promise<MachineSystem | undefined> {
    return this.state.probe.system();
  }

  async run(args: string[], options: { timeout: number }): Promise<HelperRun> {
    const state = this.state;
    try {
      if (state.noBinary) return unsupported;
      if (state.installFailure !== undefined) return failed(state.installFailure);
      const machine = await state.probe.ask();
      const system = machine.system;
      if (machine.target === undefined || system === undefined) return this.refuseNoBinary();
      if (state.checked || state.windowsBinary !== undefined) {
        const answer = await this.runChecked(machine, args, options.timeout);
        if (answer !== undefined) return answer;
        state.checked = false;
        state.windowsBinary = undefined;
      }
      state.hashes ??= await readManifest(this.host);
      if (state.hashes === undefined) return failed(NOT_INSTALLED_MESSAGE);
      return await this.checkAndRun(system, state.hashes, args, options.timeout);
    } catch (error) {
      return failed(reasonOf(error));
    }
  }

  /** Runs the binary the earlier check found, without checking it again; undefined when it has gone. */
  private async runChecked(machine: Machine, args: string[], timeout: number): Promise<HelperRun | undefined> {
    if (machine.system === "windows") return this.runInstalled(args, timeout);
    const folders = TARGETS.map((entry) => {
      const sha256 = this.state.hashes?.[entry.target];
      return sha256 === undefined ? "" : `${HELPER_VERSION}-${sha256.slice(0, 16)}`;
    });
    const result = await this.host.exec("sh", ["-c", RUN_SCRIPT, "reader-helper", ...folders, ...args], {
      on: this.machine,
      timeout,
    });
    if (result.code === 126 || result.code === 127) return undefined;
    return this.answerOf(result);
  }

  /**
   * Starts the binary a Windows check or install found. Undefined when the start says the program is not there, since
   * the binary has gone and the caller checks again; any other rejection (a timeout, an unreachable machine) is the
   * run's failure, as on a Unix machine.
   */
  private async runInstalled(args: string[], timeout: number): Promise<HelperRun | undefined> {
    const binary = this.state.windowsBinary;
    if (binary === undefined) return undefined;
    try {
      return await this.startBinary(binary, args, timeout);
    } catch (error) {
      if (PROGRAM_NOT_FOUND.test(reasonOf(error))) return undefined;
      throw error;
    }
  }

  /** Starts a Windows machine's installed binary as a program of its own, with no shell, and remembers where it is. */
  private async startBinary(binary: string, args: string[], timeout: number): Promise<HelperRun> {
    this.state.windowsBinary = binary;
    return ran(await this.host.exec(binary, args, { on: this.machine, timeout }));
  }

  private refuseNoBinary(): HelperRun {
    this.state.noBinary = true;
    return unsupported;
  }

  /**
   * The first exec on the machine, or the first after its copy went missing: checks the copy and runs it. A check
   * that finds no copy checks once more when an install finished since it began, since that install may have put the
   * copy there, and waits for an install still under way; only then does it send.
   */
  private async checkAndRun(
    system: MachineSystem,
    hashes: Hashes,
    args: string[],
    timeout: number,
  ): Promise<HelperRun> {
    const state = this.state;
    const finishedBefore = state.installsFinished;
    const checked =
      system === "windows"
        ? await this.checkOnWindows(hashes, args, timeout)
        : await this.checkOnUnix(hashes, args, timeout);
    if (checked.kind !== "missing") return checked;
    if (state.installFailure !== undefined) return failed(state.installFailure);
    if (state.installing !== undefined) {
      await state.installing;
      return this.checkAndRun(system, hashes, args, timeout);
    }
    if (state.installsFinished !== finishedBefore) return this.checkAndRun(system, hashes, args, timeout);
    const installation = this.sendAndRun(system, hashes, checked.target, args, timeout).finally(() => {
      state.installing = undefined;
      state.installsFinished += 1;
    });
    state.installing = installation;
    return installation;
  }

  /** One `sh` exec that checks the copy and runs it; missing when there is no copy to run, with the target the machine named. */
  private async checkOnUnix(hashes: Hashes, args: string[], timeout: number): Promise<HelperRun | Missing> {
    const given = TARGETS.map((entry) => hashes[entry.target] ?? "");
    const result = await this.host.exec(
      "sh",
      ["-c", CHECK_AND_RUN_SCRIPT, "reader-helper", HELPER_VERSION, ...given, ...args],
      {
        on: this.machine,
        timeout,
      },
    );
    if (result.code === NOT_INSTALLED) return { kind: "missing", target: result.stdout.trim() };
    this.state.checked = result.code !== NO_BINARY;
    return this.answerOf(result);
  }

  /** A PowerShell exec that checks the copy, then the exec that runs it; missing when there is no copy to run. */
  private async checkOnWindows(hashes: Hashes, args: string[], timeout: number): Promise<HelperRun | Missing> {
    const sha256 = hashes[WINDOWS_TARGET];
    if (sha256 === undefined) return this.refuseNoBinary();
    const result = await this.host.exec(
      POWERSHELL,
      powershellArguments(WINDOWS_CHECK_SCRIPT, [HELPER_VERSION, sha256]),
      {
        on: this.machine,
        timeout: timeout + INSTALL_ALLOWANCE_MS,
      },
    );
    if (result.code === NOT_INSTALLED) return { kind: "missing", target: WINDOWS_TARGET };
    if (result.code !== 0)
      return failed(
        `checking the reader helper on ${this.machine} exited with code ${result.code}: ${result.stderr.trim()}`,
      );
    const binary = printedPathOf(result.stdout);
    if (binary === undefined) return failed(`the check on ${this.machine} did not say where the reader helper is`);
    return this.startBinary(binary, args, timeout);
  }

  /** Sends the binary of the machine's target, then installs and runs it. */
  private async sendAndRun(
    system: MachineSystem,
    hashes: Hashes,
    target: string,
    args: string[],
    timeout: number,
  ): Promise<HelperRun> {
    try {
      const known = TARGET_NAMES.find((candidate) => candidate === target);
      const sha256 = known === undefined ? undefined : hashes[known];
      if (known === undefined || sha256 === undefined)
        return failed(`the machine answered with a target this plugin does not know: ${target}`);
      if (!REMOTE_TERMINAL.test(this.terminal) || !this.terminal.startsWith(`${this.machine}/`)) {
        return failed(`cannot send the reader helper: ${this.terminal} is not a terminal of ${this.machine}`);
      }
      const landed = await this.send(binaryPath(this.host, known), system);
      if (typeof landed !== "string") return landed;
      return system === "windows"
        ? await this.installOnWindows(landed, sha256, args, timeout)
        : await this.installOnUnix(landed, sha256, args, timeout);
    } catch (error) {
      return failed(reasonOf(error));
    }
  }

  /** One `sh` exec that installs the landed file and runs it. */
  private async installOnUnix(landed: string, sha256: string, args: string[], timeout: number): Promise<HelperRun> {
    const result = await this.host.exec(
      "sh",
      ["-c", INSTALL_SCRIPT, "reader-helper", landed, sha256, HELPER_VERSION, ...args],
      {
        on: this.machine,
        timeout: timeout + INSTALL_ALLOWANCE_MS,
      },
    );
    const refused = this.refusalOfInstall(result, sha256);
    if (refused !== undefined) return refused;
    this.state.checked = true;
    return ran(result);
  }

  /** A PowerShell exec that installs the landed file, then the exec that runs it. */
  private async installOnWindows(landed: string, sha256: string, args: string[], timeout: number): Promise<HelperRun> {
    const result = await this.host.exec(
      POWERSHELL,
      powershellArguments(WINDOWS_INSTALL_SCRIPT, [landed, sha256, HELPER_VERSION]),
      {
        on: this.machine,
        timeout: timeout + INSTALL_ALLOWANCE_MS,
      },
    );
    const refused = this.refusalOfInstall(result, sha256);
    if (refused !== undefined) return refused;
    if (result.code !== 0)
      return failed(
        `installing the reader helper on ${this.machine} exited with code ${result.code}: ${result.stderr.trim()}`,
      );
    const binary = printedPathOf(result.stdout);
    if (binary === undefined) return failed(`the install on ${this.machine} did not say where the reader helper is`);
    return this.startBinary(binary, args, timeout);
  }

  /** Why the install did not happen, when its exec said so; a failure that stays is remembered. Undefined when it went through. */
  private refusalOfInstall(result: ExecResult, sha256: string): HelperRun | undefined {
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
        return undefined;
    }
  }

  /** Sends one file beside the terminal with `hc put`; the path it landed at on the machine, or the failure. */
  private async send(file: string, system: MachineSystem): Promise<string | HelperRun> {
    const result = await this.host.hc(["put", "--json", this.terminal, file]);
    if (result.code !== 0)
      return failed(`hc put could not send the reader helper to ${this.machine}: ${result.stderr.trim()}`);
    const landed = landedPath(result.stdout, system);
    return landed ?? failed(`hc put did not say where the reader helper landed on ${this.machine}`);
  }

  private answerOf(result: ExecResult): HelperRun {
    if (result.code !== NO_BINARY) return ran(result);
    this.state.noBinary = true;
    return unsupported;
  }
}

/**
 * Whether a path is absolute on Windows: it starts at a drive's root (`C:\` or `C:/`, not `C:name` and not a UNC path)
 * and holds no control character.
 *
 * @param {string} path - The path to test.
 * @returns {boolean} True for an absolute drive path.
 */
export function isWindowsAbsolutePath(path: string): boolean {
  return WINDOWS_DRIVE_PATH.test(path) && !CONTROL_CHARACTER.test(path);
}

/**
 * Where `hc put --json` says the file landed.
 *
 * @param {string} stdout - What `hc put --json` printed.
 * @param {MachineSystem} [system] - The system of the machine the file landed on; without it a path of either system is taken.
 * @returns {string | undefined} The absolute path in its `path` field: one that starts with a slash on a Unix machine,
 *   a drive path on a Windows machine; undefined for any other answer.
 */
export function landedPath(stdout: string, system?: MachineSystem): string | undefined {
  try {
    const parsed: unknown = JSON.parse(stdout);
    const path = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>).path : undefined;
    if (typeof path !== "string") return undefined;
    const unix = system !== "windows" && path.startsWith("/");
    const windows = system !== "unix" && isWindowsAbsolutePath(path);
    return unix || windows ? path : undefined;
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
 * it. Later runs are one exec each, and a run that finds the copy gone checks again. A Windows machine is told from a
 * Unix one by asking it once, with no shell, and has the same steps done by PowerShell execs (a check, an install)
 * and a direct start of the binary, in the user's local application data folder. The runners of one machine's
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
        state = newMachineState(host, target.machine);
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
