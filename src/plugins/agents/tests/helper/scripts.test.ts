import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import {
  CHECK_AND_RUN_SCRIPT,
  INSTALL_SCRIPT,
  RUN_SCRIPT,
  createHelperRunner,
  type HelperHost,
} from "../../src/helper/runner.ts";
import type { ExecResult } from "../../src/reader/read.ts";

const VERSION = "0.1.0";
const SYSTEMS: { uname: [string, string]; target: string }[] = [
  { uname: ["Linux", "x86_64"], target: "x86_64-unknown-linux-musl" },
  { uname: ["Linux", "aarch64"], target: "aarch64-unknown-linux-musl" },
  { uname: ["Darwin", "x86_64"], target: "x86_64-apple-darwin" },
  { uname: ["Darwin", "arm64"], target: "aarch64-apple-darwin" },
];
const STAND_IN = `#!/bin/sh
printf 'standin'
for arg in "$@"; do printf '[%s]' "$arg"; done
`;
const HOSTILE = ["x; rm -rf ~", "$(touch pwned)", "line one\nline two", "--flag=-x", "-", "a b  c", "`id`", "'quoted'"];
const BRACKETED = (args: string[]) => `standin${args.map((arg) => `[${arg}]`).join("")}`;

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const REAL_SHA = sha256(STAND_IN);
const OTHER_SHA = sha256("another binary");

let root: string;
let home: string;
let tools: string;
let landing: string;

/** The first executable called `name` on the PATH the tests run under. */
function findTool(name: string): string | undefined {
  for (const folder of (process.env.PATH ?? "").split(delimiter)) {
    const candidate = join(folder, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      continue;
    }
  }
  return undefined;
}

/** Fills the tools folder, the PATH of every script run, with the utilities the scripts use and the given hash tools. */
function stockTools(folder: string, hashTools: string[]) {
  mkdirSync(folder, { recursive: true });
  for (const name of ["cut", "mkdir", "chmod", "cp", "mv", "rm", "cat", "find", ...hashTools]) {
    const found = findTool(name);
    if (found !== undefined) symlinkSync(found, join(folder, name));
  }
  const uname = join(folder, "uname");
  writeFileSync(
    uname,
    `#!/bin/sh\nanswer=\nfor flag in "$@"; do\n  case "$flag" in -s) part="\${FAKE_UNAME_S-Linux}" ;; -m) part="\${FAKE_UNAME_M-x86_64}" ;; esac\n  answer="\${answer:+$answer }$part"\ndone\nprintf '%s\\n' "$answer"\n`,
  );
  chmodSync(uname, 0o755);
}

type Run = ExecResult;
type Machine = { uname?: [string, string]; tools?: string };

/** Runs a script with `sh -c` as the machine's exec does: the scratch home, only the tools folder on the PATH. */
function runScript(script: string, args: string[], machine: Machine = {}): Promise<Run> {
  const [system, cpu] = machine.uname ?? ["Linux", "x86_64"];
  const env = { HOME: home, PATH: machine.tools ?? tools, FAKE_UNAME_S: system, FAKE_UNAME_M: cpu };
  return new Promise((resolve) => {
    execFile("/bin/sh", ["-c", script, "reader-helper", ...args], { env }, (error, stdout, stderr) => {
      resolve({ code: error === null ? 0 : typeof error.code === "number" ? error.code : 1, stdout, stderr });
    });
  });
}

const cacheBase = () => join(home, ".cache", "herdr-workspaces", "reader-helper");
const cacheDir = (sha = REAL_SHA) => join(cacheBase(), `${VERSION}-${sha.slice(0, 16)}`);
const mode = (path: string) => statSync(path).mode & 0o777;

/** A stand-in binary the machine holds in its cache folder, as an earlier install left it. */
function placeCopy(content = STAND_IN, sha = REAL_SHA) {
  mkdirSync(cacheDir(sha), { recursive: true, mode: 0o700 });
  writeFileSync(join(cacheDir(sha), "reader-helper"), content, { mode: 0o755 });
}

