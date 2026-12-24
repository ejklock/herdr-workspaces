// A paste with no text in the chat's field. For a terminal on another machine the composer reads this computer's clipboard
// and attaches what it holds as chips, which the send copies beside the terminal; for a terminal on this computer, or one
// whose place is not known, the paste goes to the terminal as Ctrl+V. `hc` and the clipboard are the fakes: the programs
// and the system outside the process.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Composer, type ClipboardContent, type HcAnswer } from "#ui/composer/store.ts";

const OK: HcAnswer = { code: 0, stdout: "", stderr: "" };
const T = "box/t1";
const PASTED = "/app/tmp/chat-paste/paste-1.png";

type Made = {
  /** What the person chose Enter to do while the agent works. */
  chosen: { mode: "steer" | "queue" };
  composer: Composer;
  calls: string[][];
  /** What the clipboard holds now. */
  held: { content: ClipboardContent | Error };
  /** Where the terminal's files are: this computer, another machine, or not known. */
  place: { local: boolean | undefined };
  reads: { count: number };
  discarded: string[];
  /** The file sizes by path; one that is not listed is 1000 bytes. */
  sizes: Map<string, number | undefined>;
  notices: () => string | undefined;
  timers: { milliseconds: number; action: () => void }[];
  /** What `hc` answers for a call that is not a copy. */
  hcFailure: { send: HcAnswer };
};

function setup(hasClipboard = true): Made {
  const calls: string[][] = [];
  const held: Made["held"] = { content: { kind: "image", path: PASTED } };
  const place: Made["place"] = { local: false };
  const reads = { count: 0 };
  const discarded: string[] = [];
  const sizes: Made["sizes"] = new Map();
  const timers: Made["timers"] = [];
  const hcFailure: Made["hcFailure"] = { send: OK };
  const chosen: Made["chosen"] = { mode: "steer" };
  const composer = new Composer({
    sendMode: () => chosen.mode,
    promptReader: () => undefined,
    now: () => 1000,
    pickFiles: async () => null,
    hc: async (args) => {
      calls.push(args);
      if (args[0] === "put") {
        const file = args[3] ?? "";
        return {
          code: 0,
          stdout: JSON.stringify({ path: `/landed/${file.slice(file.lastIndexOf("/") + 1)}` }),
          stderr: "",
        };
      }
      return args[0] === "send" ? hcFailure.send : OK;
    },
    sizeOf: async (path) => (sizes.has(path) ? sizes.get(path) : 1000),
    isLocal: () => place.local,
    ...(hasClipboard
      ? {
          clipboard: {
            read: async () => {
              reads.count += 1;
              if (held.content instanceof Error) throw held.content;
              return held.content;
            },
            discard: async (path: string) => void discarded.push(path),
          },
        }
      : {}),
    after: (milliseconds, action) => void timers.push({ milliseconds, action }),
    changed: () => undefined,
  });
  return {
    composer,
    calls,
    held,
    place,
    reads,
    discarded,
    sizes,
    notices: () => composer.card(T, "idle").notice,
    timers,
    hcFailure,
    chosen,
  };
}

const keysOf = (calls: string[][]): string[][] => calls.filter((call) => call[0] === "keys");
const chipPaths = (made: Made): string[] => made.composer.card(T, "idle").chips.map((chip) => chip.path);
const BANG = "!";

