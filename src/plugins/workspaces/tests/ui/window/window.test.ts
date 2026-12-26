// Test design: opening a workspace in its own Herdr window, planned by pure code and run by one adapter.
//
// | Case                         | Level                    | Scenario                                              | Asserts                                              |
// | plan for a workspace         | unit (plan)              | a workspace id, optional sources present or absent    | the window's folder and socket, the steps in order   |
// | plan for Default             | unit (plan)              | no id                                                 | the `_default` window folder                         |
// | plan refused                 | unit (plan)              | the window's own home; an id that is no slug          | an info notice; an error notice                      |
// | open a workspace             | adapter, scripted host   | nothing running, every step succeeds                  | the steps run in order, the shared state is written, |
// |                              |                          |                                                       | Herdr is launched, then waited for; no notice        |
// | installed mods               | adapter                  | the listing names mods, one of them removed at open   | each mod is copied but that one                      |
// | a mod fails to copy          | adapter                  | one exits 23, one throws; the workspaces mod exits 23 | a notice per mod and the launch; no launch           |
// | mods cannot be listed        | adapter                  | the listing exits 1 with a reason                     | an error notice; no step runs                        |
// | already running              | adapter                  | the socket answers at once                            | an info notice; no step runs                         |
// | refused plan                 | adapter                  | own home; an id that is no slug                       | the notices; no step runs                            |
// | a step fails                 | adapter                  | mkdir exits 1 with a reason; with none; one throws    | an error notice naming the step; no launch           |
// | the same window twice        | adapter                  | a second request while the first waits for the socket | the second does nothing                              |
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

register("../../adapters/herdr-hooks.mjs", import.meta.url);
const { planOpen } = await import("#ui/window/index.ts");
const { openWorkspaceWindow } = await import("#adapters/open-window.ts");

const USER_HOME = "/users/me";
const APP_HOME = "/users/me/.config/herdr-app";
const WINDOW_HOME = "/users/me/.config/herdr-app-windows";

describe("planning a window open", () => {
  const request = (id: string | undefined, present: string[] = []) => ({
    userHome: USER_HOME,
    mainHome: APP_HOME,
    id,
    appHome: APP_HOME,
    present,
  });

  it("makes the workspace's own window folder, mirrors the sources that exist, writes its state and launches it", () => {
    const plan = planOpen(request("base", ["mods/editor"]));
    assert.equal(plan.kind, "steps");
    if (plan.kind !== "steps") return;
    assert.equal(plan.socket, `${WINDOW_HOME}/base/herdr-app.sock`);
    assert.deepEqual(
      plan.steps.map((step) => step.kind),
      ["folders", "removeFolders", "remove", "mirror", "mirror", "mirror", "shared", "launch"],
    );
    assert.deepEqual(plan.steps[0], {
      kind: "folders",
      paths: [`${WINDOW_HOME}/base`, `${WINDOW_HOME}/base/mods`, `${WINDOW_HOME}/base/layouts`],
    });
    assert.deepEqual(plan.steps.at(-1), {
      kind: "launch",
      command: "/usr/bin/open",
      args: ["-n", "-b", "dev.herdr.app", "--env", `HERDR_APP_HOME=${WINDOW_HOME}/base`],
    });
  });

  it("mirrors the optional sources only when they are present", () => {
    const mirrored = (present: string[]) => {
      const plan = planOpen(request("base", present));
      return plan.kind === "steps" ? plan.steps.filter((step) => step.kind === "mirror").length : -1;
    };
    assert.deepEqual([mirrored([]), mirrored(["mods/editor", "keys.json"])], [2, 4]);
  });

  it("gives Default a window folder of its own, apart from every workspace's", () => {
    const plan = planOpen(request(undefined));
    assert.equal(plan.kind === "steps" ? plan.socket : "", `${WINDOW_HOME}/_default/herdr-app.sock`);
  });

  it("says the workspace is already open here when the window's folder is this window's own home", () => {
    const plan = planOpen({ ...request("base"), appHome: `${WINDOW_HOME}/base` });
    assert.deepEqual(plan, {
      kind: "refused",
      notice: {
        title: "This workspace is already open here",
        body: "This window is its own.",
        level: "info",
      },
    });
  });

  it("opens a space in a folder of its own, and says a project is open when that folder is this window's", () => {
    const plan = planOpen({ ...request("base"), space: "box/sp4d" });
    assert.equal(plan.kind, "steps");
    if (plan.kind !== "steps") return;
    assert.equal(plan.socket, `${WINDOW_HOME}/_sp4d/herdr-app.sock`);
    assert.deepEqual(plan.steps.at(-2), {
      kind: "shared",
      path: `${WINDOW_HOME}/_sp4d/shared.json`,
      id: "base",
      space: "box/sp4d",
      mainHome: APP_HOME,
    });
    const own = planOpen({ ...request("base"), space: "sp4d", appHome: `${WINDOW_HOME}/_sp4d` });
    assert.equal(own.kind === "refused" && own.notice.title, "This project is already open here");
  });

  it("refuses an id that cannot name a folder", () => {
    assert.deepEqual(planOpen(request("Not A Slug")), {
      kind: "refused",
      notice: {
        title: "Could not open the window",
        body: "The workspace id cannot name a window folder.",
        level: "error",
      },
    });
  });
});

