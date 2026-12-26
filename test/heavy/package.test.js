import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const repo = resolve(import.meta.dirname, "..", "..");

// Scripts are skipped so the listing never builds a plugin; the folder given holds the build a release makes.
function packedPaths(cwd = repo) {
  const run = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout)[0].files.map((file) => file.path);
}

function write(root, path, text = "x") {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

// The files each plugin tracks in its mods folders that are still on disk: what a build copies into the build folder
// beside the bundle.
function trackedModFiles(plugin) {
  const run = spawnSync("git", ["ls-files", "-z", "--", `src/plugins/${plugin}/mods`], { cwd: repo, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout
    .split("\0")
    .filter(Boolean)
    .filter((path) => existsSync(join(repo, path)))
    .map((path) => path.slice(`src/plugins/${plugin}/mods/`.length));
}

const compiledFiles = {
  editor: [
    "editor/main.js",
    "editor-files/main.js",
    "editor-changes/main.js",
    "editor-changes/LICENSE-vscode.txt",
    "editor-diff/main.js",
    "editor-diff/LICENSE-highlight.js.txt",
    "editor-diff/LICENSE-vscode.txt",
    "editor-search/main.js",
    "editor-search/LICENSE-vscode.txt",
  ],
  agents: ["chat/main.js", "chat-view/main.js", "usage/main.js", "pane-header/main.js", "tab-bar/main.js"],
  browser: ["browser/main.js"],
  workspaces: ["workspaces/main.js"],
};

// A folder holding this package's manifest and what a release builds: each plugin's mods under build/<plugin>/mods
// (the tracked files beside compiled output, with the files a package must drop), a helper crate left in the plugin and
// a helper build for the given targets, so the listing shows what ships without a build being made in the checkout.
// The binary's file name in a target's folder: a Windows build is an .exe.
const helperFile = (target) => (target.endsWith("-windows-msvc") ? "reader-helper.exe" : "reader-helper");

function packageWithBuild(targets = ["x86_64-unknown-linux-musl", "aarch64-apple-darwin"]) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "package-test-")));
  copyFileSync(join(repo, "package.json"), join(dir, "package.json"));
  copyFileSync(join(repo, ".gitignore"), join(dir, ".gitignore"));
  for (const plugin of ["editor", "agents", "browser", "workspaces"]) {
    for (const path of [
      ...trackedModFiles(plugin),
      ...compiledFiles[plugin],
      "editor/editor/main.d.ts",
      "editor/jsconfig.json",
      "editor/editor/main.test.js",
    ])
      write(dir, `build/${plugin}/mods/${path}`);
    for (const path of [
      "bin/install-files",
      "src/main.ts",
      "tests/main.test.ts",
      "types/herdr.d.ts",
      "mods/editor/editor/old.js",
    ])
      write(dir, `src/plugins/${plugin}/${path}`);
  }
  for (const path of [
    "src/main.rs",
    "tests/cli.rs",
    "target/release/reader-helper",
    "Cargo.toml",
    "Cargo.lock",
    "README.md",
    "bin/build",
    "dist/old/reader-helper",
  ])
    write(dir, `src/plugins/agents/helper/${path}`);
  write(dir, "build/agents/helper-target/x86_64-unknown-linux-musl/release/reader-helper");
  for (const target of targets) write(dir, `build/agents/helper/${target}/${helperFile(target)}`, "binary");
  write(dir, "build/agents/helper/manifest.json", "{}");
  return dir;
}

