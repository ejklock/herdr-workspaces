// The editor's one file write that is not Herdr's guarded text write: bytes to a file on this computer, for the copy of an image the
// host draws from the app's own folder.
import { writeFile } from "fs/promises";

/**
 * Writes bytes to a file on this computer, replacing what is there.
 *
 * @param {string} path - The file to write.
 * @param {Uint8Array} bytes - What the file is to hold.
 * @returns {Promise<void>} Settles once written; rejects when the file cannot be written.
 */
export const writeLocalFile = (path: string, bytes: Uint8Array): Promise<void> => writeFile(path, bytes);
