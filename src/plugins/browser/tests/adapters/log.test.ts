import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { LogHost } from "@herdr-ade/kernel";
import { warnIntoBrowserLog } from "../../src/adapters/log.ts";

const APP_HOME = "/scratch/app-home";
const LOG_PATH = `${APP_HOME}/logs/browser.log`;

/** What the pane's log has to run on: an in-memory file system and a sleep a test releases by hand. */
function rig(overrides: Partial<LogHost> = {}) {
  const files = new Map<string, string>();
  const sleeps: { ms: number; release: () => void }[] = [];
  const host: LogHost = {
    appHome: () => APP_HOME,
    readTextFile: async (path) => files.get(path) ?? null,
    writeTextFile: async (path, text, expected) => {
      if ((files.get(path) ?? null) !== expected) throw new Error("the file changed since it was read");
      files.set(path, text);
      return null;
    },
    ...overrides,
  };
  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      sleeps.push({ ms, release: resolve });
    });
  return { files, sleeps, host, sleep };
}

/** Lets every answer that is ready reach the writer. */
const settle = (): Promise<void> => new Promise((done) => setImmediate(done));

/** The lines of the log file, each without its time. */
const linesOf = (files: Map<string, string>): string[] =>
  (files.get(LOG_PATH) ?? "")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => line.replace(/^\S+ /, ""));

describe("the browser pane's warning log", () => {
  it("appends one line holding the warning to logs/browser.log of the app home", async () => {
    const { files, host, sleep } = rig();
    warnIntoBrowserLog(host, sleep)("1 command(s) reached the host during a render; they run after it");
    await settle();
    assert.deepEqual(linesOf(files), ["browser: 1 command(s) reached the host during a render; they run after it"]);
    assert.deepEqual([...files.keys()], [LOG_PATH]);
  });

  it("keeps the first line when a second warning comes", async () => {
    const { files, host, sleep } = rig();
    const warn = warnIntoBrowserLog(host, sleep);
    warn("first");
    await settle();
    warn("second");
    await settle();
    assert.deepEqual(linesOf(files), ["browser: first", "browser: second"]);
  });

  it("stops waiting for a write that never answers once the view's sleep ends, and goes on to the next line", async () => {
    let writes = 0;
    const { files, sleeps, host, sleep } = rig();
    const stuck: LogHost = {
      ...host,
      writeTextFile: (path, text, expected) => {
        writes += 1;
        return writes === 1 ? new Promise(() => {}) : host.writeTextFile(path, text, expected);
      },
    };
    const warn = warnIntoBrowserLog(stuck, sleep);
    warn("stuck");
    warn("after");
    await settle();
    assert.deepEqual(linesOf(files), []);
    assert.equal(sleeps.length, 1);
    sleeps[0]?.release();
    await settle();
    assert.deepEqual(linesOf(files), ["browser: after"]);
  });

  it("lets no failure of the host reach the loop, whether the host throws or rejects", async () => {
    const throwing = rig({
      writeTextFile: () => {
        throw new Error("the host refused the write");
      },
    });
    const rejecting = rig({ readTextFile: () => Promise.reject(new Error("the host could not read")) });
    const homeless = rig({
      appHome: () => {
        throw new Error("no app home");
      },
    });
    for (const { host, sleep } of [throwing, rejecting, homeless]) {
      const warn = warnIntoBrowserLog(host, sleep);
      assert.doesNotThrow(() => warn("one"));
      assert.doesNotThrow(() => warn("two"));
      await settle();
    }
  });
});
