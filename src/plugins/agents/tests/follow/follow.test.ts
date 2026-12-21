import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { projectsRootOf } from "@herdr-ade/agent-port/transcript-path.ts";
import { createTranscriptFollower, type FollowerOptions } from "../../src/follow/follow.ts";
import type { HelperRun, HelperRunners, HelperTarget } from "../../src/helper/runner.ts";

const ROOT = "/home/u/.claude/projects";
const TRANSCRIPT = `${ROOT}/-work/0aaaaaaa-0000-4000-8000-000000000001.jsonl`;
const TARGET: HelperTarget = { terminal: "box/t3", machine: "box", local: false };

type Call = { target: HelperTarget; args: string[]; timeout: number };
type Reply = HelperRun | ((call: Call) => Promise<HelperRun>);

const IDENTITY = "801:1a2b3c";
const OTHER_IDENTITY = "801:9f9f9f";

const ran = (stdout: string, code = 0, stderr = ""): HelperRun => ({ kind: "ran", code, stdout, stderr });
const lineRecord = (start: number, end: number, text: string): string => `L\t0\t${start}\t${end}\t${text}\n`;
const continuation = (
  next: number,
  size: number,
  more: boolean,
  first: number | undefined,
  identity = IDENTITY,
): string => `F\t0\t${next}\t${size}\t${more ? 1 : 0}\t${first ?? ""}\t${identity}\n`;
const answerOf = (
  lines: [number, number, string][],
  next: number,
  size: number,
  more = false,
  first: number | undefined = lines[0]?.[0],
  identity = IDENTITY,
) =>
  ran(
    lines.map(([start, end, text]) => lineRecord(start, end, text)).join("") +
      continuation(next, size, more, first, identity),
  );
const seen = ([start, end, text]: [number, number, string]) => ({ start, end, text });

type Harness = ReturnType<typeof harness>;

/** A follower over a runner that answers the given replies in order and records every exec and every pause. */
function harness(replies: Reply[], options: FollowerOptions = {}, transcript = TRANSCRIPT) {
  const events: string[] = [];
  const calls: Call[] = [];
  const sleeps: number[] = [];
  let time = 1_000;
  const runners: HelperRunners = {
    runnerFor: (target) => ({
      run: async (args, runOptions) => {
        const call = { target, args, timeout: runOptions.timeout };
        calls.push(call);
        events.push("exec");
        const reply = replies.shift();
        if (reply === undefined) throw new Error(`no reply left for: ${args.join(" ")}`);
        return typeof reply === "function" ? reply(call) : reply;
      },
    }),
  };
  const clock = {
    now: () => time,
    sleep: async (milliseconds: number) => {
      sleeps.push(milliseconds);
      events.push(`sleep ${milliseconds}`);
      time += milliseconds;
    },
  };
  const follower = createTranscriptFollower(runners, TARGET, transcript, {
    window: 100,
    earlierWindow: 40,
    budget: 1000,
    minimumWaitMs: 100,
    backoffMs: 200,
    maximumBackoffMs: 500,
    clock,
    ...options,
  });
  return { follower, calls, events, sleeps, passTime: (milliseconds: number) => void (time += milliseconds) };
}

/** A reply that waits until `release` is called. */
function gated(run: HelperRun): { reply: Reply; release: () => void } {
  let release: () => void = () => {};
  const open = new Promise<void>((resolve) => (release = resolve));
  return { reply: async () => (await open, run), release };
}

/** The offset a call reads from, or its window, without the identity of the file the offset came from. */
const whereOf = (call: Call | undefined): string | undefined => call?.args[5]?.split("@")[0];

/** Every call's arguments, with the identity left out of the `WHERE` (the tests of the identity read `calls` whole). */
const argsOf = (harnessed: Harness) =>
  harnessed.calls.map((call) => call.args.map((arg, position) => (position === 5 ? (arg.split("@")[0] ?? arg) : arg)));

/** Lets pending promises run until `condition` holds. */
async function until(condition: () => boolean): Promise<void> {
  for (let turn = 0; turn < 1000 && !condition(); turn += 1) await new Promise<void>((done) => setImmediate(done));
  assert.ok(condition(), "the condition never held");
}

/**
 * A fake of the helper's windows over a file of the given whole lines: a `tail:W` or `before:E:W` answer holds the
 * lines that start inside the window and end at or before its end, with where the first of them starts.
 */
function helperOver(lines: [number, number][], size: number): Reply {
  return async (call) => {
    const where = call.args[5] ?? "";
    if (/^[0-9]+(@.*)?$/.test(where)) return ran("");
    const [kind, endText, widthText] = where.split(":");
    const end = kind === "before" ? Math.min(Number(endText), size) : size;
    const width = Number(kind === "before" ? widthText : endText);
    const start = Math.max(0, end - width);
    const inside = lines.filter(([from, to]) => from >= start && to <= end);
    const text = inside.map(([from, to]) => lineRecord(from, to, `line-at-${from}`)).join("");
    return ran(text + continuation(inside.at(-1)?.[1] ?? start, size, false, inside[0]?.[0]));
  };
}
const manyOf = (reply: Reply, count = 30): Reply[] => Array.from({ length: count }, () => reply);

