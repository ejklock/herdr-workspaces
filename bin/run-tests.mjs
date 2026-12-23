// Runs one package's tests, from the package's folder:
//   node bin/run-tests.mjs unit    the tests in tests/, which may start no program
//   node bin/run-tests.mjs heavy   the tests in tests-heavy/, which may
// A folder after the kind is run in place of the package's own. --test-name-pattern and --test-timeout mean what they
// mean to `node --test`.
import { globSync, realpathSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { resolve } from "node:path";
import { run } from "node:test";
import { spec } from "node:test/reporters";
import { parseArgs } from "node:util";

const FOLDERS = { unit: "tests", heavy: "tests-heavy" };

// What a unit test's process may do under Node's permission model: read, and write below the temporary folder (under both
// of its names, since macOS links one to the other). Starting a process is not granted, so a test that does fails with
// ERR_ACCESS_DENIED, as one that opens a network port does. Workers are, because `module.register` runs a test's loader hooks in one.
const unitFlags = () => [
  "--permission",
  "--allow-fs-read=*",
  ...new Set([tmpdir(), realpathSync(tmpdir())].map((folder) => `--allow-fs-write=${folder}`)),
  "--allow-worker",
];

// The chat's unit tests mostly wait on the clock (86% of one file's time was idle), so on a machine with few cores more
// files than cores run at once.
const UNIT_FILES_AT_ONCE = Math.max(8, availableParallelism() - 1);

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { "test-name-pattern": { type: "string", multiple: true }, "test-timeout": { type: "string" } },
});
const [kind, folder = FOLDERS[kind]] = positionals;
if (!(kind in FOLDERS))
  throw new Error("usage: run-tests.mjs unit|heavy [folder] [--test-name-pattern=…] [--test-timeout=…]");

const files = globSync(`${folder}/**/*.test.{ts,js,mjs}`).map((file) => resolve(file));
if (files.length === 0) throw new Error(`no test file in ${resolve(folder)}`);

// The time limit goes to each file's own process, where it bounds one test; as an option of `run` it bounds the file.
const limit = values["test-timeout"] === undefined ? [] : [`--test-timeout=${values["test-timeout"]}`];

run({
  files,
  concurrency: kind === "unit" ? UNIT_FILES_AT_ONCE : true,
  execArgv: [...(kind === "unit" ? unitFlags() : []), ...limit],
  testNamePatterns: values["test-name-pattern"],
})
  .on("test:fail", ({ todo }) => {
    if (todo === undefined) process.exitCode = 1;
  })
  .compose(spec)
  .pipe(process.stdout);
