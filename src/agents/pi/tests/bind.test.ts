import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { bindPiTerminal, piSessionRootOf, stillOnLaunchFile, type PiBinding } from "#pi/bind.ts";

// Which session file a terminal's Pi writes to. Pi rewrites its process title, so its foreground argv is only `pi`; the
// flags it was started with survive only in the argv of the process herdr-core started (`hc get`'s top-level `argv`),
// and only `--session <path>` names the file. The shapes below are projected, not captured whole: the Docker harness
// showed a Pi hc started keeping its flags in the top-level `argv`, and a Pi typed into a shell showing `bash` there;
// a top-level `pid` equal to the foreground's is assumed, never captured.

const SESSION = "01a28c06-bb9a-77ca-a9f1-abfbdb4cb532";
const ROOT = "/home/me/.pi/agent/sessions";
const FOLDER = `${ROOT}/--work--`;
const FILE = `${FOLDER}/${SESSION}.jsonl`;

const PI = { pid: 1304, name: "pi", argv: ["pi"], cwd: "/work" };

/** A Pi that herdr-core started with these flags, the way `hc get` describes it. */
const started = (flags: readonly string[], cwd: string | null = "/work") => ({
  foreground: { ...PI, cwd },
  launch: { pid: 1304, argv: ["pi", ...flags] },
});

const BOUND: PiBinding = { kind: "bound", sessionId: SESSION, transcript: FILE };

const cantTell = (binding: PiBinding): string => {
  assert.equal(binding.kind, "cant-tell");
  return binding.kind === "cant-tell" ? binding.reason : "";
};

describe("binding a terminal's Pi to its session file", () => {
  it("names the file of `--session <path>` in the argv hc started Pi with, and its name's id", () => {
    assert.deepEqual(bindPiTerminal(started(["--offline", "--no-context-files", "--session", FILE])), BOUND);
  });

  it("binds when hc names no pid of the process it started, or no foreground it can describe", () => {
    const launch = { pid: null, argv: ["pi", "--session", FILE] };
    assert.deepEqual(bindPiTerminal({ foreground: PI, launch }), BOUND);
    assert.deepEqual(bindPiTerminal({ foreground: null, launch: { pid: 1304, argv: launch.argv } }), BOUND);
  });

  it("cannot tell a Pi typed into a shell, whose flags hc never saw", () => {
    const shell = { foreground: { ...PI, pid: 1097 }, launch: { pid: 1069, argv: ["bash"] } };
    assert.match(cantTell(bindPiTerminal(shell)), /did not start/);
    assert.match(cantTell(bindPiTerminal({ foreground: PI, launch: null })), /did not start/);
    assert.match(cantTell(bindPiTerminal({ foreground: PI })), /did not start/);
  });

  it("cannot tell when the foreground is not the process hc started", () => {
    const other = { foreground: { ...PI, pid: 2000 }, launch: { pid: 1304, argv: ["pi", "--session", FILE] } };
    assert.match(cantTell(bindPiTerminal(other)), /did not start/);
  });

  it("does not read flags from the foreground's argv, which Pi rewrites", () => {
    const foreground = { ...PI, argv: ["pi", "--session", FILE] };
    assert.match(cantTell(bindPiTerminal({ foreground, launch: null })), /did not start/);
  });

  it("takes the last of two session flags, as Pi does", () => {
    const other = `${FOLDER}/11111111-2222-4333-8444-555555555555.jsonl`;
    assert.deepEqual(bindPiTerminal(started(["--session", other, "--model", "fake", "--session", FILE])), BOUND);
  });

  it("finds a relative path from the folder Pi works in", () => {
    assert.deepEqual(bindPiTerminal(started(["--session", `s/--work--/${SESSION}.jsonl`], "/work")), {
      kind: "bound",
      sessionId: SESSION,
      transcript: `/work/s/--work--/${SESSION}.jsonl`,
    });
  });

  it("cannot tell a relative path when the folder Pi works in is not known", () => {
    assert.match(cantTell(bindPiTerminal(started(["--session", `s/--work--/${SESSION}.jsonl`], null))), /folder/);
  });

  it("cannot tell a Pi started with no session file, or resumed or forked by its own choice", () => {
    for (const flags of [[], ["--continue"], ["-r"], ["--session-dir", ROOT], ["--fork", FILE]])
      assert.match(cantTell(bindPiTerminal(started(flags))), /--session/, flags.join(" "));
  });

  it("cannot tell a Pi started with `--no-session`, wherever it stands, since Pi then writes no file", () => {
    for (const flags of [
      ["--no-session", "--session", FILE],
      ["--session", FILE, "--no-session"],
    ])
      assert.match(cantTell(bindPiTerminal(started(flags))), /--no-session/, flags.join(" "));
  });

  it("does not read `--session=<path>`, which is not a form Pi knows", () => {
    assert.match(cantTell(bindPiTerminal(started([`--session=${FILE}`]))), /--session/);
  });

  it("reads a flag after `--`, which does not end Pi's flags", () => {
    assert.deepEqual(bindPiTerminal(started(["--", "--session", FILE])), BOUND);
  });

  it("leaves `--session` to a flag before it that takes a value, as Pi does", () => {
    for (const flags of [
      ["--model", "--session", FILE],
      ["--append-system-prompt", "--session", FILE],
      ["-t", "--session", FILE],
    ])
      assert.match(cantTell(bindPiTerminal(started(flags))), /--session/, flags.join(" "));
  });

  it("reads `--session` after a flag that takes no value or would take only a plain word", () => {
    for (const flags of [
      ["--offline", "--session", FILE],
      ["--unknown", "--session", FILE],
      ["--unknown", "word", "--session", FILE],
      ["-p", "--session", FILE],
      ["--list-models", "--session", FILE],
    ])
      assert.deepEqual(bindPiTerminal(started(flags)), BOUND, flags.join(" "));
  });

  it("cannot tell a session flag with no value", () => {
    assert.match(cantTell(bindPiTerminal(started(["--session"]))), /--session/);
  });

  it("cannot tell a session given by its id, or a value Pi reads as one", () => {
    for (const flags of [
      ["--session", "01a28368"],
      ["--session", "--continue"],
    ])
      assert.match(cantTell(bindPiTerminal(started(flags))), /id/, flags.join(" "));
  });

  it("cannot tell a file the reader refuses to follow, and says why", () => {
    const refused = [
      `${FOLDER}/2026-12-19T01-59-41-211Z_${SESSION}.jsonl`,
      `${FOLDER}/${SESSION}.json`,
      `${ROOT}/.hidden/${SESSION}.jsonl`,
      `${FOLDER}/../--work--/${SESSION}.jsonl`,
      `${ROOT}//${SESSION}.jsonl`,
      `${ROOT}/--wo\u0007rk--/${SESSION}.jsonl`,
      `/${SESSION}.jsonl`,
    ];
    for (const path of refused) assert.match(cantTell(bindPiTerminal(started(["--session", path]))), /follow/, path);
  });
});

