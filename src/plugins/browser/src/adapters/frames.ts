// The screencast frames on disk: each copy writes `<token>-f<n>.jpg` files under the mod's folder in the app home, where the
// host's image loader finds them, and removes only its own.
import { mkdir, readdir, unlink, writeFile } from "fs/promises";
import { Buffer } from "buffer";
import { framesOf } from "#pane/claims.ts";
import type { FramesPort } from "#pane/controller.ts";

/**
 * The folder the frames are written to.
 *
 * @param {string} appHome - The window's app home.
 * @returns {string} The mod's frames folder under it.
 */
export function framesFolder(appHome: string): string {
  return `${appHome}/mods/browser/.frames`;
}

/**
 * Removes frame files by name, each one even when another fails or is gone already.
 *
 * @param {string} folder - The frames folder.
 * @param {readonly string[]} names - The files to remove.
 * @returns {Promise<unknown>} Settles once every removal was tried.
 */
function unlinkFrames(folder: string, names: readonly string[]): Promise<unknown> {
  return Promise.all(names.map((name) => unlink(`${folder}/${name}`).catch(() => undefined)));
}

/**
 * The names of the files in the frames folder; none when the folder is missing.
 *
 * @param {string} folder - The frames folder.
 * @returns {Promise<string[]>} The file names.
 */
export function listFrames(folder: string): Promise<string[]> {
  return readdir(folder);
}

/**
 * Removes every frame one copy wrote, and no other copy's.
 *
 * @param {string} folder - The frames folder.
 * @param {string} token - The copy's token.
 * @returns {Promise<void>} Settles once the copy's frames are gone.
 */
export async function removeFramesOf(folder: string, token: string): Promise<void> {
  const entries = await readdir(folder).catch(() => []);
  await unlinkFrames(folder, framesOf(entries, token));
}

/**
 * The frames port of one copy: writes the decoded JPEG a frame carries, removes a frame, and clears the copy's frames.
 *
 * @param {() => string} folder - The frames folder, read when it is used.
 * @param {string} token - The copy's token.
 * @returns {FramesPort} The port the browser session writes frames through.
 */
export function framesPort(folder: () => string, token: string): FramesPort {
  const pathOf = (name: string): string => `${folder()}/${name}`;
  return {
    write: async (name, base64) => {
      await mkdir(folder(), { recursive: true });
      await writeFile(pathOf(name), Buffer.from(base64, "base64"));
    },
    remove: async (name) => {
      await unlink(pathOf(name)).catch(() => undefined);
    },
    clearAll: () => removeFramesOf(folder(), token),
  };
}
