import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * The folder the tests build the reader helper into. It is named from the crate's absolute path, so each checkout of
 * the repository has its own folder: a build from another checkout's older source is never reused, and the same
 * checkout keeps cargo's cache between runs.
 */
export function helperTargetDir(crate: string): string {
  const key = createHash("sha256").update(crate).digest("hex").slice(0, 12);
  return join(tmpdir(), `herdr-agents-follow-helper-target-${process.getuid?.() ?? 0}-${key}`);
}