describe("a paste with no text, for a terminal on another machine", () => {
  it("attaches the clipboard's image as one chip and sends no Ctrl+V", async () => {
    const made = setup();
    await made.composer.pasteWithoutText(T);
    assert.deepEqual(chipPaths(made), [PASTED]);
    assert.equal(made.composer.card(T, "idle").chips[0]?.image, true);
    assert.deepEqual(made.calls, []);
    assert.equal(made.reads.count, 1);
  });

  it("copies the image beside the terminal on the next send, puts its landed path in the message and removes the file", async () => {
    const made = setup();
    made.composer.edit(T, "what is this");
    await made.composer.pasteWithoutText(T);
    await made.composer.press(T, "what is this", "send", "idle", BANG);
    assert.deepEqual(made.calls, [
      ["put", "--json", T, PASTED],
      ["send", T, "--", "what is this\n\n/landed/paste-1.png"],
    ]);
    assert.deepEqual(made.composer.card(T, "idle").chips, []);
    assert.deepEqual(made.discarded, [PASTED]);
  });

  it("removes the file when its chip is removed", async () => {
    const made = setup();
    await made.composer.pasteWithoutText(T);
    made.composer.detach(T, PASTED);
    assert.deepEqual(chipPaths(made), []);
    assert.deepEqual(made.discarded, [PASTED]);
  });

  it("keeps the file while a send of it fails, so the chip can be sent again", async () => {
    const made = setup();
    made.hcFailure.send = { code: 1, stdout: "", stderr: "refused" };
    await made.composer.pasteWithoutText(T);
    await made.composer.press(T, "", "send", "idle", BANG);
    assert.deepEqual(chipPaths(made), [PASTED]);
    assert.deepEqual(made.discarded, []);
  });

  it("removes the file when its queued message is removed, and when it is sent", async () => {
    const made = setup();
    made.chosen.mode = "queue";
    await made.composer.pasteWithoutText(T);
    await made.composer.press(T, "", "send", "working", BANG);
    const id = made.composer.card(T, "working").queued[0]?.id ?? -1;
    made.composer.removeQueued(T, id);
    assert.deepEqual(made.discarded, [PASTED]);

    made.held.content = { kind: "image", path: "/app/tmp/chat-paste/paste-2.png" };
    await made.composer.pasteWithoutText(T);
    await made.composer.press(T, "", "send", "working", BANG);
    await made.composer.observe(T, "idle", undefined);
    assert.deepEqual(made.discarded, [PASTED, "/app/tmp/chat-paste/paste-2.png"]);
    assert.deepEqual(made.composer.card(T, "idle").queued, []);
  });

  it("keeps the file of a queued message that goes back to the draft", async () => {
    const made = setup();
    made.chosen.mode = "queue";
    await made.composer.pasteWithoutText(T);
    await made.composer.press(T, "", "send", "working", BANG);
    made.composer.editQueued(T, made.composer.card(T, "working").queued[0]?.id ?? -1);
    assert.deepEqual(chipPaths(made), [PASTED]);
    assert.deepEqual(made.discarded, []);
  });

  it("removes an image the chips refuse, so a file is never left that no chip owns", async () => {
    const made = setup();
    made.sizes.set(PASTED, 21 * 1024 * 1024);
    await made.composer.pasteWithoutText(T);
    assert.deepEqual(chipPaths(made), []);
    assert.match(made.notices() ?? "", /over 20 MB/);
    assert.deepEqual(made.discarded, [PASTED]);
  });

  it("attaches each copied file as its own chip with its own path, writing and removing no image", async () => {
    const made = setup();
    made.held.content = { kind: "files", paths: ["/home/me/My Docs/a b.pdf", "/home/me/c.txt"] };
    await made.composer.pasteWithoutText(T);
    assert.deepEqual(chipPaths(made), ["/home/me/My Docs/a b.pdf", "/home/me/c.txt"]);
    assert.deepEqual(made.calls, []);
    made.composer.detach(T, "/home/me/c.txt");
    assert.deepEqual(made.discarded, [], "a copied file, which the person owns, was removed");
  });

  it("copies the copied files beside the terminal on the next send, as dropped files are", async () => {
    const made = setup();
    made.held.content = { kind: "files", paths: ["/home/me/a.pdf", "/home/me/b.txt"] };
    await made.composer.pasteWithoutText(T);
    await made.composer.press(T, "", "send", "idle", BANG);
    assert.deepEqual(made.calls, [
      ["put", "--json", T, "/home/me/a.pdf"],
      ["put", "--json", T, "/home/me/b.txt"],
      ["send", T, "--", "/landed/a.pdf\n/landed/b.txt"],
    ]);
    assert.deepEqual(made.discarded, []);
  });

  it("adds the chips of a second paste after those of the first", async () => {
    const made = setup();
    await made.composer.pasteWithoutText(T);
    made.held.content = { kind: "files", paths: ["/home/me/a.pdf"] };
    await made.composer.pasteWithoutText(T);
    assert.deepEqual(chipPaths(made), [PASTED, "/home/me/a.pdf"]);
  });
});

