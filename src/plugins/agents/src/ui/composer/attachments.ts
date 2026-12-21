// The files attached to a message: which ones the chip list takes, what a chip says, how the files go into the message
// and how a file's size is read. It imports nothing from Herdr or gpui, so the composer and the view share it.
import type { Exec } from "@herdr-ade/agent-port";

const KILOBYTE = 1024;
const MEGABYTE = KILOBYTE * KILOBYTE;

/** The largest file a message takes, in bytes. */
export const MAX_FILE_BYTES = 20 * MEGABYTE;

/** The most files one message takes. */
export const MAX_ATTACHMENTS = 10;

/** How long reading one file's size may take, in milliseconds. */
const SIZE_TIMEOUT_MS = 10_000;

const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set(["png", "jpg", "jpeg", "gif", "webp"]);

/** One chip: a file on this computer waiting to go with the next message. */
export type Attachment = {
  /** The file's absolute path on this computer. */
  path: string;
  /** The file's name, as the chip shows it. */
  name: string;
  /** The file's size in bytes. */
  size: number;
  /** Whether the file is a picture, so its chip shows the picture icon: true for a png, jpg, jpeg, gif or webp. */
  image: boolean;
};

/** What adding a file came to: the chips now, and why the file was left out; undefined when it was added. */
export type Added = { chips: readonly Attachment[]; refusal: string | undefined };

const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

const isImage = (name: string): boolean => {
  const dot = name.lastIndexOf(".");
  return dot > 0 && IMAGE_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
};

/**
 * Adds a file to the chips unless it is unreadable, too large, already attached or one too many.
 *
 * @param {readonly Attachment[]} chips - The chips so far.
 * @param {{path: string, size: number | undefined}} file - The file's absolute path and its size in bytes; undefined when the size could not be read.
 * @returns {Added} The chips with the file last, or the same chips and the reason the file was left out.
 */
export function addAttachment(chips: readonly Attachment[], file: { path: string; size: number | undefined }): Added {
  const name = nameOf(file.path);
  const refuse = (refusal: string): Added => ({ chips, refusal });
  if (file.size === undefined) return refuse(`${name} could not be read`);
  if (file.size > MAX_FILE_BYTES) return refuse(`${name} is over ${MAX_FILE_BYTES / MEGABYTE} MB`);
  if (chips.some((chip) => chip.path === file.path)) return refuse(`${name} is already attached`);
  if (chips.length >= MAX_ATTACHMENTS) return refuse(`At most ${MAX_ATTACHMENTS} files can be attached`);
  return { chips: [...chips, { path: file.path, name, size: file.size, image: isImage(name) }], refusal: undefined };
}

/**
 * @param {readonly Attachment[]} chips - The chips so far.
 * @param {string} path - The path of the chip to drop.
 * @returns {readonly Attachment[]} The chips without that one; the same chips when none has the path.
 */
export function removeAttachment(chips: readonly Attachment[], path: string): readonly Attachment[] {
  return chips.filter((chip) => chip.path !== path);
}

/**
 * The text that goes to the agent: the draft, a blank line, then each path on its own line. With no draft it is the
 * paths alone; with no paths it is the draft as typed.
 *
 * @param {string} draft - What the person typed.
 * @param {readonly string[]} paths - The path of each file where the agent can read it.
 * @returns {string} The message.
 */
export function messageOf(draft: string, paths: readonly string[]): string {
  if (paths.length === 0) return draft;
  const list = paths.join("\n");
  return draft.trim() === "" ? list : `${draft.trimEnd()}\n\n${list}`;
}

/**
 * @param {number} bytes - A size in bytes.
 * @returns {string} The size in words: bytes below a kilobyte, else kilobytes or megabytes with one decimal.
 */
export function sizeLabel(bytes: number): string {
  if (bytes < KILOBYTE) return `${bytes} B`;
  if (bytes < MEGABYTE) return `${(bytes / KILOBYTE).toFixed(1)} KB`;
  return `${(bytes / MEGABYTE).toFixed(1)} MB`;
}

/**
 * Reads a file's size with `wc -c`, which every system the app runs on has.
 *
 * @param {Exec} exec - Runs a program on this computer.
 * @param {string} path - The file's absolute path.
 * @returns {Promise<number | undefined>} The size in bytes; undefined when the file cannot be read or is a folder.
 */
export async function fileSize(exec: Exec, path: string): Promise<number | undefined> {
  try {
    const answer = await exec("wc", ["-c", "--", path], { timeout: SIZE_TIMEOUT_MS });
    const count = /^\s*(\d+)\b/.exec(answer.stdout)?.[1];
    return answer.code === 0 && count !== undefined ? Number(count) : undefined;
  } catch {
    return undefined;
  }
}
