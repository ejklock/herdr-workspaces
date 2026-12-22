// The pictures' source and commands over a computer that is all fakes: the store living as long as its source, a fetch and
// a retry ending in a message however the helper answers, a command for a source that is not the live one saying nothing,
// the fade's wait and the cleaning of the cache.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { HelperRun, ImageReference } from "@herdr-ade/agent-port";
import { ENTER_DELAY_MS } from "@herdr-ade/look";
import type { SourceHost } from "@herdr-ade/view-program";
import { linkImages, type ImageDeps, type ImagesLink } from "#adapters/images.ts";
import type { ImageSource } from "#chat-view/images.ts";

const sourceOf = (terminal = "t1"): ImageSource => ({
  target: { terminal, machine: null, local: true },
  transcript: "/home/me/.claude/projects/-work/bench.jsonl",
});

const pictureAt = (start: number): ImageReference => ({
  kind: "image",
  line: start,
  start,
  end: start + 4,
  mediaType: "image/png",
  bytes: 3,
});

const PICTURE = pictureAt(100);
const KEY = "100:100:104";
const READ: HelperRun = { kind: "ran", code: 0, stdout: "QUJD", stderr: "" };

/** One turn of the loop, which runs every continuation that is ready. */
const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** A link over fakes: what the helper was asked, what ran on this computer, the answers held and the waits asked for. */
function rig() {
  const asked: number[] = [];
  const ran: string[][] = [];
  const held: (() => void)[] = [];
  const waits: { ms: number; end: () => void; fail: () => void }[] = [];
  const helper = { answer: async (): Promise<HelperRun> => READ, holds: false };
  const computer = { broken: false };
  const clock = { broken: false };
  const deps: ImageDeps = {
    runners: {
      runnerFor: () => ({
        run: async (args) => {
          asked.push(Number(args[3]));
          if (helper.holds) await new Promise<void>((release) => held.push(release));
          return helper.answer();
        },
        system: async () => "unix",
      }),
    },
    exec: async (program, args = []) => {
      ran.push([program, ...args]);
      if (computer.broken) throw new Error("no such program");
      return { code: 0, stdout: "", stderr: "" };
    },
    writeTextFile: async () => null,
    appHome: () => "/home/app",
    token: () => "token",
    sleep: (ms) => {
      if (clock.broken) throw new Error("the view closed");
      return new Promise<void>(
        (end, fail) => void waits.push({ ms, end, fail: () => fail(new Error("the view closed")) }),
      );
    },
  };
  return { link: linkImages(deps), asked, ran, held, waits, helper, computer, clock };
}

const NO_TASKS: SourceHost = { spawn: () => ({ cancel: () => undefined, is_done: () => true }) as never };

/** Starts the source of the generation, as the loop does when its key appears, and answers its stop. */
const started = (link: ImagesLink, generation: number, shown = sourceOf()): (() => void) =>
  link.source(shown, generation).start(() => assert.fail("the source sent a message of its own"), NO_TASKS);

const fetch = (link: ImagesLink, generation: number, reference = PICTURE) =>
  link.adapters["images.fetch"]({ type: "images.fetch", generation, reference });

const retry = (link: ImagesLink, generation: number, reference = PICTURE) =>
  link.adapters["images.retry"]({ type: "images.retry", generation, reference });

/** The message a fetch or a retry ends in, with what it says of the picture left to the caller. */
async function settledAs(answer: unknown): Promise<{ generation: number; key: string; kind: string; reason?: string }> {
  const msg = (await answer) as {
    type: string;
    msg: { type: string; generation: number; key: string; state: { kind: string; reason?: string } };
  };
  assert.deepEqual([msg?.type, msg?.msg.type], ["images", "settled"]);
  const { generation, key, state } = msg.msg;
  return { generation, key, kind: state.kind, ...(state.reason === undefined ? {} : { reason: state.reason }) };
}

describe("the source that holds the pictures' store", () => {
  it("is named by the terminal and the generation, so another generation is another source", () => {
    const { link } = rig();
    assert.equal(link.source(sourceOf("t1"), 1).key, "images:t1:1");
    assert.equal(link.source(sourceOf("t1"), 2).key, "images:t1:2");
    assert.equal(link.source(sourceOf("box/t3"), 2).key, "images:box/t3:2");
  });

  it("closes its store when stopped, which is over once the fetch that was running has ended", async () => {
    const { link, helper, held, ran } = rig();
    helper.holds = true;
    const stop = started(link, 1);
    const fetched = fetch(link, 1);
    await turn();
    assert.equal(held.length, 1);

    stop();
    let over = false;
    const closed = link.closed().then(() => (over = true));
    await turn();
    assert.equal(over, false);

    held[0]?.();
    await closed;
    assert.equal(await fetched, undefined);
    assert.deepEqual(ran, []);
  });
});

