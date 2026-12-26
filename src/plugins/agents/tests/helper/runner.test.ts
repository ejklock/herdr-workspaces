import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  WINDOWS_INSTALL_SCRIPT,
  createHelperRunner,
  createHelperRunners,
  landedPath,
  type HelperHost,
} from "../../src/helper/runner.ts";
import { HELPER_VERSION } from "../../src/helper/version.ts";
import type { ExecResult, HelperRun, HelperTarget } from "@herdr-ade/agent-port";

type Call = { command: string; args: string[]; on: string | null | undefined; timeout: number | undefined };
type Responder = (call: Call) => ExecResult | Promise<ExecResult>;

const APP_HOME = "/home/me/.config/herdr-app";
const BINARIES = `${APP_HOME}/helpers/reader-helper/${HELPER_VERSION}`;
const LINUX_X64 = "x86_64-unknown-linux-musl";
const LINUX_ARM = "aarch64-unknown-linux-musl";
const MAC_X64 = "x86_64-apple-darwin";
const MAC_ARM = "aarch64-apple-darwin";
const WINDOWS_X64 = "x86_64-pc-windows-msvc";
const SHAS: Record<string, string> = {
  [LINUX_X64]: "a".repeat(64),
  [LINUX_ARM]: "b".repeat(64),
  [MAC_X64]: "c".repeat(64),
  [MAC_ARM]: "d".repeat(64),
};
const WINDOWS_SHA = "f".repeat(64);
const UNSUPPORTED = "can't read conversations on this machine";
const NOT_INSTALLED = "the reader helper is not installed; run the installer";
const LANDED = "/var/tmp/hc-put/reader-helper";

const manifestText = (
  version = HELPER_VERSION,
  shas: Record<string, string> = { ...SHAS, [WINDOWS_X64]: WINDOWS_SHA },
) =>
  JSON.stringify({
    version,
    binaries: Object.fromEntries(Object.entries(shas).map(([target, sha256]) => [target, { sha256, size: 1000 }])),
  });

const ok = (stdout = "", stderr = ""): ExecResult => ({ code: 0, stdout, stderr });
const exited = (code: number, stdout = "", stderr = ""): ExecResult => ({ code, stdout, stderr });
const putJson = (path = LANDED): ExecResult => ok(JSON.stringify({ path, bytes: 1000 }));

type Fake = { host: HelperHost; execs: Call[]; probes: Call[]; hcs: string[][]; reads: string[] };

/** The calls that ask a machine for its system and CPU: `uname`, and the PowerShell that answers where `uname` is missing. */
const isProbe = (call: Call) => call.command === "uname" || call.args.some((arg) => arg.includes("RuntimeInformation"));

/** A machine that answers `uname` as a Linux x86_64 machine does. */
const linuxProbe: Responder = (call) => (call.command === "uname" ? ok("Linux x86_64\n") : exited(1));

/**
 * A host whose exec and hc answer through the given responders and record what was asked. The probe calls are answered
 * by `probe` and recorded apart from the other execs.
 */
function fakeHost(options: {
  manifest?: string | null;
  appHome?: string;
  probe?: Responder;
  exec: Responder;
  hc?: (args: string[]) => ExecResult | Promise<ExecResult>;
}): Fake {
  const fake: Fake = { host: undefined as never, execs: [], probes: [], hcs: [], reads: [] };
  fake.host = {
    exec: async (command, args = [], opts = {}) => {
      const call = { command, args, on: opts.on, timeout: opts.timeout };
      if (isProbe(call)) {
        fake.probes.push(call);
        return (options.probe ?? linuxProbe)(call);
      }
      fake.execs.push(call);
      return options.exec(call);
    },
    hc: async (args) => {
      fake.hcs.push(args);
      return (options.hc ?? (() => putJson()))(args);
    },
    appHome: () => options.appHome ?? APP_HOME,
    readTextFile: async (path) => {
      fake.reads.push(path);
      return options.manifest === undefined ? manifestText() : options.manifest;
    },
  };
  return fake;
}

const local: HelperTarget = { terminal: "t7", machine: null, local: true };
const remote: HelperTarget = { terminal: "box/t7", machine: "box", local: false };
const OPTIONS = { timeout: 5000 };

const isCheck = (call: Call) =>
  call.args.some((arg) => Object.values(SHAS).includes(arg)) && !call.args.includes(LANDED);
const isInstall = (call: Call) => call.args.includes(LANDED);

/**
 * A machine of this CPU and system whose cache starts empty: the check answers "not installed" until an install exec
 * has run, then runs the helper.
 */
function machine(target = LINUX_X64): Responder {
  let installed = false;
  return (call) => {
    if (isInstall(call)) {
      installed = true;
      return ok(`ran-after-install:${call.args.at(-1)}`);
    }
    if (isCheck(call)) return installed ? ok("ran") : exited(97, target);
    return ok("ran");
  };
}

const ranStdout = (answer: HelperRun) => {
  assert.equal(answer.kind, "ran", JSON.stringify(answer));
  return answer.kind === "ran" ? answer.stdout : "";
};
const failedMessage = (answer: HelperRun) => {
  assert.equal(answer.kind, "failed", JSON.stringify(answer));
  return answer.kind === "failed" ? answer.message : "";
};

describe("the helper version", () => {
  it("is the version of the crate the installer builds", () => {
    const cargo = readFileSync(new URL("../../helper/Cargo.toml", import.meta.url), "utf8");
    const crate = /^version = "(.*)"$/m.exec(cargo)?.[1];
    assert.equal(HELPER_VERSION, crate);
  });
});