describe("opening a transcript", () => {
  it("runs one exec with the transcript as a tail of the window and answers its whole lines", async () => {
    const h = harness([
      answerOf(
        [
          [0, 10, '{"a":1}'],
          [10, 25, '{"b":2}'],
        ],
        25,
        25,
        false,
        0,
      ),
    ]);
    assert.deepEqual(await h.follower.open(), {
      kind: "lines",
      lines: [seen([0, 10, '{"a":1}']), seen([10, 25, '{"b":2}'])],
    });
    assert.deepEqual(argsOf(h), [["follow", ROOT, "0", "1000", TRANSCRIPT, "tail:100"]]);
    assert.deepEqual(
      h.calls.map((call) => call.target),
      [TARGET],
    );
  });

  it("sends the transcript, the root and every number as separate arguments, whatever the path holds", async () => {
    const odd = "/home/u/my dir; $(touch x) `id`/.claude/projects/-work dir/0aaaaaaa-0000-4000-8000-000000000001.jsonl";
    const h = harness([answerOf([], 0, 0)], {}, odd);
    await h.follower.open();
    assert.deepEqual(argsOf(h), [
      ["follow", "/home/u/my dir; $(touch x) `id`/.claude/projects", "0", "1000", odd, "tail:100"],
    ]);
  });

  it("looks further back, doubling the window, until a line starts in it", async () => {
    const h = harness([answerOf([], 0, 500), answerOf([], 0, 500), answerOf([[340, 400, "x"]], 500, 500, false, 340)]);
    assert.deepEqual(await h.follower.open(), { kind: "lines", lines: [seen([340, 400, "x"])] });
    assert.deepEqual(
      argsOf(h).map((args) => args[5]),
      ["tail:100", "tail:200", "tail:400"],
    );
  });

  it("answers a last line three times the window, with the offset at the end of the file", async () => {
    const lines: [number, number][] = [
      [0, 400],
      [400, 700],
      [700, 1000],
    ];
    const h = harness(manyOf(helperOver(lines, 1000)));
    assert.deepEqual(await h.follower.open(), { kind: "lines", lines: [seen([700, 1000, "line-at-700"])] });
    assert.deepEqual(
      argsOf(h).map((args) => args[5]),
      ["tail:100", "tail:200", "tail:400"],
    );
    await h.follower.next();
    assert.equal(whereOf(h.calls.at(-1)), "1000");
  });

  it("widens no further than the file's size, and answers every line of a file that is one huge line", async () => {
    const h = harness(manyOf(helperOver([[0, 350]], 350)));
    assert.deepEqual(await h.follower.open(), { kind: "lines", lines: [seen([0, 350, "line-at-0"])] });
    assert.deepEqual(
      argsOf(h).map((args) => args[5]),
      ["tail:100", "tail:200", "tail:350"],
    );
  });

  it("takes a file with no whole line yet, smaller than the window, as having no lines to show", async () => {
    const h = harness([answerOf([], 0, 30), answerOf([[0, 30, "x"]], 30, 30, false, 0)]);
    assert.deepEqual(await h.follower.open(), { kind: "lines", lines: [] });
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([0, 30, "x"])], reset: false });
    assert.deepEqual(
      argsOf(h).map((args) => args[5]),
      ["tail:100", "0"],
    );
  });

  it("reads on at once, from where the budget stopped it, until the file's end", async () => {
    const h = harness([
      answerOf([[0, 60, "a"]], 60, 200, true, 0),
      answerOf([[60, 130, "b"]], 130, 200, true, 60),
      answerOf([[130, 200, "c"]], 200, 200, false, 130),
    ]);
    assert.deepEqual(await h.follower.open(), {
      kind: "lines",
      lines: [seen([0, 60, "a"]), seen([60, 130, "b"]), seen([130, 200, "c"])],
    });
    assert.deepEqual(
      argsOf(h).map((args) => args.slice(2).join(" ")),
      [`0 1000 ${TRANSCRIPT} tail:100`, `0 1000 ${TRANSCRIPT} 60`, `0 1000 ${TRANSCRIPT} 130`],
    );
  });
});

