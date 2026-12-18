import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHelperRunner, createHelperRunners, landedPath, type HelperHost, type HelperRun, type HelperTarget } from "../../src/helper/runner.ts";
import { HELPER_VERSION } from "../../src/helper/version.ts";
import type { ExecResult } from "../../src/reader/read.ts";

type Call = { command: string; args: string[]; on: string | null | undefined; timeout: number | undefined };
type Responder = (call: Call) => ExecResult | Promise<ExecResult>;

const APP_HOME = "/home/me/.config/herdr-app";
const BINARIES = `${APP_HOME}/helpers/reader-helper/${HELPER_VERSION}`;
const LINUX_X64 = "x86_64-unknown-linux-musl";
const LINUX_ARM = "aarch64-unknown-linux-musl";
const MAC_X64 = "x86_64-apple-darwin";
const MAC_ARM = "aarch64-apple-darwin";
const SHAS: Record<string, string> = {
  [LINUX_X64]: "a".repeat(64),
  [LINUX_ARM]: "b".repeat(64),
  [MAC_X64]: "c".repeat(64),
  [MAC_ARM]: "d".repeat(64),
};
const UNSUPPORTED = "can't read conversations on this machine";
const NOT_INSTALLED = "the reader helper is not installed; run the installer";
const LANDED = "/var/tmp/hc-put/reader-helper";

const manifestText = (version = HELPER_VERSION, shas: Record<string, string> = SHAS) =>
  JSON.stringify({ version, binaries: Object.fromEntries(Object.entries(shas).map(([target, sha256]) => [target, { sha256, size: 1000 }])) });

const ok = (stdout = "", stderr = ""): ExecResult => ({ code: 0, stdout, stderr });
const exited = (code: number, stdout = "", stderr = ""): ExecResult => ({ code, stdout, stderr });
const putJson = (path = LANDED): ExecResult => ok(JSON.stringify({ path, bytes: 1000 }));

type Fake = { host: HelperHost; execs: Call[]; hcs: string[][]; reads: string[] };

/** A host whose exec and hc answer through the given responders and record what was asked. */
function fakeHost(options: { manifest?: string | null; exec: Responder; hc?: (args: string[]) => ExecResult | Promise<ExecResult> }): Fake {
  const fake: Fake = { host: undefined as never, execs: [], hcs: [], reads: [] };
  fake.host = {
    exec: async (command, args = [], opts = {}) => {
      const call = { command, args, on: opts.on, timeout: opts.timeout };
      fake.execs.push(call);
      return options.exec(call);
    },
    hc: async args => {
      fake.hcs.push(args);
      return (options.hc ?? (() => putJson()))(args);
    },
    appHome: () => APP_HOME,
    readTextFile: async path => {
      fake.reads.push(path);
      return options.manifest === undefined ? manifestText() : options.manifest;
    },
  };
  return fake;
}

const local: HelperTarget = { terminal: "t7", machine: null, local: true };
const remote: HelperTarget = { terminal: "box/t7", machine: "box", local: false };
const OPTIONS = { timeout: 5000 };

const isCheck = (call: Call) => call.args.some(arg => Object.values(SHAS).includes(arg)) && !call.args.includes(LANDED);
const isInstall = (call: Call) => call.args.includes(LANDED);

/**
 * A machine of this CPU and system whose cache starts empty: the check answers "not installed" until an install exec
 * has run, then runs the helper.
 */
