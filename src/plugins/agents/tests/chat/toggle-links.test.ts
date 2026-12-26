// The toggle's block when the app's files lost which agent a chat pane stands in for: it asks the core of the pane's machine
// for its layout and ties the chat again. It runs on the virtual clock of `virtual-host.ts`.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { VirtualHost, type HostPane } from "./virtual-host.ts";

const CHAT: HostPane = { pane: "m/c1", tab: "A", terminal: null, mod: "chat-view" };
const layout = (props: object) =>
  JSON.stringify({
    id: 1,
    result: {
      value: { spaces: [{ tabs: [{ root: { children: [{ id: "c1", content: { mod: "chat-view", props } }] } }] }] },
    },
  });
const answered =
  (stdout: string, code = 0, stderr = "") =>
  async () => ({ code, stdout, stderr });

describe("a chat pane whose pair was lost", () => {
  it("is tied to its agent again, and turns back into its terminal", async () => {
    const run = new VirtualHost({ rows: [CHAT], parked: ["m/t1"] });
    run.core = answered(layout({ terminal: "m/t1" }));
    run.start();
    await run.pass(2000);
    assert.deepEqual(run.shared.get("chat.panes"), [["m/c1", "m/t1"]]);
    assert.equal(run.stored.get("chat-panes"), '[["m/c1","m/t1"]]');
    assert.ok(run.logLines().includes("chat pane m/c1 is tied to m/t1 again"), run.log ?? "no log");
    run.press("back:m/t1");
    await run.pass(2000);
    assert.equal(run.tabOf("m/t1"), "A");
    assert.equal(run.coreCalls.length, 1);
  });

  it("is asked for on the machine of the pane", async () => {
    const run = new VirtualHost({ rows: [CHAT] });
    run.start();
    await run.pass(2000);
    assert.deepEqual(run.coreCalls[0]?.slice(0, 3), ["exec", "--on", "m"]);
  });

  it("is asked for again a minute after a layout that could not be read, which is logged once", async () => {
    const run = new VirtualHost({ rows: [CHAT], parked: ["m/t1"] });
    run.core = answered("", 127, "sh: hc: not found\n");
    run.start();
    await run.pass(59_000);
    assert.equal(run.coreCalls.length, 1);
    await run.pass(3000);
    assert.equal(run.coreCalls.length, 2);
    assert.deepEqual(run.errorLines(), ["error: the layout of m was not read: sh: hc: not found"]);
    run.core = answered(layout({ terminal: "m/t1" }));
    await run.pass(62_000);
    assert.deepEqual(run.shared.get("chat.panes"), [["m/c1", "m/t1"]]);
  });

  it("is left alone when it is a sub-agent's, and asked for once", async () => {
    const run = new VirtualHost({ rows: [CHAT], parked: ["m/t1"] });
    run.core = answered(layout({ terminal: "m/t1", subAgent: "call" }));
    run.start();
    await run.pass(200_000);
    assert.deepEqual([run.shared.get("chat.panes") ?? [], run.coreCalls.length], [[], 1]);
  });
});

describe("a chat pane its pair names", () => {
  it("has no program run for it", async () => {
    const run = new VirtualHost({ rows: [CHAT], parked: ["m/t1"], stored: { "chat-panes": '[["m/c1","m/t1"]]' } });
    run.start();
    await run.pass(200_000);
    assert.deepEqual(run.coreCalls, []);
  });
});
