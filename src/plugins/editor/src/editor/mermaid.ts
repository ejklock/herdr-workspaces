// The bare name, not node:crypto: Herdr's module host declares "crypto" only, and Node accepts both.
import { createHash, randomBytes } from "crypto";
import type { Exec } from "../kernel/exec.ts";

/** The host's program runner, as far as drawing a diagram needs it. */
export type DiagramExec = Exec;

/** The host's guarded file write: a null `expected` creates a new file and rejects when one exists. */
export type DiagramWrite = (path: string, text: string, expected: string | null) => Promise<null>;

/** A drawn picture (its path relative to the app home), a missing `mmdc`, or why drawing failed. */
export type DiagramResult = { kind: "svg"; path: string } | { kind: "missing" } | { kind: "failed"; message: string };

type Ports = { appHome: string; exec: DiagramExec; write: DiagramWrite };

const FOLDER = "editor-preview";
// A first run may start a browser, which is slow.
const DRAW_TIMEOUT_MS = 120_000;

/**
 * The app-home-relative names of a diagram's input, configuration and picture: one per configuration and source,
 * hex digits only, so the source never steers the path.
 *
 * @param {string} source - The Mermaid text.
 * @param {Record<string, string>} palette - The app's color names mapped to hex values.
 * @param {string} [fontFamily] - The face the labels use.
 * @returns {{ svg: string; input: string; config: string }} The picture's, the input's and the configuration's names.
 */
export function diagramNames(
  source: string,
  palette: Record<string, string>,
  fontFamily?: string,
): { svg: string; input: string; config: string } {
  const hash = String(
    createHash("sha256")
      .update(`${JSON.stringify(diagramConfig(palette, fontFamily))}\0${source}`)
      .digest("hex"),
  );
  return {
    svg: `${FOLDER}/mermaid-${hash}.svg`,
    input: `${FOLDER}/mermaid-${hash}.mmd`,
    config: `${FOLDER}/mermaid-${hash}.json`,
  };
}

/** Mermaid's configuration file: text labels (the host's SVG renderer draws no foreignObject) and colors on the `base` theme. */
export type DiagramConfig = {
  htmlLabels: false;
  flowchart: { htmlLabels: false };
  theme: "base";
  themeVariables: Record<string, string>;
};

/** Each Mermaid theme variable and the palette color it takes. */
const VARIABLES: ReadonlyArray<readonly [string, string]> = [
  ["primaryColor", "raised"],
  ["primaryBorderColor", "border"],
  ["primaryTextColor", "foreground"],
  ["textColor", "foreground"],
  ["lineColor", "dim"],
  ["secondaryColor", "surface"],
  ["tertiaryColor", "background"],
  ["mainBkg", "raised"],
  ["nodeBorder", "border"],
  ["clusterBkg", "surface"],
  ["edgeLabelBackground", "background"],
  ["noteBkgColor", "surface"],
  ["noteTextColor", "foreground"],
  ["noteBorderColor", "border"],
];

/**
 * Builds the Mermaid configuration that draws a diagram in the app's colors.
 *
 * @param {Record<string, string>} palette - The app's color names mapped to hex values; a missing name leaves its variables out.
 * @param {string} [fontFamily] - The face the labels use; left out when absent.
 * @returns {DiagramConfig} The configuration, ready to be written as JSON.
 */
export function diagramConfig(palette: Record<string, string>, fontFamily?: string): DiagramConfig {
  const themeVariables: Record<string, string> = { background: "transparent" };
  for (const [variable, color] of VARIABLES) {
    const value = palette[color];
    if (value !== undefined) themeVariables[variable] = value;
  }
  if (fontFamily) themeVariables["fontFamily"] = fontFamily;
  return { htmlLabels: false, flowchart: { htmlLabels: false }, theme: "base", themeVariables };
}

/** The diagram types that have a name of their own; the others share a generic one. */
const TYPE_NAMES: Readonly<Record<string, string>> = {
  graph: "flowchart",
  flowchart: "flowchart",
  sequenceDiagram: "sequence",
  classDiagram: "class",
  stateDiagram: "state",
  "stateDiagram-v2": "state",
  erDiagram: "entity relationship",
  gantt: "gantt",
  pie: "pie",
  mindmap: "mindmap",
  timeline: "timeline",
  gitGraph: "git graph",
};

/**
 * The text a screen reader gets for a diagram: its `accTitle` and `accDescr`, else its type.
 *
 * @param {string} source - The Mermaid text.
 * @returns {string} "title. description", whichever exist, else "Mermaid <type> diagram".
 */
export function diagramLabel(source: string): string {
  const lines = source.split("\n").map((line) => line.trim());
  const title = lines.map((line) => /^accTitle\s*:\s*(.*)$/.exec(line)?.[1]).find((text) => text !== undefined);
  const description =
    blockDescription(lines) ??
    lines.map((line) => /^accDescr\s*:\s*(.*)$/.exec(line)?.[1]).find((text) => text !== undefined);
  const parts = [title, description].filter((text): text is string => text !== undefined && text !== "");
  if (parts.length > 0) return parts.join(". ");
  const name = TYPE_NAMES[/^[A-Za-z][\w-]*/.exec(typeLine(lines))?.[0] ?? ""];
  return name ? `Mermaid ${name} diagram` : "Mermaid diagram";
}