describe("running the helper on this computer", () => {
  const unameAnswering =
    (answer: string): Responder =>
    () =>
      ok(answer);
  const helperOutput: Responder = () => ok("helper-output");

  it("runs the Linux x86_64 binary from the app home with the args, after asking the system and CPU", async () => {
    const fake = fakeHost({ probe: unameAnswering("Linux x86_64\n"), exec: helperOutput });
    const answer = await createHelperRunner(fake.host, local).run(["follow", "--tick", "50"], OPTIONS);
    assert.equal(ranStdout(answer), "helper-output");
    assert.deepEqual(fake.reads, [`${BINARIES}/manifest.json`]);
    assert.deepEqual(
      fake.probes.map((call) => [call.command, call.args]),
      [["uname", ["-s", "-m"]]],
    );
    assert.deepEqual(
      fake.execs.map((call) => [call.command, call.args]),
      [[`${BINARIES}/${LINUX_X64}/reader-helper`, ["follow", "--tick", "50"]]],
    );
    assert.equal(fake.execs[0]?.timeout, 5000);
    assert.deepEqual(fake.hcs, []);
  });

  it("maps Darwin arm64 to the Apple silicon binary", async () => {
    const fake = fakeHost({ probe: unameAnswering("Darwin arm64\n"), exec: helperOutput });
    await createHelperRunner(fake.host, local).run(["usage"], OPTIONS);
    assert.equal(fake.execs[0]?.command, `${BINARIES}/${MAC_ARM}/reader-helper`);
  });

  it("maps the other three systems and CPUs to their binaries", async () => {
    const wanted: [string, string][] = [
      ["Linux aarch64", LINUX_ARM],
      ["Darwin x86_64", MAC_X64],
      ["Linux x86_64", LINUX_X64],
    ];
    for (const [answer, target] of wanted) {
      const fake = fakeHost({ probe: unameAnswering(answer), exec: helperOutput });
      await createHelperRunner(fake.host, local).run([], OPTIONS);
      assert.equal(fake.execs[0]?.command, `${BINARIES}/${target}/reader-helper`, answer);
    }
  });

  it("asks the system and CPU and reads the manifest once, however many runs follow", async () => {
    const fake = fakeHost({ exec: helperOutput });
    const runner = createHelperRunner(fake.host, local);
    await runner.run(["a"], OPTIONS);
    await runner.run(["b"], OPTIONS);
    assert.equal(fake.probes.length, 1);
    assert.equal(fake.reads.length, 1);
    assert.deepEqual(fake.execs.at(-1)?.args, ["b"]);
  });

  it("runs on this computer, with no machine named, for a core that shares this computer's files", async () => {
    const fake = fakeHost({ exec: helperOutput });
    await createHelperRunner(fake.host, { terminal: "base-digital/t3", machine: "base-digital", local: true }).run(
      ["x"],
      OPTIONS,
    );
    assert.deepEqual(
      [...fake.probes, ...fake.execs].map((call) => call.on),
      [undefined, undefined],
    );
    assert.deepEqual(fake.hcs, []);
  });

  it("hands back the helper's own exit status and output", async () => {
    const fake = fakeHost({ exec: () => exited(3, "partial", "no such file") });
    const answer = await createHelperRunner(fake.host, local).run(["follow"], OPTIONS);
    assert.deepEqual(answer, { kind: "ran", code: 3, stdout: "partial", stderr: "no such file" });
  });

  it("says the helper is not installed when the manifest is missing, and runs nothing", async () => {
    const fake = fakeHost({ manifest: null, exec: helperOutput });
    const answer = await createHelperRunner(fake.host, local).run(["bind"], OPTIONS);
    assert.equal(failedMessage(answer), NOT_INSTALLED);
    assert.deepEqual([...fake.probes, ...fake.execs], []);
  });

  it("says the same when the manifest is for another version, and retries the manifest on the next run", async () => {
    const fake = fakeHost({ manifest: manifestText("0.0.9"), exec: helperOutput });
    const runner = createHelperRunner(fake.host, local);
    assert.equal(failedMessage(await runner.run(["bind"], OPTIONS)), NOT_INSTALLED);
    assert.equal(failedMessage(await runner.run(["bind"], OPTIONS)), NOT_INSTALLED);
    assert.deepEqual([...fake.probes, ...fake.execs], []);
    assert.equal(fake.reads.length, 2);
  });

  it("says the same when the manifest is not JSON, not an object or lists no binaries", async () => {
    for (const manifest of ["not json", "[]", "null", JSON.stringify({ version: HELPER_VERSION })]) {
      const fake = fakeHost({ manifest, exec: helperOutput });
      const answer = await createHelperRunner(fake.host, local).run(["bind"], OPTIONS);
      assert.equal(failedMessage(answer), NOT_INSTALLED, manifest);
      assert.deepEqual([...fake.probes, ...fake.execs], [], manifest);
    }
  });

  it("treats a malformed hash in the manifest as no binary for that target", async () => {
    const fake = fakeHost({ manifest: manifestText(HELPER_VERSION, { [LINUX_X64]: "xyz" }), exec: helperOutput });
    const answer = await createHelperRunner(fake.host, local).run(["bind"], OPTIONS);
    assert.deepEqual(answer, { kind: "unsupported", message: UNSUPPORTED });
    assert.deepEqual(fake.execs, []);
  });

  it("answers unsupported for a target the manifest lacks, and runs nothing", async () => {
    const fake = fakeHost({
      manifest: manifestText(HELPER_VERSION, { [MAC_ARM]: SHAS[MAC_ARM] as string }),
      exec: helperOutput,
    });
    const answer = await createHelperRunner(fake.host, local).run(["bind"], OPTIONS);
    assert.deepEqual(answer, { kind: "unsupported", message: UNSUPPORTED });
    assert.deepEqual(fake.execs, []);
  });

  it("answers unsupported for a system or CPU it has no binary for", async () => {
    for (const answer of ["Linux riscv64", "FreeBSD amd64", "garbage", "", "Linux x86_64 extra"]) {
      const fake = fakeHost({ probe: unameAnswering(answer), exec: helperOutput });
      const result = await createHelperRunner(fake.host, local).run(["bind"], OPTIONS);
      assert.deepEqual(result, { kind: "unsupported", message: UNSUPPORTED }, answer);
      assert.deepEqual([fake.probes.length, fake.execs.length], [1, 0], answer);
    }
  });

  it("fails with the reason when the exec cannot start the binary", async () => {
    const fake = fakeHost({
      exec: () => {
        throw new Error("spawn EACCES");
      },
    });
    const answer = await createHelperRunner(fake.host, local).run([], OPTIONS);
    assert.match(failedMessage(answer), /EACCES/);
  });
});

describe("running the helper on another machine that holds it", () => {
  it("checks the copy and runs it in one exec on that machine, with the manifest's hashes and the args", async () => {
    const fake = fakeHost({ exec: () => ok("followed") });
    const answer = await createHelperRunner(fake.host, remote).run(["follow", "t7"], OPTIONS);
    assert.equal(ranStdout(answer), "followed");
    assert.equal(fake.execs.length, 1);
    const [call] = fake.execs;
    assert.equal(call?.command, "sh");
    assert.equal(call?.args[0], "-c");
    assert.equal(call?.on, "box");
    for (const sha of Object.values(SHAS)) assert.ok(call?.args.includes(sha), sha);
    assert.ok(call?.args.includes(HELPER_VERSION));
    assert.deepEqual(call?.args.slice(-2), ["follow", "t7"]);
    assert.deepEqual(fake.hcs, []);
    assert.deepEqual(fake.reads, [`${BINARIES}/manifest.json`]);
  });

  it("runs later calls in one exec each without the hashes, by another constant script", async () => {
    const fake = fakeHost({ exec: () => ok("followed") });
    const runner = createHelperRunner(fake.host, remote);
    await runner.run(["follow", "t7"], OPTIONS);
    await runner.run(["usage"], OPTIONS);
    assert.equal(fake.execs.length, 2);
    const [first, second] = fake.execs;
    assert.notEqual(second?.args[1], first?.args[1]);
    assert.ok(!second?.args.some((arg) => Object.values(SHAS).includes(arg)));
    assert.deepEqual(second?.args.slice(-1), ["usage"]);
    assert.equal(second?.on, "box");
    assert.equal(fake.reads.length, 1);
  });

  it("checks the copy again, and sends it when needed, when a later run finds it gone", async () => {
    for (const gone of [126, 127]) {
      let installed = true;
      const fake = fakeHost({
        exec: (call) => {
          if (isInstall(call)) {
            installed = true;
            return ok("reinstalled");
          }
          if (isCheck(call)) return installed ? ok("checked") : exited(97, LINUX_X64);
          return installed ? ok("plain") : exited(gone, "", "not found");
        },
      });
      const runner = createHelperRunner(fake.host, remote);
      assert.equal(ranStdout(await runner.run(["a"], OPTIONS)), "checked");
      assert.equal(ranStdout(await runner.run(["b"], OPTIONS)), "plain");
      installed = false;
      assert.equal(ranStdout(await runner.run(["c"], OPTIONS)), "reinstalled", `exit ${gone}`);
      assert.equal(fake.hcs.length, 1);
      assert.deepEqual(
        fake.execs.map((call) => (isInstall(call) ? "install" : isCheck(call) ? "check" : "plain")),
        ["check", "plain", "plain", "check", "install"],
      );
    }
  });

  it("hands back the helper's own exit status when it fails after the check", async () => {
    const fake = fakeHost({ exec: () => exited(2, "", "refused argument") });
    const answer = await createHelperRunner(fake.host, remote).run(["bind"], OPTIONS);
    assert.deepEqual(answer, { kind: "ran", code: 2, stdout: "", stderr: "refused argument" });
  });

  it("says the helper is not installed here when the manifest is missing, with no exec on the machine", async () => {
    const fake = fakeHost({ manifest: null, exec: () => ok() });
    assert.equal(failedMessage(await createHelperRunner(fake.host, remote).run(["bind"], OPTIONS)), NOT_INSTALLED);
    assert.deepEqual(fake.execs, []);
  });
});