describe("following new lines", () => {
  const opened = () => answerOf([[0, 100, "first"]], 100, 100, false, 0);

  it("waits 15 seconds for growth from the offset it stopped at, with an exec timeout above that, and answers only new lines", async () => {
    const h = harness([
      opened(),
      answerOf([[100, 130, "second"]], 130, 130, false, 100),
      answerOf([[130, 150, "third"]], 150, 150, false, 130),
    ]);
    await h.follower.open();
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([100, 130, "second"])], reset: false });
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([130, 150, "third"])], reset: false });
    assert.deepEqual(argsOf(h).slice(1), [
      ["follow", ROOT, "15", "1000", TRANSCRIPT, "100"],
      ["follow", ROOT, "15", "1000", TRANSCRIPT, "130"],
    ]);
    assert.ok((h.calls[1]?.timeout ?? 0) > 15_000, `timeout ${h.calls[1]?.timeout} is not above 15 s`);
  });

  it("waits for the seconds it was given", async () => {
    const h = harness([opened(), ran("")], { waitSeconds: 3 });
    await h.follower.open();
    await h.follower.next();
    assert.equal(h.calls[1]?.args[2], "3");
    assert.ok((h.calls[1]?.timeout ?? 0) > 3_000);
  });

  it("follows at once from where a budget stop ended, without waiting, and answers all the lines together", async () => {
    const h = harness([
      opened(),
      answerOf([[100, 160, "b"]], 160, 400, true, 100),
      answerOf([[160, 220, "c"]], 220, 400, true, 160),
      answerOf([[220, 400, "d"]], 400, 400, false, 220),
    ]);
    await h.follower.open();
    assert.deepEqual(await h.follower.next(), {
      kind: "lines",
      lines: [seen([100, 160, "b"]), seen([160, 220, "c"]), seen([220, 400, "d"])],
      reset: false,
    });
    assert.deepEqual(
      argsOf(h)
        .slice(1)
        .map((args) => [args[2], args[5]]),
      [
        ["15", "100"],
        ["0", "160"],
        ["0", "220"],
      ],
    );
  });

  it("answers idle when the wait ends with nothing new, never faster than the minimum wait", async () => {
    const h = harness([opened(), ran("")]);
    await h.follower.open();
    assert.deepEqual(await h.follower.next(), { kind: "idle" });
    assert.deepEqual(h.sleeps, [100]);
  });

  it("answers idle with no extra pause after a wait that took its time", async () => {
    const h = harness([opened(), async () => (h.passTime(15_000), ran(""))]);
    await h.follower.open();
    assert.deepEqual(await h.follower.next(), { kind: "idle" });
    assert.deepEqual(h.sleeps, []);
  });

  it("keeps waiting, from the new offset, when the new bytes held only lines the helper dropped", async () => {
    const h = harness([
      opened(),
      answerOf([], 130, 130, false, 100),
      answerOf([[130, 160, "real"]], 160, 160, false, 130),
    ]);
    await h.follower.open();
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([130, 160, "real"])], reset: false });
    assert.deepEqual(
      argsOf(h)
        .slice(1)
        .map((args) => args[5]),
      ["100", "130"],
    );
  });

  it("answers failed, not a loop, when the helper answers with no progress and no line", async () => {
    const h = harness([opened(), answerOf([], 100, 100, false, 100)]);
    await h.follower.open();
    assert.deepEqual(await h.follower.next(), {
      kind: "failed",
      message: "the helper's answer moved nowhere: it asked from 100 and was told 100",
    });
    assert.equal(h.calls.length, 2);
  });

  it("shares one exec between next calls made while it waits", async () => {
    const gate = gated(answerOf([[100, 130, "second"]], 130, 130, false, 100));
    const h = harness([opened(), gate.reply]);
    await h.follower.open();
    const first = h.follower.next();
    const second = h.follower.next();
    gate.release();
    const expected = { kind: "lines", lines: [seen([100, 130, "second"])], reset: false };
    assert.deepEqual([await first, await second], [expected, expected]);
    assert.equal(h.calls.length, 2);
  });

  it("reads the latest window, as a reset, when called before the transcript is open, then follows on from it", async () => {
    const h = harness([answerOf([[0, 40, "a"]], 40, 40, false, 0), answerOf([[40, 60, "b"]], 60, 60, false, 40)]);
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([0, 40, "a"])], reset: true });
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([40, 60, "b"])], reset: false });
    assert.deepEqual(
      argsOf(h).map((args) => [args[2], args[5]]),
      [
        ["0", "tail:100"],
        ["15", "40"],
      ],
    );
  });

  it("drops the answer of a wait that a new open overtook, and goes on from the new open's offset", async () => {
    const gate = gated(answerOf([[100, 130, "stale"]], 130, 130, false, 100));
    const h = harness([
      opened(),
      gate.reply,
      answerOf([[0, 300, "fresh"]], 300, 300, false, 0),
      answerOf([[300, 320, "next"]], 320, 320, false, 300),
    ]);
    await h.follower.open();
    const waiting = h.follower.next();
    const reopened = await h.follower.open();
    gate.release();
    assert.deepEqual(await waiting, { kind: "idle" });
    assert.deepEqual(reopened, { kind: "lines", lines: [seen([0, 300, "fresh"])] });
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([300, 320, "next"])], reset: false });
    assert.equal(whereOf(h.calls[3]), "300");
  });
});

