import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";

const release = resolve(import.meta.dirname, "..", "..", "bin", "release.js");
const workflowPage = "https://github.com/ejklock/herdr-workspaces/actions/workflows/release.yml";
const pullRequestUrl = "https://github.com/ejklock/herdr-workspaces/pull/99";

// Records every call to a stubbed tool in one file, in call order, so a test reads what ran and when.
const stubGh = `#!/bin/sh
echo "gh $*" >> "$STUB_LOG"
[ -n "$STUB_GH_FAILS" ] && { echo "gh: stubbed failure" >&2; exit 1; }
echo ${pullRequestUrl}
`;

// "npm test" and "npm run test:heavy" are stubbed: each records the version in package.json and how many commits the
// branch holds over main at that moment. "npm version" runs the real npm, and can be made to fail or to also change a tracked file and create a new
// one, as a bump that strays beyond the two version files would; every other npm command runs the real npm.
const stubNpm = `#!/bin/sh
if [ "$1" = test ] || [ "$*" = "run test:heavy" ]; then
  echo "npm $* version=$(node -p "require('./package.json').version") commits-over-main=$(git rev-list --count main..HEAD)" >> "$STUB_LOG"
  [ "$*" = "$STUB_NPM_FAILS" ] && exit 1
  exit 0
fi
if [ "$1" = version ] && [ -n "$STUB_NPM_VERSION_FAILS" ]; then
  echo "npm: stubbed version failure" >&2
  exit 1
fi
if [ "$1" = version ] && [ -n "$STUB_NPM_VERSION_STRAYS" ]; then
  "$REAL_NPM" "$@" || exit $?
  echo stray >> src/plugins/a/package.json
  echo stray > leftover.txt
  exit 0
fi
exec "$REAL_NPM" "$@"
`;

const template = {};

function realNpm() {
  for (const dir of process.env.PATH.split(delimiter)) {
    if (existsSync(join(dir, "npm"))) return join(dir, "npm");
  }
  throw new Error("npm is not on PATH");
}

function baseEnv(root) {
  return {
    PATH: `${join(root, "stubs")}${delimiter}${process.env.PATH}`,
    HOME: root,
    GIT_CONFIG_GLOBAL: join(root, "no-global-gitconfig"),
    GIT_CONFIG_NOSYSTEM: "1",
    npm_config_cache: join(root, "npm-cache"),
    npm_config_audit: "false",
    npm_config_fund: "false",
    npm_config_update_notifier: "false",
    REAL_NPM: realNpm(),
    STUB_LOG: join(root, "calls.log"),
  };
}

function git(cwd, ...args) {
  const run = spawnSync("git", args, { cwd, encoding: "utf8", env: baseEnv(template.root) });
  assert.equal(run.status, 0, `git ${args.join(" ")}: ${run.stderr}`);
  return run.stdout.trim();
}

function identify(cwd, name = "Evaldo Klock") {
  git(cwd, "config", "user.name", name);
  git(cwd, "config", "user.email", "owner@example.test");
}

function stubTool(root, name, body) {
  mkdirSync(join(root, "stubs"), { recursive: true });
  writeFileSync(join(root, "stubs", name), body, { mode: 0o755 });
}

before(() => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "release-template-")));
  template.root = root;
  const seed = join(root, "seed");
  mkdirSync(join(seed, "src", "plugins", "a"), { recursive: true });
  writeFileSync(
    join(seed, "package.json"),
    `${JSON.stringify({ name: "fixture", version: "0.1.0", private: true, workspaces: ["src/plugins/*"] }, null, 2)}\n`,
  );
  writeFileSync(
    join(seed, "src", "plugins", "a", "package.json"),
    `${JSON.stringify({ name: "fixture-a", version: "0.1.0" }, null, 2)}\n`,
  );
  const installed = spawnSync(realNpm(), ["install", "--package-lock-only", "--ignore-scripts"], {
    cwd: seed,
    encoding: "utf8",
    env: baseEnv(root),
  });
  assert.equal(installed.status, 0, installed.stderr);
  git(seed, "init", "-q", "-b", "main");
  identify(seed);
  git(seed, "add", "-A");
  git(seed, "commit", "-q", "-m", "initial");
  git(root, "clone", "-q", "--bare", seed, join(root, "origin.git"));
});

