import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("./herdr-hooks.mjs", import.meta.url);
const { runHost } = await import("#adapters/host.ts");
const { calls } = await import("./herdr-stub.ts");

const seen = async (command: Parameters<typeof runHost>[0]) => {
  calls.length = 0;
  const result = await runHost(command);
  return { result, call: calls.at(-1) };
};

test("host: setShared and run reach Herdr with their arguments", async () => {
  assert.deepEqual(await seen({ verb: "setShared", key: "sidebar.width", value: 268 }), {
    result: null,
    call: { verb: "setShared", args: ["sidebar.width", 268] },
  });
  assert.deepEqual(await seen({ verb: "run", name: "space.select", args: { id: "s1" } }), {
    result: null,
    call: { verb: "run", args: ["space.select", { id: "s1" }] },
  });
});

test("host: a shared value is read by its name", async () => {
  assert.deepEqual(await seen({ verb: "shared", key: "layout" }), {
    result: "value of layout",
    call: { verb: "shared", args: ["layout"] },
  });
});

test("host: the open panes are listed", async () => {
  assert.deepEqual(await seen({ verb: "panes" }), { result: [{ pane: "p1" }], call: { verb: "panes", args: [] } });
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

test("host: notify posts the notice and gives its id", async () => {
  const notice = { title: "Could not open", body: "why", level: "error" } as const;
  assert.deepEqual(await seen({ verb: "notify", notice }), {
    result: "n1",
    call: { verb: "notify", args: [notice] },
  });
});

test("host: a file read gives its text, or null when the file is absent", async () => {
  assert.equal((await seen({ verb: "readTextFile", path: "/present" })).result, "text");
  assert.equal((await seen({ verb: "readTextFile", path: "/absent" })).result, null);
});

test("host: a file write passes the snapshot it expects and rejects when that snapshot is stale", async () => {
  const { call } = await seen({ verb: "writeTextFile", path: "/f", text: "new", expected: "old" });
  assert.deepEqual(call, { verb: "writeTextFile", args: ["/f", "new", "old"] });
  await assert.rejects(runHost({ verb: "writeTextFile", path: "/f", text: "new", expected: "stale" }), {
    message: "stale snapshot",
  });
});

test("host: an overlay opens with its spec and closes by its id", async () => {
  const spec = { mod: "workspaces", kind: "dialog", props: { role: "dialog" } } as const;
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

test("host: the folder picker gives the chosen folder and carries the confirm button's text", async () => {
  assert.deepEqual(await seen({ verb: "pickFolder", prompt: "Create space" }), {
    result: "/picked",
    call: { verb: "pickFolder", args: [{ prompt: "Create space" }] },
  });
});

test("host: the next key command and the agent order reach Herdr", async () => {
  assert.equal((await seen({ verb: "nextCommand" })).result, "new-space");
  assert.deepEqual(await seen({ verb: "setAgentOrder", addresses: ["a", "m/b"] }), {
    result: null,
    call: { verb: "setAgentOrder", args: [["a", "m/b"]] },
  });
});

test("host: a command with a verb Herdr has no function for is refused and reaches nothing", () => {
  calls.length = 0;
  assert.throws(() => runHost({ verb: "reboot" } as never), { message: 'No host function for the verb "reboot".' });
  assert.deepEqual(calls, []);
});