describe("a file that shrinks or is replaced", () => {
  const opened = () => answerOf([[0, 100, "first"]], 100, 100, false, 0);

  it("passes the identity of the file it read back with each offset, and none with a window", async () => {
    const h = harness([
      opened(),
      answerOf([[100, 160, "b"]], 160, 400, true, 100),
      answerOf([[160, 400, "c"]], 400, 400, false, 160),
      answerOf([[400, 420, "d"]], 420, 420, false, 400),
    ]);
    await h.follower.open();
    await h.follower.next();
    await h.follower.next();
    assert.deepEqual(
      h.calls.map((call) => call.args[5]),
      ["tail:100", `100@${IDENTITY}`, `160@${IDENTITY}`, `400@${IDENTITY}`],
    );
  });

  it("resets and reads the tail when the file at the path is another one, then follows with the new file's identity", async () => {
    const h = harness([
      opened(),
      ran("S\t0\t60\n"),
      answerOf(
        [
          [0, 30, "new"],
          [30, 60, "newer"],
        ],
        60,
        60,
        false,
        0,
        OTHER_IDENTITY,
      ),
      answerOf([[60, 80, "more"]], 80, 80, false, 60, OTHER_IDENTITY),
    ]);
    await h.follower.open();
    assert.deepEqual(await h.follower.next(), {
      kind: "lines",
      lines: [seen([0, 30, "new"]), seen([30, 60, "newer"])],
      reset: true,
    });
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([60, 80, "more"])], reset: false });
    assert.deepEqual(
      h.calls.map((call) => call.args[5]),
      ["tail:100", `100@${IDENTITY}`, "tail:100", `60@${OTHER_IDENTITY}`],
    );
  });

  it("reopens with the latest window and says reset, then follows from the new offset", async () => {
    const h = harness([
      opened(),
      ran("S\t0\t40\n"),
      answerOf([[0, 40, "new"]], 40, 40, false, 0),
      answerOf([[40, 60, "more"]], 60, 60, false, 40),
    ]);
    await h.follower.open();
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([0, 40, "new"])], reset: true });
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([40, 60, "more"])], reset: false });
    assert.deepEqual(
      argsOf(h)
        .slice(1)
        .map((args) => [args[2], args[5]]),
      [
        ["15", "100"],
        ["0", "tail:100"],
        ["15", "40"],
      ],
    );
  });

  it("says reset with no lines when the file was emptied", async () => {
    const h = harness([opened(), ran("S\t0\t0\n"), answerOf([], 0, 0)]);
    await h.follower.open();
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [], reset: true });
  });

  it("drops lines it read before it learned of the shrink", async () => {
    const h = harness([
      opened(),
      answerOf([[100, 160, "stale"]], 160, 500, true, 100),
      ran("S\t0\t30\n"),
      answerOf([[0, 30, "new"]], 30, 30, false, 0),
    ]);
    await h.follower.open();
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([0, 30, "new"])], reset: true });
  });

  it("reopens again on the next call when the reopen itself failed", async () => {
    const h = harness([
      opened(),
      ran("S\t0\t40\n"),
      { kind: "failed", message: "gone" },
      answerOf([[0, 40, "new"]], 40, 40, false, 0),
    ]);
    await h.follower.open();
    assert.deepEqual(await h.follower.next(), { kind: "failed", message: "gone" });
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([0, 40, "new"])], reset: true });
    assert.deepEqual(
      argsOf(h)
        .slice(2)
        .map((args) => args[5]),
      ["tail:100", "tail:100"],
    );
  });
});

