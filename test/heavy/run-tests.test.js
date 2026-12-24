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

// A root whose first script exits as given, with seven packages that have the script "check" (more than run at once), the
// first exiting as given, and one that has not.
function rootWith({ root = 0, first = 0 } = {}) {
  const manifest = (name, scripts) => JSON.stringify({ name, version: "1.0.0", scripts });
  const checked = PACKAGES.map((name, at) => [
    `src/${name}/package.json`,
    manifest(name, { check: `echo ${name} ran && exit ${at === 0 ? first : 0}` }),
  ]);
  return packageWith({
    "package.json": JSON.stringify({
      name: "root",
      workspaces: ["src/*"],
      scripts: { "check:root": `echo root ran && exit ${root}` },
    }),
    ...Object.fromEntries(checked),
    "src/other/package.json": manifest("other", { build: "echo other ran" }),
  });
}

const PACKAGES = ["a", "b", "c", "d", "e", "f", "g"];
const ranIn = (output) => [...output.matchAll(/^(\w+) ran$/gm)].map(([, name]) => name).toSorted();

test("the root command runs its own tests and those of every package that has the script", () => {
  const { status, output } = start("run-packages.mjs", rootWith(), ["check:root", "check"]);
  assert.equal(status, 0, output);
  assert.deepEqual(ranIn(output), [...PACKAGES, "root"]);
});

for (const [who, failing, named] of [
  ["package", { first: 3 }, "src/a"],
  ["root script", { root: 3 }, "."],
]) {
  test(`one failing ${who} fails the root command, which names it and still runs all the others`, () => {
    const { status, output } = start("run-packages.mjs", rootWith(failing), ["check:root", "check"]);
    assert.equal(status, 1, output);
    assert.deepEqual(ranIn(output), [...PACKAGES, "root"]);
    assert.deepEqual(
      [...output.matchAll(/^failed: (.*)$/gm)].map(([, folder]) => folder),
      [named],
    );
  });
}

test("a test option at the root is refused instead of ignored", () => {
  const args = ["check:root", "check", "--test-name-pattern=x"];
  const { status, output } = start("run-packages.mjs", rootWith(), args);
  assert.equal(status, 1, output);
  assert.match(output, /in one package's folder/);
  assert.deepEqual(ranIn(output), []);
});

test("a script no package has fails the root command instead of passing with nothing run", () => {
  const { status, output } = start("run-packages.mjs", rootWith(), ["check:root", "chekc"]);
  assert.equal(status, 1, output);
  assert.match(output, /no package has the script chekc/);
});
