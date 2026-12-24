// Runs a script of the root and one of every package that has it, several packages at once, from the repository root:
//   node bin/run-packages.mjs <root script> <package script>
// Each one's output is printed whole when it ends, and one failure fails the command after the others ran.
import { spawn } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { text } from "node:stream/consumers";

// Each package already runs its files at once, so only a few packages share the machine.
const PACKAGES_AT_ONCE = 4;

const [rootScript, packageScript, ...rest] = process.argv.slice(2);
if (rest.length > 0) throw new Error(`${rest.join(" ")}: give a test option in one package's folder, not at the root`);
const manifestOf = (folder) => JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
const packages = manifestOf(".")
  .workspaces.flatMap((pattern) => globSync(`${pattern}/package.json`))
  .map((path) => path.replaceAll("\\", "/").replace(/\/package\.json$/, ""))
  .filter((folder) => manifestOf(folder).scripts?.[packageScript] !== undefined)
  .toSorted();
if (packages.length === 0) throw new Error(`no package has the script ${packageScript}`);

const waiting = [{ folder: ".", script: rootScript }, ...packages.map((folder) => ({ folder, script: packageScript }))];
const failed = [];

async function runNext() {
  const next = waiting.shift();
  if (next === undefined) return;
  const child = spawn("npm", ["run", next.script], { cwd: next.folder, stdio: ["ignore", "pipe", "pipe"] });
  const ended = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  const [output, errors, status] = await Promise.all([text(child.stdout), text(child.stderr), ended]);
  process.stdout.write(`\n== ${next.folder}\n${output}${errors}`);
  if (status !== 0) failed.push(next.folder);
  await runNext();
}

await Promise.all(Array.from({ length: PACKAGES_AT_ONCE }, runNext));
for (const folder of failed) process.stderr.write(`failed: ${folder}\n`);
if (failed.length > 0) process.exitCode = 1;