describe("paging back to earlier lines", () => {
  const opened = () => answerOf([[300, 360, "a"]], 360, 360, false, 300);

  it("resets instead of joining lines when the page is of another file than the one shown, and reads the new file's tail on the next call", async () => {
    const h = harness([
      opened(),
      answerOf([[260, 300, "other"]], 300, 360, false, 260, OTHER_IDENTITY),
      answerOf([[0, 40, "new"]], 40, 40, false, 0, OTHER_IDENTITY),
    ]);
    await h.follower.open();
    assert.deepEqual(await h.follower.earlier(), {
      kind: "failed",
      message: "the transcript was replaced while earlier lines were read",
    });
    assert.deepEqual(await h.follower.earlier(), {
      kind: "failed",
      message: "the transcript was reset and has not been read again yet",
    });
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([0, 40, "new"])], reset: true });
    assert.deepEqual(
      argsOf(h).map((args) => args[5]),
      ["tail:100", "before:300:40", "tail:100"],
    );
  });

  it("asks for the window before the first line shown and moves back with each page", async () => {
    const h = harness([
      opened(),
      answerOf([[260, 300, "b"]], 300, 360, false, 260),
      answerOf([[230, 260, "c"]], 260, 360, false, 230),
    ]);
    await h.follower.open();
    assert.deepEqual(await h.follower.earlier(), { kind: "lines", lines: [seen([260, 300, "b"])] });
    assert.deepEqual(await h.follower.earlier(), { kind: "lines", lines: [seen([230, 260, "c"])] });
    assert.deepEqual(argsOf(h).slice(1), [
      ["follow", ROOT, "0", "1000", TRANSCRIPT, "before:300:40"],
      ["follow", ROOT, "0", "1000", TRANSCRIPT, "before:260:40"],
    ]);
  });

  it("doubles the width until a line starts in it", async () => {
    const h = harness([
      opened(),
      answerOf([], 300, 360),
      answerOf([], 300, 360),
      answerOf([[150, 300, "huge"]], 300, 360, false, 150),
    ]);
    await h.follower.open();
    assert.deepEqual(await h.follower.earlier(), { kind: "lines", lines: [seen([150, 300, "huge"])] });
    assert.deepEqual(
      argsOf(h)
        .slice(1)
        .map((args) => args[5]),
      ["before:300:40", "before:300:80", "before:300:160"],
    );
  });

  it("fails, keeping its place, when no line starts even in a window that reaches the start of the file", async () => {
    const h = harness([
      opened(),
      answerOf([], 300, 360),
      answerOf([], 300, 360),
      answerOf([], 300, 360),
      answerOf([], 300, 360),
      answerOf([[260, 300, "b"]], 300, 360, false, 260),
    ]);
    await h.follower.open();
    assert.deepEqual(await h.follower.earlier(), {
      kind: "failed",
      message: "no line of the transcript starts before offset 300",
    });
    assert.deepEqual(
      argsOf(h)
        .slice(1)
        .map((args) => args[5]),
      ["before:300:40", "before:300:80", "before:300:160", "before:300:300"],
    );
    assert.deepEqual(await h.follower.earlier(), { kind: "lines", lines: [seen([260, 300, "b"])] });
  });

  it("walks back past a line far wider than a page, to the beginning of the file", async () => {
    const lines: [number, number][] = [
      [0, 100],
      [100, 200],
      [200, 200_200],
      [200_200, 200_300],
      [200_300, 200_400],
    ];
    const h = harness(manyOf(helperOver(lines, 200_400)), { window: 150, earlierWindow: 1000 });
    await h.follower.open();
    const pages = [await h.follower.earlier(), await h.follower.earlier()];
    assert.deepEqual(pages, [
      { kind: "lines", lines: [seen([200_200, 200_300, "line-at-200200"])] },
      {
        kind: "lines",
        lines: [seen([0, 100, "line-at-0"]), seen([100, 200, "line-at-100"]), seen([200, 200_200, "line-at-200"])],
      },
    ]);
    assert.deepEqual(await h.follower.earlier(), { kind: "beginning" });
    assert.deepEqual(
      argsOf(h)
        .slice(2)
        .map((args) => args[5]),
      [
        "before:200200:1000",
        "before:200200:2000",
        "before:200200:4000",
        "before:200200:8000",
        "before:200200:16000",
        "before:200200:32000",
        "before:200200:64000",
        "before:200200:128000",
        "before:200200:200200",
      ],
    );
  });

  it("answers failed, naming the reset, for a page that a reset overtook, and does not delay the follow after it", async () => {
    const gate = gated(answerOf([[260, 300, "old page"]], 300, 360, false, 260));
    const h = harness([
      opened(),
      gate.reply,
      ran("S\t0\t40\n"),
      answerOf([[0, 40, "new"]], 40, 40, false, 0),
      answerOf([[40, 60, "more"]], 60, 60, false, 40),
    ]);
    await h.follower.open();
    const paging = h.follower.earlier();
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([0, 40, "new"])], reset: true });
    gate.release();
    assert.deepEqual(await paging, {
      kind: "failed",
      message: "the transcript was reset or opened again while earlier lines were read",
    });
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([40, 60, "more"])], reset: false });
    assert.deepEqual(h.sleeps, []);
  });

  it("runs the live follow with no pause after a page-back that failed", async () => {
    const h = harness([
      opened(),
      { kind: "failed", message: "unreachable" },
      answerOf([[360, 380, "new"]], 380, 380, false, 360),
    ]);
    await h.follower.open();
    assert.deepEqual(await h.follower.earlier(), { kind: "failed", message: "unreachable" });
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([360, 380, "new"])], reset: false });
    assert.deepEqual(h.events, ["exec", "exec", "exec"]);
  });

  it("pauses a page-back that follows a failed page-back, and not one that follows a failed follow", async () => {
    const failing: HelperRun = { kind: "failed", message: "x" };
    const h = harness([opened(), failing, failing, answerOf([[260, 300, "b"]], 300, 360, false, 260)]);
    await h.follower.open();
    await h.follower.earlier();
    await h.follower.next();
    await h.follower.earlier();
    assert.deepEqual(h.events, ["exec", "exec", "exec", "sleep 200", "exec"]);
  });

  it("answers that there are no earlier lines at offset 0, with no exec", async () => {
    const h = harness([answerOf([[0, 60, "a"]], 60, 60, false, 0)]);
    await h.follower.open();
    assert.deepEqual(await h.follower.earlier(), { kind: "beginning" });
    assert.equal(h.calls.length, 1);
  });

  it("reads a page the budget stopped on to where it ended, and keeps no line from the page after it", async () => {
    const h = harness([
      opened(),
      answerOf([[260, 280, "b"]], 280, 360, true, 260),
      answerOf(
        [
          [280, 300, "c"],
          [300, 330, "after"],
        ],
        330,
        360,
        true,
        280,
      ),
    ]);
    await h.follower.open();
    assert.deepEqual(await h.follower.earlier(), {
      kind: "lines",
      lines: [seen([260, 280, "b"]), seen([280, 300, "c"])],
    });
    assert.deepEqual(
      argsOf(h)
        .slice(2)
        .map((args) => [args[2], args[5]]),
      [["0", "280"]],
    );
  });

  it("counts the read that finishes a page as paging back: when it fails, the follow runs with no pause", async () => {
    const h = harness([
      opened(),
      answerOf([[260, 280, "b"]], 280, 360, true, 260),
      { kind: "failed", message: "dropped" },
      answerOf([[360, 380, "new"]], 380, 380, false, 360),
    ]);
    await h.follower.open();
    assert.deepEqual(await h.follower.earlier(), { kind: "failed", message: "dropped" });
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([360, 380, "new"])], reset: false });
    assert.deepEqual(h.events, ["exec", "exec", "exec", "exec"]);
  });

  it("does not let a page whose finishing read succeeded clear the pause that a failed follow earned", async () => {
    const failing: HelperRun = { kind: "failed", message: "unreachable" };
    const h = harness([
      opened(),
      failing,
      answerOf([[260, 280, "b"]], 280, 360, true, 260),
      answerOf([[280, 300, "c"]], 300, 360, false, 280),
      answerOf([[360, 380, "new"]], 380, 380, false, 360),
    ]);
    await h.follower.open();
    await h.follower.next();
    await h.follower.earlier();
    assert.deepEqual((await h.follower.next()).kind, "lines");
    assert.deepEqual(h.events, ["exec", "exec", "exec", "exec", "sleep 200", "exec"]);
  });

  it("answers failed, not a loop, when the read that finishes a page moves nowhere", async () => {
    const stuck = answerOf([], 280, 360, true, 280);
    const h = harness([opened(), answerOf([[260, 280, "b"]], 280, 360, true, 260), stuck, stuck, ran("")]);
    await h.follower.open();
    assert.deepEqual(await h.follower.earlier(), {
      kind: "failed",
      message: "the helper's answer moved nowhere: it asked from 280 and was told 280",
    });
  });

  it("answers failed, not a loop, when the read that finishes a window moves nowhere", async () => {
    const stuck = answerOf([], 60, 200, true, 60);
    const h = harness([answerOf([[0, 60, "a"]], 60, 200, true, 0), stuck, stuck, ran("")]);
    assert.deepEqual(await h.follower.open(), {
      kind: "failed",
      message: "the helper's answer moved nowhere: it asked from 60 and was told 60",
    });
  });

  it("answers failed, naming the reset, while the file is being read again after a shrink, and asks nothing", async () => {
    const gate = gated(answerOf([[0, 40, "new"]], 40, 40, false, 0));
    const h = harness([
      opened(),
      ran("S\t0\t40\n"),
      gate.reply,
      answerOf([[260, 300, "old page"]], 300, 360, false, 260),
    ]);
    await h.follower.open();
    const following = h.follower.next();
    await until(() => h.calls.length === 3);
    assert.deepEqual(await h.follower.earlier(), {
      kind: "failed",
      message: "the transcript was reset and has not been read again yet",
    });
    gate.release();
    assert.deepEqual(await following, { kind: "lines", lines: [seen([0, 40, "new"])], reset: true });
    assert.equal(h.calls.length, 3);
    assert.deepEqual(await h.follower.earlier(), { kind: "beginning" });
  });

  it("answers failed, naming the reset, when the read again after a shrink failed, and asks nothing", async () => {
    const h = harness([
      opened(),
      ran("S\t0\t40\n"),
      { kind: "failed", message: "gone" },
      answerOf([[260, 300, "old page"]], 300, 360, false, 260),
    ]);
    await h.follower.open();
    assert.deepEqual(await h.follower.next(), { kind: "failed", message: "gone" });
    assert.deepEqual(await h.follower.earlier(), {
      kind: "failed",
      message: "the transcript was reset and has not been read again yet",
    });
    assert.equal(h.calls.length, 3);
  });

  it("asks nothing and answers failed when called before the transcript is open", async () => {
    const h = harness([]);
    assert.deepEqual(await h.follower.earlier(), { kind: "failed", message: "the transcript is not open" });
    assert.equal(h.calls.length, 0);
  });
});