after(() => {
  rmSync(template.root, { recursive: true, force: true });
});

// A scratch clone of the fixture repository whose origin is a local bare repository, with the stubs first on PATH.
function scratch(t, userName = "Evaldo Klock") {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "release-test-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  stubTool(root, "gh", stubGh);
  stubTool(root, "npm", stubNpm);
  cpSync(join(template.root, "origin.git"), join(root, "origin.git"), { recursive: true });
  git(root, "clone", "-q", join(root, "origin.git"), join(root, "clone"));
  const clone = join(root, "clone");
  if (userName) identify(clone, userName);
  else git(clone, "config", "user.email", "owner@example.test");
  return { root, clone, origin: join(root, "origin.git") };
}

// A second clone of origin that acts as the remote's other writer (a merge, a teammate's commit, a pushed tag).
function otherWriter(s) {
  const dir = join(s.root, "other");
  if (existsSync(dir)) {
    git(dir, "fetch", "-q", "origin");
    git(dir, "switch", "-q", "main");
    git(dir, "merge", "-q", "--ff-only", "origin/main");
    return dir;
  }
  git(s.root, "clone", "-q", s.origin, dir);
  identify(dir, "Other Writer");
  return dir;
}

function run(s, args, extraEnv = {}) {
  return spawnSync("node", [release, ...args], {
    cwd: s.clone,
    encoding: "utf8",
    env: { ...baseEnv(s.root), ...extraEnv },
  });
}

function calls(s) {
  const log = join(s.root, "calls.log");
  return existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
}

// Everything a refused run must leave as it found it: every ref on both sides, HEAD, the branch, the status and the files.
function snapshot(s) {
  return {
    cloneRefs: git(s.clone, "for-each-ref", "--format=%(refname) %(objectname)"),
    originRefs: git(s.origin, "for-each-ref", "--format=%(refname) %(objectname)"),
    head: git(s.clone, "rev-parse", "HEAD"),
    branch: git(s.clone, "branch", "--show-current"),
    status: git(s.clone, "status", "--porcelain", "--untracked-files=all"),
    packageJson: readFileSync(join(s.clone, "package.json"), "utf8"),
    lockfile: readFileSync(join(s.clone, "package-lock.json"), "utf8"),
  };
}

// Puts main on origin, and in the clone, at the given version, as an earlier release would have left it.
function mainAtVersion(s, version) {
  const other = otherWriter(s);
  const run = spawnSync(realNpm(), ["version", version, "--no-git-tag-version", "--ignore-scripts"], {
    cwd: other,
    encoding: "utf8",
    env: baseEnv(s.root),
  });
  assert.equal(run.status, 0, run.stderr);
  git(other, "commit", "-q", "-am", `chore: release ${version}`);
  git(other, "push", "-q", "origin", "main");
  git(s.clone, "pull", "-q", "--ff-only");
  return git(other, "rev-parse", "HEAD");
}

function pushedCommitOnOrigin(s, path) {
  const other = otherWriter(s);
  writeFileSync(join(other, path), "change\n");
  git(other, "add", path);
  git(other, "commit", "-q", "-m", `add ${path}`);
  git(other, "push", "-q", "origin", "main");
  return other;
}

function mergeReleaseBranch(s, branch) {
  const other = otherWriter(s);
  git(other, "merge", "-q", "--no-ff", "-m", "Merge pull request", `origin/${branch}`);
  git(other, "push", "-q", "origin", "main");
  const merge = git(other, "rev-parse", "HEAD");
  writeFileSync(join(other, "notes.md"), "later work\n");
  git(other, "add", "notes.md");
  git(other, "commit", "-q", "-m", "docs: a commit after the merge");
  git(other, "push", "-q", "origin", "main");
  return merge;
}

const prepared = [
  ["a minor version", "0.2.0"],
  ["a patch version", "0.1.1"],
  ["a major version", "1.0.0"],
];

