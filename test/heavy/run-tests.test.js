import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const bin = resolve(import.meta.dirname, "..", "..", "bin");
const scratch = [];

afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const PASSES = 'import { test } from "node:test";\ntest("adds", () => {});\ntest("takes away", () => {});\n';
const FAILS = 'import { test } from "node:test";\ntest("breaks", () => { throw new Error("broken"); });\n';
const SPAWNS = `import { test } from "node:test";
import { execFileSync } from "node:child_process";
test("starts a program", () => { execFileSync(process.execPath, ["--version"]); });
`;
const SLOW = 'import { test } from "node:test";\ntest("waits", () => new Promise((done) => setTimeout(done, 3000)));\n';

// A package folder holding the files, each under its path.
function packageWith(files) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "run-tests-")));
  scratch.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

// A script of bin/ started in a folder, without the variable that tells Node it is inside a test already.
function start(script, cwd, args) {
  const { NODE_TEST_CONTEXT: _context, ...env } = process.env;
  const result = spawnSync(process.execPath, [join(bin, script), ...args], { cwd, env, encoding: "utf8" });
  return { status: result.status, output: result.stdout + result.stderr };
}
const run = (cwd, ...args) => start("run-tests.mjs", cwd, args);

test("the unit command runs the tests folder and leaves the heavy one alone", () => {
  const dir = packageWith({ "tests/deep/sum.test.ts": PASSES, "tests-heavy/broken.test.ts": FAILS });
  const { status, output } = run(dir, "unit");
  assert.equal(status, 0, output);
  assert.match(output, /tests 2\b/);
});

test("the unit command refuses a test that starts a program", () => {
  const { status, output } = run(packageWith({ "tests/spawns.test.ts": SPAWNS }), "unit");
  assert.equal(status, 1, output);
  assert.match(output, /ERR_ACCESS_DENIED/);
});

test("the heavy command runs the heavy folder, where a test may start a program", () => {
  const dir = packageWith({ "tests/broken.test.ts": FAILS, "tests-heavy/spawns.test.ts": SPAWNS });
  const { status, output } = run(dir, "heavy");
  assert.equal(status, 0, output);
  assert.match(output, /tests 1\b/);
});

test("a failing test fails the command", () => {
  const { status, output } = run(packageWith({ "tests/broken.test.ts": FAILS }), "unit");
  assert.equal(status, 1, output);
  assert.match(output, /broken/);
});

test("a folder with no test file fails the command instead of passing with nothing run", () => {
  const { status, output } = run(packageWith({ "tests/helper.ts": "" }), "unit");
  assert.equal(status, 1, output);
  assert.match(output, /no test file/);
});

test("a name pattern runs only the matching tests", () => {
  const { status, output } = run(packageWith({ "tests/sum.test.ts": PASSES }), "unit", "--test-name-pattern=adds");
  assert.equal(status, 0, output);
  assert.match(output, /pass 1\b/);
  assert.doesNotMatch(output, /takes away/);
});

test("a time limit ends each test that passes it, not the file that holds many", () => {
  const { status, output } = run(packageWith({ "tests/slow.test.ts": SLOW }), "unit", "--test-timeout=200");
  assert.equal(status, 1, output);
  assert.match(output, /timed out after 200ms/);
  const shorts = Array.from(
    { length: 6 },
    (_, at) => `test("step ${at}", () => new Promise((d) => setTimeout(d, 150)));`,
  );
  const many = packageWith({ "tests/many.test.ts": `import { test } from "node:test";\n${shorts.join("\n")}\n` });
  const long = run(many, "unit", "--test-timeout=600");
  assert.equal(long.status, 0, long.output);
});

test("a folder given by name is run in place of the package's own", () => {
  const { status, output } = run(
    packageWith({ "bin/sum.test.js": PASSES, "tests/broken.test.ts": FAILS }),
    "unit",
    "bin",
  );
  assert.equal(status, 0, output);
  assert.match(output, /tests 2\b/);
});

// A root with three packages: two with the script "check", which print and exit as given, and one without it.
function rootWith(statusOfB) {
  const manifest = (name, scripts) => JSON.stringify({ name, version: "1.0.0", scripts });
  return packageWith({
    "package.json": JSON.stringify({ name: "root", workspaces: ["src/*"], scripts: { "check:root": "echo root ran" } }),
    "src/a/package.json": manifest("a", { check: "echo a ran" }),
    "src/b/package.json": manifest("b", { check: `echo b ran && exit ${statusOfB}` }),
    "src/c/package.json": manifest("c", { other: "echo c ran" }),
  });
}

test("the root command runs its own tests and those of every package that has the script", () => {
  const { status, output } = start("run-packages.mjs", rootWith(0), ["check:root", "check"]);
  assert.equal(status, 0, output);
  for (const ran of [/^root ran$/m, /^a ran$/m, /^b ran$/m]) assert.match(output, ran);
  assert.doesNotMatch(output, /c ran/);
});

test("one failing package fails the root command, which names it and still runs the others", () => {
  const { status, output } = start("run-packages.mjs", rootWith(3), ["check:root", "check"]);
  assert.equal(status, 1, output);
  assert.match(output, /^a ran$/m);
  assert.match(output, /^failed: src\/b$/m);
});

test("a script no package has fails the root command instead of passing with nothing run", () => {
  const { status, output } = start("run-packages.mjs", rootWith(0), ["check:root", "chekc"]);
  assert.equal(status, 1, output);
  assert.match(output, /no package has the script chekc/);
});
