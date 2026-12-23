// Test design: what the spaces list's adapters ask of Herdr and make of its answers, over the stand-in for Herdr.
//
// | Case                    | Scenario                                                   | Asserts                                              |
// | git look                | a place on this computer and one on a machine              | the exact git arguments, the folder and the machine  |
// | git look, refused       | status exits non-zero; a program that cannot start         | refused with stderr; unreachable                     |
// | machine list            | rows; a non-zero code; invalid JSON; no list; temporary    | the fields read; null when it cannot be read         |
// | group move              | a refused move; an unreadable file; a good move            | the toast titled and worded; no toast and a write    |
// | place a terminal        | hc exits 0; exits non-zero with and without stderr; throws | the space is selected; the toast says why            |
// | saved folds             | a list; text that is no JSON; a list with a non-text id    | the ids; none for the unreadable                     |
// | terminal facts          | a terminal with labels, a name, a cwd and a program        | the labels are kept                                  |
// | pane mod                | a pane with a mod, none, a null one and a non-text one     | the mod when text; no mod otherwise                  |
// | chat toggle's pairs     | nothing shared; a pair shared under the chat toggle's key  | undefined; the shared pairs                          |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { CHAT_PANES_SHARED } from "@herdr-ade/kernel";

register("../ui/switcher/herdr-state-hooks.mjs", import.meta.url);
const stub = await import("../ui/switcher/herdr-state-stub.ts");

const saved: Record<string, string> = {};
Object.assign(globalThis, {
  localStorage: {
    getItem: (key: string) => saved[key] ?? null,
    setItem: (key: string, value: string) => {
      saved[key] = value;
    },
  },
});

const { spacesAdapters, spacesReads, spacesCommandFailed } = await import("#adapters/spaces.ts");

const STORE_PATH = "/users/me/.config/herdr-app/workspaces/workspaces.json";

const called = (verb: string) => stub.calls.filter((call) => call.verb === verb).map((call) => call.args);

beforeEach(() => {
  stub.reset();
  for (const key of Object.keys(saved)) delete saved[key];
});