describe("a paste whose copied files could not all be located", () => {
  it("attaches the files it could, and says how many could not be located", async () => {
    const made = setup();
    made.held.content = { kind: "files", paths: ["/home/me/a.pdf"], unlocated: 2 };
    await made.composer.pasteWithoutText(T);
    assert.deepEqual(chipPaths(made), ["/home/me/a.pdf"]);
    assert.match(made.notices() ?? "", /2 copied files could not be located/);
    assert.deepEqual(made.calls, []);
  });

  it("says so, attaches nothing and sends nothing when no copied file could be located", async () => {
    const made = setup();
    made.held.content = { kind: "files", paths: [], unlocated: 1 };
    await made.composer.pasteWithoutText(T);
    assert.deepEqual(chipPaths(made), []);
    assert.match(made.notices() ?? "", /A copied file could not be located/);
    assert.deepEqual(made.calls, []);
  });

  it("keeps the refusal of a file's size beside the note on the files it could not locate", async () => {
    const made = setup();
    made.sizes.set("/home/me/big.bin", 21 * 1024 * 1024);
    made.held.content = { kind: "files", paths: ["/home/me/big.bin"], unlocated: 1 };
    await made.composer.pasteWithoutText(T);
    assert.match(made.notices() ?? "", /over 20 MB.*could not be located/);
  });

  it("replaces an unrelated notice still showing, which the paste did not cause, instead of joining it", async () => {
    const made = setup();
    made.held.content = { kind: "empty" };
    await made.composer.pasteWithoutText(T);
    assert.match(made.notices() ?? "", /nothing to attach/i);
    made.held.content = { kind: "files", paths: [], unlocated: 1 };
    await made.composer.pasteWithoutText(T);
    assert.equal(made.notices(), "A copied file could not be located, so it was not attached");
  });

  it("goes away with its own timer when it replaced an earlier notice", async () => {
    const made = setup();
    made.held.content = { kind: "empty" };
    await made.composer.pasteWithoutText(T);
    made.held.content = { kind: "files", paths: [], unlocated: 1 };
    await made.composer.pasteWithoutText(T);
    const [earlier, latest] = made.timers;
    earlier?.action();
    assert.match(made.notices() ?? "", /could not be located/);
    latest?.action();
    assert.equal(made.notices(), undefined);
  });
});

describe("a paste with no text that has nothing to attach", () => {
  const cases: { title: string; content: ClipboardContent | Error; says: RegExp }[] = [
    { title: "an empty clipboard", content: { kind: "empty" }, says: /nothing to attach/i },
    {
      title: "a tool that is missing",
      content: { kind: "failed", reason: "neither wl-paste nor xclip is installed" },
      says: /neither wl-paste nor xclip is installed/,
    },
    {
      title: "a tool that exits non-zero",
      content: { kind: "failed", reason: "osascript: not allowed" },
      says: /osascript: not allowed/,
    },
    { title: "a reader that rejects", content: new Error("it broke"), says: /it broke/ },
  ];
  for (const { title, content, says } of cases) {
    it(`shows why for ${title}, attaches nothing and sends nothing, and the notice goes after a few seconds`, async () => {
      const made = setup();
      made.held.content = content;
      await made.composer.pasteWithoutText(T);
      assert.match(made.notices() ?? "", says);
      assert.deepEqual(chipPaths(made), []);
      assert.deepEqual(made.calls, []);
      assert.equal(made.composer.card(T, "idle").error, undefined);
      const timer = made.timers.at(-1);
      assert.ok(timer !== undefined && timer.milliseconds >= 1000 && timer.milliseconds <= 10_000);
      timer?.action();
      assert.equal(made.notices(), undefined);
    });
  }

  it("leaves the card pressable afterwards", async () => {
    const made = setup();
    made.held.content = { kind: "empty" };
    await made.composer.pasteWithoutText(T);
    made.composer.edit(T, "hello");
    assert.equal(made.composer.card(T, "idle").enabled, true);
  });
});

