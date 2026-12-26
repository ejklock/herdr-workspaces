import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..");
const github = join(repo, ".github");

function yamlFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return yamlFiles(path);
    return /\.ya?ml$/.test(entry.name) ? [path] : [];
  });
}

const workflows = yamlFiles(join(github, "workflows"));
const everyFile = yamlFiles(github);

test("the repository has a release workflow", () => {
  assert.ok(workflows.some((path) => path.endsWith("release.yml")));
});

for (const path of workflows) {
  test(`${path.slice(repo.length + 1)} declares its permissions at the top level`, () => {
    assert.match(readFileSync(path, "utf8"), /^permissions:/m);
  });
}

for (const path of everyFile) {
  test(`${path.slice(repo.length + 1)} pins every third-party action by a full commit SHA with its version`, () => {
    const uses = [...readFileSync(path, "utf8").matchAll(/^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/gm)];
    for (const [, target, rest] of uses) {
      if (target.startsWith("./")) continue;
      assert.match(target, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, target);
      assert.match(rest, /#\s*v\d/, `${target} needs a trailing # vX.Y.Z comment`);
    }
  });
}

const release = readFileSync(join(github, "workflows", "release.yml"), "utf8");
test("ci.yml runs the unit tests and the heavy ones, each in a job of its own", () => {
  const ci = readFileSync(join(github, "workflows", "ci.yml"), "utf8");
  for (const [job, command] of [
    ["unit", "npm test"],
    ["heavy", "npm run test:heavy"],
  ]) {
    const text = ci.split(/^ {2}(?=\S+:$)/m).find((part) => part.startsWith(`${job}:`));
    assert.ok(text, `ci.yml has no ${job} job`);
    assert.ok(text.includes(`- run: ${command}\n`), `the ${job} job does not run ${command}`);
  }
});

test("release.yml runs the unit tests and the heavy ones before it packs", () => {
  for (const command of ["npm test", "npm run test:heavy"]) {
    const at = release.indexOf(`- run: ${command}\n`);
    assert.ok(at > 0 && at < release.indexOf("- name: Pack the package"), command);
  }
});

const windowsTarget = "x86_64-pc-windows-msvc";
const helperTargets = [
  "aarch64-apple-darwin",
  "aarch64-unknown-linux-musl",
  "x86_64-apple-darwin",
  "x86_64-pc-windows-msvc",
  "x86_64-unknown-linux-musl",
];

// The text of one top-level job: from its `  name:` line to the next job or the end of the file.
function jobText(name) {
  const lines = release.split("\n");
  const start = lines.findIndex((line) => line === `  ${name}:`);
  assert.notEqual(start, -1, `release.yml has no ${name} job`);
  const length = lines.slice(start + 1).findIndex((line) => /^ {2}\S/.test(line));
  return lines.slice(start, length === -1 ? undefined : start + 1 + length).join("\n");
}

// The text of one step of a job, from its `- name:` line to the next step.
function stepText(job, name) {
  const lines = job.split("\n");
  const start = lines.findIndex((line) => line.includes(`- name: ${name}`));
  assert.notEqual(start, -1, `no step named ${name}`);
  const length = lines.slice(start + 1).findIndex((line) => /^ {6}- /.test(line));
  return lines.slice(start, length === -1 ? undefined : start + 1 + length).join("\n");
}

// Each matrix entry of the helper job as its key-value pairs.
function matrixEntries() {
  const blocks = jobText("helper")
    .split(/^ {10}- /m)
    .slice(1);
  return blocks.map((block) =>
    Object.fromEntries(
      block
        .split("\n")
        .map((line) => line.trim().replace(/^- /, ""))
        .filter((line) => /^\w+: /.test(line))
        .map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 2).replace(/^"(.*)"$/, "$1")]),
    ),
  );
}