describe("a helper that cannot answer", () => {
  it("answers failed with the reason, and pauses longer before each next exec up to a cap, starting over after an answer", async () => {
    const failing: HelperRun = { kind: "failed", message: "the reader helper is not installed; run the installer" };
    const h = harness([failing, failing, failing, failing, answerOf([], 0, 0), failing, answerOf([], 0, 0)]);
    const answers = [];
    for (let call = 0; call < 7; call += 1) answers.push((await h.follower.open()).kind);
    assert.deepEqual(answers, ["failed", "failed", "failed", "failed", "lines", "failed", "lines"]);
    assert.deepEqual(h.events, [
      "exec",
      "sleep 200",
      "exec",
      "sleep 400",
      "exec",
      "sleep 500",
      "exec",
      "sleep 500",
      "exec",
      "exec",
      "sleep 200",
      "exec",
    ]);
  });

  it("answers unsupported with the machine's message and backs off the same way", async () => {
    const unsupported: HelperRun = { kind: "unsupported", message: "can't read conversations on this machine" };
    const h = harness([unsupported, unsupported]);
    assert.deepEqual(await h.follower.open(), {
      kind: "unsupported",
      message: "can't read conversations on this machine",
    });
    assert.deepEqual(await h.follower.next(), {
      kind: "unsupported",
      message: "can't read conversations on this machine",
    });
    assert.deepEqual(h.events, ["exec", "sleep 200", "exec"]);
  });

  it("runs one exec per backoff step when next is called in a loop after a failed open, never answering at once twice", async () => {
    const failing: HelperRun = { kind: "failed", message: "the reader helper is not installed; run the installer" };
    const h = harness([
      failing,
      failing,
      failing,
      failing,
      answerOf([[0, 40, "a"]], 40, 40, false, 0),
      answerOf([[40, 60, "b"]], 60, 60, false, 40),
    ]);
    assert.equal((await h.follower.open()).kind, "failed");
    const answers = [];
    for (let call = 0; call < 5; call += 1) answers.push((await h.follower.next()).kind);
    assert.deepEqual(answers, ["failed", "failed", "failed", "lines", "lines"]);
    assert.deepEqual(h.events, [
      "exec",
      "sleep 200",
      "exec",
      "sleep 400",
      "exec",
      "sleep 500",
      "exec",
      "sleep 500",
      "exec",
      "exec",
    ]);
    assert.deepEqual(
      argsOf(h)
        .slice(4)
        .map((args) => args[5]),
      ["tail:100", "40"],
    );
  });

  it("runs one exec per backoff step when next is called in a loop after an unsupported open", async () => {
    const unsupported: HelperRun = { kind: "unsupported", message: "can't read conversations on this machine" };
    const h = harness([unsupported, unsupported, unsupported]);
    await h.follower.open();
    await h.follower.next();
    await h.follower.next();
    assert.deepEqual(h.events, ["exec", "sleep 200", "exec", "sleep 400", "exec"]);
  });

  it("pauses before a next exec that follows a failed one, never running two execs back to back", async () => {
    const h = harness([
      answerOf([[0, 100, "a"]], 100, 100, false, 0),
      { kind: "failed", message: "unreachable" },
      answerOf([[100, 120, "b"]], 120, 120, false, 100),
    ]);
    await h.follower.open();
    assert.deepEqual(await h.follower.next(), { kind: "failed", message: "unreachable" });
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([100, 120, "b"])], reset: false });
    assert.deepEqual(h.events, ["exec", "exec", "sleep 200", "exec"]);
    assert.equal(whereOf(h.calls[2]), "100");
  });

  it("answers failed with the status and the first line of the complaint when the helper exits non-zero", async () => {
    const h = harness([ran("", 3, "no such file: /x\nmore\n")]);
    assert.deepEqual(await h.follower.open(), {
      kind: "failed",
      message: "the reader helper stopped with status 3: no such file: /x",
    });
  });

  it("answers failed with only the status when the helper exits non-zero in silence", async () => {
    const h = harness([ran("", 4)]);
    assert.deepEqual(await h.follower.open(), { kind: "failed", message: "the reader helper stopped with status 4" });
  });

  it("answers failed, never throws, for an answer it cannot read, and for an empty answer to a window", async () => {
    const h = harness([ran("L\t0\t1\n"), ran(""), ran(`F\t7\t1\t1\t0\t\t${IDENTITY}\n`)]);
    assert.deepEqual(await h.follower.open(), {
      kind: "failed",
      message: "the reader helper's answer is malformed: a line record has too few fields: L\t0\t1",
    });
    assert.deepEqual(await h.follower.open(), {
      kind: "failed",
      message: "the reader helper's answer is malformed: the helper printed nothing",
    });
    assert.deepEqual(await h.follower.open(), {
      kind: "failed",
      message: "the reader helper's answer is malformed: the answer is for file 7, which was not asked (1 asked)",
    });
  });

  it("answers failed for a wait that returned a malformed answer, and moves no offset", async () => {
    const h = harness([
      answerOf([[0, 100, "a"]], 100, 100, false, 0),
      ran("L\t0\tx\n"),
      answerOf([[100, 120, "b"]], 120, 120, false, 100),
    ]);
    await h.follower.open();
    assert.equal((await h.follower.next()).kind, "failed");
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([100, 120, "b"])], reset: false });
    assert.equal(whereOf(h.calls[2]), "100");
  });

  it("keeps the lines it read when a later exec of the same wait fails, and reports the failure on the next call", async () => {
    const h = harness([
      answerOf([[0, 100, "a"]], 100, 100, false, 0),
      answerOf([[100, 160, "b"]], 160, 500, true, 100),
      { kind: "failed", message: "dropped" },
      { kind: "failed", message: "still dropped" },
    ]);
    await h.follower.open();
    assert.deepEqual(await h.follower.next(), { kind: "lines", lines: [seen([100, 160, "b"])], reset: false });
    assert.deepEqual(await h.follower.next(), { kind: "failed", message: "still dropped" });
    assert.equal(whereOf(h.calls[3]), "160");
  });
});

