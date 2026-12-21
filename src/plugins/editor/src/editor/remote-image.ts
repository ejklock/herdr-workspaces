// Brings an image's bytes from another machine to this computer, so the host can draw it from the app home.
import { Buffer } from "buffer";
import type { Exec, ExecResult } from "../kernel/exec.ts";

/** What fetching an image needs from the host: a command runner and a local file writer. */
export type RemoteImageHost = { exec: Exec; writeFile: (path: string, contents: Uint8Array) => Promise<void> };

/** Which image to fetch: its path on `machine`, and the local file its bytes go to. */
export type RemoteImage = { machine: string; path: string; target: string };

/**
 * The largest image fetched, in bytes: its base64 (4 characters per 3 bytes, plus line breaks)
 * stays under the 8 MiB of output the host's exec keeps.
 */
const LIMIT = 6_000_000;

/** How long the fetch may take, in ms: 6 MB of image is about 8 MB of base64, which a link of 70 KB/s carries in two minutes. */
const FETCH_TIMEOUT_MS = 120_000;

/**
 * Prints the file's size on the first line, then, within the limit, the file as base64.
 * The path and the limit arrive as $1 and $2, so no path is ever read as shell text.
 * `base64 < file` with no flags is the form GNU, busybox and macOS share.
 */
const SCRIPT =
  'size=$(wc -c < "$1") || exit 1; size=$((size)); echo "$size"; [ "$size" -le "$2" ] || exit 0; base64 < "$1"';

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * Decodes standard base64 with its padding; `Buffer.from` does not reject text that is not base64, so the text is checked first.
 *
 * @param {string} text - Base64 with every whitespace already removed.
 * @returns {Uint8Array | undefined} The decoded bytes, or undefined when the text is not base64.
 */
function decodeBase64(text: string): Uint8Array | undefined {
  if (text.length % 4 !== 0 || !BASE64.test(text)) return undefined;
  return Buffer.from(text, "base64");
}

/** The image's bytes the script printed, or why they cannot be used. */
type Reply = { bytes: Uint8Array } | { notice: string };

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Reads what the script printed: the size line, then the base64 of exactly that many bytes.
 *
 * @param {string} stdout - The script's standard output.
 * @param {(why: string) => string} failed - Turns a reason into the notice naming the machine.
 * @returns {Reply} The decoded bytes, or the notice saying why they cannot be shown.
 */
function readReply(stdout: string, failed: (why: string) => string): Reply {
  const lineEnd = stdout.indexOf("\n");
  const size = Number(stdout.slice(0, lineEnd));
  if (lineEnd < 0 || !Number.isSafeInteger(size))
    return { notice: failed("the machine did not report the file's size") };
  if (size > LIMIT) return { notice: `The image is ${size} bytes, over the ${LIMIT / 1_000_000} MB preview limit` };
  // GNU base64 wraps its output at 76 columns.
  const bytes = decodeBase64(stdout.slice(lineEnd + 1).replace(/\s/g, ""));
  if (bytes === undefined) return { notice: failed("the machine sent something that is not base64") };
  return bytes.length === size ? { bytes } : { notice: failed(`${bytes.length} of ${size} bytes arrived`) };
}

/**
 * Reads an image on another machine through one exec there and writes its bytes to a local file.
 *
 * @param {RemoteImageHost} host - The exec that reaches the machine and the writer of the local copy.
 * @param {RemoteImage} image - The machine, the image's path there, and the local file to write.
 * @returns {Promise<string | undefined>} A notice saying why nothing was written, or undefined once the copy is written.
 */
export async function fetchRemoteImage(host: RemoteImageHost, image: RemoteImage): Promise<string | undefined> {
  const failed = (why: string): string => `Could not read the image on ${image.machine}: ${why}`;
  let done: ExecResult;
  try {
    done = await host.exec("sh", ["-c", SCRIPT, "sh", image.path, String(LIMIT)], {
      on: image.machine,
      timeout: FETCH_TIMEOUT_MS,
    });
  } catch (error) {
    return failed(messageOf(error));
  }
  if (done.code !== 0) return failed(done.stderr.trim() || `the command exited with ${done.code}`);
  const reply = readReply(done.stdout, failed);
  if ("notice" in reply) return reply.notice;
  try {
    await host.writeFile(image.target, reply.bytes);
  } catch (error) {
    return `Could not save the image's copy: ${messageOf(error)}`;
  }
  return undefined;
}