for (const [title, version] of prepared) {
  test(`prepare pushes a release branch holding only ${title} bump and opens its pull request`, (t) => {
    const s = scratch(t);
    const mainBefore = git(s.clone, "rev-parse", "main");
    const branch = `chore/ek-release-${version}`;

    const result = run(s, [version]);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(pullRequestUrl));
    assert.equal(git(s.origin, "rev-list", "--count", `main..${branch}`), "1");
    assert.equal(git(s.origin, "log", "-1", "--format=%s", branch), `chore: release ${version}`);
    assert.deepEqual(git(s.origin, "diff", "--name-only", `main..${branch}`).split("\n"), [
      "package-lock.json",
      "package.json",
    ]);
    const changed = git(s.origin, "diff", "-U0", `main..${branch}`)
      .split("\n")
      .filter((line) => /^[+-]/.test(line) && !/^(\+\+\+|---) /.test(line));
    assert.equal(changed.length, 6);
    for (const line of changed) assert.match(line, /^[+-]\s*"version": "/);
    assert.equal(git(s.origin, "rev-parse", "main"), mainBefore);
    assert.equal(git(s.clone, "rev-parse", "main"), mainBefore);
    assert.equal(git(s.clone, "branch", "--show-current"), "main");
    const [unitCall, heavyCall, ghCall] = calls(s);
    assert.equal(unitCall, `npm test version=${version} commits-over-main=0`);
    assert.equal(heavyCall, `npm run test:heavy version=${version} commits-over-main=0`);
    assert.match(ghCall, new RegExp(`^gh pr create --base main --head ${branch.replace(/[/.]/g, "\\$&")}( |$)`));
  });
}

test("prepare names the branch after the initials of the configured user name", (t) => {
  const s = scratch(t, "Ada Lovelace");
  const result = run(s, ["0.2.0"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(git(s.origin, "branch", "--list"), /chore\/al-release-0\.2\.0/);
});

const prepareRefusals = [
  [
    "an uncommitted change to a tracked file",
    (s) => writeFileSync(join(s.clone, "package.json"), `${readFileSync(join(s.clone, "package.json"), "utf8")}\n`),
    ["0.2.0"],
    /uncommitted/,
  ],
  ["an untracked file", (s) => writeFileSync(join(s.clone, "scratch.txt"), "x"), ["0.2.0"], /uncommitted/],
  ["a branch other than main", (s) => git(s.clone, "switch", "-q", "-c", "other"), ["0.2.0"], /not main/],
  [
    "a main that is behind origin",
    (s) => pushedCommitOnOrigin(s, "teammate.md"),
    ["0.2.0"],
    /differs from origin\/main/,
  ],
  [
    "a main that holds a commit origin lacks",
    (s) => {
      writeFileSync(join(s.clone, "local.md"), "x");
      git(s.clone, "add", "local.md");
      git(s.clone, "commit", "-q", "-m", "local only");
    },
    ["0.2.0"],
    /differs from origin\/main/,
  ],
  ["a version equal to the current one", () => {}, ["0.1.0"], /not above the current 0\.1\.0/],
  ["a version below the current one", () => {}, ["0.0.9"], /not above the current 0\.1\.0/],
  ["a tag that exists locally", (s) => git(s.clone, "tag", "v0.2.0"), ["0.2.0"], /tag v0\.2\.0 already exists/],
  [
    "a tag that exists only on origin",
    (s) => {
      const other = otherWriter(s);
      git(other, "tag", "v0.2.0");
      git(other, "push", "-q", "origin", "v0.2.0");
    },
    ["0.2.0"],
    /tag v0\.2\.0 already exists/,
  ],
  [
    "a release branch already on origin",
    (s) => {
      const other = otherWriter(s);
      git(other, "push", "-q", "origin", "main:refs/heads/chore/ek-release-0.2.0");
    },
    ["0.2.0"],
    /branch chore\/ek-release-0\.2\.0 already exists/,
  ],
  ["a version missing its patch part", () => {}, ["0.2"], /not X\.Y\.Z/],
  ["a pre-release version", () => {}, ["0.2.0-rc.1"], /not X\.Y\.Z/],
  ["a version with a trailing newline", () => {}, ["0.2.0\n"], /not X\.Y\.Z/],
  ["a major part with a leading zero", () => {}, ["01.2.0"], /not X\.Y\.Z/],
  ["a minor part with a leading zero", () => {}, ["1.02.0"], /not X\.Y\.Z/],
  ["a patch part with a leading zero", () => {}, ["1.2.00"], /not X\.Y\.Z/],
  [
    "a version below the current one by number, where a string comparison would say above",
    (s) => mainAtVersion(s, "0.10.0"),
    ["0.9.0"],
    /not above the current 0\.10\.0/,
  ],
  ["a detached HEAD", (s) => git(s.clone, "switch", "-q", "--detach"), ["0.2.0"], /detached HEAD/],
  [
    "an origin that cannot be reached",
    (s) => git(s.clone, "remote", "set-url", "origin", join(s.root, "missing.git")),
    ["0.2.0"],
    /git ls-remote failed/,
  ],
  ["a version carrying shell metacharacters", () => {}, ["0.2.0;touch x"], /not X\.Y\.Z/],
  ["a version carrying a command substitution", () => {}, ["$(touch x).2.0"], /not X\.Y\.Z/],
];

for (const [title, setup, args, reason] of prepareRefusals) {
  test(`prepare refuses ${title}, naming the reason and changing nothing`, (t) => {
    const s = scratch(t);
    setup(s);
    const unchanged = snapshot(s);

    const result = run(s, args);

    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, reason);
    assert.deepEqual(snapshot(s), unchanged);
    assert.deepEqual(
      calls(s).filter((line) => line.startsWith("gh ")),
      [],
    );
    assert.equal(existsSync(join(s.clone, "x")), false);
  });
}

test("prepare refuses when no git user name is configured, since the branch name needs initials", (t) => {
  const s = scratch(t, "");
  const unchanged = snapshot(s);
  const result = run(s, ["0.2.0"]);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /user\.name/);
  assert.deepEqual(snapshot(s), unchanged);
});