describe("closing", () => {
  it("answers a waiting next with closed at once, without waiting for its exec, and runs nothing after", async () => {
    const gate = gated(answerOf([[100, 130, "late"]], 130, 130, false, 100));
    const h = harness([answerOf([[0, 100, "a"]], 100, 100, false, 0), gate.reply]);
    await h.follower.open();
    const waiting = h.follower.next();
    h.follower.close();
    assert.deepEqual(await waiting, { kind: "closed" });
    gate.release();
    assert.deepEqual(await h.follower.next(), { kind: "closed" });
    assert.deepEqual(await h.follower.open(), { kind: "closed" });
    assert.deepEqual(await h.follower.earlier(), { kind: "closed" });
    assert.equal(h.calls.length, 2);
  });

  it("answers a next that is pausing after a failure with closed, and runs no exec", async () => {
    let paused: () => void = () => {};
    const clock = { now: () => 0, sleep: () => new Promise<void>((resolve) => (paused = resolve)) };
    const h = harness([{ kind: "failed", message: "x" }, answerOf([], 0, 0)], { clock });
    await h.follower.open();
    const waiting = h.follower.open();
    h.follower.close();
    assert.deepEqual(await waiting, { kind: "closed" });
    paused();
    assert.equal(h.calls.length, 1);
  });

  it("answers closed for a call made after close, and closing twice changes nothing", async () => {
    const h = harness([]);
    h.follower.close();
    h.follower.close();
    assert.deepEqual(await h.follower.open(), { kind: "closed" });
    assert.equal(h.calls.length, 0);
  });
});

