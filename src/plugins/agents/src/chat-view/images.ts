// The pictures of a conversation, brought from the transcript to where Herdr can draw them. Herdr draws only a file in
// the app's own folder and lets a mod write only text, so a picture's base64 text is read from the transcript by the
// reader helper (on the agent's machine, when that is another one), written as text files into the app home and
// decoded there by `base64`. The file is named by what it holds: Herdr keeps the first picture a path drew, so a name
// must never stand for two pictures. It knows no gpui: the commands of the chat's program ask it for pictures, and the
// adapter that runs them is told the state of each.
import {
  projectsRootOf,
  type Exec,
  type HelperRunners,
  type HelperTarget,
  type ImageReference,
} from "@herdr-ade/agent-port";
import { bytesOfBase64, imageSize, type ImageSize } from "#ui/images/image-size.ts";

/** Where a conversation's pictures lie: the terminal whose agent wrote the transcript, and the transcript's path. */
export type ImageSource = { target: HelperTarget; transcript: string };

/** What a picture is now: being fetched, ready to draw from `path` (relative to the app home), or why it is not shown. */
export type ImageState =
  | { kind: "loading" }
  | { kind: "ready"; path: string; size: ImageSize | undefined }
  | { kind: "failed"; reason: string };

/** What the store reaches outside the process through. */
export type ImageHost = {
  /** The helper runners: the helper of the source's terminal reads the transcript, and this computer's tells its system. */
  runners: HelperRunners;
  /** Runs a program on this computer. */
  exec: Exec;
  /** Writes UTF-8 text of at most 1 MiB; a path that exists is refused unless `expected` is its text. */
  writeTextFile(path: string, text: string, expected: string | null): Promise<null>;
  /** The app's folder, an absolute path. */
  appHome(): string;
  /** A fresh name part that no other call, in any chat view, gets. */
  token(): string;
};

/** The most characters the helper prints in one call. */
const CHUNK_CHARS = 4 * 1024 * 1024;
/** The most characters one text file takes: `writeTextFile` stops at 1 MiB. */
const PART_CHARS = 1_000_000;
const MAX_DECODED_BYTES = 20 * 1024 * 1024;
/** How much text is decoded to read the picture's size; a multiple of four, so it ends between two groups. */
const HEADER_CHARS = 64 * 1024;
const HELPER_TIMEOUT_MS = 60_000;
const EXEC_TIMEOUT_MS = 60_000;
const CACHE_FOLDER = "cache/chat-images";
const PARTS_FOLDER = "cache/chat-image-parts";
const GROUP = 4;
const BASE64_TEXT = /^[A-Za-z0-9+/]+={0,2}$/;

const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/gif": "gif",
  "image/webp": "webp",
};

/**
 * Joins the text files, decodes them into `$1` through a temporary file beside it that is moved into place, so a
 * picture is whole or absent, and removes the text files whether or not it worked. `base64 -d` is GNU's and
 * BusyBox's, `-D` an older macOS's.
 */
const DECODE = [
  "dest=$1; shift; tmp=$dest.$$",
  'if mkdir -p "${dest%/*}" && { cat "$@" | base64 -d > "$tmp" 2>/dev/null || cat "$@" | base64 -D > "$tmp"; } && [ -s "$tmp" ] && mv "$tmp" "$dest"; then status=0; else status=1; fi',
  'rm -f "$tmp" "$@"',
  "exit $status",
].join("\n");

/** Removes pictures more than a week (10,080 minutes) old and text files left by a fetch that was cut off, more than an hour old. */
const CLEAN =
  'find "$1" -type f -mmin +10080 -delete 2>/dev/null; find "$2" -type f -mmin +60 -delete 2>/dev/null; exit 0';

/** A step of a fetch: its value, or why the picture is not shown. */
type Step<T> = { kind: "done"; value: T } | { kind: "failed"; reason: string };

const done = <T>(value: T): Step<T> => ({ kind: "done", value });
const failed = (reason: string): { kind: "failed"; reason: string } => ({ kind: "failed", reason });
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
/** What a step left undone by a close answers, which its store tells to no one. */
const CLOSED = failed("the store is closed");
const firstLine = (text: string): string => text.trim().split("\n")[0] ?? "";

/**
 * What identifies a picture within one transcript.
 *
 * @param {ImageReference} reference - A picture's reference.
 * @returns {string} The line and the byte range of its text, which no other picture shares.
 */
export const imageKey = (reference: ImageReference): string => `${reference.line}:${reference.start}:${reference.end}`;

/**
 * The 64-bit FNV-1a hash of a text's character codes, which must be below 256, as sixteen hexadecimal digits. The
 * 64-bit product is made from two 32-bit halves, since the mod runtime's support for big integers is not known.
 */
