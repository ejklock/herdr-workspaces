// The bare name, not node:crypto: Herdr's module host declares "crypto" only, and Node accepts both.
import { createHash, randomBytes } from "crypto";

/** The host's program runner, as far as drawing a diagram needs it. */
export type DiagramExec = (command: string, args?: string[], options?: { timeout?: number }) => Promise<{ code: number; stdout: string; stderr: string }>;

/** The host's guarded file write: a null `expected` creates a new file and rejects when one exists. */
export type DiagramWrite = (path: string, text: string, expected: string | null) => Promise<null>;

/** A drawn picture (its path relative to the app home), a missing `mmdc`, or why drawing failed. */
export type DiagramResult = { kind: "svg"; path: string } | { kind: "missing" } | { kind: "failed"; message: string };

type Ports = { appHome: string; exec: DiagramExec; write: DiagramWrite };

const FOLDER = "editor-preview";
// A first run may start a browser, which is slow.
const DRAW_TIMEOUT_MS = 120_000;

/**
 * The app-home-relative names of a diagram's input and picture: one per theme and source, hex digits only,
 * so the source never steers the path.
 *
 * @param {string} source - The Mermaid text.
 * @param {boolean} dark - Whether the picture is drawn for a dark theme.
 * @returns {{ svg: string; input: string }} The picture's and the input file's names.
 */
export function diagramNames(source: string, dark: boolean): { svg: string; input: string } {
  const hash = String(createHash("sha256").update(`${dark ? "dark" : "default"}\0${source}`).digest("hex"));
  return { svg: `${FOLDER}/mermaid-${hash}.svg`, input: `${FOLDER}/mermaid-${hash}.mmd` };
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A rejection that says the command does not exist, as opposed to one that ran and broke (a timeout, say). */
const NOT_FOUND = /ENOENT|not found|No such file/i;

/** The first non-empty line, trimmed: mmdc's message can be a whole stack trace. */
function firstLine(text: string): string {
  return text.split("\n").map(line => line.trim()).find(line => line !== "") ?? "";
}

/**
 * Builds the function that draws a Mermaid diagram with the local `mmdc`, reusing a picture already on disk.
 *
 * @param {Ports} ports - The app home folder and the host's program runner and guarded file write.
 * @returns {(source: string, dark: boolean) => Promise<DiagramResult>} A function that never rejects; every failure is a result.
 */
export function createDiagramRenderer(ports: Ports): (source: string, dark: boolean) => Promise<DiagramResult> {
  const { appHome, exec, write } = ports;
  const exists = async (path: string): Promise<boolean> => exec("test", ["-f", path]).then(done => done.code === 0, () => false);

  /** Writes the input once; a file left by an earlier run holds the same text, because the name is its hash. */
  const saveInput = async (path: string, source: string): Promise<void> => {
    try {
      await write(path, source, null);
    } catch (error) {
      if (!(await exists(path))) throw error;
    }
  };

  return async (source, dark) => {
    const { svg, input } = diagramNames(source, dark);
    if (await exec("test", ["-s", `${appHome}/${svg}`]).then(done => done.code === 0, () => false)) return { kind: "svg", path: svg };
    try {
      const made = await exec("mkdir", ["-p", "--", `${appHome}/${FOLDER}`]);
      if (made.code !== 0) return { kind: "failed", message: made.stderr.trim() || `mkdir exited with ${made.code}` };
      await saveInput(`${appHome}/${input}`, source);
    } catch (error) {
      return { kind: "failed", message: reason(error) };
    }
    // Drawn under a name of its own, then renamed over the final one, so a reader never sees a half-written picture
    // and a killed mmdc leaves nothing at the final name.
    const staged = `${appHome}/${svg.slice(0, -".svg".length)}.${randomBytes(6).toString("hex")}.svg`;
    const args = ["-i", `${appHome}/${input}`, "-o", staged, "-t", dark ? "dark" : "default", "-b", "transparent"];
    let drawn: Awaited<ReturnType<DiagramExec>>;
    try {
      drawn = await exec("mmdc", args, { timeout: DRAW_TIMEOUT_MS });
    } catch (error) {
      const message = reason(error);
      return NOT_FOUND.test(message) ? { kind: "missing" } : { kind: "failed", message: firstLine(message) || "mmdc did not run" };
    }
    if (drawn.code === 127) return { kind: "missing" };
    if (drawn.code !== 0) return { kind: "failed", message: firstLine(drawn.stderr) || firstLine(drawn.stdout) || `mmdc exited with ${drawn.code}` };
    try {
      const moved = await exec("mv", ["-f", "--", staged, `${appHome}/${svg}`]);
      if (moved.code !== 0) return { kind: "failed", message: firstLine(moved.stderr) || `mv exited with ${moved.code}` };
    } catch (error) {
      return { kind: "failed", message: reason(error) };
    }
    return { kind: "svg", path: svg };
  };
}