describe("the folder the helper reads from", () => {
  it("is the projects folder the transcript's folder sits in", () => {
    assert.equal(
      projectsRootOf("/home/u/.claude/projects/-work/0aaaaaaa-0000-4000-8000-000000000001.jsonl"),
      "/home/u/.claude/projects",
    );
    assert.equal(projectsRootOf("/projects/-work/0aaaaaaa-0000-4000-8000-000000000001.jsonl"), "/projects");
    assert.equal(
      projectsRootOf("/root/.claude-work/projects/-a-b/0aaaaaaa-0000-4000-8000-000000000001.jsonl"),
      "/root/.claude-work/projects",
    );
  });

  it("is the projects folder of the session a sub-agent's transcript sits under", () => {
    assert.equal(
      projectsRootOf("/home/u/.claude/projects/-work/0aaaaaaa-0000-4000-8000-000000000001/subagents/agent-a1b2.jsonl"),
      "/home/u/.claude/projects",
    );
    assert.equal(
      projectsRootOf("/home/u/.claude/projects/-work/0aaaaaaa-0000-4000-8000-000000000001/other/agent-a1b2.jsonl"),
      undefined,
    );
    assert.equal(
      projectsRootOf("/home/u/.claude/projects/-work/0aaaaaaa-0000-4000-8000-000000000001/subagents/notes.jsonl"),
      undefined,
    );
    assert.equal(
      projectsRootOf("/home/u/.claude/other/-work/0aaaaaaa-0000-4000-8000-000000000001/subagents/agent-a1b2.jsonl"),
      undefined,
    );
  });

  it("refuses `..` only as a whole path segment, not inside a folder name", () => {
    assert.equal(
      projectsRootOf("/home/u/a..b/.claude/projects/-w/0aaaaaaa-0000-4000-8000-000000000001.jsonl"),
      "/home/u/a..b/.claude/projects",
    );
    assert.equal(
      projectsRootOf("/home/u/.claude/projects/-wo..rk/0aaaaaaa-0000-4000-8000-000000000001.jsonl"),
      "/home/u/.claude/projects",
    );
    assert.equal(
      projectsRootOf("/home/u/.claude/projects/../projects/-w/0aaaaaaa-0000-4000-8000-000000000001.jsonl"),
      undefined,
    );
    assert.equal(
      projectsRootOf("/home/u/.claude/projects/-w/../0aaaaaaa-0000-4000-8000-000000000001.jsonl"),
      undefined,
    );
  });

  const refused: [string, string][] = [
    ["not under a projects folder", "/home/u/.claude/other/-work/0aaaaaaa-0000-4000-8000-000000000001.jsonl"],
    ["a relative path", "projects/-work/0aaaaaaa-0000-4000-8000-000000000001.jsonl"],
    ["a dot-dot segment", "/home/u/../.claude/projects/-work/0aaaaaaa-0000-4000-8000-000000000001.jsonl"],
    ["a file straight in the projects folder", "/home/u/.claude/projects/0aaaaaaa-0000-4000-8000-000000000001.jsonl"],
    ["a file two folders down", "/home/u/.claude/projects/-work/deeper/0aaaaaaa-0000-4000-8000-000000000001.jsonl"],
    ["a file that is not a jsonl", "/home/u/.claude/projects/-work/0aaaaaaa-0000-4000-8000-000000000001.json"],
    ["a control character", "/home/u/.claude/projects/-work/0aaaaaaa-0000-4000-8000-0000000000\n1.jsonl"],
    ["an empty path", ""],
  ];
  for (const [title, path] of refused) {
    it(`refuses ${title}: every call answers refused, which no retry changes, and nothing runs`, async () => {
      assert.equal(projectsRootOf(path), undefined);
      const h = harness([], {}, path);
      const refusal = { kind: "refused", reason: `the transcript path is not one the reader can follow: ${path}` };
      assert.deepEqual(
        [await h.follower.open(), await h.follower.next(), await h.follower.earlier()],
        [refusal, refusal, refusal],
      );
      assert.equal(h.calls.length, 0);
    });
  }

  it("answers closed, not refused, once a follower of a refused path is closed", async () => {
    const h = harness([], {}, "relative.jsonl");
    h.follower.close();
    assert.deepEqual(await h.follower.next(), { kind: "closed" });
  });

  const badWidths: [string, FollowerOptions, string][] = [
    ["a window of 0", { window: 0 }, "the window option must be a whole number from 1 to 999999999999999, not 0"],
    [
      "an earlier window of 0",
      { earlierWindow: 0 },
      "the earlierWindow option must be a whole number from 1 to 999999999999999, not 0",
    ],
    ["a negative window", { window: -5 }, "the window option must be a whole number from 1 to 999999999999999, not -5"],
    [
      "a fractional earlier window",
      { earlierWindow: 1.5 },
      "the earlierWindow option must be a whole number from 1 to 999999999999999, not 1.5",
    ],
    [
      "a window that is not a number",
      { window: Number.NaN },
      "the window option must be a whole number from 1 to 999999999999999, not NaN",
    ],
    [
      "a window of more than 15 digits",
      { window: 1e15 },
      "the window option must be a whole number from 1 to 999999999999999, not 1000000000000000",
    ],
  ];
  for (const [title, options, reason] of badWidths) {
    it(`refuses ${title}: every call answers refused and nothing runs`, async () => {
      const h = harness([], options);
      assert.deepEqual(
        [await h.follower.open(), await h.follower.next(), await h.follower.earlier()],
        [
          { kind: "refused", reason },
          { kind: "refused", reason },
          { kind: "refused", reason },
        ],
      );
      assert.equal(h.calls.length, 0);
    });
  }
});