describe("sending the helper to another machine", () => {
  it("sends the local binary for the machine's target once with hc put, then installs and runs it in one exec", async () => {
    const fake = fakeHost({ exec: machine(LINUX_ARM) });
    const runner = createHelperRunner(fake.host, remote);
    const answer = await runner.run(["follow", "t7"], OPTIONS);
    assert.equal(ranStdout(answer), "ran-after-install:t7");
    assert.deepEqual(fake.hcs, [["put", "--json", "box/t7", `${BINARIES}/${LINUX_ARM}/reader-helper`]]);
    assert.equal(fake.execs.length, 2);
    const install = fake.execs[1];
    assert.equal(install?.on, "box");
    assert.deepEqual(install?.args.slice(3), [LANDED, SHAS[LINUX_ARM], HELPER_VERSION, "follow", "t7"]);
    assert.ok((install?.timeout ?? 0) > OPTIONS.timeout);
    assert.equal(ranStdout(await runner.run(["usage"], OPTIONS)), "ran");
    assert.equal(fake.hcs.length, 1);
  });

  it("sends the binary of the target the machine named", async () => {
    for (const target of [LINUX_X64, MAC_X64, MAC_ARM]) {
      const fake = fakeHost({ exec: machine(target) });
      await createHelperRunner(fake.host, remote).run([], OPTIONS);
      assert.equal(fake.hcs[0]?.[3], `${BINARIES}/${target}/reader-helper`, target);
      assert.equal(fake.execs[1]?.args[4], SHAS[target], target);
    }
  });

  it("refuses a landed file whose hash differs, naming the expected sha256, and does not run the helper", async () => {
    const fake = fakeHost({
      exec: (call) =>
        isInstall(call)
          ? exited(96, "", `the helper sent here has sha256 ${"e".repeat(64)}, not ${SHAS[LINUX_X64]}`)
          : exited(97, LINUX_X64),
    });
    const answer = await createHelperRunner(fake.host, remote).run(["bind"], OPTIONS);
    const message = failedMessage(answer);
    assert.ok(message.includes(SHAS[LINUX_X64] as string), message);
    assert.ok(message.includes("box"), message);
  });

  it("sends again on the next run after a refused install", async () => {
    let attempts = 0;
    const fake = fakeHost({
      exec: (call) => {
        if (isInstall(call)) return ++attempts === 1 ? exited(96, "", "mismatch") : ok("installed");
        return exited(97, LINUX_X64);
      },
    });
    const runner = createHelperRunner(fake.host, remote);
    assert.equal((await runner.run([], OPTIONS)).kind, "failed");
    assert.equal(ranStdout(await runner.run([], OPTIONS)), "installed");
    assert.equal(fake.hcs.length, 2);
  });

  it("fails naming hc put, with its reason, and runs no install, when the send fails", async () => {
    const fake = fakeHost({ exec: () => exited(97, LINUX_X64), hc: () => exited(1, "", "box is unreachable") });
    const message = failedMessage(await createHelperRunner(fake.host, remote).run(["bind"], OPTIONS));
    assert.match(message, /hc put/);
    assert.match(message, /box is unreachable/);
    assert.equal(fake.execs.length, 1);
  });

  it("fails without an install when hc put does not say where the file landed", async () => {
    for (const stdout of [
      "",
      "not json",
      "[]",
      "{}",
      JSON.stringify({ path: "" }),
      JSON.stringify({ path: 7 }),
      JSON.stringify({ path: "relative/file" }),
      JSON.stringify({ path: "-rf" }),
    ]) {
      const fake = fakeHost({ exec: () => exited(97, LINUX_X64), hc: () => ok(stdout) });
      const answer = await createHelperRunner(fake.host, remote).run(["bind"], OPTIONS);
      assert.match(failedMessage(answer), /hc put/, stdout);
      assert.equal(fake.execs.length, 1, stdout);
    }
  });

  it("fails with the reason when hc itself cannot start", async () => {
    const fake = fakeHost({
      exec: () => exited(97, LINUX_X64),
      hc: () => {
        throw new Error("hc: command not found");
      },
    });
    assert.match(failedMessage(await createHelperRunner(fake.host, remote).run([], OPTIONS)), /command not found/);
  });

  it("fails with the install's own message when the install fails for another reason", async () => {
    const fake = fakeHost({
      exec: (call) => (isInstall(call) ? exited(99, "", "refusing /x: it is a symlink") : exited(97, LINUX_X64)),
    });
    assert.match(failedMessage(await createHelperRunner(fake.host, remote).run([], OPTIONS)), /it is a symlink/);
  });

  it("sends at most once when two runs start together on one machine", async () => {
    const fake = fakeHost({ exec: machine(), hc: async () => (await Promise.resolve(), putJson()) });
    const runner = createHelperRunner(fake.host, remote);
    const [one, two] = await Promise.all([runner.run(["a"], OPTIONS), runner.run(["b"], OPTIONS)]);
    assert.equal(fake.hcs.length, 1);
    assert.equal(fake.execs.filter(isInstall).length, 1);
    assert.equal(one.kind, "ran");
    assert.equal(two.kind, "ran");
  });

  it("sends once for two terminals of one machine started together", async () => {
    const fake = fakeHost({ exec: machine(), hc: async () => (await Promise.resolve(), putJson()) });
    const runners = createHelperRunners(fake.host);
    const [one, two] = await Promise.all([
      runners.runnerFor({ terminal: "box/t1", machine: "box", local: false }).run(["a"], OPTIONS),
      runners.runnerFor({ terminal: "box/t2", machine: "box", local: false }).run(["b"], OPTIONS),
    ]);
    assert.equal(fake.hcs.length, 1);
    assert.equal(fake.execs.filter(isInstall).length, 1);
    assert.deepEqual([one.kind, two.kind], ["ran", "ran"]);
  });

  it("sends to each machine once, and uses a machine's checked copy for its other terminals", async () => {
    const machines = new Map<string, Responder>();
    const fake = fakeHost({
      exec: (call) => {
        const name = call.on ?? "";
        if (!machines.has(name)) machines.set(name, machine());
        return (machines.get(name) as Responder)(call);
      },
      hc: async () => (await Promise.resolve(), putJson()),
    });
    const runners = createHelperRunners(fake.host);
    await Promise.all([
      runners.runnerFor({ terminal: "box/t1", machine: "box", local: false }).run([], OPTIONS),
      runners.runnerFor({ terminal: "far/t1", machine: "far", local: false }).run([], OPTIONS),
    ]);
    assert.deepEqual(fake.hcs.map((args) => args[2]).sort(), ["box/t1", "far/t1"]);
    const later = fake.execs.length;
    await runners.runnerFor({ terminal: "box/t9", machine: "box", local: false }).run(["x"], OPTIONS);
    assert.equal(fake.execs.length, later + 1);
    assert.ok(!isCheck(fake.execs[later] as Call) && !isInstall(fake.execs[later] as Call));
  });

  it("shares what it learned about this computer between its terminals", async () => {
    const fake = fakeHost({ exec: () => ok("out") });
    const runners = createHelperRunners(fake.host);
    await runners.runnerFor({ terminal: "t1", machine: null, local: true }).run([], OPTIONS);
    await runners.runnerFor({ terminal: "base-digital/t3", machine: "base-digital", local: true }).run([], OPTIONS);
    assert.equal(fake.probes.length, 1);
    assert.equal(fake.reads.length, 1);
  });

  it("starts from the binary other runners found on this computer, asking and reading nothing", async () => {
    const fake = fakeHost({ exec: () => ok("out") });
    const found = {};
    const run = () => createHelperRunners(fake.host, found).runnerFor(local).run(["x"], OPTIONS);
    await run();
    assert.equal(ranStdout(await run()), "out");
    assert.deepEqual([fake.probes.length, fake.reads.length, fake.execs.length], [1, 1, 2]);
    assert.equal(fake.execs[1]?.command, `${BINARIES}/${LINUX_X64}/reader-helper`);
  });

  it("looks for the binary again after one that could not be started", async () => {
    let gone = true;
    const fake = fakeHost({
      exec: () => {
        if (gone) throw new Error("spawn ENOENT");
        return ok("out");
      },
    });
    const found = {};
    const run = () => createHelperRunners(fake.host, found).runnerFor(local).run([], OPTIONS);
    assert.match(failedMessage(await run()), /ENOENT/);
    gone = false;
    assert.equal(ranStdout(await run()), "out");
    assert.equal(fake.reads.length, 2);
  });

  it("checks again instead of sending when another run's send finished after this run's check began", async () => {
    let first = true;
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const behind = machine();
    const fake = fakeHost({
      exec: async (call) => {
        if (first) {
          first = false;
          await gate;
          return exited(97, LINUX_X64);
        }
        return behind(call);
      },
    });
    const runners = createHelperRunners(fake.host);
    const slow = runners.runnerFor({ terminal: "box/t1", machine: "box", local: false }).run(["slow"], OPTIONS);
    const quick = await runners.runnerFor({ terminal: "box/t2", machine: "box", local: false }).run(["quick"], OPTIONS);
    assert.equal(quick.kind, "ran");
    release();
    assert.equal(ranStdout(await slow), "ran");
    assert.equal(fake.hcs.length, 1);
  });

  it("remembers an install that cannot succeed here and answers it again without sending", async () => {
    const fake = fakeHost({
      exec: (call) =>
        isInstall(call) ? exited(99, "", "refusing /home/u/.cache: it is a symlink") : exited(97, LINUX_X64),
    });
    const runners = createHelperRunners(fake.host);
    const answers = [];
    for (const terminal of ["box/t1", "box/t2", "box/t1"]) {
      answers.push(await runners.runnerFor({ terminal, machine: "box", local: false }).run([], OPTIONS));
    }
    assert.equal(fake.hcs.length, 1);
    assert.equal(fake.execs.length, 2);
    assert.match(failedMessage(answers[0] as HelperRun), /it is a symlink/);
    assert.deepEqual(answers[1], answers[0]);
    assert.deepEqual(answers[2], answers[0]);
  });

  it("keeps trying other machines after one machine's install failed for good", async () => {
    const far = machine();
    const fake = fakeHost({
      exec: (call) =>
        call.on === "box" ? (isInstall(call) ? exited(99, "", "no sha256 tool") : exited(97, LINUX_X64)) : far(call),
    });
    const runners = createHelperRunners(fake.host);
    await runners.runnerFor({ terminal: "box/t1", machine: "box", local: false }).run([], OPTIONS);
    const other = await runners.runnerFor({ terminal: "far/t1", machine: "far", local: false }).run([], OPTIONS);
    assert.equal(other.kind, "ran");
    assert.equal(fake.hcs.length, 2);
  });

  it("answers failed, not ran, for an install interrupted by a signal, and tries again on the next run", async () => {
    let attempts = 0;
    const fake = fakeHost({
      exec: (call) => {
        if (isInstall(call)) return ++attempts === 1 ? exited(95) : ok("installed");
        return exited(97, LINUX_X64);
      },
    });
    const runner = createHelperRunner(fake.host, remote);
    assert.match(failedMessage(await runner.run([], OPTIONS)), /interrupted/);
    assert.equal(ranStdout(await runner.run([], OPTIONS)), "installed");
    assert.equal(fake.hcs.length, 2);
  });

  it("lets a run that waited for a failed send try its own", async () => {
    let puts = 0;
    const fake = fakeHost({
      exec: machine(),
      hc: async () => (await Promise.resolve(), ++puts === 1 ? exited(1, "", "flaky") : putJson()),
    });
    const runner = createHelperRunner(fake.host, remote);
    const [one, two] = await Promise.all([runner.run(["a"], OPTIONS), runner.run(["b"], OPTIONS)]);
    assert.deepEqual([one.kind, two.kind], ["failed", "ran"]);
    assert.equal(fake.hcs.length, 2);
  });
});