type Exec = { command: string; args: string[] };
type Answer = { code: number; stdout?: string; stderr?: string };

/** A host that answers each verb from a script and records what it was asked. */
function scriptedHost(script: {
  exec?: (call: Exec, nth: number) => Answer | Promise<Answer>;
  files?: Record<string, string | null>;
  shared?: Record<string, unknown>;
  panes?: string[];
}) {
  const execs: Exec[] = [];
  const writes: { path: string; text: string; expected: string | null }[] = [];
  const notices: object[] = [];
  const run = (command: { verb: string } & Record<string, unknown>) => {
    switch (command.verb) {
      case "exec": {
        const call = { command: command.command as string, args: (command.args as string[]) ?? [] };
        execs.push(call);
        return Promise.resolve(script.exec?.(call, execs.length) ?? { code: 0 }).then((result) => ({
          stdout: "",
          stderr: "",
          ...result,
        }));
      }
      case "readTextFile":
        return Promise.resolve(script.files?.[command.path as string] ?? null);
      case "writeTextFile":
        writes.push({
          path: command.path as string,
          text: command.text as string,
          expected: command.expected as string | null,
        });
        return Promise.resolve(null);
      case "shared":
        return script.shared?.[command.key as string];
      case "panes":
        return (script.panes ?? []).map((pane) => ({ pane }));
      case "notify":
        notices.push(command.notice as object);
        return "n1";
      default:
        throw new Error(`unexpected verb ${command.verb}`);
    }
  };
  return { run: run as never, execs, writes, notices };
}

const isSocketProbe = (call: Exec) => call.command === "/bin/sh";
const isModListing = (call: Exec) => call.command === "/usr/bin/find";
const open = (id: string | undefined, userHome = USER_HOME, appHome = APP_HOME) => ({
  type: "openWindow" as const,
  id,
  userHome,
  appHome,
  mainHome: APP_HOME,
});

