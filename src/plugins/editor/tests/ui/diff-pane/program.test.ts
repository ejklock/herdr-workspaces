// Test design: the diff pane's program mounted on the loop's scripted host, with fakes for what Herdr holds, for git and for the
// folder watch, driven through the pane's index. The kit is the loop's stand-in, whose scroll handle records each scroll the pane asks of
// it through `view/handles.ts`.
//
// | Case              | Scenario                                                       | Asserts                                                              |
// | the list          | a file drawn with wrapping off, the wrap button, wrapping on   | the virtual list at 20 px, then the wrapped list                      |
// | the colours       | a text coloured once, the file read again; a text not seen     | the second read draws its colours at once and runs no pass; a new text runs one |
// | the cursor        | next change                                                   | the scroll handle is asked for the stop's row, centred                |
// | the watch         | a working-tree file, a commit, a file on a machine, a lost watch | the subscriptions wanted for each                                    |
// | the wake          | the folder watch wakes                                         | the file is read once more and watched again                          |
// | closing           | a view closed with a watch, a tick and a load running           | the watch is released, the tick stops, a late answer reaches nothing  |
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { forgetScrollHandles, mountOnScriptedHost, scrollHandles, type ScriptedHost } from "./loop.ts";
import hljs from "@highlightjs/cdn-assets/es/highlight.js";
import type { ViewTarget } from "#changes/rows.ts";
import { syntaxLines } from "#changes/syntax.ts";
import { answerGit, click, colourOf, diffTarget, diffText, fake, later, ok, rowList } from "./rig.ts";

import { init } from "#ui/diff-pane/model.ts";

/** What the pane is given, as far as these tests supply it. */
type World = {
  readTarget: () => ViewTarget | undefined;
  readWrap: () => boolean;
  readTheme: () => Record<string, string>;
  readFont: () => string;
  readShown: () => true;
  watchFolder: (root: string) => { wake: PromiseLike<unknown>; cancel: () => void };
  exec: (
    command: string,
    args?: string[],
    options?: object,
  ) => Promise<{ code: number; stdout: string; stderr: string }>;
  readTextFile: (path: string, options?: object) => Promise<string | null>;
  highlight: (text: string, path: string) => { text: string }[][];
  readPlacement: () => { panes: never[]; claims: Record<string, never>; focused: undefined };
  run: (name: string, args: Record<string, unknown>) => void;
  setShared: (key: string, value: unknown) => void;
  makeHandles: (cx: unknown) => unknown;
};

// The pane's view imports the kit, which the tests' typecheck has no types for, so the modules load by a specifier it does not follow.
const INDEX = "#ui/diff-pane/index.ts";
const HANDLES = "#ui/diff-pane/view/handles.ts";
const { diffPane, commandFailed } = (await import(INDEX)) as {
  diffPane: (world: World) => { program: any; adapters: any };
  commandFailed: any;
};
const { makeDiffHandles } = (await import(HANDLES)) as { makeDiffHandles: (cx: unknown) => unknown };

type Target = ViewTarget;

const TWO_CHANGES = diffText({ 5: "five", 25: "twenty five" });

/** What the pane's reads give, and what the host did, for one mounted pane. */
type Scene = { target: Target | undefined; wrap: boolean; shares: { key: string; value: unknown }[] };

/** The colour pass of a test that cares for no colour: each line is one plain span. */
const plainLines: World["highlight"] = (text) => text.split("\n").map((line) => [{ text: line }]);

function mount(scene: Scene, highlight: World["highlight"] = plainLines): ScriptedHost {
  const { program, adapters } = diffPane({
    readTarget: () => scene.target,
    readWrap: () => scene.wrap,
    readTheme: () => fake.world.theme,
    readFont: () => "JetBrains Mono",
    readShown: () => true,
    watchFolder: (root) => {
      const watch = fake.watchFolder(root);
      return { wake: watch, cancel: () => watch.cancel() };
    },
    exec: (command, args, options) => fake.exec(command, args, options),
    readTextFile: (path, options) => fake.readTextFile(path, options),
    highlight,
    readPlacement: () => ({ panes: [], claims: {}, focused: undefined }),
    run: () => {},
    setShared: (key, value) => {
      scene.shares.push({ key, value });
      scene.wrap = value === true;
    },
    makeHandles: (cx) => makeDiffHandles(cx),
  });
  return mountOnScriptedHost(program, { adapters, commandFailed });
}