function withPackage(targets, body) {
  const dir = packageWithBuild(targets);
  try {
    body(packedPaths(dir));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("the npm package carries every installer, the launcher and the layout", () => {
  const paths = packedPaths();
  for (const path of [
    "bin/install",
    "bin/herdr-ade.js",
    "bin/plugin/install-files",
    "layouts/Workspaces.json",
    "src/plugins/editor/bin/install-files",
    "src/plugins/agents/bin/install-files",
    "src/plugins/browser/bin/install-files",
    "LICENSE",
    "NOTICE",
    "README.md",
  ]) {
    assert.ok(paths.includes(path), path);
  }
});

test("the npm package is @ejklock/herdr-ade and its only command is herdr-ade, run by the launcher it ships", () => {
  const manifest = JSON.parse(readFileSync(join(repo, "package.json"), "utf8"));
  assert.equal(manifest.name, "@ejklock/herdr-ade");
  assert.deepEqual(manifest.bin, { "herdr-ade": "bin/herdr-ade.js" });
  const paths = packedPaths();
  assert.ok(paths.includes("bin/herdr-ade.js"), "bin/herdr-ade.js");
  assert.ok(!paths.includes("bin/herdr-workspaces.js"), "the launcher of the earlier name");
});

test("the npm package carries the workspaces mod from the build folder and nothing of its sources or of a mods folder at the root", () => {
  withPackage(undefined, (paths) => {
    for (const path of [
      "build/workspaces/mods/workspaces/main.js",
      "build/workspaces/mods/workspaces/mod.json",
      "build/workspaces/mods/workspaces/plus.svg",
    ]) {
      assert.ok(paths.includes(path), path);
    }
    assert.deepEqual(
      paths.filter((path) => path.startsWith("mods/") || path.startsWith("src/plugins/workspaces/")),
      [],
    );
  });
});

test("the npm package leaves out the release command and its test", () => {
  const paths = packedPaths();
  assert.deepEqual(
    paths.filter((path) => /(^|\/)release(\.test)?\.js$/.test(path)),
    [],
  );
});

test("npm run release with no version prints the usage and exits 2, changing nothing", () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "release-script-test-")));
  try {
    copyFileSync(join(repo, "package.json"), join(dir, "package.json"));
    write(dir, "bin/release.js", readFileSync(join(repo, "bin", "release.js"), "utf8"));
    const run = spawnSync("npm", ["run", "release"], { cwd: dir, encoding: "utf8" });
    assert.equal(run.status, 2, run.stderr);
    assert.match(run.stderr, /usage: npm run release -- X\.Y\.Z \[--tag\]/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the npm package carries every mod file the plugins track and every compiled file, read from the build folder", () => {
  withPackage(undefined, (paths) => {
    for (const plugin of ["editor", "agents", "browser", "workspaces"]) {
      for (const path of [...trackedModFiles(plugin), ...compiledFiles[plugin]])
        assert.ok(paths.includes(`build/${plugin}/mods/${path}`), `build/${plugin}/mods/${path}`);
    }
    for (const path of [
      "build/editor/mods/editor-files/LICENSE-herdr-file-icons.txt",
      "build/editor/mods/editor-files/icons/LICENSE-material-icon-theme.txt",
      "build/editor/mods/editor-search/main.js",
      "build/agents/mods/chat/message-square.svg",
      "build/agents/mods/chat-view/LICENSE-lucide.txt",
      "build/agents/mods/usage/mod.json",
      "build/browser/mods/browser/mod.json",
      "build/browser/mods/browser/main.js",
      "build/workspaces/mods/workspaces/plus.svg",
    ]) {
      assert.ok(paths.includes(path), path);
    }
  });
});

test("no plugin tracks a main.js in a mod folder, so the bundle a build writes is the folder's only one", () => {
  const tracked = [];
  for (const plugin of readdirSync(join(repo, "src", "plugins"))) {
    const mods = join(repo, "src", "plugins", plugin, "mods");
    if (!existsSync(mods)) continue;
    for (const mod of readdirSync(mods)) {
      if (existsSync(join(mods, mod, "main.js"))) tracked.push(`${plugin}/mods/${mod}/main.js`);
    }
  }
  assert.deepEqual(tracked, []);
});

