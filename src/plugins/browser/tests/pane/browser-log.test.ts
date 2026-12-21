// Test design: the warning the loop gives when a command reaches the host during a render goes to `logs/browser.log` of the app
// home through Herdr's own file calls, on the pane as Herdr mounts it, so the wiring in the role is proved and not only the writer.
//
// | Case                | Scenario                                                              | Asserts                                              |
// | the warning's line  | a submitted address leaves a command that a render runs the host for  | one `browser:` line in the log file of the app home  |
// | after the render    | the same render                                                       | no file write happens before the render returns      |
// | a write that throws | the same render, with the host's file write failing                   | the pane keeps drawing and goes on loading pages     |
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mountPane } from "../support/pane-rig.ts";
import type { MountedPane } from "../support/pane-rig.ts";

const THEME = {
  background: "#101010",
  foreground: "#eeeeee",
  accent: "#4488ff",
  border: "#222222",
  dim: "#666666",
  blocked: "#ff3333",
};

const open: MountedPane[] = [];

afterEach(async () => {
  for (const pane of open.splice(0)) {
    pane.host.close();
    await pane.dispose();
  }
});

/** The pane, started, with an address submitted whose command waits for the host's next turn. */
async function withACommandWaiting(): Promise<MountedPane> {
  const pane = await mountPane();
  open.push(pane);
  pane.world.theme = THEME;
  pane.host.settle();
  await pane.settle();
  const field = pane.address()!;
  field.set_value("example.org");
  field.emit("submit", pane.cx());
  return pane;
}

/**
 * Draws once, the way a host does, and lets the host run its due timers while the draw is still going on, so the waiting
 * command reaches the host during the render.
 *
 * @param {MountedPane} pane - The pane with a command waiting.
 * @returns {{ filesWrittenInRender: number }} How many file writes the host saw before the draw returned.
 */
function drawWithTheHostRunningTimers(pane: MountedPane): { filesWrittenInRender: number } {
  const seen = { filesWrittenInRender: 0 };
  const set = pane.world.files.set.bind(pane.world.files);
  let drawing = true;
  pane.world.files.set = (path, text) => {
    if (drawing) seen.filesWrittenInRender += 1;
    return set(path, text);
  };
  let ran = false;
  pane.world.theme = new Proxy(THEME, {
    get(theme, key: string) {
      if (!ran) {
        ran = true;
        pane.host.runDueTimers();
      }
      return theme[key as keyof typeof THEME];
    },
  });
  try {
    pane.host.render();
  } finally {
    drawing = false;
  }
  return seen;
}

describe("the pane's warning log, as the host mounts the pane", () => {
  it("leaves one line starting with the pane's name in logs/browser.log of the app home", async () => {
    const pane = await withACommandWaiting();
    drawWithTheHostRunningTimers(pane);
    await pane.settle();
    const path = `${pane.world.appHome}/logs/browser.log`;
    assert.deepEqual([...pane.world.files.keys()], [path]);
    const lines = (pane.world.files.get(path) ?? "").split("\n").filter((line) => line !== "");
    assert.equal(lines.length, 1);
    assert.match(lines[0]!, /^\S+ browser: \d+ command\(s\) reached the host during a render; they run after it$/);
  });

  it("writes the line after the render returns, never during it", async () => {
    const pane = await withACommandWaiting();
    const seen = drawWithTheHostRunningTimers(pane);
    assert.equal(seen.filesWrittenInRender, 0);
    assert.equal(pane.world.files.size, 0);
    await pane.settle();
    assert.equal(pane.world.files.size, 1);
  });

  it("keeps running and drawing when the host's file write throws", async () => {
    const pane = await withACommandWaiting();
    pane.world.writeError = new Error("the disk is full");
    drawWithTheHostRunningTimers(pane);
    await pane.settle();
    assert.ok(pane.world.writeAttempts > 0, "the host's file write was tried");
    assert.equal(pane.world.files.size, 0);
    assert.notEqual(pane.host.drawn, null);
    assert.deepEqual(
      pane.chrome.sentOf("Page.navigate").map((m) => m.params),
      [{ url: "https://example.org" }],
    );
    const field = pane.address()!;
    field.set_value("example.com");
    field.emit("submit", pane.cx());
    await pane.settle();
    assert.deepEqual(
      pane.chrome.sentOf("Page.navigate").map((m) => m.params),
      [{ url: "https://example.org" }, { url: "https://example.com" }],
    );
  });
});