const landFile = (content = STAND_IN) => {
  const path = join(landing, "reader-helper");
  writeFileSync(path, content);
  return path;
};

const sameSha = (sha: string) => [sha, sha, sha, sha];
const checkArgs = (shas: string[], args: string[] = []) => [VERSION, ...shas, ...args];
const folders = (sha: string) => sameSha(`${VERSION}-${sha.slice(0, 16)}`);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "helper-scripts-"));
  home = join(root, "home");
  landing = join(root, "landing");
  tools = join(root, "tools");
  mkdirSync(home);
  mkdirSync(landing);
  stockTools(tools, ["sha256sum", "shasum"]);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("installing the helper on a machine", () => {
  it("creates a folder only the user can open, a binary the user can run, no temporary file, and runs the binary with the exact args", async () => {
    const landed = landFile();
    const result = await runScript(INSTALL_SCRIPT, [landed, REAL_SHA, VERSION, ...HOSTILE]);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout, BRACKETED(HOSTILE));
    assert.equal(mode(cacheDir()), 0o700);
    assert.equal(mode(cacheBase()), 0o700);
    assert.equal(mode(join(cacheDir(), "reader-helper")), 0o755);
    assert.deepEqual(
      readdirSync(cacheDir(), { withFileTypes: true }).map((entry) => entry.name),
      ["reader-helper"],
    );
    assert.equal(existsSync(landed), false);
  });

  it("replaces a copy with another hash and narrows a folder that others could open", async () => {
    placeCopy("old binary", REAL_SHA);
    chmodSync(cacheDir(), 0o755);
    const result = await runScript(INSTALL_SCRIPT, [landFile(), REAL_SHA, VERSION, "x"]);
    assert.equal(result.stdout, "standin[x]");
    assert.equal(mode(cacheDir()), 0o700);
  });

  it("refuses a landed file whose hash differs: removes it, installs nothing and leaves no temporary file", async () => {
    const landed = landFile("a different binary");
    const result = await runScript(INSTALL_SCRIPT, [landed, REAL_SHA, VERSION, "x"]);
    assert.equal(result.code, 96);
    assert.ok(result.stderr.includes(REAL_SHA), result.stderr);
    assert.equal(result.stdout, "");
    assert.equal(existsSync(landed), false);
    assert.deepEqual(readdirSync(cacheDir()), []);
  });

  it("keeps an earlier good copy in place when the new one is refused", async () => {
    placeCopy();
    await runScript(INSTALL_SCRIPT, [landFile("a different binary"), REAL_SHA, VERSION]);
    const result = await runScript(CHECK_AND_RUN_SCRIPT, checkArgs(sameSha(REAL_SHA), ["still"]));
    assert.equal(result.stdout, "standin[still]");
  });

  it("refuses a cache folder that is a symlink, writes nothing through it and removes the landed file", async () => {
    const elsewhere = join(root, "elsewhere");
    mkdirSync(elsewhere);
    mkdirSync(cacheBase(), { recursive: true });
    symlinkSync(elsewhere, cacheDir());
    const landed = landFile();
    const result = await runScript(INSTALL_SCRIPT, [landed, REAL_SHA, VERSION]);
    assert.equal(result.code, 99);
    assert.match(result.stderr, /symlink/);
    assert.deepEqual(readdirSync(elsewhere), []);
    assert.equal(existsSync(landed), false);
  });

  it("refuses a binary path that is a symlink and leaves what it points at alone", async () => {
    const victim = join(root, "victim");
    writeFileSync(victim, "keep me");
    mkdirSync(cacheDir(), { recursive: true });
    symlinkSync(victim, join(cacheDir(), "reader-helper"));
    const result = await runScript(INSTALL_SCRIPT, [landFile(), REAL_SHA, VERSION]);
    assert.equal(result.code, 99);
    assert.match(result.stderr, /symlink/);
    assert.equal(statSync(victim).size, "keep me".length);
    assert.deepEqual(readdirSync(cacheDir()), ["reader-helper"]);
  });

  it("refuses a cache base that is a symlink", async () => {
    const elsewhere = join(root, "elsewhere");
    mkdirSync(elsewhere);
    mkdirSync(join(home, ".cache", "herdr-workspaces"), { recursive: true });
    symlinkSync(elsewhere, cacheBase());
    const result = await runScript(INSTALL_SCRIPT, [landFile(), REAL_SHA, VERSION]);
    assert.equal(result.code, 99);
    assert.deepEqual(readdirSync(elsewhere), []);
  });

  it("refuses a .cache or herdr-workspaces folder that is a symlink and writes nothing through it", async () => {
    for (const link of [join(home, ".cache"), join(home, ".cache", "herdr-workspaces")]) {
      rmSync(join(home, ".cache"), { recursive: true, force: true });
      const elsewhere = join(root, "elsewhere");
      rmSync(elsewhere, { recursive: true, force: true });
      mkdirSync(elsewhere);
      mkdirSync(join(link, ".."), { recursive: true });
      symlinkSync(elsewhere, link);
      const landed = landFile();
      const result = await runScript(INSTALL_SCRIPT, [landed, REAL_SHA, VERSION]);
      assert.equal(result.code, 99, link);
      assert.match(result.stderr, /symlink/, link);
      assert.deepEqual(readdirSync(elsewhere), [], link);
      assert.equal(existsSync(landed), false, link);
    }
  });

  it("exits with its own status, and removes the landed file and its temporary file, when a signal interrupts it", async () => {
    const interrupting = join(root, "interrupting");
    stockTools(interrupting, ["sha256sum"]);
    rmSync(join(interrupting, "cp"));
    writeFileSync(join(interrupting, "cp"), "#!/bin/sh\nkill -TERM $PPID\n");
    chmodSync(join(interrupting, "cp"), 0o755);
    const landed = landFile();
    const result = await runScript(INSTALL_SCRIPT, [landed, REAL_SHA, VERSION], { tools: interrupting });
    assert.equal(result.code, 95);
    assert.equal(existsSync(landed), false);
    assert.deepEqual(readdirSync(cacheDir()), []);
  });

  it("fails and removes the landed file when it is gone before the copy", async () => {
    const result = await runScript(INSTALL_SCRIPT, [join(landing, "missing"), REAL_SHA, VERSION]);
    assert.equal(result.code, 99);
    assert.deepEqual(readdirSync(cacheDir()), []);
  });

  it(
    "takes the hash from shasum -a 256 when sha256sum is not on the PATH",
    { skip: findTool("shasum") === undefined && "shasum is not installed here, so the fallback cannot run" },
    async () => {
      const shasumOnly = join(root, "shasum-only");
      stockTools(shasumOnly, ["shasum"]);
      assert.equal(existsSync(join(shasumOnly, "sha256sum")), false);
      const result = await runScript(INSTALL_SCRIPT, [landFile(), REAL_SHA, VERSION, "y"], { tools: shasumOnly });
      assert.equal(result.code, 0, result.stderr);
      assert.equal(result.stdout, "standin[y]");
      const refused = await runScript(INSTALL_SCRIPT, [landFile("a different binary"), REAL_SHA, VERSION], {
        tools: shasumOnly,
      });
      assert.equal(refused.code, 96);
    },
  );

  it("refuses to install when neither sha256sum nor shasum is installed", async () => {
    const bare = join(root, "bare");
    stockTools(bare, []);
    const landed = landFile();
    const result = await runScript(INSTALL_SCRIPT, [landed, REAL_SHA, VERSION], { tools: bare });
    assert.equal(result.code, 99);
    assert.match(result.stderr, /sha256sum/);
    assert.equal(existsSync(join(cacheDir(), "reader-helper")), false);
    assert.equal(existsSync(landed), false);
  });
});