test("the npm package carries each editor mod's Lucide icons beside Lucide's license", () => {
  const icons = {
    "editor-changes": [
      "refresh-cw",
      "arrow-down-to-line",
      "arrow-up-from-line",
      "chevron-right",
      "chevron-down",
      "arrow-down",
      "arrow-up",
      "arrow-left",
    ],
    editor: ["maximize-2", "minimize-2"],
    "editor-diff": ["text-wrap", "arrow-up", "arrow-down", "external-link", "chevrons-up-down"],
    "editor-files": ["chevron-right", "chevron-down"],
    "editor-search": ["chevron-right", "chevron-down"],
  };
  withPackage(undefined, (paths) => {
    for (const [mod, names] of Object.entries(icons)) {
      for (const path of [...names.map((name) => `${name}.svg`), "LICENSE-lucide.txt"])
        assert.ok(paths.includes(`build/editor/mods/${mod}/${path}`), `build/editor/mods/${mod}/${path}`);
    }
  });
});

test("the npm package carries no tests, type files, plugin sources, crate files, earlier build output under a plugin or leftover mods", () => {
  const unwanted = /\.test\.[jt]s$|\.d\.ts$|(^|\/)jsconfig\.json$|(^|\/)\.|\/my-[a-z]+\/|^docs\/|^preview\.png$/;
  withPackage(undefined, (paths) => {
    assert.deepEqual(
      paths.filter((path) => unwanted.test(path)),
      [],
    );
    assert.deepEqual(paths.filter((path) => path.startsWith("src/plugins/")).sort(), [
      "src/plugins/agents/bin/install-files",
      "src/plugins/browser/bin/install-files",
      "src/plugins/editor/bin/install-files",
    ]);
    assert.deepEqual(
      paths.filter((path) => /\/target\//.test(path)),
      [],
    );
  });
});

test("the npm package carries the reader helper's built binaries and manifest and nothing else of the helper", () => {
  const targets = ["x86_64-unknown-linux-musl", "aarch64-apple-darwin"];
  withPackage(targets, (paths) => {
    assert.deepEqual(paths.filter((path) => path.startsWith("build/agents/helper")).sort(), [
      "build/agents/helper/aarch64-apple-darwin/reader-helper",
      "build/agents/helper/manifest.json",
      "build/agents/helper/x86_64-unknown-linux-musl/reader-helper",
    ]);
    assert.deepEqual(
      paths.filter((path) => path.startsWith("src/plugins/agents/helper/")),
      [],
    );
  });
});

test("the npm package carries the Windows target's reader-helper.exe beside the other binaries", () => {
  const targets = ["x86_64-unknown-linux-musl", "x86_64-pc-windows-msvc"];
  withPackage(targets, (paths) => {
    assert.deepEqual(paths.filter((path) => path.startsWith("build/agents/helper")).sort(), [
      "build/agents/helper/manifest.json",
      "build/agents/helper/x86_64-pc-windows-msvc/reader-helper.exe",
      "build/agents/helper/x86_64-unknown-linux-musl/reader-helper",
    ]);
  });
});

test("the agents plugin's local install builds the reader helper when cargo is present and says so when it is not", () => {
  const script = JSON.parse(readFileSync(join(repo, "src", "plugins", "agents", "package.json"), "utf8")).scripts[
    "install:files"
  ];
  assert.match(script, /command -v cargo/);
  assert.match(script, /sh helper\/bin\/build/);
  assert.match(script, /installing without the reader helper/);
});

test("the npm package carries the chat and usage mods only under the agents plugin", () => {
  withPackage(undefined, (paths) => {
    assert.deepEqual(
      paths.filter((path) => /^(src\/plugins|build)\/(chat|usage)\//.test(path)),
      [],
    );
  });
});

test("packing builds every plugin", () => {
  const prepack = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")).scripts.prepack;
  assert.match(prepack, /npm run build --workspace src\/plugins\/editor/);
  assert.match(prepack, /npm run build --workspace src\/plugins\/agents/);
  assert.match(prepack, /npm run build --workspace src\/plugins\/browser/);
  assert.match(prepack, /npm run build --workspace src\/plugins\/workspaces/);
});