describe("a machine with no binary, and hostile input", () => {
  it("answers unsupported, sends nothing and asks the machine no more, when the check finds no binary for its CPU", async () => {
    const fake = fakeHost({ exec: () => exited(98) });
    const runner = createHelperRunner(fake.host, remote);
    assert.deepEqual(await runner.run(["bind"], OPTIONS), { kind: "unsupported", message: UNSUPPORTED });
    assert.deepEqual(await runner.run(["bind"], OPTIONS), { kind: "unsupported", message: UNSUPPORTED });
    assert.equal(fake.execs.length, 1);
    assert.deepEqual(fake.hcs, []);
  });

  it("passes an empty hash for a target the manifest lacks, so the machine answers that it has no binary", async () => {
    const { [LINUX_ARM]: _lacking, ...others } = SHAS;
    const fake = fakeHost({
      manifest: manifestText(HELPER_VERSION, others as Record<string, string>),
      exec: () => exited(98),
    });
    const answer = await createHelperRunner(fake.host, remote).run(["bind"], OPTIONS);
    assert.equal(answer.kind, "unsupported");
    const hashes = fake.execs[0]?.args.slice(4, 8);
    assert.equal(hashes?.length, 4);
    assert.equal(hashes?.filter((hash) => hash === "").length, 1);
    assert.deepEqual(new Set(hashes?.filter((hash) => hash !== "")), new Set(Object.values(others)));
  });

  it("hands every arg to the binary unchanged and keeps the script text the same constant for every call", async () => {
    const hostile = [
      "x; rm -rf ~",
      "$(touch /tmp/pwned)",
      "line one\nline two",
      "--flag=-x",
      "-",
      "a b  c",
      "`id`",
      "'quoted'",
      "",
    ];
    const scripts = { check: new Set<string>(), plain: new Set<string>(), install: new Set<string>() };
    for (const args of [hostile, ["zq-argument-9"], []]) {
      const fake = fakeHost({ exec: machine() });
      const runner = createHelperRunner(fake.host, remote);
      await runner.run(args, OPTIONS);
      await runner.run(args, OPTIONS);
      const [check, install, plain] = fake.execs;
      assert.deepEqual(check?.args.slice(check.args.length - args.length), args);
      assert.deepEqual(install?.args.slice(install.args.length - args.length), args);
      assert.deepEqual(plain?.args.slice(plain.args.length - args.length), args);
      scripts.check.add(check?.args[1] ?? "");
      scripts.install.add(install?.args[1] ?? "");
      scripts.plain.add(plain?.args[1] ?? "");
      for (const arg of args.filter((arg) => arg.length > 2)) {
        assert.ok(![check, install, plain].some((call) => call?.args[1]?.includes(arg)), arg);
      }
    }
    assert.equal(scripts.check.size, 1);
    assert.equal(scripts.install.size, 1);
    assert.equal(scripts.plain.size, 1);
  });

  it("hands every arg to the local binary as its own argument", async () => {
    const hostile = ["x; rm -rf ~", "$(touch /tmp/pwned)", "line one\nline two", "--flag=-x", "a b"];
    const fake = fakeHost({ exec: () => ok("done") });
    await createHelperRunner(fake.host, local).run(hostile, OPTIONS);
    assert.deepEqual(fake.execs[0]?.args, hostile);
  });

  it("refuses a terminal id that is not machine/id before any hc put", async () => {
    const terminals = [
      "t7",
      "other/t7",
      "box/",
      "box/../x",
      "box/-x",
      "box/a b",
      "box/t7/extra",
      "box/t7;ls",
      "",
      "/t7",
    ];
    for (const terminal of terminals) {
      const fake = fakeHost({ exec: () => exited(97, LINUX_X64) });
      const answer = await createHelperRunner(fake.host, { terminal, machine: "box", local: false }).run([], OPTIONS);
      assert.equal(answer.kind, "failed", terminal);
      assert.deepEqual(fake.hcs, [], terminal);
      assert.equal(fake.execs.length, 1, terminal);
    }
  });

  it("refuses a remote target that names no machine", async () => {
    const fake = fakeHost({ exec: () => ok() });
    const answer = await createHelperRunner(fake.host, { terminal: "t7", machine: null, local: false }).run(
      [],
      OPTIONS,
    );
    assert.equal(answer.kind, "failed");
    assert.deepEqual(fake.execs, []);
  });
});