describe("a Pi that moved to another conversation after it was bound", () => {
  const NEWER = `${FOLDER}/2026-12-21T10-00-00-000Z_22222222-2222-4333-8444-555555555555.jsonl`;

  it("is no longer bound once a newer session file is in the bound file's folder", () => {
    const listing = [
      { path: FILE, modifiedMs: 100 },
      { path: NEWER, modifiedMs: 200 },
    ];
    assert.match(cantTell(stillOnLaunchFile(BOUND, listing, 50)), /moved to another conversation/);
  });

  it("stays bound when the newer file is in another folder, is older, is as old, or is no session file", () => {
    const listings = [
      [{ path: `${ROOT}/--other--/${SESSION}.jsonl`, modifiedMs: 900 }],
      [{ path: NEWER, modifiedMs: 99 }],
      [{ path: NEWER, modifiedMs: 100 }],
      [{ path: `${FOLDER}/notes.txt`, modifiedMs: 900 }],
    ];
    for (const listing of listings)
      assert.deepEqual(stillOnLaunchFile(BOUND, [{ path: FILE, modifiedMs: 100 }, ...listing], 50), BOUND);
  });

  it("measures newer from the moment it was bound while Pi has not written its file yet", () => {
    assert.match(
      cantTell(stillOnLaunchFile(BOUND, [{ path: NEWER, modifiedMs: 60 }], 50)),
      /moved to another conversation/,
    );
    assert.deepEqual(stillOnLaunchFile(BOUND, [{ path: NEWER, modifiedMs: 40 }], 50), BOUND);
  });

  it("leaves a binding that could not be told as it is", () => {
    const told: PiBinding = { kind: "cant-tell", reason: "no flag" };
    assert.deepEqual(stillOnLaunchFile(told, [{ path: NEWER, modifiedMs: 900 }], 50), told);
  });
});

describe("the folder the reader follows a Pi session file below", () => {
  it("is the folder above the file's own folder", () => {
    assert.equal(piSessionRootOf(FILE), ROOT);
  });

  it("is none for a path the reader refuses", () => {
    for (const path of ["relative/--work--/" + SESSION + ".jsonl", `${FOLDER}/x_${SESSION}.jsonl`, `/${SESSION}.jsonl`])
      assert.equal(piSessionRootOf(path), undefined, path);
  });
});