const scene = (target?: Target, wrap = false): Scene => ({ target, wrap, shares: [] });
const diffCalls = () => fake.execCalls.filter((call) => call.args.includes("diff")).length;

async function started(host: ScriptedHost): Promise<ScriptedHost> {
  host.settle();
  await host.idle();
  return host;
}

beforeEach(() => {
  fake.resetWorld();
  forgetScrollHandles();
  answerGit({ "a.ts": ok(TWO_CHANGES) });
});

describe("the rows' list", () => {
  it("draws the rows through the virtual list at 20 pixels a row, and through the wrapped list once wrapping is on", async () => {
    const state = scene(diffTarget("a.ts"));
    const host = await started(mount(state));
    assert.equal(rowList(host)?.tag, "v_virtual_list");
    assert.equal(rowList(host)?.args?.[0], "diff-rows");
    assert.equal(rowList(host)?.args?.[1], 18);
    assert.equal(rowList(host)?.args?.[2], 20);

    await click(host, "diff-wrap");
    await host.idle();

    assert.equal(state.wrap, true);
    assert.equal(rowList(host)?.tag, "list");
    assert.equal(rowList(host)?.args?.[0], "diff-rows-wrap");
  });

  it("builds elements only for the range the virtual list asks for", async () => {
    const host = await started(mount(scene(diffTarget("a.ts"))));
    const build = rowList(host)?.args?.[4] as (range: { start: number; end: number }) => unknown[];
    assert.equal(build({ start: 2, end: 5 }).length, 3);
    assert.equal(build({ start: 17, end: 40 }).length, 1);
  });

  it("scrolls the list's handle to the row of the next change, centred", async () => {
    const host = await started(mount(scene(diffTarget("a.ts"))));
    await click(host, "diff-next");
    assert.deepEqual(
      scrollHandles().map((handle) => handle.scrolls),
      [[{ index: 4, align: "center" }]],
    );
    await click(host, "diff-next");
    assert.deepEqual(scrollHandles()[0]?.scrolls.at(-1), { index: 12, align: "center" });
  });

  it("draws the rows of a load only after the load answers, and the message before", async () => {
    const slow = later<ReturnType<typeof ok>>();
    answerGit({ "a.ts": slow.promise });
    const host = await started(mount(scene(diffTarget("a.ts"))));
    assert.equal(rowList(host), undefined);
    slow.resolve(ok(TWO_CHANGES));
    await host.idle();
    assert.ok(rowList(host));
  });
});

describe("what the pane keeps watching", () => {
  const keys = (target: Target | undefined, lost?: string) => {
    const { program } = diffPane({ ...stubWorld() });
    const [start] = init(undefined);
    const model = { ...start, ...(target === undefined ? {} : { target }), lostWatch: lost };
    return program.subscriptions(model).map((sub: { kind: string; key: string }) => `${sub.kind}:${sub.key}`);
  };

  it("watches the folder of a working-tree file and waits for nothing else", () => {
    assert.deepEqual(keys(diffTarget("a.ts")), [...readings(), "source:watch:/w"]);
  });

  it("watches no folder for a commit, and reads a file on a machine on a ten second tick instead", () => {
    assert.deepEqual(keys(diffTarget("a.ts", 1, { commit: "abc1234" })), readings());
    assert.deepEqual(keys(diffTarget("a.ts", 1, { on: "box" })), [...readings(), "tick:reload"]);
  });

  it("watches a file shown at a line, and watches nothing before a file is shown", () => {
    const at = {
      kind: "at",
      root: "/w",
      path: "a.ts",
      on: null,
      seq: 1,
      line: 1,
      column: 0,
      endLine: 1,
      endColumn: 1,
    } as const;
    assert.deepEqual(keys(at), [...readings(), "source:watch:/w"]);
    assert.deepEqual(keys(undefined), readings());
  });

  it("stops watching a folder whose watch failed, until another file is shown", () => {
    assert.deepEqual(keys(diffTarget("a.ts"), "/w"), readings());
    assert.deepEqual(keys(diffTarget("a.ts"), "/elsewhere"), [...readings(), "source:watch:/w"]);
  });
});