test("release.yml keeps its top-level permissions at read-only contents", () => {
  assert.match(release, /^permissions:\n {2}contents: read\n/m);
  assert.doesNotMatch(jobText("helper"), /permissions:/);
});

test("the helper job builds exactly the five targets on native runners", () => {
  const entries = matrixEntries();
  assert.deepEqual(entries.map((entry) => entry.target).sort(), helperTargets);
  const runners = Object.fromEntries(entries.map((entry) => [entry.target, entry.runner]));
  assert.deepEqual(runners, {
    "aarch64-apple-darwin": "macos-15",
    "aarch64-unknown-linux-musl": "ubuntu-24.04-arm",
    "x86_64-apple-darwin": "macos-15-intel",
    "x86_64-pc-windows-msvc": "windows-2025",
    "x86_64-unknown-linux-musl": "ubuntu-24.04",
  });
});

test("only the Windows target builds an .exe", () => {
  for (const entry of matrixEntries())
    assert.equal(entry.exe, entry.target === windowsTarget ? ".exe" : "", entry.target);
});

test("the helper job links the Linux and Windows targets statically and installs musl-tools on Linux", () => {
  for (const entry of matrixEntries()) {
    if (entry.target.endsWith("-musl") || entry.target === windowsTarget)
      assert.match(entry.rustflags, /-C target-feature=\+crt-static/, entry.target);
    else assert.doesNotMatch(entry.rustflags ?? "", /crt-static/, entry.target);
  }
  const install = stepText(jobText("helper"), "Install musl-tools");
  assert.match(install, /if: runner\.os == 'Linux'/);
  assert.match(install, /musl-tools/);
  assert.match(jobText("helper"), /RUSTFLAGS: \$\{\{ matrix\.rustflags \}\}/);
});

test("the helper job runs its steps in bash so one script serves the Windows runner too", () => {
  assert.match(jobText("helper"), /^ {4}defaults:\n {6}run:\n {8}shell: bash$/m);
});

test("the helper job pins Rust 1.99.1 and tests the crate before it builds the release", () => {
  const helper = jobText("helper");
  assert.match(helper, /RUST_VERSION: "?1\.99\.1"?/);
  assert.match(helper, /rustup toolchain install "\$\{RUST_VERSION\}"/);
  const test = helper.indexOf("cargo test --locked");
  const build = helper.indexOf("cargo build --release --locked --target");
  assert.ok(
    test !== -1 && build !== -1 && test < build,
    "cargo test --locked must come before cargo build --release --locked --target",
  );
  assert.match(helper, /working-directory: src\/plugins\/agents\/helper/);
});