describe("the pictures of terminals that close", () => {
  const OTHER = "box/t2";
  const OTHER_PICTURE = "/app/tmp/chat-paste/paste-2.png";

  it("removes the picture of a chip whose terminal closed, and keeps the picture of one still open", async () => {
    const made = setup();
    await made.composer.pasteWithoutText(T);
    made.held.content = { kind: "image", path: OTHER_PICTURE };
    await made.composer.pasteWithoutText(OTHER);
    made.composer.forgetClosed(new Set([OTHER]));
    assert.deepEqual(made.discarded, [PASTED]);
    assert.deepEqual(
      made.composer.card(OTHER, "idle").chips.map((chip) => chip.path),
      [OTHER_PICTURE],
    );
  });

  it("removes the picture of a queued message whose terminal closed", async () => {
    const made = setup();
    made.chosen.mode = "queue";
    await made.composer.pasteWithoutText(T);
    await made.composer.press(T, "", "send", "working", BANG);
    assert.equal(made.composer.card(T, "working").queued.length, 1);
    made.composer.forgetClosed(new Set([OTHER]));
    assert.deepEqual(made.discarded, [PASTED]);
  });

  it("removes the pictures of a chip and of a queued message of the same closed terminal, each once", async () => {
    const made = setup();
    made.chosen.mode = "queue";
    await made.composer.pasteWithoutText(T);
    await made.composer.press(T, "", "send", "working", BANG);
    made.held.content = { kind: "image", path: OTHER_PICTURE };
    await made.composer.pasteWithoutText(T);
    made.composer.forgetClosed(new Set([OTHER]));
    assert.deepEqual(made.discarded.sort(), [PASTED, OTHER_PICTURE]);
    made.composer.forgetClosed(new Set([OTHER]));
    assert.equal(made.discarded.length, 2);
  });

  it("never removes a copied file, in a chip or in a queued message, when its terminal closes", async () => {
    const made = setup();
    made.chosen.mode = "queue";
    made.held.content = { kind: "files", paths: ["/home/me/a.pdf"] };
    await made.composer.pasteWithoutText(T);
    await made.composer.press(T, "", "send", "working", BANG);
    await made.composer.pasteWithoutText(T);
    made.composer.forgetClosed(new Set([OTHER]));
    assert.deepEqual(made.discarded, []);
  });

  it("removes nothing when the app lists no terminal, which does not say that any closed", async () => {
    const made = setup();
    await made.composer.pasteWithoutText(T);
    made.composer.forgetClosed(new Set());
    assert.deepEqual(made.discarded, []);
    assert.deepEqual(chipPaths(made), [PASTED]);
  });
});

describe("a paste with no text, for a terminal that is not on another machine", () => {
  for (const [title, local] of [
    ["on this computer", true],
    ["whose place is not known", undefined],
  ] as const) {
    it(`sends Ctrl+V and reads no clipboard for a terminal ${title}`, async () => {
      const made = setup();
      made.place.local = local;
      await made.composer.pasteWithoutText(T);
      assert.deepEqual(made.calls, [["keys", T, "ctrl+v"]]);
      assert.equal(made.reads.count, 0);
      assert.deepEqual(chipPaths(made), []);
      assert.equal(made.notices(), undefined);
    });
  }

  it("sends Ctrl+V for a terminal on another machine when no clipboard can be read", async () => {
    const made = setup(false);
    await made.composer.pasteWithoutText(T);
    assert.deepEqual(keysOf(made.calls), [["keys", T, "ctrl+v"]]);
  });

  it("does nothing when no terminal is shown", async () => {
    const made = setup();
    await made.composer.pasteWithoutText(undefined);
    assert.deepEqual(made.calls, []);
    assert.equal(made.reads.count, 0);
  });
});