function machine(target = LINUX_X64): Responder {
  let installed = false;
  return call => {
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
  const uname = (answer: string): Responder => call => (call.command === "uname" ? ok(answer) : ok("helper-output"));

  it("runs the Linux x86_64 binary from the app home with the args, after asking the system and CPU", async () => {
    const fake = fakeHost({ exec: uname("Linux x86_64\n") });
    const answer = await createHelperRunner(fake.host, local).run(["follow", "--tick", "50"], OPTIONS);
    assert.equal(ranStdout(answer), "helper-output");
    assert.deepEqual(fake.reads, [`${BINARIES}/manifest.json`]);
    assert.deepEqual(
      fake.execs.map(call => [call.command, call.args]),
      [
        ["uname", ["-s", "-m"]],
        [`${BINARIES}/${LINUX_X64}/reader-helper`, ["follow", "--tick", "50"]],
      ],
    );
    assert.equal(fake.execs[1]?.timeout, 5000);
    assert.deepEqual(fake.hcs, []);
  });

  it("maps Darwin arm64 to the Apple silicon binary", async () => {
    const fake = fakeHost({ exec: uname("Darwin arm64\n") });
    await createHelperRunner(fake.host, local).run(["usage"], OPTIONS);
    assert.equal(fake.execs[1]?.command, `${BINARIES}/${MAC_ARM}/reader-helper`);
  });

  it("maps the other three systems and CPUs to their binaries", async () => {
    const wanted: [string, string][] = [
      ["Linux aarch64", LINUX_ARM],
      ["Darwin x86_64", MAC_X64],
      ["Linux x86_64", LINUX_X64],
    ];
    for (const [answer, target] of wanted) {
      const fake = fakeHost({ exec: uname(answer) });
      await createHelperRunner(fake.host, local).run([], OPTIONS);
      assert.equal(fake.execs[1]?.command, `${BINARIES}/${target}/reader-helper`, answer);
    }
  });

  it("asks the system and CPU and reads the manifest once, however many runs follow", async () => {
    const fake = fakeHost({ exec: uname("Linux x86_64") });
    const runner = createHelperRunner(fake.host, local);
    await runner.run(["a"], OPTIONS);
    await runner.run(["b"], OPTIONS);
    assert.equal(fake.execs.filter(call => call.command === "uname").length, 1);
    assert.equal(fake.reads.length, 1);
    assert.deepEqual(fake.execs.at(-1)?.args, ["b"]);
  });

  it("runs on this computer, with no machine named, for a core that shares this computer's files", async () => {
    const fake = fakeHost({ exec: uname("Linux x86_64") });
    await createHelperRunner(fake.host, { terminal: "base-digital/t3", machine: "base-digital", local: true }).run(["x"], OPTIONS);
    assert.deepEqual(
      fake.execs.map(call => call.on),
      [undefined, undefined],
    );
    assert.deepEqual(fake.hcs, []);
  });

  it("hands back the helper's own exit status and output", async () => {
    const fake = fakeHost({ exec: call => (call.command === "uname" ? ok("Linux x86_64") : exited(3, "partial", "no such file")) });
    const answer = await createHelperRunner(fake.host, local).run(["follow"], OPTIONS);
    assert.deepEqual(answer, { kind: "ran", code: 3, stdout: "partial", stderr: "no such file" });
  });

  it("says the helper is not installed when the manifest is missing, and runs nothing", async () => {
    const fake = fakeHost({ manifest: null, exec: uname("Linux x86_64") });
    const answer = await createHelperRunner(fake.host, local).run(["bind"], OPTIONS);
    assert.equal(failedMessage(answer), NOT_INSTALLED);
    assert.deepEqual(fake.execs, []);
  });

  it("says the same when the manifest is for another version, and retries the manifest on the next run", async () => {
    const fake = fakeHost({ manifest: manifestText("0.0.9"), exec: uname("Linux x86_64") });
    const runner = createHelperRunner(fake.host, local);
    assert.equal(failedMessage(await runner.run(["bind"], OPTIONS)), NOT_INSTALLED);
    assert.equal(failedMessage(await runner.run(["bind"], OPTIONS)), NOT_INSTALLED);
    assert.deepEqual(fake.execs, []);
    assert.equal(fake.reads.length, 2);
  });

  it("says the same when the manifest is not JSON, not an object or lists no binaries", async () => {
    for (const manifest of ["not json", "[]", "null", JSON.stringify({ version: HELPER_VERSION })]) {
      const fake = fakeHost({ manifest, exec: uname("Linux x86_64") });
      const answer = await createHelperRunner(fake.host, local).run(["bind"], OPTIONS);
      assert.equal(failedMessage(answer), NOT_INSTALLED, manifest);
      assert.deepEqual(fake.execs, [], manifest);
    }
  });

  it("treats a malformed hash in the manifest as no binary for that target", async () => {
    const fake = fakeHost({ manifest: manifestText(HELPER_VERSION, { [LINUX_X64]: "xyz" }), exec: uname("Linux x86_64") });
    const answer = await createHelperRunner(fake.host, local).run(["bind"], OPTIONS);
    assert.deepEqual(answer, { kind: "unsupported", message: UNSUPPORTED });
    assert.deepEqual(
      fake.execs.map(call => call.command),
      ["uname"],
    );
  });

  it("answers unsupported for a target the manifest lacks, and runs nothing", async () => {
    const fake = fakeHost({ manifest: manifestText(HELPER_VERSION, { [MAC_ARM]: SHAS[MAC_ARM] as string }), exec: uname("Linux x86_64") });
    const answer = await createHelperRunner(fake.host, local).run(["bind"], OPTIONS);
    assert.deepEqual(answer, { kind: "unsupported", message: UNSUPPORTED });
    assert.deepEqual(
      fake.execs.map(call => call.command),
      ["uname"],
    );
  });

  it("answers unsupported for a system or CPU it has no binary for", async () => {
    for (const answer of ["Linux riscv64", "FreeBSD amd64", "garbage", "", "Linux x86_64 extra"]) {
      const fake = fakeHost({ exec: uname(answer) });
      const result = await createHelperRunner(fake.host, local).run(["bind"], OPTIONS);
      assert.deepEqual(result, { kind: "unsupported", message: UNSUPPORTED }, answer);
      assert.equal(fake.execs.length, 1, answer);
    }
  });

  it("fails with the reason when the exec cannot start the binary", async () => {
    const fake = fakeHost({
      exec: call => {
        if (call.command === "uname") return ok("Linux x86_64");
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
    assert.ok(!second?.args.some(arg => Object.values(SHAS).includes(arg)));
    assert.deepEqual(second?.args.slice(-1), ["usage"]);
    assert.equal(second?.on, "box");
    assert.equal(fake.reads.length, 1);
  });

  it("checks the copy again, and sends it when needed, when a later run finds it gone", async () => {
    for (const gone of [126, 127]) {
      let installed = true;
      const fake = fakeHost({
        exec: call => {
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
      assert.deepEqual(fake.execs.map(call => (isInstall(call) ? "install" : isCheck(call) ? "check" : "plain")), ["check", "plain", "plain", "check", "install"]);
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
      exec: call => (isInstall(call) ? exited(96, "", `the helper sent here has sha256 ${"e".repeat(64)}, not ${SHAS[LINUX_X64]}`) : exited(97, LINUX_X64)),
    });
    const answer = await createHelperRunner(fake.host, remote).run(["bind"], OPTIONS);
    const message = failedMessage(answer);
    assert.ok(message.includes(SHAS[LINUX_X64] as string), message);
    assert.ok(message.includes("box"), message);
  });

  it("sends again on the next run after a refused install", async () => {
    let attempts = 0;
    const fake = fakeHost({
      exec: call => {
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
    for (const stdout of ["", "not json", "[]", "{}", JSON.stringify({ path: "" }), JSON.stringify({ path: 7 }), JSON.stringify({ path: "relative/file" }), JSON.stringify({ path: "-rf" })]) {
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
    const fake = fakeHost({ exec: call => (isInstall(call) ? exited(99, "", "refusing /x: it is a symlink") : exited(97, LINUX_X64)) });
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
      exec: call => {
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
    assert.deepEqual(fake.hcs.map(args => args[2]).sort(), ["box/t1", "far/t1"]);
    const later = fake.execs.length;
    await runners.runnerFor({ terminal: "box/t9", machine: "box", local: false }).run(["x"], OPTIONS);
    assert.equal(fake.execs.length, later + 1);
    assert.ok(!isCheck(fake.execs[later] as Call) && !isInstall(fake.execs[later] as Call));
  });

  it("shares what it learned about this computer between its terminals", async () => {
    const fake = fakeHost({ exec: call => (call.command === "uname" ? ok("Linux x86_64") : ok("out")) });
    const runners = createHelperRunners(fake.host);
    await runners.runnerFor({ terminal: "t1", machine: null, local: true }).run([], OPTIONS);
    await runners.runnerFor({ terminal: "base-digital/t3", machine: "base-digital", local: true }).run([], OPTIONS);
    assert.equal(fake.execs.filter(call => call.command === "uname").length, 1);
    assert.equal(fake.reads.length, 1);
  });

  it("checks again instead of sending when another run's send finished after this run's check began", async () => {
    let first = true;
    let release = () => {};
    const gate = new Promise<void>(resolve => {
      release = resolve;
    });
    const behind = machine();
    const fake = fakeHost({
      exec: async call => {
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
    const fake = fakeHost({ exec: call => (isInstall(call) ? exited(99, "", "refusing /home/u/.cache: it is a symlink") : exited(97, LINUX_X64)) });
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
    const fake = fakeHost({ exec: call => (call.on === "box" ? (isInstall(call) ? exited(99, "", "no sha256 tool") : exited(97, LINUX_X64)) : far(call)) });
    const runners = createHelperRunners(fake.host);
    await runners.runnerFor({ terminal: "box/t1", machine: "box", local: false }).run([], OPTIONS);
    const other = await runners.runnerFor({ terminal: "far/t1", machine: "far", local: false }).run([], OPTIONS);
    assert.equal(other.kind, "ran");
    assert.equal(fake.hcs.length, 2);
  });

  it("answers failed, not ran, for an install interrupted by a signal, and tries again on the next run", async () => {
    let attempts = 0;
    const fake = fakeHost({
      exec: call => {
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
    const fake = fakeHost({ exec: machine(), hc: async () => (await Promise.resolve(), ++puts === 1 ? exited(1, "", "flaky") : putJson()) });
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
    const fake = fakeHost({ manifest: manifestText(HELPER_VERSION, others as Record<string, string>), exec: () => exited(98) });
    const answer = await createHelperRunner(fake.host, remote).run(["bind"], OPTIONS);
    assert.equal(answer.kind, "unsupported");
    const hashes = fake.execs[0]?.args.slice(4, 8);
    assert.equal(hashes?.length, 4);
    assert.equal(hashes?.filter(hash => hash === "").length, 1);
    assert.deepEqual(new Set(hashes?.filter(hash => hash !== "")), new Set(Object.values(others)));
  });

  it("hands every arg to the binary unchanged and keeps the script text the same constant for every call", async () => {
    const hostile = ["x; rm -rf ~", "$(touch /tmp/pwned)", "line one\nline two", "--flag=-x", "-", "a b  c", "`id`", "'quoted'", ""];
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
      for (const arg of args.filter(arg => arg.length > 2)) {
        assert.ok(![check, install, plain].some(call => call?.args[1]?.includes(arg)), arg);
      }
    }
    assert.equal(scripts.check.size, 1);
    assert.equal(scripts.install.size, 1);
    assert.equal(scripts.plain.size, 1);
  });

  it("hands every arg to the local binary as its own argument", async () => {
    const hostile = ["x; rm -rf ~", "$(touch /tmp/pwned)", "line one\nline two", "--flag=-x", "a b"];
    const fake = fakeHost({ exec: call => (call.command === "uname" ? ok("Linux x86_64") : ok("done")) });
    await createHelperRunner(fake.host, local).run(hostile, OPTIONS);
    assert.deepEqual(fake.execs[1]?.args, hostile);
  });

  it("refuses a terminal id that is not machine/id before any hc put", async () => {
    const terminals = ["t7", "other/t7", "box/", "box/../x", "box/-x", "box/a b", "box/t7/extra", "box/t7;ls", "", "/t7"];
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
    const answer = await createHelperRunner(fake.host, { terminal: "t7", machine: null, local: false }).run([], OPTIONS);
    assert.equal(answer.kind, "failed");
    assert.deepEqual(fake.execs, []);
  });
});

describe("where hc put says a file landed", () => {
  it("is the absolute path of its answer", () => {
    assert.equal(landedPath(JSON.stringify({ path: "/var/tmp/hc-put/photo.png", bytes: 4096 })), "/var/tmp/hc-put/photo.png");
  });

  it("is undefined for an answer that names no absolute path", () => {
    for (const stdout of ["", "not json", "[]", "null", "{}", JSON.stringify({ path: "" }), JSON.stringify({ path: 7 }), JSON.stringify({ path: "relative/file" }), JSON.stringify({ path: "-rf" })]) {
      assert.equal(landedPath(stdout), undefined, stdout);
    }
  });
});