describe("checking and running the helper on a machine", () => {
  it("runs a matching copy with the exact args, each one a separate argument", async () => {
    placeCopy();
    const result = await runScript(CHECK_AND_RUN_SCRIPT, checkArgs(sameSha(REAL_SHA), HOSTILE));
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout, BRACKETED(HOSTILE));
    assert.equal(existsSync(join(home, "pwned")), false);
  });

  it("answers not installed, with the machine's target, for a copy with another hash", async () => {
    placeCopy("not the helper");
    const result = await runScript(CHECK_AND_RUN_SCRIPT, checkArgs(sameSha(REAL_SHA), ["x"]));
    assert.equal(result.code, 97);
    assert.equal(result.stdout, "x86_64-unknown-linux-musl");
  });

  it("answers not installed when the copy is missing, is not executable or is a symlink", async () => {
    assert.equal((await runScript(CHECK_AND_RUN_SCRIPT, checkArgs(sameSha(REAL_SHA)))).code, 97);
    placeCopy();
    chmodSync(join(cacheDir(), "reader-helper"), 0o644);
    assert.equal((await runScript(CHECK_AND_RUN_SCRIPT, checkArgs(sameSha(REAL_SHA)))).code, 97);
    rmSync(cacheDir(), { recursive: true });
    const real = join(root, "real");
    mkdirSync(real);
    copyFileSync(landFile(), join(real, "reader-helper"));
    chmodSync(join(real, "reader-helper"), 0o755);
    mkdirSync(cacheBase(), { recursive: true });
    symlinkSync(real, cacheDir());
    assert.equal((await runScript(CHECK_AND_RUN_SCRIPT, checkArgs(sameSha(REAL_SHA)))).code, 97);
  });

  it("answers not installed for a matching copy behind a symlinked cache base, binary path, .cache or herdr-workspaces", async () => {
    const real = join(root, "real");
    const links = [
      ["cache base", cacheBase()],
      ["binary path", join(cacheDir(), "reader-helper")],
      ["herdr-workspaces", join(home, ".cache", "herdr-workspaces")],
      [".cache", join(home, ".cache")],
    ] as const;
    for (const [name, link] of links) {
      rmSync(join(home, ".cache"), { recursive: true, force: true });
      rmSync(real, { recursive: true, force: true });
      placeCopy();
      renameSync(link, real);
      symlinkSync(real, link);
      const result = await runScript(CHECK_AND_RUN_SCRIPT, checkArgs(sameSha(REAL_SHA), ["x"]));
      assert.equal(result.code, 97, name);
      assert.equal(result.stdout, "x86_64-unknown-linux-musl", name);
    }
  });

  it("answers not installed for a matching copy in a cache folder that others can open, so the install narrows it", async () => {
    for (const open of [0o777, 0o755, 0o750, 0o705]) {
      placeCopy();
      chmodSync(cacheDir(), open);
      const result = await runScript(CHECK_AND_RUN_SCRIPT, checkArgs(sameSha(REAL_SHA), ["x"]));
      assert.equal(result.code, 97, open.toString(8));
      assert.equal(result.stdout, "x86_64-unknown-linux-musl");
      rmSync(cacheDir(), { recursive: true });
    }
  });

  for (const { uname, target } of SYSTEMS) {
    it(`picks the hash and the binary of ${target} for a machine that answers ${uname.join(" ")}`, async () => {
      const slot = SYSTEMS.findIndex((entry) => entry.target === target);
      placeCopy();
      const right = SYSTEMS.map((_, index) => (index === slot ? REAL_SHA : OTHER_SHA));
      const found = await runScript(CHECK_AND_RUN_SCRIPT, checkArgs(right, ["go"]), { uname });
      assert.equal(found.stdout, "standin[go]");
      const wrong = SYSTEMS.map((_, index) => (index === (slot + 1) % 4 ? REAL_SHA : OTHER_SHA));
      const missing = await runScript(CHECK_AND_RUN_SCRIPT, checkArgs(wrong, ["go"]), { uname });
      assert.deepEqual([missing.code, missing.stdout], [97, target]);
    });
  }

  it("answers that it has no binary for a system, a CPU or a target the manifest lacks", async () => {
    placeCopy();
    for (const uname of [
      ["Linux", "riscv64"],
      ["FreeBSD", "amd64"],
      ["", ""],
      ["Linux", "x86_64 extra"],
    ] as [string, string][]) {
      const result = await runScript(CHECK_AND_RUN_SCRIPT, checkArgs(sameSha(REAL_SHA)), { uname });
      assert.equal(result.code, 98, uname.join(" "));
      assert.equal(result.stdout, "", uname.join(" "));
    }
    const lacking = await runScript(CHECK_AND_RUN_SCRIPT, checkArgs(["", REAL_SHA, REAL_SHA, REAL_SHA]));
    assert.equal(lacking.code, 98);
  });

  it(
    "takes the hash from shasum -a 256 when sha256sum is not on the PATH",
    { skip: findTool("shasum") === undefined && "shasum is not installed here, so the fallback cannot run" },
    async () => {
      const shasumOnly = join(root, "shasum-only");
      stockTools(shasumOnly, ["shasum"]);
      placeCopy();
      const found = await runScript(CHECK_AND_RUN_SCRIPT, checkArgs(sameSha(REAL_SHA), ["z"]), { tools: shasumOnly });
      assert.equal(found.stdout, "standin[z]");
      placeCopy("not the helper", OTHER_SHA);
      const refused = await runScript(CHECK_AND_RUN_SCRIPT, checkArgs(sameSha(OTHER_SHA)), { tools: shasumOnly });
      assert.equal(refused.code, 97);
    },
  );

  it("answers not installed, and never runs the copy, when no hash tool is installed", async () => {
    const bare = join(root, "bare");
    stockTools(bare, []);
    placeCopy();
    const result = await runScript(CHECK_AND_RUN_SCRIPT, checkArgs(sameSha(REAL_SHA), ["x"]), { tools: bare });
    assert.equal(result.code, 97);
    assert.equal(result.stdout, "x86_64-unknown-linux-musl");
  });
});

