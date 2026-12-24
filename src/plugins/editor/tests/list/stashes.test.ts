import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  STASH_CHANGED,
  parseStashes,
  stashApplyArgs,
  stashApplyNoIndexArgs,
  stashDropArgs,
  stashFilesArgs,
  stashPopArgs,
  stashPopNoIndexArgs,
  stashPushArgs,
  indexRefused,
  sameStash,
} from "../../src/list/stashes.ts";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const OTHER = "89abcdef0123456789abcdef0123456789abcdef";
const record = (...fields: string[]): string => `${fields.join("\x1f")}\0`;

describe("stash list parser", () => {
  it("reads two stashes in order", () => {
    const text =
      record("stash@{0}", SHA, "On main: second", "2 minutes ago") +
      record("stash@{1}", OTHER, "On main: first", "3 days ago");
    assert.deepEqual(parseStashes(text), [
      { ref: "stash@{0}", sha: SHA, message: "On main: second", age: "2 minutes ago" },
      { ref: "stash@{1}", sha: OTHER, message: "On main: first", age: "3 days ago" },
    ]);
  });

  it("keeps spaces, unicode and colons in the message", () => {
    const [s] = parseStashes(record("stash@{0}", SHA, "On ação/x: wip: parte 2 — ünï", "now"));
    assert.equal(s?.message, "On ação/x: wip: parte 2 — ünï");
  });

  it("keeps a unit separator inside the message", () => {
    const [s] = parseStashes(record("stash@{0}", SHA, "a\x1fb", "now"));
    assert.deepEqual(s, { ref: "stash@{0}", sha: SHA, message: "a\x1fb", age: "now" });
  });

  it("reads an empty list as none", () => {
    assert.deepEqual(parseStashes(""), []);
  });

  it("skips a malformed record and keeps the others", () => {
    const text =
      record("stash@{0}", SHA, "ok", "now") +
      record("garbage") +
      record("stash@{x}", SHA, "bad ref", "now") +
      record("stash@{2}", "nothex", "bad sha", "now") +
      record("stash@{3}", OTHER, "ok too", "1 day ago");
    assert.deepEqual(
      parseStashes(text).map((s) => s.ref),
      ["stash@{0}", "stash@{3}"],
    );
  });
});

describe("stash actions", () => {
  it("builds the apply, pop and drop arguments", () => {
    assert.deepEqual(stashApplyArgs(SHA), ["stash", "apply", "--index", SHA]);
    assert.deepEqual(stashPopArgs("stash@{1}"), ["stash", "pop", "--index", "stash@{1}"]);
    assert.deepEqual(stashDropArgs("stash@{1}"), ["stash", "drop", "stash@{1}"]);
    assert.deepEqual(stashFilesArgs(SHA), ["stash", "show", "--name-only", "--include-untracked", SHA]);
  });

  it("builds the push arguments with and without a message", () => {
    assert.deepEqual(stashPushArgs("wip"), ["stash", "push", "--include-untracked", "-m", "wip"]);
    assert.deepEqual(stashPushArgs(""), ["stash", "push", "--include-untracked"]);
    assert.deepEqual(stashPushArgs("   "), ["stash", "push", "--include-untracked"]);
  });

  it("keeps a message that starts with a dash as the value of -m", () => {
    assert.deepEqual(stashPushArgs("--all"), ["stash", "push", "--include-untracked", "-m", "--all"]);
  });

  it("proceeds only when the ref still names the listed sha", () => {
    assert.equal(sameStash(SHA, `${SHA}\n`), true);
    assert.equal(sameStash(SHA, `${OTHER}\n`), false);
    assert.equal(sameStash(SHA, ""), false);
    assert.equal(sameStash(SHA, "\n"), false);
  });

  it("explains a refused check", () => {
    assert.equal(STASH_CHANGED, "The stashes changed; refresh and try again");
  });
});

describe("stash restore without the index", () => {
  it("recognises git's refusal to restore the staged state", () => {
    assert.equal(indexRefused("error: conflicts in index. Try without --index.\n"), true);
    assert.equal(
      indexRefused("error: Your local changes to the following files would be overwritten by merge:\n\ta.txt"),
      false,
    );
    assert.equal(indexRefused(""), false);
  });

  it("builds the apply and pop arguments without --index", () => {
    assert.deepEqual(stashApplyNoIndexArgs(SHA), ["stash", "apply", SHA]);
    assert.deepEqual(stashPopNoIndexArgs("stash@{1}"), ["stash", "pop", "stash@{1}"]);
  });
});
