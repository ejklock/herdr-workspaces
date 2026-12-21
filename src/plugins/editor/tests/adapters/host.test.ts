import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./herdr-hooks.mjs", import.meta.url);
const { runHost, hostExec, hostReadTextFile, hostWriteTextFile } = await import("#adapters/host.ts");
const { calls } = await import("./herdr-stub.ts");

const seen = async (command: Parameters<typeof runHost>[0]) => {
  calls.length = 0;
  const result = await runHost(command);
  return { result, call: calls.at(-1) };
};

test("host: the reads of Herdr's state give its answer and ask for nothing else", async () => {
  assert.deepEqual(await seen({ verb: "appHome" }), { result: "/app", call: { verb: "appHome", args: [] } });
  assert.deepEqual(await seen({ verb: "props" }), { result: { role: "menu" }, call: { verb: "props", args: [] } });
  assert.deepEqual(await seen({ verb: "focused" }), {
    result: { space: "s1", tab: "t1", pane: "p1" },
    call: { verb: "focused", args: [] },
  });
  assert.deepEqual(await seen({ verb: "panes" }), { result: [{ pane: "p1" }], call: { verb: "panes", args: [] } });
  assert.deepEqual(await seen({ verb: "spaces" }), { result: [{ id: "s1" }], call: { verb: "spaces", args: [] } });
  assert.deepEqual(await seen({ verb: "theme" }), {
    result: { foreground: "#ffffff" },
    call: { verb: "theme", args: [] },
  });
  assert.deepEqual(await seen({ verb: "settings" }), { result: { dark: true }, call: { verb: "settings", args: [] } });
  assert.deepEqual(await seen({ verb: "window" }), {
    result: { platform: "linux" },
    call: { verb: "window", args: [] },
  });
});

test("host: a shared read passes its key and gives the value, or undefined when none is kept", async () => {
  assert.deepEqual(await seen({ verb: "shared", key: "editor.claims" }), {
    result: { key: "editor.claims" },
    call: { verb: "shared", args: ["editor.claims"] },
  });
  assert.equal((await seen({ verb: "shared", key: "absent" })).result, undefined);
});

test("host: setShared and run reach Herdr with their arguments", async () => {
  assert.deepEqual(await seen({ verb: "setShared", key: "editor.claims", value: { p1: 1 } }), {
    result: null,
    call: { verb: "setShared", args: ["editor.claims", { p1: 1 }] },
  });
  assert.deepEqual(await seen({ verb: "run", name: "pane.focus", args: { pane: "p1" } }), {
    result: null,
    call: { verb: "run", args: ["pane.focus", { pane: "p1" }] },
  });
  assert.deepEqual((await seen({ verb: "run", name: "tab.new" })).call, { verb: "run", args: ["tab.new", undefined] });
});

test("host: exec gives the finished command's result, with the folder and machine it was asked for", async () => {
  const { result, call } = await seen({
    verb: "exec",
    command: "git",
    args: ["status"],
    options: { cwd: "/repo", on: "abby" },
  });
  assert.deepEqual(result, { code: 0, stdout: "out", stderr: "" });
  assert.deepEqual(call, { verb: "exec", args: ["git", ["status"], { cwd: "/repo", on: "abby" }] });
});

test("host: an exec that cannot start rejects with Herdr's error", async () => {
  await assert.rejects(runHost({ verb: "exec", command: "/bin/unstartable" }), { message: "not installed" });
});

test("host: hc runs herdr-core with the arguments", async () => {
  const { result, call } = await seen({ verb: "hc", args: ["machine", "ls", "--json"] });
  assert.equal(result.stdout, "[]");
  assert.deepEqual(call, { verb: "hc", args: [["machine", "ls", "--json"]] });
});

test("host: a file read gives its text, or null when the file is absent, and reads on the machine asked for", async () => {
  assert.equal((await seen({ verb: "readTextFile", path: "/present" })).result, "text");
  assert.equal((await seen({ verb: "readTextFile", path: "/absent" })).result, null);
  assert.deepEqual((await seen({ verb: "readTextFile", path: "/f", on: "abby" })).call, {
    verb: "readTextFile",
    args: ["/f", { on: "abby" }],
  });
});

test("host: a file write passes the snapshot it expects and rejects when that snapshot is stale", async () => {
  const { call } = await seen({ verb: "writeTextFile", path: "/f", text: "new", expected: "old" });
  assert.deepEqual(call, { verb: "writeTextFile", args: ["/f", "new", "old"] });
  await assert.rejects(runHost({ verb: "writeTextFile", path: "/f", text: "new", expected: "stale" }), {
    message: "stale snapshot",
  });
});

test("host: an overlay opens with its spec and closes by its id", async () => {
  const spec = { mod: "editor-changes", kind: "dialog", modal: true, props: { role: "confirm" } } as const;
  assert.deepEqual(await seen({ verb: "openOverlay", spec }), {
    result: "o1",
    call: { verb: "openOverlay", args: [spec] },
  });
  assert.deepEqual(await seen({ verb: "closeOverlay", id: "o1" }), {
    result: null,
    call: { verb: "closeOverlay", args: ["o1"] },
  });
});

test("host: a folder watch gives the paths that changed", async () => {
  assert.deepEqual(await seen({ verb: "watchFolder", path: "/repo" }), {
    result: ["/changed"],
    call: { verb: "watchFolder", args: ["/repo"] },
  });
});

test("host: the next key command reaches Herdr", async () => {
  assert.deepEqual(await seen({ verb: "nextCommand" }), {
    result: "find",
    call: { verb: "nextCommand", args: [] },
  });
});

test("host: a command with a verb Herdr has no function for is refused and reaches nothing", () => {
  calls.length = 0;
  assert.throws(() => runHost({ verb: "reboot" } as never), { message: 'No host function for the verb "reboot".' });
  assert.deepEqual(calls, []);
});

test("host: the dependencies handed to logic modules run through the same verbs", async () => {
  calls.length = 0;
  assert.deepEqual(await hostExec("git", ["log"], { cwd: "/repo", on: null }), { code: 0, stdout: "out", stderr: "" });
  assert.equal(await hostReadTextFile("/present"), "text");
  assert.equal(await hostWriteTextFile("/f", "new", "old"), null);
  assert.deepEqual(calls, [
    { verb: "exec", args: ["git", ["log"], { cwd: "/repo", on: null }] },
    { verb: "readTextFile", args: ["/present", undefined] },
    { verb: "writeTextFile", args: ["/f", "new", "old"] },
  ]);
  await assert.rejects(hostWriteTextFile("/f", "new", "stale"), { message: "stale snapshot" });
});