const WINDOWS_HOME = "C:\\Users\\me\\.config\\herdr-app";
const WINDOWS_BINARIES = `${WINDOWS_HOME}\\helpers\\reader-helper\\${HELPER_VERSION}`;
const WINDOWS_EXE = `${WINDOWS_BINARIES}\\${WINDOWS_X64}\\reader-helper.exe`;
const WINDOWS_LANDED = "C:\\Users\\me\\AppData\\Local\\Temp\\hc-put\\reader-helper.exe";
const WINDOWS_INSTALLED = `C:\\Users\\me\\AppData\\Local\\herdr-workspaces\\reader-helper\\${HELPER_VERSION}-${WINDOWS_SHA.slice(0, 16)}\\reader-helper.exe`;
const POWERSHELL_OPTIONS = ["-NoProfile", "-NonInteractive", "-NoLogo", "-Command"];

/** The machine whose `uname` cannot start and whose PowerShell answers the probe as given. */
const windowsProbe =
  (answer = "Windows_NT X64"): Responder =>
  (call) => {
    if (call.command === "uname") throw new Error("spawn uname ENOENT");
    return ok(answer);
  };

/** What the machine-side scripts print for a path: its UTF-8 bytes as lowercase hexadecimal. */
const printedPath = (path: string) => Buffer.from(path, "utf8").toString("hex");

/** The value a call carries as one PowerShell argument: the text behind an encoded argument. */
function decodedArgument(argument: string | undefined): string {
  assert.match(argument ?? "", /^v([0-9a-f]{2})*$/);
  return Buffer.from((argument as string).slice(1), "hex").toString("utf8");
}

const isPowerShell = (call: Call) => call.command === "powershell.exe";
const isWindowsInstall = (call: Call) => call.args.includes(WINDOWS_INSTALL_SCRIPT);

/** The values after the script of a PowerShell call. */
const valuesOf = (call: Call | undefined) =>
  (call?.args.slice(POWERSHELL_OPTIONS.length + 1) ?? []).map(decodedArgument);

/**
 * A Windows machine whose install folder starts empty: its check says "not installed" until an install has run, then
 * prints where the binary is; anything else it is asked to start is the helper itself.
 */
function windowsMachine(installed = false): Responder {
  return (call) => {
    if (!isPowerShell(call)) return ok(`ran:${call.args.join(" ")}`);
    if (isWindowsInstall(call)) {
      installed = true;
      return ok(printedPath(WINDOWS_INSTALLED));
    }
    return installed ? ok(printedPath(WINDOWS_INSTALLED)) : exited(97);
  };
}