describe("running the helper on a machine without the hash check", () => {
  it("runs the copy in the folder for the machine's target with the exact args", async () => {
    placeCopy();
    const result = await runScript(RUN_SCRIPT, [...folders(REAL_SHA), ...HOSTILE]);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout, BRACKETED(HOSTILE));
  });

  it("exits 127 when the copy has gone, so the caller can send it again", async () => {
    const result = await runScript(RUN_SCRIPT, [...folders(REAL_SHA), "x"]);
    assert.equal(result.code, 127);
  });

  it("answers that it has no binary for a machine it knows no target for", async () => {
    placeCopy();
    const result = await runScript(RUN_SCRIPT, [...folders(REAL_SHA), "x"], { uname: ["Linux", "riscv64"] });
    assert.equal(result.code, 98);
  });
});

describe("the runner against a machine that runs the scripts for real", () => {
  let appHome: string;
  let puts: number;

  /** An app home that holds the stand-in as the Linux x86_64 binary, with the manifest the installer writes. */
  function installAppHome(manifestSha = REAL_SHA) {
    const folder = join(appHome, "helpers", "reader-helper", VERSION);
    mkdirSync(join(folder, "x86_64-unknown-linux-musl"), { recursive: true });
    writeFileSync(join(folder, "x86_64-unknown-linux-musl", "reader-helper"), STAND_IN, { mode: 0o755 });
    const binaries = Object.fromEntries(
      SYSTEMS.map((entry) => [entry.target, { sha256: manifestSha, size: STAND_IN.length }]),
    );
    writeFileSync(join(folder, "manifest.json"), JSON.stringify({ version: VERSION, binaries }));
  }

  /** The host: exec runs `sh` for real on the scratch home, and answers `uname` as the scratch machine's; hc put copies the file into the landing folder. */
  function host(cpu = "x86_64"): HelperHost {
    return {
      exec: (command, args = []) =>
        new Promise((resolve) => {
          const env = { HOME: home, PATH: tools, FAKE_UNAME_S: "Linux", FAKE_UNAME_M: cpu };
          const [program, programArgs] = command === "uname" ? [join(tools, "uname"), args] : ["/bin/sh", args];
          execFile(program, programArgs, { env }, (error, stdout, stderr) => {
            resolve({ code: error === null ? 0 : typeof error.code === "number" ? error.code : 1, stdout, stderr });
          });
        }),
      hc: async (args) => {
        puts += 1;
        const landed = join(landing, `put-${puts}`);
        copyFileSync(args[3] ?? "", landed);
        return { code: 0, stdout: JSON.stringify({ path: landed, bytes: STAND_IN.length }), stderr: "" };
      },
      appHome: () => appHome,
      readTextFile: async (path) => (existsSync(path) ? readFileSync(path, "utf8") : null),
    };
  }

  const target = { terminal: "box/t7", machine: "box", local: false };

  beforeEach(() => {
    appHome = join(root, "app");
    puts = 0;
    installAppHome();
  });

  it("sends, installs and runs the binary on first use, then runs it without sending again", async () => {
    const runner = createHelperRunner(host(), target);
    const first = await runner.run(["a", "b c"], { timeout: 5000 });
    assert.deepEqual(first, { kind: "ran", code: 0, stdout: "standin[a][b c]", stderr: "" });
    assert.equal(puts, 1);
    assert.deepEqual(readdirSync(cacheDir()), ["reader-helper"]);
    assert.deepEqual(readdirSync(landing), []);
    const second = await runner.run(["again"], { timeout: 5000 });
    assert.equal(second.kind === "ran" && second.stdout, "standin[again]");
    assert.equal(puts, 1);
  });

  it("uses a copy the machine already holds without sending anything", async () => {
    placeCopy();
    const answer = await createHelperRunner(host(), target).run(["held"], { timeout: 5000 });
    assert.equal(answer.kind === "ran" && answer.stdout, "standin[held]");
    assert.equal(puts, 0);
  });

  it("reinstalls a matching copy from a cache folder that others can open, leaving the folder closed to them", async () => {
    placeCopy();
    chmodSync(cacheDir(), 0o777);
    const answer = await createHelperRunner(host(), target).run(["narrow"], { timeout: 5000 });
    assert.equal(answer.kind === "ran" && answer.stdout, "standin[narrow]");
    assert.equal(mode(cacheDir()), 0o700);
    assert.equal(puts, 1);
  });

  it("replaces a copy with the wrong content", async () => {
    placeCopy("a stale binary");
    const answer = await createHelperRunner(host(), target).run(["fresh"], { timeout: 5000 });
    assert.equal(answer.kind === "ran" && answer.stdout, "standin[fresh]");
    assert.equal(puts, 1);
  });

  it("sends again after the copy vanished between two runs", async () => {
    const runner = createHelperRunner(host(), target);
    await runner.run(["a"], { timeout: 5000 });
    rmSync(cacheBase(), { recursive: true });
    const answer = await runner.run(["b"], { timeout: 5000 });
    assert.equal(answer.kind === "ran" && answer.stdout, "standin[b]");
    assert.equal(puts, 2);
  });

  it("sends once for two runs started together", async () => {
    const runner = createHelperRunner(host(), target);
    const [one, two] = await Promise.all([
      runner.run(["one"], { timeout: 5000 }),
      runner.run(["two"], { timeout: 5000 }),
    ]);
    assert.equal(one.kind === "ran" && one.stdout, "standin[one]");
    assert.equal(two.kind === "ran" && two.stdout, "standin[two]");
    assert.equal(puts, 1);
  });

  it("refuses a binary that differs from the manifest, names the sha256, and installs nothing", async () => {
    installAppHome(OTHER_SHA);
    const answer = await createHelperRunner(host(), target).run(["x"], { timeout: 5000 });
    assert.equal(answer.kind, "failed");
    assert.ok(answer.kind === "failed" && answer.message.includes(OTHER_SHA), JSON.stringify(answer));
    assert.equal(existsSync(join(cacheBase(), `${VERSION}-${OTHER_SHA.slice(0, 16)}`, "reader-helper")), false);
    assert.deepEqual(readdirSync(landing), []);
  });

  it("answers unsupported, with nothing sent, for a machine whose CPU has no binary", async () => {
    const answer = await createHelperRunner(host("riscv64"), target).run(["x"], { timeout: 5000 });
    assert.deepEqual(answer, { kind: "unsupported", message: "can't read conversations on this machine" });
    assert.equal(puts, 0);
  });
});
