import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  NETWORK_TIMEOUT,
  fetchArgs,
  pickRemote,
  publishArgs,
  pullArgs,
  pushArgs,
  parseRemotes,
} from "../../src/list/sync.ts";
import { failureMessage } from "../../src/kernel/git.ts";

describe("sync argument builders", () => {
  it("builds the fetch, pull and push commands", () => {
    assert.deepEqual(fetchArgs(), ["fetch", "--prune"]);
    assert.deepEqual(pullArgs(), ["pull", "--no-rebase"]);
    assert.deepEqual(pushArgs(), ["push"]);
  });

  it("publishes by full refs and tracks the remote branch", () => {
    assert.deepEqual(publishArgs("feat/x", "origin"), [
      "push",
      "-u",
      "--",
      "origin",
      "refs/heads/feat/x:refs/heads/feat/x",
    ]);
  });

  it("keeps a branch named with a leading dash inside the refspec", () => {
    assert.deepEqual(publishArgs("-x", "origin"), ["push", "-u", "--", "origin", "refs/heads/-x:refs/heads/-x"]);
  });

  it("allows two minutes for a network command", () => {
    assert.equal(NETWORK_TIMEOUT, 120000);
  });
});

describe("sync failure message", () => {
  it("shows stderr, stdout or both, trimmed", () => {
    assert.equal(failureMessage({ code: 1, stdout: "", stderr: " err \n" }), "err");
    assert.equal(failureMessage({ code: 1, stdout: "\nout\n", stderr: "" }), "out");
    assert.equal(failureMessage({ code: 1, stdout: "out\n", stderr: "err\n" }), "err\nout");
  });

  it("names the exit code when git printed nothing", () => {
    assert.match(failureMessage({ code: 128, stdout: " ", stderr: "" }), /128/);
  });
});

describe("sync remote pick", () => {
  it("prefers origin, else the only remote, else none", () => {
    assert.equal(pickRemote(["origin", "fork"]), "origin");
    assert.equal(pickRemote(["fork"]), "fork");
    assert.equal(pickRemote(["a", "b"]), undefined);
    assert.equal(pickRemote([]), undefined);
  });

  it("reads the remote list dropping empty lines and trimming", () => {
    assert.deepEqual(parseRemotes("origin\n\n  fork \r\n"), ["origin", "fork"]);
    assert.deepEqual(parseRemotes(""), []);
  });
});