function hashOf(text: string): string {
  let high = 0xcbf29ce4;
  let low = 0x84222325;
  for (let at = 0; at < text.length; at += 1) {
    low = (low ^ text.charCodeAt(at)) >>> 0;
    const product = low * 0x1b3;
    high = (Math.imul(high, 0x1b3) + Math.floor(product / 0x100000000) + ((low << 8) >>> 0)) >>> 0;
    low = product >>> 0;
  }
  return high.toString(16).padStart(8, "0") + low.toString(16).padStart(8, "0");
}

/** The size in bytes of what base64 text spells. */
const decodedSizeOf = (text: string): number =>
  (text.length / GROUP) * 3 - (text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0);

/**
 * Fetches one picture at a time into the app home; its answers are states, and it never rejects. Once its store is
 * closed it asks for no piece and starts no write, no decode and no removal of files it never wrote.
 */
class PictureFetcher {
  private readonly host: ImageHost;
  private readonly source: ImageSource;
  private readonly isClosed: () => boolean;
  private onWindows: Promise<boolean> | undefined;

  constructor(host: ImageHost, source: ImageSource, isClosed: () => boolean) {
    this.host = host;
    this.source = source;
    this.isClosed = isClosed;
  }

  /**
   * @param {ImageReference} reference - The picture to bring.
   * @returns {Promise<ImageState>} Ready with the picture's path under the app home, or failed with the reason.
   */
  async fetch(reference: ImageReference): Promise<ImageState> {
    try {
      return await this.bring(reference);
    } catch (error) {
      return failed(reasonOf(error));
    }
  }

  private async bring(reference: ImageReference): Promise<ImageState> {
    const extension = EXTENSIONS[reference.mediaType];
    if (extension === undefined) return failed("format not shown");
    if (reference.bytes > MAX_DECODED_BYTES) return failed("too large to show");
    if (await this.isWindows()) return failed("images are not shown on Windows yet");
    if (this.isClosed()) return CLOSED;
    const text = await this.readText(reference);
    if (text.kind === "failed") return text;
    if (!BASE64_TEXT.test(text.value) || text.value.length % GROUP !== 0)
      return failed("the text of the image is not base64");
    const size = imageSize(bytesOfBase64(text.value.slice(0, HEADER_CHARS)));
    const path = `${CACHE_FOLDER}/${hashOf(text.value)}-${decodedSizeOf(text.value)}.${extension}`;
    const kept = await this.keep(text.value, `${this.host.appHome()}/${path}`);
    return kept.kind === "failed" ? kept : { kind: "ready", path, size };
  }

  /** Decodes the text into `file`, unless the cache holds that picture already. */
  private async keep(text: string, file: string): Promise<Step<undefined>> {
    if ((await this.host.exec("test", ["-s", file], { timeout: EXEC_TIMEOUT_MS })).code === 0) return done(undefined);
    if (this.isClosed()) return CLOSED;
    return this.decode(text, file);
  }

  /** Whether this computer is Windows, asked once; a computer that cannot say is tried like any other. */
  private isWindows(): Promise<boolean> {
    const own = this.host.runners.runnerFor({ terminal: this.source.target.terminal, machine: null, local: true });
    this.onWindows ??= (own.system?.() ?? Promise.resolve(undefined)).then(
      (system) => system === "windows",
      () => false,
    );
    return this.onWindows;
  }

  /** The picture's base64 text, read from the transcript in calls of the helper's size. */
  private async readText(reference: ImageReference): Promise<Step<string>> {
    const { target, transcript } = this.source;
    const root = projectsRootOf(transcript);
    if (root === undefined) return failed("the transcript is not one the reader can read");
    const runner = this.host.runners.runnerFor(target);
    const pieces: string[] = [];
    for (let from = reference.start; from < reference.end; from += CHUNK_CHARS) {
      const to = Math.min(reference.end, from + CHUNK_CHARS);
      const run = await runner.run(["image", root, transcript, String(from), String(to)], {
        timeout: HELPER_TIMEOUT_MS,
      });
      if (this.isClosed()) return CLOSED;
      if (run.kind !== "ran") return failed(run.message);
      if (run.code !== 0) return failed(`the reader helper stopped with status ${run.code}: ${firstLine(run.stderr)}`);
      if (run.stdout.length !== to - from) return failed("the reader's answer is not the range asked for");
      pieces.push(run.stdout);
    }
    return done(pieces.join(""));
  }