/** The text of an `accDescr { … }` block, on one line or several; an unclosed one ends with its first line. */
function blockDescription(lines: string[]): string | undefined {
  const block = lines.findIndex((line) => /^accDescr\s*\{/.test(line));
  if (block < 0) return undefined;
  const opening = /^accDescr\s*\{(.*)$/.exec(lines[block] ?? "")?.[1] ?? "";
  const closedHere = opening.indexOf("}");
  if (closedHere >= 0) return opening.slice(0, closedHere).trim();
  const end = lines.findIndex((line, index) => index > block && line.includes("}"));
  const body =
    end < 0
      ? []
      : lines
          .slice(block + 1, end + 1)
          .map((line, index, all) => (index === all.length - 1 ? line.slice(0, line.indexOf("}")) : line));
  return [opening, ...body]
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .join(" ");
}

/** The line that names the diagram type: the first one that is not blank, a comment or a front matter block; "" when none. */
function typeLine(lines: string[]): string {
  const isCode = (line: string): boolean => line !== "" && !line.startsWith("%%");
  const start = lines.findIndex(isCode);
  if (lines[start] !== "---") return lines[start] ?? "";
  const close = lines.findIndex((line, index) => index > start && line === "---");
  return close < 0 ? "" : (lines.slice(close + 1).find(isCode) ?? "");
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A rejection that says the command does not exist, as opposed to one that ran and broke (a timeout, say). */
const NOT_FOUND = /ENOENT|not found|No such file/i;

/** The first non-empty line, trimmed: mmdc's message can be a whole stack trace. */
function firstLine(text: string): string {
  return (
    text
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line !== "") ?? ""
  );
}

/** Writes a file once; one left by an earlier run holds the same text, because its name is a hash of its inputs. */
async function saveOnce(ports: Ports, path: string, text: string): Promise<void> {
  try {
    await ports.write(path, text, null);
  } catch (error) {
    const found = await ports.exec("test", ["-f", path]).then(
      (done) => done.code === 0,
      () => false,
    );
    if (!found) throw error;
  }
}

/** Makes the folder and writes the input and the config; a failure result, or undefined when all is in place. */
async function prepare(ports: Ports, inputs: Array<[path: string, text: string]>): Promise<DiagramResult | undefined> {
  try {
    const made = await ports.exec("mkdir", ["-p", "--", `${ports.appHome}/${FOLDER}`]);
    if (made.code !== 0) return { kind: "failed", message: made.stderr.trim() || `mkdir exited with ${made.code}` };
    for (const [path, text] of inputs) await saveOnce(ports, `${ports.appHome}/${path}`, text);
  } catch (error) {
    return { kind: "failed", message: reason(error) };
  }
  return undefined;
}

/** Runs mmdc; a missing or failed result, or undefined when it drew. */
async function draw(exec: DiagramExec, args: string[]): Promise<DiagramResult | undefined> {
  let drawn: Awaited<ReturnType<DiagramExec>>;
  try {
    drawn = await exec("mmdc", args, { timeout: DRAW_TIMEOUT_MS });
  } catch (error) {
    const message = reason(error);
    return NOT_FOUND.test(message)
      ? { kind: "missing" }
      : { kind: "failed", message: firstLine(message) || "mmdc did not run" };
  }
  if (drawn.code === 127) return { kind: "missing" };
  if (drawn.code !== 0)
    return {
      kind: "failed",
      message: firstLine(drawn.stderr) || firstLine(drawn.stdout) || `mmdc exited with ${drawn.code}`,
    };
  return undefined;
}

/** Moves the staged picture over the final name; a failure result, or undefined when moved. */
async function moveInto(exec: DiagramExec, staged: string, target: string): Promise<DiagramResult | undefined> {
  try {
    const moved = await exec("mv", ["-f", "--", staged, target]);
    if (moved.code !== 0) return { kind: "failed", message: firstLine(moved.stderr) || `mv exited with ${moved.code}` };
  } catch (error) {
    return { kind: "failed", message: reason(error) };
  }
  return undefined;
}

/**
 * Builds the function that draws a Mermaid diagram with the local `mmdc`, reusing a picture already on disk.
 *
 * @param {Ports} ports - The app home folder and the host's program runner and guarded file write.
 * @returns {(source: string, palette: Record<string, string>, fontFamily?: string) => Promise<DiagramResult>} A function that never rejects; every failure is a result.
 */
export function createDiagramRenderer(
  ports: Ports,
): (source: string, palette: Record<string, string>, fontFamily?: string) => Promise<DiagramResult> {
  const { appHome, exec } = ports;
  return async (source, palette, fontFamily) => {
    const { svg, input, config } = diagramNames(source, palette, fontFamily);
    if (
      await exec("test", ["-s", `${appHome}/${svg}`]).then(
        (done) => done.code === 0,
        () => false,
      )
    )
      return { kind: "svg", path: svg };
    const unready = await prepare(ports, [
      [input, source],
      [config, JSON.stringify(diagramConfig(palette, fontFamily))],
    ]);
    if (unready) return unready;
    // Drawn under a name of its own, then renamed over the final one, so a reader never sees a half-written picture
    // and a killed mmdc leaves nothing at the final name.
    const staged = `${appHome}/${svg.slice(0, -".svg".length)}.${randomBytes(6).toString("hex")}.svg`;
    const undrawn = await draw(exec, [
      "-i",
      `${appHome}/${input}`,
      "-o",
      staged,
      "-c",
      `${appHome}/${config}`,
      "-b",
      "transparent",
    ]);
    if (undrawn) return undrawn;
    return (await moveInto(exec, staged, `${appHome}/${svg}`)) ?? { kind: "svg", path: svg };
  };
}