for (const args of [[], ["--tag"], ["0.2.0", "--unknown"], ["0.2.0", "0.3.0"]]) {
  test(`prints the usage and exits 2 for the arguments [${args.join(" ")}]`, (t) => {
    const s = scratch(t);
    const unchanged = snapshot(s);
    const result = run(s, args);
    assert.equal(result.status, 2, result.stdout);
    assert.match(result.stderr, /usage: npm run release -- X\.Y\.Z \[--tag\]/);
    assert.deepEqual(snapshot(s), unchanged);
    assert.deepEqual(calls(s), []);
  });
}

for (const [kind, fails, ran] of [
  ["unit", "test", ["test"]],
  ["heavy", "run test:heavy", ["test", "run test:heavy"]],
]) {
  test(`prepare removes its branch and leaves everything as found when the ${kind} tests fail`, (t) => {
    const s = scratch(t);
    const unchanged = snapshot(s);

    const result = run(s, ["0.2.0"], { STUB_NPM_FAILS: fails });

    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, new RegExp(`npm ${fails} failed`));
    assert.deepEqual(snapshot(s), unchanged);
    assert.deepEqual(
      calls(s),
      ran.map((command) => `npm ${command} version=0.2.0 commits-over-main=0`),
    );
  });
}

test("prepare accepts a version whose part has more digits than the current one's, where a string comparison would refuse", (t) => {
  const s = scratch(t);
  mainAtVersion(s, "0.9.0");

  const result = run(s, ["0.10.0"]);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(git(s.origin, "show", "chore/ek-release-0.10.0:package.json")).version, "0.10.0");
});

test("prepare removes its branch and leaves everything as found when the version bump fails", (t) => {
  const s = scratch(t);
  const unchanged = snapshot(s);

  const result = run(s, ["0.2.0"], { STUB_NPM_VERSION_FAILS: "1" });

  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /npm version failed/);
  assert.deepEqual(snapshot(s), unchanged);
  assert.deepEqual(calls(s), []);
});

test("prepare restores every file a stray version bump touched and removes the files it created", (t) => {
  const s = scratch(t);
  const unchanged = snapshot(s);

  const result = run(s, ["0.2.0"], { STUB_NPM_VERSION_STRAYS: "1" });

  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /the version bump also changed .*src\/plugins\/a\/package\.json/);
  assert.match(result.stderr, /leftover\.txt/);
  assert.deepEqual(snapshot(s), unchanged);
  assert.equal(existsSync(join(s.clone, "leftover.txt")), false);
  assert.deepEqual(calls(s), []);
});

