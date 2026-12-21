import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { basename, join } from "node:path";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import type { HelperRun, HelperTarget } from "@herdr-ade/agent-port";
import { createHelperRunner, type HelperHost } from "../../src/helper/runner.ts";
import { HELPER_VERSION } from "../../src/helper/version.ts";

// These tests run the PowerShell and icacls commands the runner sends to a Windows machine, for real, against a
// scratch folder that stands in for the user's local application data. They need a Windows machine.
const SKIP =
  process.platform === "win32"
    ? false
    : "the PowerShell and icacls commands the runner sends run only on a Windows machine";

const WINDOWS_TARGET = "x86_64-pc-windows-msvc";
const SYSTEM_FOLDER = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
const ICACLS = join(SYSTEM_FOLDER, "icacls.exe");
/**
 * A program that prints a known marker from the copied file itself, standing in for the helper. A system program such as
 * `where.exe` cannot stand in: copied out of System32 it loses its language resource files and prints nothing.
 */
const STAND_IN = process.execPath;
const STAND_IN_ARGS = ["-e", "process.stdout.write('helper ran')"];
const STAND_IN_OUTPUT = "helper ran";
const OPTIONS = { timeout: 120_000 };
const remote: HelperTarget = { terminal: "box/t1", machine: "box", local: false };

const sha256Of = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

let root: string;
let appHome: string;
let localAppData: string;
let landing: string;
let decoy: string;
/** The runs of `hc put`, one entry for each file it sent. */
let puts: string[];

/** The folder the scripts install into, for a binary with this hash. */
const installFolder = (sha: string) =>
  join(localAppData, "herdr-workspaces", "reader-helper", `${HELPER_VERSION}-${sha.slice(0, 16)}`);
const installedBinary = (sha: string) => join(installFolder(sha), "reader-helper.exe");

/** Puts a stand-in program in the app home, where the installer would, and the manifest that lists it; its sha256. */
function placeStandIn(program: string, listedSha?: string): string {
  const folder = join(appHome, "helpers", "reader-helper", HELPER_VERSION);
  mkdirSync(join(folder, WINDOWS_TARGET), { recursive: true });
  copyFileSync(program, join(folder, WINDOWS_TARGET, "reader-helper.exe"));
  const sha = sha256Of(program);
  const manifest = {
    version: HELPER_VERSION,
    binaries: { [WINDOWS_TARGET]: { sha256: listedSha ?? sha, size: statSync(program).size } },
  };
  writeFileSync(join(folder, "manifest.json"), JSON.stringify(manifest));
  return sha;
}