describe("a look at a place's git", () => {
  const ask = (cwd: string, on: string | null) =>
    spacesAdapters.checkGit({ type: "checkGit", key: `${on}:${cwd}`, cwd, on });

  it("asks for the status with its branch, then the toplevel and the common git folder, in the place's folder", async () => {
    stub.state.execAnswer = (_command, args) => ({
      code: 0,
      stdout: args.includes("--show-toplevel")
        ? "/work/repo\n"
        : args.includes("--git-common-dir")
          ? "/work/repo/.git\n"
          : "## main\n",
      stderr: "",
    });
    const answer = await ask("/work/repo", null);
    assert.deepEqual(called("exec"), [
      [
        "git",
        ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"],
        { cwd: "/work/repo", on: null },
      ],
      ["git", ["rev-parse", "--show-toplevel"], { cwd: "/work/repo", on: null }],
      ["git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: "/work/repo", on: null }],
    ]);
    assert.deepEqual(answer, {
      type: "gitChecked",
      key: "null:/work/repo",
      startedAt: (answer as { startedAt: number }).startedAt,
      answer: { kind: "read", status: "## main\n", top: "/work/repo\n", common: "/work/repo/.git\n" },
    });
  });

  it("asks on the machine the place is on", async () => {
    await ask("/srv/app", "abby");
    assert.deepEqual(
      called("exec").map((args) => (args[2] as { on: string | null }).on),
      ["abby", "abby", "abby"],
    );
  });

  it("gives what git said when the status is refused, and asks nothing more", async () => {
    stub.state.execAnswer = () => ({ code: 128, stdout: "", stderr: "fatal: not a git repository" });
    const answer = await ask("/tmp/none", null);
    assert.deepEqual((answer as { answer: unknown }).answer, {
      kind: "refused",
      stderr: "fatal: not a git repository",
    });
    assert.equal(called("exec").length, 1);
  });

  it("says the place is unreachable when the program cannot be run", async () => {
    stub.state.execAnswer = () => {
      throw new Error("no such machine");
    };
    const answer = await ask("/srv/app", "gone");
    assert.deepEqual((answer as { answer: unknown }).answer, { kind: "unreachable" });
  });
});

describe("the machines `hc machine ls --json` lists", () => {
  const listed = (reply: unknown) => {
    stub.state.hcAnswer = () => reply;
    return spacesAdapters.listMachines({ type: "listMachines" });
  };

  it("asks for the machine list as JSON", async () => {
    await listed({ code: 0, stdout: '{"machines":[]}', stderr: "" });
    assert.deepEqual(called("hc"), [[["machine", "ls", "--json"]]]);
  });

  it("reads the name, the target and the state of each machine, and whether it is temporary only when it is", async () => {
    const stdout = JSON.stringify({
      machines: [
        { name: "abby", target: "sh -c", state: "ready", temporary: true },
        { name: "bo", target: 5, state: null, temporary: false },
        { name: 7 },
        "not a machine",
      ],
    });
    assert.deepEqual(await listed({ code: 0, stdout, stderr: "" }), {
      type: "machinesListed",
      machines: [{ name: "abby", target: "sh -c", state: "ready", temporary: true }, { name: "bo" }, { name: null }],
    });
  });

  it("lists no machine when the reply holds an object with no list", async () => {
    assert.deepEqual(await listed({ code: 0, stdout: "{}", stderr: "" }), { type: "machinesListed", machines: [] });
  });

  it("cannot list them when hc exits with a non-zero code", async () => {
    assert.deepEqual(await listed({ code: 1, stdout: '{"machines":[]}', stderr: "boom" }), {
      type: "machinesListed",
      machines: null,
    });
  });

  it("cannot list them when the reply is no JSON, no object or has a list that is none", async () => {
    for (const stdout of ["not json", "42", '{"machines":"abby"}']) {
      assert.deepEqual(await listed({ code: 0, stdout, stderr: "" }), { type: "machinesListed", machines: null });
    }
  });

  it("cannot list them when hc cannot run", async () => {
    stub.state.hcAnswer = () => {
      throw new Error("no hc");
    };
    assert.deepEqual(await spacesAdapters.listMachines({ type: "listMachines" }), {
      type: "machinesListed",
      machines: null,
    });
  });
});

describe("putting a space in a group", () => {
  const store = {
    version: 1,
    workspaces: [{ id: "acme", name: "Acme", icon: "layers", color: "ansi6", machine: "acme-core" }],
    assign: {},
    groups: [{ id: "g1", name: "Frontend", workspace: "acme" }],
    grouped: {},
  };
  const move = (groupId: string | undefined) =>
    spacesAdapters.setGroup({
      type: "setGroup",
      path: STORE_PATH,
      active: "acme",
      spaces: [{ id: "s1", machine: "acme-core" }],
      spaceId: "s1",
      groupId,
    });

  it("writes the store with the space in the group, and shows nothing", async () => {
    stub.state.files[STORE_PATH] = JSON.stringify(store);
    await move("g1");
    assert.deepEqual(called("notify"), []);
    assert.deepEqual(JSON.parse(stub.state.files[STORE_PATH] ?? "{}").grouped, { s1: "g1" });
  });

  it("shows the reason as a toast when the group is gone", async () => {
    stub.state.files[STORE_PATH] = JSON.stringify(store);
    await move("gone");
    assert.deepEqual(called("notify"), [
      [{ title: "Could not move the space", body: "This group no longer exists.", level: "error" }],
    ]);
    assert.deepEqual(called("writeTextFile"), []);
  });

  it("shows the reason as a toast when the file cannot be read", async () => {
    stub.state.readFails = true;
    await move("g1");
    assert.deepEqual(called("notify"), [
      [
        {
          title: "Could not move the space",
          body: "The workspaces file could not be read: cannot read",
          level: "error",
        },
      ],
    ]);
  });
});

describe("placing a terminal in a space", () => {
  const place = () =>
    spacesAdapters.placeTerminal({ type: "placeTerminal", args: ["label", "t1", "herdr.space=s1"], spaceId: "s1" });
  const TITLE = "Could not place the terminal";

  it("runs hc with the arguments and shows the space when hc succeeds", async () => {
    stub.state.hcAnswer = () => ({ code: 0, stdout: "", stderr: "" });
    await place();
    assert.deepEqual(called("hc"), [[["label", "t1", "herdr.space=s1"]]]);
    assert.deepEqual(called("run"), [["space.select", { id: "s1" }]]);
    assert.deepEqual(called("notify"), []);
  });

  it("shows what hc said as a toast, and selects nothing, when hc fails", async () => {
    stub.state.hcAnswer = () => ({ code: 2, stdout: "", stderr: "  no such terminal \n" });
    await place();
    assert.deepEqual(called("notify"), [[{ title: TITLE, body: "no such terminal", level: "error" }]]);
    assert.deepEqual(called("run"), []);
  });

  it("names the exit code when hc failed with nothing to say", async () => {
    stub.state.hcAnswer = () => ({ code: 3, stdout: "", stderr: "" });
    await place();
    assert.deepEqual(called("notify"), [[{ title: TITLE, body: "hc exited 3", level: "error" }]]);
  });

  it("shows the error as a toast when hc cannot run, and selects nothing", async () => {
    stub.state.hcAnswer = () => {
      throw new Error("no hc");
    };
    await place();
    assert.deepEqual(called("notify"), [[{ title: TITLE, body: "no hc", level: "error" }]]);
    assert.deepEqual(called("run"), []);
  });
});

describe("what the list reads from the copy's storage and from Herdr", () => {
  it("reads the ids a fold list kept, and none for a list that is unreadable or no list", () => {
    saved["groups.folded"] = JSON.stringify(["g1", 7, "g2"]);
    assert.deepEqual(spacesReads.folds("groups.folded"), ["g1", "g2"]);
    saved["groups.folded"] = "{not json";
    assert.deepEqual(spacesReads.folds("groups.folded"), []);
    saved["groups.folded"] = JSON.stringify({ g1: true });
    assert.deepEqual(spacesReads.folds("groups.folded"), []);
    delete saved["groups.folded"];
    assert.deepEqual(spacesReads.folds("groups.folded"), []);
  });

  it("keeps the labels of a terminal, with the fields the Unplaced rows draw", () => {
    stub.state.terminals = [
      {
        address: "abby/t1",
        state: "live",
        labels: { "herdr.space": "s9" },
        name: "shell",
        cwd: "/work",
        program: { name: "zsh", pid: 4 },
        title: "left out",
      },
      { address: "t2", state: "gone", name: 5, program: "zsh" },
    ];
    assert.deepEqual(spacesReads.terminals(), [
      {
        address: "abby/t1",
        state: "live",
        labels: { "herdr.space": "s9" },
        name: "shell",
        cwd: "/work",
        program: { name: "zsh" },
      },
      { address: "t2", state: "gone", labels: undefined },
    ]);
  });

  it("carries the mod of a pane that has one, and none for a pane with no mod, a null one or one that is no text", () => {
    stub.state.panes = [
      { pane: "p1", terminal: null, tab: "tab1", cwd: null, status: null, mod: "chat-view" },
      { pane: "p2", terminal: "t2", tab: "tab1", cwd: null, status: null },
      { pane: "p3", terminal: "t3", tab: "tab1", cwd: null, status: null, mod: null },
      { pane: "p4", terminal: "t4", tab: "tab1", cwd: null, status: null, mod: 7 },
    ];
    const mods = spacesReads.panes().map((p) => [p.pane, p.mod]);
    assert.deepEqual(mods, [
      ["p1", "chat-view"],
      ["p2", undefined],
      ["p3", undefined],
      ["p4", undefined],
    ]);
    assert.equal("mod" in (spacesReads.panes()[1] ?? {}), false);
  });

  it("reads the pairs the chat toggle shares, and nothing when nothing is shared", () => {
    assert.equal(spacesReads.chatPanes(), undefined);
    stub.state.shared[CHAT_PANES_SHARED] = [["p9", "t1"]];
    assert.deepEqual(spacesReads.chatPanes(), [["p9", "t1"]]);
  });
});

describe("the message of a command that failed", () => {
  it("names the command and carries no reason", () => {
    assert.deepEqual(spacesCommandFailed({ type: "listMachines" }), { type: "commandFailed", command: "listMachines" });
  });

  it("names the shared key as well when the command that failed wrote one", () => {
    assert.deepEqual(spacesCommandFailed({ type: "setShared", key: "space.colors", value: {} }), {
      type: "commandFailed",
      command: "setShared",
      key: "space.colors",
    });
  });
});

describe("the commands that reach Herdr and the person's storage", () => {
  it("runs a named action, shares a value and opens an overlay through Herdr", () => {
    spacesAdapters.run({ type: "run", name: "space.select", args: { id: "s1" } });
    spacesAdapters.setShared({ type: "setShared", key: "space.colors", value: { s1: "ansi1" } });
    const spec = { mod: "workspaces", kind: "popup", width: 10, height: 20, props: {} } as const;
    spacesAdapters.openOverlay({ type: "openOverlay", spec });
    assert.deepEqual(stub.calls, [
      { verb: "run", args: ["space.select", { id: "s1" }] },
      { verb: "setShared", args: ["space.colors", { s1: "ansi1" }] },
      { verb: "openOverlay", args: [spec] },
    ]);
  });

  it("opens the dialog that edits a workspace as an overlay that carries the workspace in its props", () => {
    const workspace = { id: "w1", name: "Planet Argon", icon: "server", color: "ansi3", machine: "planet-argon" };
    spacesAdapters.openWorkspaceDialog({ type: "openWorkspaceDialog", workspace });
    assert.deepEqual(stub.calls, [
      {
        verb: "openOverlay",
        args: [{ mod: "workspaces", kind: "dialog", width: 420, height: 500, props: { role: "dialog", ...workspace } }],
      },
    ]);
  });

  it("keeps the folds in the copy's storage as text a restart reads back", () => {
    spacesAdapters.saveFolds({ type: "saveFolds", key: "groups.folded", ids: ["g1", "g2"] });
    assert.deepEqual(JSON.parse(saved["groups.folded"] ?? ""), ["g1", "g2"]);
  });

  it("waits for the next key command and gives its name", async () => {
    stub.state.keyCommands = ["new-space"];
    assert.deepEqual(await spacesAdapters.awaitKeyCommand({ type: "awaitKeyCommand" }), {
      type: "keyCommand",
      name: "new-space",
    });
  });
});