describe("running the helper on a Windows computer", () => {
  const options = { appHome: WINDOWS_HOME, probe: windowsProbe() };

  it("asks PowerShell for the system and CPU when uname cannot start, then runs the .exe from the app home with the args", async () => {
    const fake = fakeHost({ ...options, exec: () => ok("helper-output") });
    const answer = await createHelperRunner(fake.host, local).run(["bind", "4294967295"], OPTIONS);
    assert.equal(ranStdout(answer), "helper-output");
    assert.deepEqual(fake.reads, [`${WINDOWS_BINARIES}\\manifest.json`]);
    assert.deepEqual(
      fake.probes.map((call) => call.command),
      ["uname", "powershell.exe"],
    );
    assert.deepEqual(
      fake.execs.map((call) => [call.command, call.args, call.on, call.timeout]),
      [[WINDOWS_EXE, ["bind", "4294967295"], undefined, 5000]],
    );
    assert.deepEqual(fake.hcs, []);
  });

  it("starts nothing but powershell.exe and the helper: no shell, no script in the helper's arguments", async () => {
    const fake = fakeHost({ ...options, exec: () => ok("x") });
    const runner = createHelperRunner(fake.host, local);
    await runner.run(["a"], OPTIONS);
    await runner.run(["b"], OPTIONS);
    assert.deepEqual(
      [...fake.probes, ...fake.execs].map((call) => call.command),
      ["uname", "powershell.exe", WINDOWS_EXE, WINDOWS_EXE],
    );
    assert.equal(fake.probes.length, 2);
  });

  it("probes once, however many runs follow", async () => {
    const fake = fakeHost({ ...options, exec: () => ok("x") });
    const runner = createHelperRunner(fake.host, local);
    await runner.run(["a"], OPTIONS);
    await runner.run(["b"], OPTIONS);
    assert.equal(fake.probes.length, 2);
    assert.equal(fake.reads.length, 1);
  });

  it("asks PowerShell too when uname starts but fails, and when it answers a Unix shell on Windows", async () => {
    const unameCalls = [
      exited(1, "", "uname: error"),
      ok("MINGW64_NT-10.0-26100 x86_64\n"),
      ok("MSYS_NT-10.0-26100 x86_64\n"),
      ok("CYGWIN_NT-10.0 x86_64\n"),
      ok("Windows_NT\n"),
      ok("WindowsNT\n"),
      ok("Windows_NT x86_64\n"),
    ];
    for (const unameCall of unameCalls) {
      const fake = fakeHost({
        ...options,
        probe: (call) => (call.command === "uname" ? unameCall : ok("Windows_NT X64")),
        exec: () => ok("helper-output"),
      });
      const answer = await createHelperRunner(fake.host, local).run([], OPTIONS);
      assert.equal(ranStdout(answer), "helper-output", JSON.stringify(unameCall));
      assert.equal(fake.execs[0]?.command, WINDOWS_EXE, JSON.stringify(unameCall));
    }
  });

  it("says the machine has no binary for an ARM64 Windows machine, or an answer it does not know, and runs nothing", async () => {
    for (const answer of ["Windows_NT Arm64", "Windows_NT X86", "Windows_NT", "garbage", "", "Windows_NT X64 extra"]) {
      const fake = fakeHost({ ...options, probe: windowsProbe(answer), exec: () => ok("x") });
      assert.deepEqual(
        await createHelperRunner(fake.host, local).run(["bind"], OPTIONS),
        { kind: "unsupported", message: UNSUPPORTED },
        answer,
      );
      assert.deepEqual(fake.execs, [], answer);
    }
  });

  it("says the machine has no binary when PowerShell starts and fails", async () => {
    const fake = fakeHost({
      ...options,
      probe: (call) => (call.command === "uname" ? exited(127) : exited(1, "", "denied")),
      exec: () => ok("x"),
    });
    assert.deepEqual(await createHelperRunner(fake.host, local).run(["bind"], OPTIONS), {
      kind: "unsupported",
      message: UNSUPPORTED,
    });
  });

  it("fails with the reason, and probes again on the next run, when neither uname nor PowerShell can start", async () => {
    const fake = fakeHost({
      ...options,
      probe: (call) => {
        throw new Error(call.command === "uname" ? "spawn uname ENOENT" : "spawn powershell.exe ENOENT");
      },
      exec: () => ok("x"),
    });
    const runner = createHelperRunner(fake.host, local);
    assert.match(failedMessage(await runner.run([], OPTIONS)), /ENOENT/);
    assert.match(failedMessage(await runner.run([], OPTIONS)), /ENOENT/);
    assert.equal(fake.probes.length, 4);
  });

  it("answers unsupported when the manifest lists no Windows binary", async () => {
    const fake = fakeHost({ ...options, manifest: manifestText(HELPER_VERSION, SHAS), exec: () => ok("x") });
    assert.deepEqual(await createHelperRunner(fake.host, local).run([], OPTIONS), {
      kind: "unsupported",
      message: UNSUPPORTED,
    });
    assert.deepEqual(fake.execs, []);
  });

  it("hands every arg to the helper as its own argument", async () => {
    const hostile = [
      "x; rm -rf ~",
      "$(touch pwned)",
      "line one\nline two",
      "--flag=-x",
      "a b",
      "'quoted'",
      "`id`",
      "C:\\Users\\a b\\it's",
    ];
    const fake = fakeHost({ ...options, exec: () => ok("done") });
    await createHelperRunner(fake.host, local).run(hostile, OPTIONS);
    assert.deepEqual(fake.execs[0]?.args, hostile);
  });

  it("tells a Unix system from a Windows one, and says nothing for a machine it could not reach", async () => {
    const unix = createHelperRunner(fakeHost({ exec: () => ok("x") }).host, local);
    const windows = createHelperRunner(fakeHost({ ...options, exec: () => ok("x") }).host, local);
    const arm = createHelperRunner(
      fakeHost({ ...options, probe: windowsProbe("Windows_NT Arm64"), exec: () => ok("x") }).host,
      local,
    );
    const unreachable = createHelperRunner(
      fakeHost({
        ...options,
        probe: () => {
          throw new Error("unreachable");
        },
        exec: () => ok("x"),
      }).host,
      local,
    );
    assert.deepEqual(
      [await unix.system?.(), await windows.system?.(), await arm.system?.(), await unreachable.system?.()],
      ["unix", "windows", "windows", undefined],
    );
  });
});