  /** Writes the text as files of at most `PART_CHARS` and decodes them into `file`, leaving no text file behind. */
  private async decode(text: string, file: string): Promise<Step<undefined>> {
    const folder = `${this.host.appHome()}/${PARTS_FOLDER}`;
    const token = this.host.token();
    const parts: string[] = [];
    try {
      for (let at = 0; at < text.length && !this.isClosed(); at += PART_CHARS) {
        const part = `${folder}/${token}-${parts.length}.b64`;
        parts.push(part);
        await this.host.writeTextFile(part, text.slice(at, at + PART_CHARS), null);
      }
    } catch (error) {
      await this.removeParts(parts);
      return failed(`could not write the image: ${reasonOf(error)}`);
    }
    if (this.isClosed()) {
      await this.removeParts(parts);
      return CLOSED;
    }
    try {
      const run = await this.host.exec("sh", ["-c", DECODE, "sh", file, ...parts], { timeout: EXEC_TIMEOUT_MS });
      if (run.code === 0) return done(undefined);
      return failed(`could not decode the image: ${firstLine(run.stderr) || `status ${run.code}`}`);
    } catch (error) {
      await this.removeParts(parts);
      return failed(`could not decode the image: ${reasonOf(error)}`);
    }
  }

  private async removeParts(parts: readonly string[]): Promise<void> {
    await this.host.exec("rm", ["-f", ...parts], { timeout: EXEC_TIMEOUT_MS }).catch(() => undefined);
  }
}

/**
 * The pictures of one conversation: each picture asked for is brought one at a time, in the order asked, and its state
 * can be read at any moment.
 */
export class ImageStore {
  private readonly fetcher: PictureFetcher;
  private readonly changed: (key: string, state: ImageState) => void;
  private readonly states = new Map<string, ImageState>();
  private queue: Promise<void> = Promise.resolve();
  private closed = false;

  /**
   * @param {ImageHost} host - What lies outside the process.
   * @param {ImageSource} source - The conversation's terminal and transcript.
   * @param {(key: string, state: ImageState) => void} changed - Called with a picture's key and state when it moves to
   *   ready or failed, or back to loading by a retry.
   */
  constructor(host: ImageHost, source: ImageSource, changed: (key: string, state: ImageState) => void) {
    this.fetcher = new PictureFetcher(host, source, () => this.closed);
    this.changed = changed;
  }

  /**
   * Starts bringing a picture unless that was started already. It does not call `changed`, which tells only of a change
   * of a picture already asked for.
   *
   * @param {ImageReference} reference - The picture.
   */
  request(reference: ImageReference): void {
    const key = imageKey(reference);
    if (this.states.has(key)) return;
    this.states.set(key, { kind: "loading" });
    this.enqueue(reference, key);
  }

  /**
   * Brings a picture that failed once more.
   *
   * @param {ImageReference} reference - The picture; nothing happens unless it is a failed one of an open store.
   */
  retry(reference: ImageReference): void {
    const key = imageKey(reference);
    if (this.closed || this.states.get(key)?.kind !== "failed") return;
    const loading: ImageState = { kind: "loading" };
    this.states.set(key, loading);
    this.changed(key, loading);
    this.enqueue(reference, key);
  }

  /**
   * @param {ImageReference} reference - A picture.
   * @returns {ImageState} Where it is; loading for a picture that was not asked for.
   */
  stateOf(reference: ImageReference): ImageState {
    return this.states.get(imageKey(reference)) ?? { kind: "loading" };
  }

  /**
   * Ends the store: pictures that were waiting for their turn are not brought, the one being brought gets no further
   * piece, write or decode, and nothing calls `changed` again.
   *
   * @returns {Promise<void>} Resolves once the fetch that was running has ended, after which the store leaves the app
   *   home alone.
   */
  close(): Promise<void> {
    this.closed = true;
    return this.queue;
  }

  private enqueue(reference: ImageReference, key: string): void {
    this.queue = this.queue.then(async () => {
      if (this.closed) return;
      const state = await this.fetcher.fetch(reference);
      if (this.closed) return;
      this.states.set(key, state);
      this.changed(key, state);
    });
  }
}

/**
 * Removes the pictures of the cache that are a week old and the text files that a cut-off fetch left. A picture still
 * on screen keeps showing, since Herdr keeps the picture a path drew. Never rejects: a computer with no `sh` has no cache.
 *
 * @param {Pick<ImageHost, "exec" | "appHome">} host - Runs a program on this computer, and its app home.
 * @returns {Promise<void>} Resolves when the cleaning ended, or could not run.
 */
export async function cleanImageCache(host: Pick<ImageHost, "exec" | "appHome">): Promise<void> {
  const home = host.appHome();
  await host
    .exec("sh", ["-c", CLEAN, "sh", `${home}/${CACHE_FOLDER}`, `${home}/${PARTS_FOLDER}`], { timeout: EXEC_TIMEOUT_MS })
    .catch(() => undefined);
}
