// Writes a text file on another machine through one exec there, only when the file still holds the text that was read.
import { Buffer } from "buffer";
import type { Exec, ExecResult } from "@herdr-ade/kernel";

/** The largest text edited on another machine, in UTF-8 bytes: its base64 travels in the arguments of one command. */
export const REMOTE_EDIT_LIMIT = 256 * 1024;

/** One argument is at most this many base64 characters; Linux refuses a single argument over 128 KiB. */
const CHUNK_SIZE = 64 * 1024;

/** How long the write may take, in ms. */
const WRITE_TIMEOUT_MS = 60_000;

/** The exit code of the script when the file is not what the caller expected. */
const CONFLICT_EXIT = 75;

/**
 * Replaces the file with the text carried in the arguments, when the file still matches the expected checksum.
 * Arguments: $1 the path, $2 the POSIX `cksum` line of the expected text (empty: the file must be absent), then the
 * base64 chunks, joined by `printf %s "$@"` so a chunk edge needs no alignment.
 * A relative path gets `./` so a leading dash is never read as an option; a link is followed so it stays a link.
 * The text goes to a temporary file beside the target, which takes the target's mode (GNU `stat -c`, else BSD `stat -f`;
 * a new file gets what the umask allows) before the target is compared, so that `mv` alone replaces the target, in one step.
 * A target that cannot be summed (unreadable, or a folder) is a failure, never a conflict. The temporary file is removed when
 * the script ends or is stopped by HUP, INT or TERM; the traps are set before the file is made, so a stop in between leaves none. `cksum`, `mktemp`, `readlink -f` and `base64 -d` are what GNU, busybox
 * and macOS share, `readlink -f` from macOS 12.3 and `base64 -d` from macOS 13.
 */
const SCRIPT = [
  "path=$1; want=$2; shift 2; case $path in /*) ;; *) path=./$path ;; esac",
  'if [ -L "$path" ]; then real=$(readlink -f "$path" && echo x) || exit 1; path=${real%?x}; fi',
  'tmp=; trap \'rm -f "$tmp"\' EXIT; trap "exit 1" HUP INT TERM',
  'tmp=$(mktemp "$path.XXXXXX") || exit 1',
  'printf %s "$@" | base64 -d > "$tmp" || exit 1',
  'if [ -e "$path" ]; then',
  '  have=1; mode=$(stat -c %a "$path" 2>/dev/null || stat -f %Lp "$path") || exit 1',
  "else",
  "  have=; mode=$(printf %o $((0666 & ~$(umask))))",
  "fi",
  'chmod "$mode" "$tmp" || exit 1',
  'if [ -n "$have" ]; then',
  '  sum=$(cksum < "$path") || exit 1',
  `  [ "$sum" = "$want" ] || exit ${CONFLICT_EXIT}`,
  "else",
  `  [ -z "$want" ] || exit ${CONFLICT_EXIT}`,
  "fi",
  'mv "$tmp" "$path"',
].join("\n");

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let crc = index << 24;
  for (let bit = 0; bit < 8; bit++) crc = crc & 0x80000000 ? (crc << 1) ^ 0x04c11db7 : crc << 1;
  return crc >>> 0;
});

function crcStep(crc: number, byte: number): number {
  return (((crc << 8) >>> 0) ^ (CRC_TABLE[((crc >>> 24) ^ byte) & 0xff] ?? 0)) >>> 0;
}

/**
 * The line POSIX `cksum` prints for the UTF-8 bytes of a text: the CRC, a space, then the byte count.
 *
 * @param {string} text - The text whose bytes are summed.
 * @returns {string} For example `1219131554 3` for `abc`.
 */
export function posixCksum(text: string): string {
  const bytes = Buffer.from(text, "utf8");
  let crc = 0;
  for (const byte of bytes) crc = crcStep(crc, byte);
  for (let length = bytes.length; length > 0; length = Math.floor(length / 256)) crc = crcStep(crc, length % 256);
  return `${~crc >>> 0} ${bytes.length}`;
}

/** What to write: the file's path on `machine`, the new text, and the text the file must still hold (null: it must not exist). */
export type RemoteWrite = { machine: string; path: string; text: string; expected: string | null };

/** Whether the file was replaced, or was not what the caller expected and is left untouched. */
export type RemoteWriteResult = "written" | "conflict";

function chunksOf(text: string): string[] {
  const encoded = Buffer.from(text, "utf8").toString("base64");
  const chunks: string[] = [];
  for (let start = 0; start < encoded.length; start += CHUNK_SIZE)
    chunks.push(encoded.slice(start, start + CHUNK_SIZE));
  return chunks;
}

/**
 * Writes the text to the file on another machine through one exec there.
 *
 * @param {Exec} exec - The command runner that reaches the machine.
 * @param {RemoteWrite} write - The machine, the path there, the new text and the text the file must still hold.
 * @returns {Promise<RemoteWriteResult>} "written" once the file holds the text; "conflict" when it did not hold the expected text.
 * @throws {Error} When the machine cannot be reached or the command fails, with the reason it gave.
 */
export async function writeRemoteText(exec: Exec, write: RemoteWrite): Promise<RemoteWriteResult> {
  const expected = write.expected === null ? "" : posixCksum(write.expected);
  const done: ExecResult = await exec("sh", ["-c", SCRIPT, "sh", write.path, expected, ...chunksOf(write.text)], {
    on: write.machine,
    timeout: WRITE_TIMEOUT_MS,
  });
  if (done.code === 0) return "written";
  if (done.code === CONFLICT_EXIT) return "conflict";
  throw new Error(done.stderr.trim() || `the command exited with ${done.code}`);
}