describe("the syntax colours", () => {
  it("draws the colours of a text coloured before with its rows, and runs no second colour pass for it", async () => {
    const theme = fake.world.theme;
    fake.world.theme = { ...theme, ansi5: "#aa44ff" };
    try {
      answerGit({ "a.ts": ok(diffText({ 3: "const cachedProbe = 2;" })) });
      const passes: string[] = [];
      const host = await started(
        mount(scene(diffTarget("a.ts")), (text, path) => {
          passes.push(path);
          return syntaxLines(hljs, text, path);
        }),
      );
      assert.equal(passes.length, 2, "the first load colours the old text and the new one");
      assert.equal(colourOf(host, "const"), "#aa44ff");

      fake.watches[0]?.wake(["/w/a.ts"]);
      await host.idle();

      assert.equal(diffCalls(), 2, "the file was read again");
      assert.equal(passes.length, 2, "its colours came from the cache");
      assert.equal(colourOf(host, "const"), "#aa44ff");
    } finally {
      fake.world.theme = theme;
    }
  });

  it("runs a colour pass for a text it has not coloured before", async () => {
    answerGit({ "a.ts": ok(diffText({ 3: "let freshProbe = 3;" })) });
    const passes: string[] = [];
    await started(
      mount(scene(diffTarget("a.ts")), (text, path) => {
        passes.push(text);
        return syntaxLines(hljs, text, path);
      }),
    );
    assert.equal(passes.length, 2);
    assert.ok(passes.some((text) => text.includes("freshProbe")));
  });
});

describe("keeping the diff current", () => {
  it("reads the file once more on a wake of the folder watch, and watches the folder again", async () => {
    const host = await started(mount(scene(diffTarget("a.ts"))));
    assert.deepEqual(
      fake.watches.map((watch) => watch.path),
      ["/w"],
    );
    assert.equal(diffCalls(), 1);

    fake.watches[0]?.wake(["/w/a.ts"]);
    await host.idle();

    assert.equal(diffCalls(), 2);
    assert.equal(fake.watches.length, 2);
  });

  it("stops watching after a watch fails and shows the file as it was", async () => {
    fake.world.failWatch = new Error("no such folder");
    const host = await started(mount(scene(diffTarget("a.ts"))));
    assert.equal(fake.watches.length, 0);
    assert.ok(rowList(host));
    host.advance(60_000);
    await host.idle();
    assert.equal(fake.watches.length, 0);
    assert.equal(diffCalls(), 1);
  });

  it("reads a file on a machine every ten seconds", async () => {
    const host = await started(mount(scene(diffTarget("a.ts", 1, { on: "box" }))));
    assert.equal(diffCalls(), 1);
    host.advance(10_000);
    await host.idle();
    assert.equal(diffCalls(), 2);
    host.advance(10_000);
    await host.idle();
    assert.equal(diffCalls(), 3);
  });
});

describe("closing the view", () => {
  it("releases the folder watch and ignores a wake after it", async () => {
    const host = await started(mount(scene(diffTarget("a.ts"))));
    host.close();
    assert.equal(fake.watches[0]?.cancelled, true);
    await host.idle();
    assert.equal(fake.watches.length, 1, "the watch is not started again");
    assert.equal(diffCalls(), 1);
  });

  it("stops the ten second tick", async () => {
    const host = await started(mount(scene(diffTarget("a.ts", 1, { on: "box" }))));
    host.close();
    host.advance(30_000);
    await host.idle();
    assert.equal(diffCalls(), 1);
  });

  it("lets a load that finishes after the close reach nothing", async () => {
    const slow = later<ReturnType<typeof ok>>();
    answerGit({ "a.ts": slow.promise });
    const host = await started(mount(scene(diffTarget("a.ts"))));
    const drawnBefore = host.renders;
    host.close();
    slow.resolve(ok(TWO_CHANGES));
    await host.idle();
    assert.equal(host.renders, drawnBefore);
    assert.equal(rowList(host), undefined);
  });
});

/** The reads and sources the pane always wants. */
function readings(): string[] {
  return ["reading:target", "reading:wrap", "reading:theme", "reading:font"];
}

/** A world for a test that only looks at what the program asks for. */
function stubWorld(): World {
  return {
    readTarget: () => undefined,
    readWrap: () => true,
    readTheme: () => ({}),
    readFont: () => "JetBrains Mono",
    readShown: () => true,
    watchFolder: () => ({ wake: new Promise(() => {}), cancel: () => {} }),
    exec: () => Promise.resolve(ok("")),
    readTextFile: () => Promise.resolve(null),
    highlight: () => [],
    readPlacement: () => ({ panes: [], claims: {}, focused: undefined }),
    run: () => {},
    setShared: () => {},
    makeHandles: (cx) => makeDiffHandles(cx),
  };
}