describe("running a window open", () => {
  it("gives a space's window the space, and the chats this window knows", async () => {
    const host = scriptedHost({ shared: { "chat.panes": [["p1", "7"]] } });
    await openWorkspaceWindow({ ...open("base"), space: "sp4d" }, host.run);
    // The socket answers at once, so the window is running already.
    assert.deepEqual(host.notices, [
      {
        title: "This project is already open",
        body: "Its window is running; switch to it from the Dock or Mission Control.",
        level: "info",
      },
    ]);
    let probes = 0;
    const fresh = scriptedHost({
      exec: (call) => (isSocketProbe(call) ? { code: ++probes === 1 ? 1 : 0 } : { code: 0 }),
      shared: { "chat.panes": [["p1", "7"]] },
    });
    await openWorkspaceWindow({ ...open("base"), space: "sp4d" }, fresh.run);
    assert.equal(fresh.writes[0]?.path, `${WINDOW_HOME}/_sp4d/shared.json`);
    const written = JSON.parse(fresh.writes[0]?.text ?? "") as Record<string, unknown>;
    assert.equal(written["workspaces.window-space"], "sp4d");
    assert.deepEqual(written["chat.panes"], [["p1", "7"]]);
  });

  it("leaves a reused window the file it has open when this window's own is closed", async () => {
    const file = (pane: string) => ({ path: "/w/a.ts", on: null, pane });
    let probes = 0;
    const host = scriptedHost({
      exec: (call) => (isSocketProbe(call) ? { code: ++probes === 1 ? 1 : 0 } : { code: 0 }),
      files: { [`${WINDOW_HOME}/_sp4d/shared.json`]: JSON.stringify({ "editor.last-files": { sp4d: file("p9") } }) },
      shared: { "editor.last-files": { sp4d: file("p1") } },
      panes: ["p9"],
    });
    await openWorkspaceWindow({ ...open("base"), space: "sp4d" }, host.run);
    const written = JSON.parse(host.writes[0]?.text ?? "") as Record<string, unknown>;
    assert.deepEqual(written["editor.last-files"], { sp4d: file("p9") });
  });

  it("runs each step in order, writes the window's shared state, launches Herdr and waits for its socket", async () => {
    let probes = 0;
    const host = scriptedHost({
      exec: (call) => (isSocketProbe(call) ? { code: ++probes === 1 ? 1 : 0 } : { code: 0 }),
      files: { [`${APP_HOME}/shared.json`]: JSON.stringify({ "frame.welcomed": true }) },
    });
    await openWorkspaceWindow(open("base"), host.run);
    assert.deepEqual(host.notices, []);
    const names = host.execs.map((call) => call.command);
    assert.ok(names.indexOf("/bin/mkdir") < names.indexOf("/usr/bin/open"), "the folders come before the launch");
    assert.ok(names.indexOf("/usr/bin/open") < names.lastIndexOf("/bin/sh"), "the socket is probed after the launch");
    assert.deepEqual(host.execs.find((call) => call.command === "/usr/bin/open")?.args, [
      "-n",
      "-b",
      "dev.herdr.app",
      "--env",
      `HERDR_APP_HOME=${WINDOW_HOME}/base`,
    ]);
    assert.equal(probes, 2, "once before the open to see it is not running, once after the launch");
    assert.equal(host.writes.length, 1);
    assert.equal(host.writes[0]?.path, `${WINDOW_HOME}/base/shared.json`);
    assert.equal(host.writes[0]?.expected, null);
    assert.deepEqual(JSON.parse(host.writes[0]?.text ?? ""), {
      "frame.welcomed": true,
      layout: "Workspaces",
      "workspaces.active": "base",
      "workspaces.home": APP_HOME,
      "workspaces.focus-first": true,
    });
  });

  it("mirrors every mod folder the main home lists, and leaves out the ones the open removes", async () => {
    let probes = 0;
    const listed = ["workspaces", "browser", "my-diff", "chat"].map((mod) => `${APP_HOME}/mods/${mod}\n`).join("");
    const host = scriptedHost({
      exec: (call) => {
        if (isModListing(call)) return { code: 0, stdout: listed };
        return { code: call.command === "/bin/test" || (isSocketProbe(call) && ++probes === 1) ? 1 : 0 };
      },
    });
    await openWorkspaceWindow(open("base"), host.run);
    assert.deepEqual(host.notices, []);
    assert.deepEqual(
      host.execs.filter((call) => call.command === "/usr/bin/rsync").map((call) => call.args.at(-1)),
      ["workspaces", "browser", "chat"].map((mod) => `${WINDOW_HOME}/base/mods/${mod}/`),
    );
  });

  it("opens the window without a mod that fails to copy, and names it with the reason", async () => {
    let probes = 0;
    const listed = ["workspaces", "broken", "slow", "chat"].map((mod) => `${APP_HOME}/mods/${mod}\n`).join("");
    const host = scriptedHost({
      exec: (call) => {
        if (isModListing(call)) return { code: 0, stdout: listed };
        if (call.args.at(-1)?.endsWith("/mods/broken/")) return { code: 23, stderr: "symlink has no referent" };
        if (call.args.at(-1)?.endsWith("/mods/slow/")) throw new Error("timed out");
        return { code: isSocketProbe(call) && ++probes === 1 ? 1 : 0 };
      },
    });
    await openWorkspaceWindow(open("base"), host.run);
    assert.deepEqual(host.notices, [
      { title: "The window opens without all of the mod broken", body: "symlink has no referent", level: "error" },
      { title: "The window opens without all of the mod slow", body: "timed out", level: "error" },
    ]);
    assert.ok(host.execs.some((call) => call.args.at(-1) === `${WINDOW_HOME}/base/mods/chat/`));
    assert.ok(host.execs.some((call) => call.command === "/usr/bin/open"));
  });

  it("does not open when the workspaces mod itself fails to copy", async () => {
    const host = scriptedHost({
      exec: (call) =>
        call.args.at(-1)?.endsWith("/mods/workspaces/")
          ? { code: 23, stderr: "Permission denied" }
          : { code: isSocketProbe(call) ? 1 : 0 },
    });
    await openWorkspaceWindow(open("base"), host.run);
    assert.deepEqual(host.notices, [
      {
        title: "Could not open the window",
        body: "Copying the mods and settings: Permission denied",
        level: "error",
      },
    ]);
    assert.ok(!host.execs.some((call) => call.command === "/usr/bin/open"));
  });

  it("opens nothing and gives the reason when the main home's mods cannot be listed", async () => {
    const host = scriptedHost({
      exec: (call) => (isModListing(call) ? { code: 1, stderr: "Permission denied" } : { code: 0 }),
    });
    await openWorkspaceWindow(open("base"), host.run);
    assert.deepEqual(host.notices, [
      {
        title: "Could not open the window",
        body: "Opening the window: Listing the installed mods: Permission denied",
        level: "error",
      },
    ]);
    assert.ok(!host.execs.some((call) => call.command === "/bin/mkdir" || call.command === "/usr/bin/open"));
  });

  it("opens Default's window with no workspace active", async () => {
    let probes = 0;
    const host = scriptedHost({
      exec: (call) => (isSocketProbe(call) ? { code: ++probes === 1 ? 1 : 0 } : { code: 0 }),
    });
    await openWorkspaceWindow(open(undefined), host.run);
    assert.deepEqual(JSON.parse(host.writes[0]?.text ?? "")["workspaces.active"], null);
    assert.equal(host.writes[0]?.path, `${WINDOW_HOME}/_default/shared.json`);
  });

  it("says the workspace is already open, and runs no step, when its window answers on its socket", async () => {
    const host = scriptedHost({ exec: () => ({ code: 0 }) });
    await openWorkspaceWindow(open("base"), host.run);
    assert.deepEqual(host.notices, [
      {
        title: "This workspace is already open",
        body: "Its window is running; switch to it from the Dock or Mission Control.",
        level: "info",
      },
    ]);
    assert.equal(
      host.execs.some((call) => call.command === "/bin/mkdir"),
      false,
    );
  });

  it("says so, and runs no step, when the window is this one or the id names no folder", async () => {
    const own = scriptedHost({});
    await openWorkspaceWindow(open("base", USER_HOME, `${WINDOW_HOME}/base`), own.run);
    assert.deepEqual(
      own.notices.map((notice) => (notice as { title: string }).title),
      ["This workspace is already open here"],
    );
    const invalid = scriptedHost({});
    await openWorkspaceWindow(open("Not A Slug"), invalid.run);
    assert.deepEqual(invalid.notices, [
      {
        title: "Could not open the window",
        body: "The workspace id cannot name a window folder.",
        level: "error",
      },
    ]);
    for (const host of [own, invalid])
      assert.ok(
        host.execs.every((call) => call.command === "/bin/test" || isModListing(call)),
        "only the look for the sources ran",
      );
  });

  it("names the step that failed with the reason it gave, and does not launch", async () => {
    const host = scriptedHost({
      exec: (call) =>
        call.command === "/bin/mkdir"
          ? { code: 1, stderr: "Permission denied" }
          : { code: isSocketProbe(call) ? 1 : 0 },
    });
    await openWorkspaceWindow(open("base"), host.run);
    assert.deepEqual(host.notices, [
      {
        title: "Could not open the window",
        body: "Making the window's folders: Permission denied",
        level: "error",
      },
    ]);
    assert.equal(
      host.execs.some((call) => call.command === "/usr/bin/open"),
      false,
    );
  });

  it("gives the exit code when a failed step said nothing, and the message when one throws", async () => {
    const silent = scriptedHost({
      exec: (call) => ({ code: call.command === "/bin/rm" ? 3 : isSocketProbe(call) ? 1 : 0 }),
    });
    await openWorkspaceWindow(open("base"), silent.run);
    assert.equal((silent.notices[0] as { body: string }).body, "Removing the earlier editor mod folders: exit code 3");
    const throwing = scriptedHost({
      exec: (call) => {
        if (call.command === "/usr/bin/rsync") throw new Error("rsync is gone");
        return { code: isSocketProbe(call) ? 1 : 0 };
      },
    });
    await openWorkspaceWindow(open("base"), throwing.run);
    assert.equal((throwing.notices[0] as { body: string }).body, "Copying the mods and settings: rsync is gone");
  });

  it("does nothing for a window whose open is still waiting for its socket", async () => {
    let release: () => void = () => {};
    let probes = 0;
    const first = scriptedHost({
      exec: (call) => {
        if (call.command === "/bin/sleep") return new Promise((resolve) => (release = () => resolve({ code: 0 })));
        return { code: isSocketProbe(call) ? (++probes <= 2 ? 1 : 0) : 0 };
      },
    });
    const opening = openWorkspaceWindow(open("base"), first.run);
    // Every answer of the scripted host is a promise, so one turn of the event loop lets the open reach its wait.
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(
      first.execs.some((call) => call.command === "/bin/sleep"),
      "the first open is waiting for the socket",
    );
    const second = scriptedHost({});
    await openWorkspaceWindow(open("base"), second.run);
    assert.deepEqual([second.execs.length, second.notices.length], [0, 0]);
    release();
    await opening;
  });
});
