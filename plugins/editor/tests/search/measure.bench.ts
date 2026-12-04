/**
 * Measures how long the search panel's heavy steps take on 20,000 ripgrep matches: rg itself, parsing its output,
 * counting a Replace All, running it, and resolving every path with one `realpath` call. Run it by hand:
 * `node tests/search/measure.bench.ts` from plugins/editor. Fixtures are generated under the temporary folder and
 * removed at the end. The per-file `realpath` process stands in for the panel's `exec("realpath", [path])`.
 */
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { cpus, loadavg, tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { promisify } from "node:util";
import { DEFAULT_SEARCH_OPTIONS, getRgArgs, type SearchQuery } from "../../src/search/rg-args.ts";
import { parseRgOutput, type LineMatch, type RangePair } from "../../src/search/rg-parser.ts";
import { replaceAllCounts, replaceFiles, type FileToReplace, type ReplacePorts, type ReplaceRunInput } from "../../src/search/replace-run.ts";

const run = promisify(execFile);
const RUNS = 5;
const MAX_RESULTS = 20_000;
const SHAPES = [
  { files: 1000, linesPerFile: 20 },
  { files: 2000, linesPerFile: 10 },
];
const QUERY: SearchQuery = { pattern: "needle", isCaseSensitive: true };
const REPLACEMENT = "pin";

type Shape = (typeof SHAPES)[number];
type Spread = { median: number; min: number; max: number };

async function createTree(shape: Shape): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "search-measure-"));
  const writes: Promise<void>[] = [];
  for (let f = 0; f < shape.files; f++) {
    const dir = join(root, `dir${f % 50}`);
    const lines = Array.from({ length: shape.linesPerFile }, (_, l) => `export const value${l} = compute(${f}, ${l}); // needle in line ${l} of file ${f}`);
    writes.push(mkdir(dir, { recursive: true }).then(() => writeFile(join(dir, `file${f}.ts`), `${lines.join("\n")}\n`)));
  }
  await Promise.all(writes);
  return root;
}

async function timed<T>(work: () => Promise<T>): Promise<{ ms: number; value: T }> {
  const start = performance.now();
  const value = await work();
  return { ms: performance.now() - start, value };
}

const spread = (samples: readonly number[]): Spread => {
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
  return { median, min: sorted[0] ?? 0, max: sorted.at(-1) ?? 0 };
};

const realpathProcess = async (path: string): Promise<string> => (await run("realpath", [path])).stdout.replace(/\r?\n$/, "");

const diskPorts = (resolvePath: (path: string) => Promise<string>): ReplacePorts => ({
  readTextFile: path => readFile(path, "utf8"),
  async writeTextFile(path, text, expected) {
    if (expected !== null && (await readFile(path, "utf8")) !== expected) throw new Error("changed on disk");
    await writeFile(path, text);
    return null;
  },
  resolvePath,
});

type Sample = { rg: number; parse: number; count: number; replaceAll: number; oneRealpath: number; bytes: number; matches: number; occurrences: number };

/** One row per file with all its submatches, as the panel hands them to Replace All. */
function rowsPerFile(matches: readonly LineMatch[]): FileToReplace[] {
  const byPath = new Map<string, FileToReplace>();
  for (const match of matches) {
    const row = byPath.get(match.path) ?? { fullPath: match.path, path: match.path, ranges: [] as RangePair[] };
    byPath.set(match.path, { ...row, ranges: [...row.ranges, ...match.ranges] });
  }
  return [...byPath.values()];
}

async function measureOnce(shape: Shape): Promise<Sample> {
  const root = await createTree(shape);
  try {
    const rg = await timed(() => run("rg", getRgArgs(QUERY, DEFAULT_SEARCH_OPTIONS), { cwd: root, maxBuffer: 1 << 30 }));
    const output = rg.value.stdout;
    const parse = await timed(async () => parseRgOutput(output, root, MAX_RESULTS, { charsPerLine: 1000 }));
    const rows = rowsPerFile(parse.value.matches);
    const count = await timed(() => replaceAllCounts({ resolvePath: realpathProcess }, rows));
    const oneRealpath = await timed(() => run("realpath", rows.map(r => r.fullPath), { maxBuffer: 1 << 30 }));
    const input: ReplaceRunInput = { files: rows, query: QUERY, replace: REPLACEMENT, preserveCase: false, on: null, unsaved: new Set() };
    const replaceAll = await timed(() => replaceFiles(diskPorts(realpathProcess), input));
    if (replaceAll.value.kind !== "done" || replaceAll.value.occurrences !== count.value.occurrences) throw new Error(`replace did not finish: ${JSON.stringify(replaceAll.value).slice(0, 200)}`);
    return { rg: rg.ms, parse: parse.ms, count: count.ms, replaceAll: replaceAll.ms, oneRealpath: oneRealpath.ms, bytes: Buffer.byteLength(output), matches: parse.value.matches.length, occurrences: count.value.occurrences };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const print = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

const cell = ({ median, min, max }: Spread): string => `${median.toFixed(1)} (${min.toFixed(1)}-${max.toFixed(1)})`;

async function main(): Promise<void> {
  const version = (await run("rg", ["--version"])).stdout.split("\n")[0];
  print(`cpu: ${cpus()[0]?.model} x${cpus().length}; node ${process.version}; ${version}; load average at start ${loadavg().map(n => n.toFixed(2)).join(" ")}`);
  print(`times in ms, median (min-max) over ${RUNS} runs`);
  const rows: string[][] = [["files x lines", "matches", "rg bytes", "rg", "parse", "count", "replace all", "realpath x1"]];
  for (const shape of SHAPES) {
    const samples: Sample[] = [];
    for (let i = 0; i < RUNS; i++) samples.push(await measureOnce(shape));
    const first = samples[0];
    if (first === undefined) continue;
    const of = (pick: (s: Sample) => number): string => cell(spread(samples.map(pick)));
    rows.push([`${shape.files} x ${shape.linesPerFile}`, String(first.occurrences), String(first.bytes), of(s => s.rg), of(s => s.parse), of(s => s.count), of(s => s.replaceAll), of(s => s.oneRealpath)]);
  }
  const widths = (rows[0] ?? []).map((_, i) => Math.max(...rows.map(r => (r[i] ?? "").length)));
  for (const row of rows) print(row.map((c, i) => c.padEnd(widths[i] ?? 0)).join("  "));
  print(`load average at end ${loadavg().map(n => n.toFixed(2)).join(" ")}`);
}

await main();