test("prepare removes its branch and leaves everything as found when origin rejects the push", (t) => {
  const s = scratch(t);
  const hook = join(s.origin, "hooks", "pre-receive");
  writeFileSync(hook, "#!/bin/sh\necho rejected by the test >&2\nexit 1\n", { mode: 0o755 });
  const unchanged = snapshot(s);

  const result = run(s, ["0.2.0"]);

  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /push/);
  assert.deepEqual(snapshot(s), unchanged);
  assert.deepEqual(
    calls(s).filter((line) => line.startsWith("gh ")),
    [],
  );
});

test("prepare returns to main with the branch pushed and says how to open the pull request when gh fails", (t) => {
  const s = scratch(t);

  const result = run(s, ["0.2.0"], { STUB_GH_FAILS: "1" });

  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /chore\/ek-release-0\.2\.0/);
  assert.match(result.stderr, /gh pr create/);
  assert.equal(git(s.clone, "branch", "--show-current"), "main");
  assert.equal(git(s.clone, "branch", "--list", "chore/*"), "");
  assert.match(git(s.origin, "branch", "--list"), /chore\/ek-release-0\.2\.0/);
});

test("tag puts an annotated tag on the commit where main first reached the version, pushes it and names the approval steps", (t) => {
  const s = scratch(t);
  assert.equal(run(s, ["0.2.0"]).status, 0);
  const merge = mergeReleaseBranch(s, "chore/ek-release-0.2.0");

  const result = run(s, ["--tag", "0.2.0"]);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(s.origin, "cat-file", "-t", "refs/tags/v0.2.0"), "tag");
  assert.equal(git(s.origin, "rev-parse", "refs/tags/v0.2.0^{commit}"), merge);
  assert.equal(git(s.origin, "tag", "-l", "--format=%(contents:subject)", "v0.2.0"), "v0.2.0");
  assert.equal(JSON.parse(git(s.origin, "show", `${merge}:package.json`)).version, "0.2.0");
  assert.equal(JSON.parse(git(s.origin, "show", `${merge}^1:package.json`)).version, "0.1.0");
  assert.ok(result.stdout.includes(workflowPage), result.stdout);
  assert.ok(result.stdout.includes("npm stage approve @ejklock/herdr-ade@0.2.0"), result.stdout);
});

test("releasing 9.9.9 ends by naming @ejklock/herdr-ade as the staged package to approve", (t) => {
  const s = scratch(t);
  assert.equal(run(s, ["9.9.9"]).status, 0);
  mergeReleaseBranch(s, "chore/ek-release-9.9.9");

  const result = run(s, ["9.9.9", "--tag"]);

  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /npm stage approve @ejklock\/herdr-ade@9\.9\.9$/m);
});

test("the release workflow tries the packed @ejklock/herdr-ade through its herdr-ade command and stages that tarball", () => {
  const workflow = readFileSync(
    resolve(import.meta.dirname, "..", "..", ".github", "workflows", "release.yml"),
    "utf8",
  );
  const tarball = '"${RUNNER_TEMP}/package/ejklock-herdr-ade-${GITHUB_REF_NAME#v}.tgz"';
  for (const line of [
    `npx --yes --package ${tarball} herdr-ade "\${RUNNER_TEMP}/app-home"`,
    "- name: Stage @ejklock/herdr-ade on npm for approval",
    `npm stage publish ${tarball} --provenance --access public`,
  ])
    assert.ok(workflow.includes(line), line);
});

test("tag accepts the version before the flag", (t) => {
  const s = scratch(t);
  assert.equal(run(s, ["0.2.0"]).status, 0);
  mergeReleaseBranch(s, "chore/ek-release-0.2.0");
  const result = run(s, ["0.2.0", "--tag"]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(s.origin, "cat-file", "-t", "refs/tags/v0.2.0"), "tag");
});

test("tag finds the release commit of an earlier version when later releases are already on main", (t) => {
  const s = scratch(t);
  assert.equal(run(s, ["0.2.0"]).status, 0);
  const merge = mergeReleaseBranch(s, "chore/ek-release-0.2.0");
  const other = join(s.root, "other");
  git(other, "switch", "-q", "-c", "next");
  writeFileSync(
    join(other, "package.json"),
    readFileSync(join(other, "package.json"), "utf8").replace('"0.2.0"', '"0.3.0"'),
  );
  git(other, "commit", "-q", "-am", "chore: release 0.3.0");
  git(other, "switch", "-q", "main");
  git(other, "merge", "-q", "--no-ff", "-m", "Merge pull request", "next");
  git(other, "push", "-q", "origin", "main");

  const result = run(s, ["--tag", "0.2.0"]);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(s.origin, "rev-parse", "refs/tags/v0.2.0^{commit}"), merge);
});