test("the helper job uploads each target's binary as its own artifact", () => {
  const upload = stepText(jobText("helper"), "Upload the binary");
  assert.match(upload, /uses: actions\/upload-artifact@[0-9a-f]{40} # v\d/);
  assert.match(upload, /name: reader-helper-\$\{\{ matrix\.target \}\}/);
  assert.match(
    upload,
    /path: src\/plugins\/agents\/helper\/target\/\$\{\{ matrix\.target \}\}\/release\/reader-helper\$\{\{ matrix\.exe \}\}$/m,
  );
  assert.match(upload, /if-no-files-found: error/);
});

test("the release job waits for the helper job and places its five binaries and the manifest before it packs", () => {
  const job = jobText("release");
  assert.match(job, /^ {4}needs: helper$/m);
  const download = job.indexOf("actions/download-artifact@");
  const place = job.indexOf("src/plugins/agents/helper/bin/build --manifest");
  const pack = job.indexOf("npm pack");
  assert.ok(download !== -1 && download < place && place < pack, "download, then manifest, then npm pack");
  const placing = stepText(job, "Place the helper binaries and write their manifest");
  for (const target of helperTargets) assert.ok(placing.includes(target), target);
  assert.match(placing, /dist=build\/agents\/helper$/m);
  assert.doesNotMatch(placing, /src\/plugins\/agents\/helper\/dist/);
  assert.match(
    placing,
    /cp "\$\{RUNNER_TEMP\}\/helpers\/reader-helper-\$\{target\}\/reader-helper\.exe" "\$\{dist\}\/\$\{target\}\/reader-helper\.exe"/,
  );
  assert.doesNotMatch(placing, /chmod .*\.exe/);
});

test("the release job writes every plugin's JavaScript into the build folder before it packs and writes nothing under plugins", () => {
  const job = jobText("release");
  const editor = job.indexOf("npm run emit --workspace src/plugins/editor");
  const agents = job.indexOf("npm run emit --workspace src/plugins/agents");
  const browser = job.indexOf("npm run emit --workspace src/plugins/browser");
  const workspaces = job.indexOf("npm run emit --workspace src/plugins/workspaces");
  const pack = job.indexOf("npm pack");
  assert.ok(
    editor !== -1 &&
      agents !== -1 &&
      browser !== -1 &&
      workspaces !== -1 &&
      editor < pack &&
      agents < pack &&
      browser < pack &&
      workspaces < pack,
    "every emit runs before npm pack",
  );
  assert.doesNotMatch(job, /src\/plugins\/(editor|agents|browser|workspaces)\/mods/);
  assert.doesNotMatch(job, /src\/plugins\/agents\/helper\/dist/);
});

test("the release job's install check requires each installed mod's one main.js, and the layout", () => {
  const check = stepText(jobText("release"), "Install the packed package into a scratch app home");
  const listed = check.match(/for path in (mods\/workspaces\/main\.js [^;]*); do/)?.[1].split(" ");
  assert.deepEqual(listed, [
    "mods/workspaces/main.js",
    "mods/editor/main.js",
    "mods/editor-files/main.js",
    "mods/editor-changes/main.js",
    "mods/editor-diff/main.js",
    "mods/editor-search/main.js",
    "mods/chat/main.js",
    "mods/chat-view/main.js",
    "mods/usage/main.js",
    "mods/pane-header/main.js",
    "mods/tab-bar/main.js",
    "mods/browser/main.js",
    "layouts/Workspaces.json",
  ]);
});

test("the release job's install check requires the five installed binaries and the manifest", () => {
  const check = stepText(jobText("release"), "Install the packed package into a scratch app home");
  assert.match(check, /helper_version=\$\(node -p .*\/build\/agents\/helper\/manifest\.json/);
  for (const target of helperTargets) {
    const file = target === windowsTarget ? "reader-helper.exe" : "reader-helper";
    assert.ok(check.includes(`helpers/reader-helper/\${helper_version}/${target}/${file}`), target);
  }
  assert.ok(check.includes("helpers/reader-helper/${helper_version}/manifest.json"));
});

const helper = readFileSync(join(github, "workflows", "helper.yml"), "utf8");

// The lines of a top-level key of helper.yml, from `<key>:` to the next top-level key.
function helperSection(key) {
  const lines = helper.split("\n");
  const start = lines.findIndex((line) => line.startsWith(`${key}:`));
  assert.notEqual(start, -1, `helper.yml has no ${key}`);
  const length = lines.slice(start + 1).findIndex((line) => /^\S/.test(line));
  return lines.slice(start, length === -1 ? undefined : start + 1 + length).join("\n");
}

// The quoted or bare list items under a trigger such as `paths:`.
function listUnder(text, key) {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.trim() === `${key}:`);
  assert.notEqual(start, -1, `no ${key} list`);
  const indent = lines[start].search(/\S/);
  const items = [];
  for (const line of lines.slice(start + 1)) {
    const item = line.match(/^\s*- (.*)$/);
    if (!item || line.search(/\S/) <= indent) break;
    items.push(item[1].replace(/^"(.*)"$/, "$1"));
  }
  return items;
}

test("helper.yml runs on pull requests and on pushes to main that touch the helper, the plugin's helper runner or its tests, or the workflow", () => {
  const triggers = helperSection("on");
  const paths = [
    "src/plugins/agents/helper/**",
    "src/plugins/agents/src/helper/**",
    "src/plugins/agents/tests/helper/**",
    "src/plugins/agents/tests-heavy/helper/**",
    ".github/workflows/helper.yml",
  ];
  const pullRequest = triggers.slice(triggers.indexOf("  pull_request:"), triggers.indexOf("  push:"));
  const push = triggers.slice(triggers.indexOf("  push:"));
  assert.ok(pullRequest.startsWith("  pull_request:") && push.startsWith("  push:"), "both triggers are there");
  assert.deepEqual(listUnder(pullRequest, "paths"), paths);
  assert.deepEqual(listUnder(push, "paths"), paths);
  assert.deepEqual(listUnder(push, "branches"), ["main"]);
  assert.doesNotMatch(triggers, /^ {2}(?!pull_request:|push:)\w/m, "no other trigger");
});

test("helper.yml reads the repository and nothing else", () => {
  assert.equal(helperSection("permissions").trimEnd(), "permissions:\n  contents: read");
  assert.doesNotMatch(helper, /^ {4,}permissions:/m);
});

test("helper.yml tests the crate with the pinned Rust version on ubuntu-24.04, macos-15 and windows-2025, in bash", () => {
  const job = helperSection("jobs");
  assert.deepEqual(listUnder(job, "runner"), ["ubuntu-24.04", "macos-15", "windows-2025"]);
  assert.match(job, /^ {4}defaults:\n {6}run:\n {8}shell: bash$/m);
  assert.match(job, /runs-on: \$\{\{ matrix\.runner \}\}/);
  assert.match(job, /RUST_VERSION: "?1\.99\.1"?/);
  assert.match(job, /rustup toolchain install "\$\{RUST_VERSION\}"/);
  assert.match(job, /rustup default "\$\{RUST_VERSION\}"/);
  assert.match(job, /working-directory: src\/plugins\/agents\/helper\n\s+run: cargo test --locked$/m);
});

test("helper.yml checks the repository out without leaving the token in its git config", () => {
  assert.match(
    helperSection("jobs"),
    /uses: actions\/checkout@[0-9a-f]{40} # v\d[\d.]*\n\s+with:\n\s+persist-credentials: false\n/,
  );
});

// The text of one job of helper.yml: from its `  name:` line to the next job or the end of the file.
function helperJob(name) {
  const lines = helperSection("jobs").split("\n");
  const start = lines.findIndex((line) => line === `  ${name}:`);
  assert.notEqual(start, -1, `helper.yml has no ${name} job`);
  const length = lines.slice(start + 1).findIndex((line) => /^ {2}\S/.test(line));
  return lines.slice(start, length === -1 ? undefined : start + 1 + length).join("\n");
}

test("helper.yml runs the install scripts for a Windows machine for real on windows-2025, with the plugin's own test file", () => {
  const job = helperJob("windows-scripts");
  assert.match(job, /^ {4}runs-on: windows-2025$/m);
  assert.match(
    job,
    /^ {8}run: node --test --test-timeout=\d+ src\/plugins\/agents\/tests-heavy\/helper\/windows-scripts\.test\.ts$/m,
  );
  assert.match(job, /uses: actions\/setup-node@[0-9a-f]{40} # v\d[\d.]*\n\s+with:\n\s+node-version: 26\n/);
  assert.match(job, /uses: actions\/checkout@[0-9a-f]{40} # v\d[\d.]*\n\s+with:\n\s+persist-credentials: false\n/);
  assert.doesNotMatch(job, /permissions:/);
});
test("helper.yml pins the same Rust version as the release workflow's helper job", () => {
  const version = (text) => text.match(/RUST_VERSION: "?([\d.]+)"?/)?.[1];
  assert.equal(version(helper), version(jobText("helper")));
});