describe("running the helper on another machine that is a Windows computer", () => {
  const windows = { appHome: WINDOWS_HOME, probe: windowsProbe() };

  it("checks the installed copy in one exec of its own, then runs it in another, with no shell on the machine", async () => {
    const fake = fakeHost({ ...windows, exec: windowsMachine(true) });
    const answer = await createHelperRunner(fake.host, remote).run(["follow", "t7"], OPTIONS);
    assert.equal(ranStdout(answer), "ran:follow t7");
    assert.deepEqual(
      fake.execs.map((call) => [call.command, call.on]),
      [
        ["powershell.exe", "box"],
        [WINDOWS_INSTALLED, "box"],
      ],
    );
    assert.deepEqual(
      fake.probes.map((call) => call.on),
      ["box", "box"],
    );
    assert.deepEqual(fake.execs[1]?.args, ["follow", "t7"]);
    assert.equal(fake.execs[1]?.timeout, 5000);
    assert.deepEqual(fake.hcs, []);
  });

  it("gives the check the version and the manifest's hash as PowerShell arguments, with a script that holds neither", async () => {
    const fake = fakeHost({ ...windows, exec: windowsMachine(true) });
    await createHelperRunner(fake.host, remote).run([], OPTIONS);
    const check = fake.execs[0];
    assert.deepEqual(check?.args.slice(0, POWERSHELL_OPTIONS.length), POWERSHELL_OPTIONS);
    assert.deepEqual(valuesOf(check), [HELPER_VERSION, WINDOWS_SHA]);
    const script = check?.args[POWERSHELL_OPTIONS.length] ?? "";
    assert.ok(script.includes("Get-FileHash"));
    assert.ok(!script.includes(WINDOWS_SHA) && !script.includes(HELPER_VERSION));
  });

  it("runs later calls with one exec each, straight at the installed copy, and checks again when it has gone", async () => {
    let gone = false;
    const checking = windowsMachine(true);
    const fake = fakeHost({
      ...windows,
      exec: (call) => {
        if (gone && call.command === WINDOWS_INSTALLED) {
          gone = false;
          throw new Error("spawn ENOENT");
        }
        return checking(call);
      },
    });
    const runner = createHelperRunner(fake.host, remote);
    assert.equal(ranStdout(await runner.run(["a"], OPTIONS)), "ran:a");
    assert.equal(ranStdout(await runner.run(["b"], OPTIONS)), "ran:b");
    gone = true;
    assert.equal(ranStdout(await runner.run(["c"], OPTIONS)), "ran:c");
    assert.deepEqual(
      fake.execs.map((call) => (isPowerShell(call) ? "check" : `run:${call.args.join(" ")}`)),
      ["check", "run:a", "run:b", "run:c", "check", "run:c"],
    );
    assert.equal(fake.probes.length, 2);
  });

  it("checks again and starts the helper once more when the start says the program was not found", async () => {
    for (const message of [
      "spawn C:\\x\\reader-helper.exe ENOENT",
      "program not found",
      "No such file or directory (os error 2)",
      "The system cannot find the file specified. (os error 2)",
    ]) {
      let startsFailing = false;
      const checking = windowsMachine(true);
      const fake = fakeHost({
        ...windows,
        exec: (call) => {
          if (startsFailing && call.command === WINDOWS_INSTALLED) {
            startsFailing = false;
            throw new Error(message);
          }
          return checking(call);
        },
      });
      const runner = createHelperRunner(fake.host, remote);
      await runner.run(["a"], OPTIONS);
      startsFailing = true;
      assert.equal(ranStdout(await runner.run(["b"], OPTIONS)), "ran:b", message);
      assert.deepEqual(
        fake.execs.map((call) => (isPowerShell(call) ? "check" : `run:${call.args.join(" ")}`)),
        ["check", "run:a", "run:b", "check", "run:b"],
        message,
      );
    }
  });

  it("fails with the reason, with no new check and one start, when the start is rejected for any other reason", async () => {
    for (const message of ["the exec timed out after 5000 ms", "machine box is unreachable", "permission denied"]) {
      const checking = windowsMachine(true);
      let rejecting = false;
      const fake = fakeHost({
        ...windows,
        exec: (call) => {
          if (rejecting && call.command === WINDOWS_INSTALLED) throw new Error(message);
          return checking(call);
        },
      });
      const runner = createHelperRunner(fake.host, remote);
      await runner.run(["a"], OPTIONS);
      rejecting = true;
      assert.equal(failedMessage(await runner.run(["b"], OPTIONS)), message);
      assert.deepEqual(
        fake.execs.map((call) => (isPowerShell(call) ? "check" : `run:${call.args.join(" ")}`)),
        ["check", "run:a", "run:b"],
        message,
      );
      rejecting = false;
      assert.equal(ranStdout(await runner.run(["c"], OPTIONS)), "ran:c", message);
      assert.equal(fake.execs.filter(isPowerShell).length, 1, message);
    }
  });

  it("fails with the reason, and starts nothing twice, when the first start after a check is rejected", async () => {
    const checking = windowsMachine(true);
    const fake = fakeHost({
      ...windows,
      exec: (call) => {
        if (call.command === WINDOWS_INSTALLED) throw new Error("the exec timed out");
        return checking(call);
      },
    });
    assert.equal(failedMessage(await createHelperRunner(fake.host, remote).run(["a"], OPTIONS)), "the exec timed out");
    assert.equal(fake.execs.filter((call) => call.command === WINDOWS_INSTALLED).length, 1);
  });

  it("sends the Windows binary with hc put once, installs it in one exec, then runs it in another", async () => {
    const fake = fakeHost({ ...windows, exec: windowsMachine(), hc: () => putJson(WINDOWS_LANDED) });
    const runner = createHelperRunner(fake.host, remote);
    assert.equal(ranStdout(await runner.run(["follow", "t7"], OPTIONS)), "ran:follow t7");
    assert.deepEqual(fake.hcs, [["put", "--json", "box/t7", WINDOWS_EXE]]);
    const install = fake.execs.find(isWindowsInstall);
    assert.equal(install?.on, "box");
    assert.deepEqual(valuesOf(install), [WINDOWS_LANDED, WINDOWS_SHA, HELPER_VERSION]);
    assert.ok((install?.timeout ?? 0) > OPTIONS.timeout);
    assert.deepEqual(
      fake.execs.map((call) => (isPowerShell(call) ? (isWindowsInstall(call) ? "install" : "check") : "run")),
      ["check", "install", "run"],
    );
    assert.equal(ranStdout(await runner.run(["usage"], OPTIONS)), "ran:usage");
    assert.equal(fake.hcs.length, 1);
  });

  it("carries a landed path with a space, an apostrophe, a dollar sign, a backtick or a dash as one argument, never in the script", async () => {
    const landedPaths = [
      "C:\\Users\\a b\\x.exe",
      "C:\\Users\\it's\\x.exe",
      "C:\\Users\\$env\\x.exe",
      "C:\\Users\\back`tick\\x.exe",
      "C:\\-rf\\x.exe",
      "C:\\Users\\a ‘b’\\x.exe",
      "C:\\Users\\José\\x.exe",
      "C:\\Users\\a;b&c|d\\x.exe",
      "D:/tmp/forward/x.exe",
    ];
    const scripts = new Set<string>();
    for (const landed of landedPaths) {
      const fake = fakeHost({ ...windows, exec: windowsMachine(), hc: () => putJson(landed) });
      await createHelperRunner(fake.host, remote).run([], OPTIONS);
      const install = fake.execs.find(isWindowsInstall);
      assert.deepEqual(valuesOf(install), [landed, WINDOWS_SHA, HELPER_VERSION], landed);
      assert.equal(install?.args.length, POWERSHELL_OPTIONS.length + 1 + 3, landed);
      const script = install?.args[POWERSHELL_OPTIONS.length] ?? "";
      assert.ok(!script.includes(landed), landed);
      scripts.add(script);
    }
    assert.equal(scripts.size, 1);
  });

  it("hands the helper its args as they are when it starts", async () => {
    const hostile = ["x; rm -rf ~", "$(touch pwned)", "line one\nline two", "--flag=-x", "a b", "'quoted'", "`id`"];
    const fake = fakeHost({ ...windows, exec: windowsMachine(true) });
    await createHelperRunner(fake.host, remote).run(hostile, OPTIONS);
    assert.deepEqual(fake.execs[1]?.args, hostile);
  });

  it("refuses a landed path that is no absolute Windows path, before any install", async () => {
    const landedPaths = [
      "/var/tmp/hc-put/reader-helper",
      "reader-helper.exe",
      "C:reader-helper.exe",
      "\\\\server\\share\\x.exe",
      "\\Users\\x.exe",
      "-rf",
      "C:\\a\\\nb.exe",
      "",
    ];
    for (const landed of landedPaths) {
      const fake = fakeHost({ ...windows, exec: windowsMachine(), hc: () => putJson(landed) });
      const answer = await createHelperRunner(fake.host, remote).run([], OPTIONS);
      assert.match(failedMessage(answer), /hc put/, landed);
      assert.equal(fake.execs.filter(isWindowsInstall).length, 0, landed);
    }
  });

  it("refuses a landed file whose hash differs, naming the expected sha256, and does not run the helper", async () => {
    const fake = fakeHost({
      ...windows,
      hc: () => putJson(WINDOWS_LANDED),
      exec: (call) =>
        isWindowsInstall(call)
          ? exited(96, "", `the helper sent here has sha256 ${"e".repeat(64)}, not ${WINDOWS_SHA}`)
          : exited(97),
    });
    const message = failedMessage(await createHelperRunner(fake.host, remote).run(["bind"], OPTIONS));
    assert.ok(message.includes(WINDOWS_SHA) && message.includes("box"), message);
    assert.deepEqual(
      fake.execs.map((call) => isWindowsInstall(call)),
      [false, true],
    );
  });

  it("sends again on the next run after a refused install", async () => {
    let attempts = 0;
    const installing = windowsMachine();
    const fake = fakeHost({
      ...windows,
      hc: () => putJson(WINDOWS_LANDED),
      exec: (call) => (isWindowsInstall(call) && ++attempts === 1 ? exited(96, "", "mismatch") : installing(call)),
    });
    const runner = createHelperRunner(fake.host, remote);
    assert.equal((await runner.run([], OPTIONS)).kind, "failed");
    assert.equal(ranStdout(await runner.run(["again"], OPTIONS)), "ran:again");
    assert.equal(fake.hcs.length, 2);
  });

  it("remembers an install that cannot succeed here and answers it again without sending", async () => {
    const fake = fakeHost({
      ...windows,
      hc: () => putJson(WINDOWS_LANDED),
      exec: (call) =>
        isWindowsInstall(call) ? exited(99, "", "refusing C:\\Users\\me\\AppData\\Local: it is a link") : exited(97),
    });
    const runner = createHelperRunner(fake.host, remote);
    const answers = [await runner.run([], OPTIONS), await runner.run([], OPTIONS)];
    assert.match(failedMessage(answers[0] as HelperRun), /it is a link/);
    assert.deepEqual(answers[1], answers[0]);
    assert.equal(fake.hcs.length, 1);
  });

  it("fails with the reason when the installed path the machine printed is no absolute Windows path", async () => {
    for (const printed of [
      "",
      "not hex",
      printedPath("relative\\reader-helper.exe"),
      printedPath("/usr/bin/reader-helper"),
    ]) {
      const fake = fakeHost({
        ...windows,
        hc: () => putJson(WINDOWS_LANDED),
        exec: (call) => (isPowerShell(call) ? (isWindowsInstall(call) ? ok(printed) : exited(97)) : ok("ran")),
      });
      const answer = await createHelperRunner(fake.host, remote).run([], OPTIONS);
      assert.match(failedMessage(answer), /did not say where/, printed);
      assert.equal(fake.execs.filter((call) => !isPowerShell(call)).length, 0, printed);
    }
  });

  it("sends at most once when two runs start together on one machine", async () => {
    const fake = fakeHost({
      ...windows,
      exec: windowsMachine(),
      hc: async () => (await Promise.resolve(), putJson(WINDOWS_LANDED)),
    });
    const runner = createHelperRunner(fake.host, remote);
    const [one, two] = await Promise.all([runner.run(["a"], OPTIONS), runner.run(["b"], OPTIONS)]);
    assert.equal(fake.hcs.length, 1);
    assert.equal(fake.execs.filter(isWindowsInstall).length, 1);
    assert.deepEqual([one.kind, two.kind], ["ran", "ran"]);
    assert.equal(fake.probes.length, 2);
  });

  it("answers unsupported, sends nothing and starts nothing, for an ARM64 Windows machine", async () => {
    const fake = fakeHost({ ...windows, probe: windowsProbe("Windows_NT Arm64"), exec: windowsMachine() });
    assert.deepEqual(await createHelperRunner(fake.host, remote).run(["bind"], OPTIONS), {
      kind: "unsupported",
      message: UNSUPPORTED,
    });
    assert.deepEqual([fake.execs, fake.hcs], [[], []]);
  });

  it("answers unsupported for a machine whose Unix probe names a system with no binary, without asking PowerShell", async () => {
    const fake = fakeHost({ probe: () => ok("FreeBSD amd64\n"), exec: () => ok("x") });
    assert.deepEqual(await createHelperRunner(fake.host, remote).run(["bind"], OPTIONS), {
      kind: "unsupported",
      message: UNSUPPORTED,
    });
    assert.deepEqual([fake.probes.length, fake.execs.length], [1, 0]);
  });

  it("asks the machine's own system through its runner, once, for every terminal of the machine", async () => {
    const fake = fakeHost({ ...windows, exec: windowsMachine(true) });
    const runners = createHelperRunners(fake.host);
    const one = runners.runnerFor({ terminal: "box/t1", machine: "box", local: false });
    const two = runners.runnerFor({ terminal: "box/t2", machine: "box", local: false });
    assert.deepEqual([await one.system?.(), await two.system?.()], ["windows", "windows"]);
    assert.equal(fake.probes.length, 2);
    assert.deepEqual(fake.execs, []);
  });
});