test("tag finds an earlier version whose part has fewer digits than the one main has reached", (t) => {
  const s = scratch(t);
  const reached = mainAtVersion(s, "0.9.0");
  assert.equal(run(s, ["0.10.0"]).status, 0);
  mergeReleaseBranch(s, "chore/ek-release-0.10.0");

  const result = run(s, ["--tag", "0.9.0"]);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(s.origin, "rev-parse", "refs/tags/v0.9.0^{commit}"), reached);
});

test("tag finds a version whose part has more digits than an earlier one", (t) => {
  const s = scratch(t);
  mainAtVersion(s, "0.9.0");
  assert.equal(run(s, ["0.10.0"]).status, 0);
  const merge = mergeReleaseBranch(s, "chore/ek-release-0.10.0");

  const result = run(s, ["--tag", "0.10.0"]);

  assert.equal(result.status, 0, result.stderr);
  assert.equal(git(s.origin, "rev-parse", "refs/tags/v0.10.0^{commit}"), merge);
});

const tagRefusals = [
  [
    "an origin that cannot be reached",
    (s) => git(s.clone, "remote", "set-url", "origin", join(s.root, "missing.git")),
    /git ls-remote failed/,
  ],
  [
    "a version no commit on origin/main holds (the branch is not merged)",
    (s) => assert.equal(run(s, ["0.2.0"]).status, 0),
    /no commit on origin\/main has version 0\.2\.0/,
  ],
  ["a version on a main that never held it", () => {}, /no commit on origin\/main has version 0\.2\.0/],
  [
    "a tag already on origin",
    (s) => {
      assert.equal(run(s, ["0.2.0"]).status, 0);
      mergeReleaseBranch(s, "chore/ek-release-0.2.0");
      const other = join(s.root, "other");
      git(other, "tag", "v0.2.0");
      git(other, "push", "-q", "origin", "v0.2.0");
    },
    /tag v0\.2\.0 already exists/,
  ],
  [
    "an uncommitted change",
    (s) => {
      assert.equal(run(s, ["0.2.0"]).status, 0);
      mergeReleaseBranch(s, "chore/ek-release-0.2.0");
      writeFileSync(join(s.clone, "scratch.txt"), "x");
    },
    /uncommitted/,
  ],
];

for (const [title, setup, reason] of tagRefusals) {
  test(`tag refuses ${title}, naming the reason and changing nothing`, (t) => {
    const s = scratch(t);
    setup(s);
    const unchanged = snapshot(s);
    const callsBefore = calls(s);

    const result = run(s, ["--tag", "0.2.0"]);

    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, reason);
    assert.deepEqual(snapshot(s), unchanged);
    assert.deepEqual(calls(s), callsBefore);
    assert.equal(result.stdout.includes("npm stage approve"), false);
  });
}

for (const version of ["0.2.0-rc.1", "01.2.0", "1.02.0", "1.2.00"]) {
  test(`tag refuses the version ${version}, which is not X.Y.Z`, (t) => {
    const s = scratch(t);
    const unchanged = snapshot(s);
    const result = run(s, ["--tag", version]);
    assert.equal(result.status, 1, result.stdout);
    assert.match(result.stderr, /not X\.Y\.Z/);
    assert.deepEqual(snapshot(s), unchanged);
  });
}

test("tag removes its local tag and leaves origin untouched when the push is rejected", (t) => {
  const s = scratch(t);
  assert.equal(run(s, ["0.2.0"]).status, 0);
  mergeReleaseBranch(s, "chore/ek-release-0.2.0");
  writeFileSync(join(s.origin, "hooks", "pre-receive"), "#!/bin/sh\necho rejected by the test >&2\nexit 1\n", {
    mode: 0o755,
  });
  git(s.clone, "fetch", "-q", "origin");
  const unchanged = snapshot(s);

  const result = run(s, ["--tag", "0.2.0"]);

  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /push/);
  assert.deepEqual(snapshot(s), unchanged);
});