describe("a fetch", () => {
  const answers: [string, () => Promise<HelperRun>, { kind: string; reason?: string }][] = [
    ["is ready", async () => READ, { kind: "ready" }],
    [
      "failed",
      async () => ({ kind: "failed", message: "the machine is not reachable" }),
      { kind: "failed", reason: "the machine is not reachable" },
    ],
    [
      "was lost, the helper rejecting",
      () => Promise.reject(new Error("the connection was lost")),
      { kind: "failed", reason: "the connection was lost" },
    ],
  ];
  for (const [name, answer, state] of answers) {
    it(`ends in a message with its generation when the picture ${name}`, async () => {
      const { link, helper } = rig();
      helper.answer = answer;
      started(link, 3);
      assert.deepEqual(await settledAs(fetch(link, 3)), { generation: 3, key: KEY, ...state });
    });
  }

  it("answers for each of two pictures asked for at once", async () => {
    const { link } = rig();
    started(link, 1);
    const both = [fetch(link, 1, pictureAt(100)), fetch(link, 1, pictureAt(200))].map(settledAs);
    assert.deepEqual(
      (await Promise.all(both)).map(({ key }) => key),
      [KEY, "200:200:204"],
    );
  });

  it("of a picture already brought answers with where it is, asking the helper nothing more", async () => {
    const { link, asked } = rig();
    started(link, 1);
    await fetch(link, 1);
    assert.equal((await settledAs(fetch(link, 1))).kind, "ready");
    assert.deepEqual(asked, [100]);
  });
});

describe("a retry", () => {
  it("brings the failed picture again and ends in a message with its generation", async () => {
    const { link, helper, asked } = rig();
    helper.answer = async () => ({ kind: "failed", message: "no" });
    started(link, 2);
    assert.equal((await settledAs(fetch(link, 2))).kind, "failed");

    helper.answer = async () => READ;
    assert.deepEqual(await settledAs(retry(link, 2)), { generation: 2, key: KEY, kind: "ready" });
    assert.deepEqual(asked, [100, 100]);
  });

  it("that fails again says why", async () => {
    const { link, helper } = rig();
    helper.answer = async () => ({ kind: "failed", message: "no" });
    started(link, 1);
    await fetch(link, 1);
    helper.answer = async () => ({ kind: "failed", message: "still no" });
    assert.deepEqual(await settledAs(retry(link, 1)), {
      generation: 1,
      key: KEY,
      kind: "failed",
      reason: "still no",
    });
  });
});

describe("a command of a source that is not the live one", () => {
  it("says nothing before the source starts, for another generation and after the stop", async () => {
    const { link, asked } = rig();
    assert.equal(await fetch(link, 1), undefined);
    const stop = started(link, 2);
    assert.equal(await fetch(link, 1), undefined);
    assert.equal(await retry(link, 3), undefined);
    stop();
    assert.equal(await fetch(link, 2), undefined);
    assert.equal(await retry(link, 2), undefined);
    assert.deepEqual(asked, []);
  });

  it("leaves the next source free to bring its own while the one left is still closing", async () => {
    const { link, helper, held } = rig();
    helper.holds = true;
    const stopFirst = started(link, 1);
    const late = fetch(link, 1);
    await turn();
    stopFirst();
    started(link, 2, sourceOf("t2"));

    helper.holds = false;
    assert.equal((await settledAs(fetch(link, 2))).generation, 2);
    held[0]?.();
    assert.equal(await late, undefined);
  });

  it("is what the stop of an older source leaves alone", async () => {
    const { link } = rig();
    const stopFirst = started(link, 1);
    started(link, 2, sourceOf("t2"));
    stopFirst();
    assert.equal((await settledAs(fetch(link, 2))).generation, 2);
  });
});

describe("the fade's wait", () => {
  const fade = (link: ImagesLink) => link.adapters["images.fade"]({ type: "images.fade", generation: 4 });
  const faded = { type: "images", msg: { type: "faded", generation: 4 } };

  it("lasts as long as an entrance takes and then says the fade is due", async () => {
    const { link, waits } = rig();
    let answer: unknown;
    const waited = Promise.resolve(fade(link)).then((msg) => (answer = msg));
    await turn();
    assert.deepEqual(
      waits.map(({ ms }) => ms),
      [ENTER_DELAY_MS],
    );
    assert.equal(answer, undefined);
    waits[0]?.end();
    await waited;
    assert.deepEqual(answer, faded);
  });

  it("that fails still says the fade is due, so no picture stays unfaded", async () => {
    const { link, waits } = rig();
    const answer = fade(link);
    await turn();
    waits[0]?.fail();
    assert.deepEqual(await answer, faded);
  });

  it("that cannot be asked for still says the fade is due", async () => {
    const { link, clock } = rig();
    clock.broken = true;
    const answer = await Promise.resolve(fade(link)).catch((error: unknown) => error);
    assert.deepEqual(answer, faded);
  });
});

describe("the cleaning of the cache", () => {
  const clean = (link: ImagesLink) => link.adapters["images.cleanCache"]({ type: "images.cleanCache" });
  const cleanings = (ran: string[][]): number => ran.filter((run) => run.join(" ").includes("-mmin +10080")).length;
  const sweeps = (ran: string[][]): number => ran.filter((run) => run.includes("paste-*.png")).length;

  it("removes the old pictures and sweeps the pasted ones once, and says nothing", async () => {
    const { link, ran } = rig();
    assert.equal(await clean(link), undefined);
    assert.deepEqual([cleanings(ran), sweeps(ran)], [1, 1]);
  });

  it("fails on a computer that runs neither without throwing", async () => {
    const { link, computer } = rig();
    computer.broken = true;
    assert.equal(await clean(link), undefined);
  });
});