describe("where hc put says a file landed", () => {
  const answerOf = (path: unknown) => JSON.stringify({ path, bytes: 4096 });

  it("is the absolute path of its answer", () => {
    assert.equal(
      landedPath(JSON.stringify({ path: "/var/tmp/hc-put/photo.png", bytes: 4096 })),
      "/var/tmp/hc-put/photo.png",
    );
  });

  it("is undefined for an answer that names no absolute path", () => {
    for (const stdout of [
      "",
      "not json",
      "[]",
      "null",
      "{}",
      JSON.stringify({ path: "" }),
      JSON.stringify({ path: 7 }),
      JSON.stringify({ path: "relative/file" }),
      JSON.stringify({ path: "-rf" }),
    ]) {
      assert.equal(landedPath(stdout), undefined, stdout);
    }
  });

  it("is the drive path of a Windows machine's answer, whichever separator it uses", () => {
    for (const path of ["C:\\Users\\a b\\x.exe", "c:\\x", "D:/tmp/it's/x.png", "C:\\"]) {
      assert.equal(landedPath(answerOf(path), "windows"), path);
      assert.equal(landedPath(answerOf(path)), path);
    }
  });

  it("is undefined, for a Windows machine, unless the path starts at a drive's root", () => {
    for (const path of [
      "x.exe",
      "C:x.exe",
      "\\\\server\\share\\x.exe",
      "\\Users\\x.exe",
      "-rf",
      "/var/tmp/x",
      "C:\\a\\\nb",
      "C:\\a\\\u0007b",
      "",
    ]) {
      assert.equal(landedPath(answerOf(path), "windows"), undefined, path);
    }
  });

  it("is undefined, for a Unix machine, for a Windows path, and keeps the Unix rule as it was", () => {
    assert.equal(landedPath(answerOf("C:\\Users\\a\\x.png"), "unix"), undefined);
    assert.equal(landedPath(answerOf("/var/tmp/hc-put/x.png"), "unix"), "/var/tmp/hc-put/x.png");
    assert.equal(landedPath(answerOf("/var/tmp/a\nb"), "unix"), "/var/tmp/a\nb");
    assert.equal(landedPath(answerOf("/var/tmp/hc-put/x.png"), "windows"), undefined);
  });
});