/** Herdr's `exec` on this machine, with the scratch folder as the user's local application data. */
function execHere(): HelperHost["exec"] {
  const env = { ...process.env, LOCALAPPDATA: localAppData };
  return (command, args = [], options = {}) =>
    new Promise((resolve, reject) => {
      execFile(
        command,
        args,
        { env, timeout: options.timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
        (error, stdout, stderr) => {
          if (error === null) resolve({ code: 0, stdout, stderr });
          else if (typeof error.code === "number") resolve({ code: error.code, stdout, stderr });
          else reject(error);
        },
      );
    });
}

/** A host that runs everything here; `hc put` copies the file into the landing folder and says where it landed. */
function host(): HelperHost {
  return {
    exec: execHere(),
    hc: async (args) => {
      const file = args[3] ?? "";
      mkdirSync(landing, { recursive: true });
      const landed = join(landing, basename(file));
      copyFileSync(file, landed);
      puts.push(file);
      return { code: 0, stdout: JSON.stringify({ path: landed, bytes: statSync(landed).size }), stderr: "" };
    },
    appHome: () => appHome,
    readTextFile: async (path) => readFileSync(path, "utf8"),
  };
}

/** The accounts an `icacls` listing names, in lower case, and whether any of its entries is inherited. */
function listing(path: string): { accounts: string[]; inherited: boolean } {
  const output = execFileSync(ICACLS, [path], { encoding: "utf8" });
  const entries = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.includes(":("))
    .map((line) => (line.startsWith(path) ? line.slice(path.length).trim() : line));
  return {
    accounts: entries.map((entry) => entry.replace(/:\(.*$/, "").toLowerCase()).sort(),
    inherited: entries.some((entry) => entry.includes("(I)")),
  };
}

/** Asserts that a folder lists only the user and SYSTEM and has no inherited entry. */
function assertUserAndSystemOnly(folder: string) {
  const { accounts, inherited } = listing(folder);
  const user = (process.env.USERNAME ?? "").toLowerCase();
  assert.equal(accounts.length, 2, `${folder} lists ${accounts.join(", ")}`);
  assert.ok(accounts.includes("nt authority\\system"), `${folder} lists ${accounts.join(", ")}`);
  assert.ok(
    accounts.some((account) => account.endsWith(`\\${user}`)),
    `${folder} lists ${accounts.join(", ")}`,
  );
  assert.equal(inherited, false, folder);
}

const ranStdout = (answer: HelperRun) => {
  assert.equal(answer.kind, "ran", JSON.stringify(answer));
  return answer.kind === "ran" ? answer.stdout : "";
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "windows scripts "));
  appHome = join(root, "app home's");
  localAppData = join(root, "Local App's Data");
  landing = join(root, "put here's é");
  decoy = join(root, "decoy");
  puts = [];
  for (const folder of [appHome, localAppData, decoy]) mkdirSync(folder);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("installing the helper on a Windows machine", { skip: SKIP }, () => {
  it(
    "tells that the machine is a Windows one, and that it has a binary for its CPU",
    { timeout: 120_000 },
    async () => {
      placeStandIn(STAND_IN);
      const runner = createHelperRunner(host(), remote);
      assert.equal(await runner.system?.(), "windows");
      assert.equal(ranStdout(await runner.run(STAND_IN_ARGS, OPTIONS)), STAND_IN_OUTPUT);
    },
  );

  it(
    "installs a binary whose hash matches, runs it, and leaves one file in a folder only the user and SYSTEM can open",
    { timeout: 120_000 },
    async () => {
      const sha = placeStandIn(STAND_IN);
      const answer = await createHelperRunner(host(), remote).run(STAND_IN_ARGS, OPTIONS);
      assert.equal(ranStdout(answer), STAND_IN_OUTPUT);
      assert.deepEqual(readdirSync(installFolder(sha)), ["reader-helper.exe"]);
      assert.equal(sha256Of(installedBinary(sha)), sha);
      assert.deepEqual(puts, [
        join(appHome, "helpers", "reader-helper", HELPER_VERSION, WINDOWS_TARGET, "reader-helper.exe"),
      ]);
      assert.equal(existsSync(join(landing, "reader-helper.exe")), false);
    },
  );

  it("restricts the folders to the user and SYSTEM, with no inherited entry", { timeout: 120_000 }, async () => {
    const sha = placeStandIn(STAND_IN);
    await createHelperRunner(host(), remote).run(STAND_IN_ARGS, OPTIONS);
    for (const folder of [installFolder(sha), join(localAppData, "herdr-workspaces", "reader-helper")])
      assertUserAndSystemOnly(folder);
  });

  it(
    "runs the copy it installed again with no further send, and another runner finds the copy by checking it",
    { timeout: 120_000 },
    async () => {
      placeStandIn(STAND_IN);
      const first = createHelperRunner(host(), remote);
      assert.equal(ranStdout(await first.run(STAND_IN_ARGS, OPTIONS)), STAND_IN_OUTPUT);
      assert.equal(ranStdout(await first.run(STAND_IN_ARGS, OPTIONS)), STAND_IN_OUTPUT);
      assert.equal(ranStdout(await createHelperRunner(host(), remote).run(STAND_IN_ARGS, OPTIONS)), STAND_IN_OUTPUT);
      assert.equal(puts.length, 1);
    },
  );

  it(
    "refuses a binary whose hash is not the manifest's, installs nothing and leaves no copy of it",
    { timeout: 120_000 },
    async () => {
      const listed = "0".repeat(64);
      placeStandIn(STAND_IN, listed);
      const answer = await createHelperRunner(host(), remote).run(STAND_IN_ARGS, OPTIONS);
      assert.equal(answer.kind, "failed", JSON.stringify(answer));
      assert.ok(answer.kind === "failed" && answer.message.includes(listed), JSON.stringify(answer));
      assert.deepEqual(existsSync(installFolder(listed)) ? readdirSync(installFolder(listed)) : [], []);
      assert.equal(existsSync(join(landing, "reader-helper.exe")), false);
    },
  );

  it("replaces an installed copy whose bytes changed, and sends the binary again", { timeout: 120_000 }, async () => {
    const sha = placeStandIn(STAND_IN);
    await createHelperRunner(host(), remote).run(STAND_IN_ARGS, OPTIONS);
    writeFileSync(installedBinary(sha), "not the helper");
    assert.equal(ranStdout(await createHelperRunner(host(), remote).run(STAND_IN_ARGS, OPTIONS)), STAND_IN_OUTPUT);
    assert.equal(sha256Of(installedBinary(sha)), sha);
    assert.equal(puts.length, 2);
  });

  it(
    "closes a folder that someone else was given access to, before it runs the copy",
    { timeout: 120_000 },
    async () => {
      const sha = placeStandIn(STAND_IN);
      await createHelperRunner(host(), remote).run(STAND_IN_ARGS, OPTIONS);
      execFileSync(ICACLS, [installFolder(sha), "/grant", "*S-1-1-0:(OI)(CI)R"]);
      assert.ok(listing(installFolder(sha)).accounts.some((account) => account.includes("everyone")));
      assert.equal(ranStdout(await createHelperRunner(host(), remote).run(STAND_IN_ARGS, OPTIONS)), STAND_IN_OUTPUT);
      assertUserAndSystemOnly(installFolder(sha));
      assert.equal(puts.length, 2);
    },
  );

  it(
    "refuses a folder on the way that is a junction, writes nothing through it and removes the landed file",
    { timeout: 120_000 },
    async () => {
      placeStandIn(STAND_IN);
      symlinkSync(decoy, join(localAppData, "herdr-workspaces"), "junction");
      const answer = await createHelperRunner(host(), remote).run(STAND_IN_ARGS, OPTIONS);
      assert.equal(answer.kind, "failed", JSON.stringify(answer));
      assert.deepEqual(readdirSync(decoy), []);
      assert.equal(existsSync(join(landing, "reader-helper.exe")), false);
    },
  );

  it("hands the helper every argument as it was given, with no shell to read it", { timeout: 120_000 }, async () => {
    placeStandIn(STAND_IN);
    const args = [
      "-p",
      "JSON.stringify(process.argv.slice(1))",
      "a b",
      "it's",
      "$env:PATH",
      "`id`",
      "x; y & z | w",
      "--flag=-x",
      "-",
      "50%",
      "\\\\trailing\\",
    ];
    const answer = await createHelperRunner(host(), remote).run(args, OPTIONS);
    assert.deepEqual(JSON.parse(ranStdout(answer)), args.slice(2));
  });
});
