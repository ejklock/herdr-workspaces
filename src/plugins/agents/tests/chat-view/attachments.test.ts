import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  addAttachment,
  fileSize,
  MAX_ATTACHMENTS,
  MAX_FILE_BYTES,
  messageOf,
  removeAttachment,
  sizeLabel,
  type Attachment,
} from "../../src/chat-view/attachments.ts";
import type { ExecResult } from "../../src/reader/read.ts";

// The files attached to a message: which ones a chip list accepts, what each chip says, how the files go into the
// message, and how a file's size is read. The only fake is `exec`, the program outside the process.

const MEGABYTE = 1024 * 1024;

const added = (chips: readonly Attachment[], path: string, size = 1000) => addAttachment(chips, { path, size });

/** The chip list after adding each path, one byte each; fails the test when one of them is refused. */
function chipsOf(...paths: string[]): readonly Attachment[] {
  let chips: readonly Attachment[] = [];
  for (const path of paths) {
    const result = added(chips, path, 1);
    assert.equal(result.refusal, undefined, path);
    chips = result.chips;
  }
  return chips;
}

describe("adding a file", () => {
  it("makes one chip with the file's name and size", () => {
    const result = added([], "/home/me/notes/plan.md", 2048);
    assert.equal(result.refusal, undefined);
    assert.deepEqual(result.chips, [{ path: "/home/me/notes/plan.md", name: "plan.md", size: 2048, image: false }]);
  });

  for (const name of ["shot.png", "photo.jpg", "photo.jpeg", "anim.gif", "pic.webp", "SHOT.PNG", "Photo.JpG"]) {
    it(`marks ${name} as an image`, () => {
      assert.equal(added([], `/pics/${name}`).chips[0]?.image, true);
    });
  }

  for (const name of ["notes.txt", "vector.svg", "archive.png.zip", "png", "report.pdf"]) {
    it(`marks ${name} as a plain file`, () => {
      assert.equal(added([], `/files/${name}`).chips[0]?.image, false);
    });
  }

  it("takes a file of exactly 20 MB and refuses one a byte over, saying which and why", () => {
    const exact = added([], "/f/exact.bin", MAX_FILE_BYTES);
    assert.equal(exact.refusal, undefined);
    assert.equal(exact.chips.length, 1);
    const over = added([], "/f/over.bin", MAX_FILE_BYTES + 1);
    assert.deepEqual(over.chips, []);
    assert.equal(over.refusal, "over.bin is over 20 MB");
  });

  it("takes ten files and refuses the eleventh, keeping the ten", () => {
    const paths = Array.from({ length: MAX_ATTACHMENTS }, (_, index) => `/f/${index}.txt`);
    const ten = chipsOf(...paths);
    assert.equal(ten.length, 10);
    const eleventh = added(ten, "/f/eleven.txt");
    assert.equal(eleventh.refusal, "At most 10 files can be attached");
    assert.deepEqual(eleventh.chips, ten);
  });

  it("refuses a file whose size could not be read", () => {
    const result = addAttachment([], { path: "/f/gone.txt", size: undefined });
    assert.deepEqual(result.chips, []);
    assert.equal(result.refusal, "gone.txt could not be read");
  });

  it("refuses a file that is already attached and keeps one chip", () => {
    const once = chipsOf("/f/a.txt");
    const twice = added(once, "/f/a.txt");
    assert.equal(twice.refusal, "a.txt is already attached");
    assert.deepEqual(twice.chips, once);
  });

  it("keeps two files of the same name from different folders", () => {
    assert.equal(chipsOf("/one/a.txt", "/two/a.txt").length, 2);
  });
});

describe("removing a chip", () => {
  it("drops only that chip and keeps the order of the rest", () => {
    const chips = chipsOf("/f/a.txt", "/f/b.txt", "/f/c.txt");
    assert.deepEqual(
      removeAttachment(chips, "/f/b.txt").map((chip) => chip.path),
      ["/f/a.txt", "/f/c.txt"],
    );
  });

  it("changes nothing for a path that has no chip", () => {
    const chips = chipsOf("/f/a.txt");
    assert.deepEqual(removeAttachment(chips, "/f/other.txt"), chips);
  });

  it("makes room for another file once the list was full", () => {
    const full = chipsOf(...Array.from({ length: MAX_ATTACHMENTS }, (_, index) => `/f/${index}.txt`));
    const room = removeAttachment(full, "/f/3.txt");
    assert.equal(added(room, "/f/new.txt").refusal, undefined);
  });
});

describe("the message", () => {
  it("is the draft, a blank line, then each path on its own line", () => {
    assert.equal(messageOf("Look at these", ["/a/one.png", "/a/two.txt"]), "Look at these\n\n/a/one.png\n/a/two.txt");
  });

  it("is the paths alone when nothing is typed", () => {
    assert.equal(messageOf("", ["/a/one.png", "/a/two.txt"]), "/a/one.png\n/a/two.txt");
    assert.equal(messageOf(" \n\t", ["/a/one.png"]), "/a/one.png");
  });

  it("keeps the lines of a draft and does not stack blank lines when it ends with one", () => {
    assert.equal(messageOf("first\nsecond\n", ["/a/one.png"]), "first\nsecond\n\n/a/one.png");
  });

  it("is the draft unchanged when no file goes with it", () => {
    assert.equal(messageOf("hello\n", []), "hello\n");
  });
});

describe("a size in words", () => {
  const cases: [number, string][] = [
    [0, "0 B"],
    [1023, "1023 B"],
    [1024, "1.0 KB"],
    [1536, "1.5 KB"],
    [MEGABYTE - 1, "1024.0 KB"],
    [MEGABYTE, "1.0 MB"],
    [MAX_FILE_BYTES, "20.0 MB"],
  ];
  for (const [bytes, words] of cases) {
    it(`reads ${bytes} bytes as ${words}`, () => {
      assert.equal(sizeLabel(bytes), words);
    });
  }
});

describe("reading a file's size", () => {
  const exec = (answer: ExecResult | Error) => async (): Promise<ExecResult> => {
    if (answer instanceof Error) throw answer;
    return answer;
  };
  const answered = (stdout: string, code = 0): ExecResult => ({ code, stdout, stderr: "" });

  it("is the byte count `wc -c` prints, with or without the padding some systems add", async () => {
    assert.equal(await fileSize(exec(answered("1234 /f/a.png\n")), "/f/a.png"), 1234);
    assert.equal(await fileSize(exec(answered("      42 /f/a.png\n")), "/f/a.png"), 42);
    assert.equal(await fileSize(exec(answered("0 /f/empty\n")), "/f/empty"), 0);
  });

  it("asks `wc -c` for the path given as its own argument, with a deadline", async () => {
    const calls: { command: string; args: string[] | undefined; timeout: number | undefined }[] = [];
    await fileSize(async (command, args, options) => {
      calls.push({ command, args, timeout: options?.timeout });
      return answered("1 x\n");
    }, "/f/-odd name.png");
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.command, "wc");
    assert.deepEqual(calls[0]?.args, ["-c", "--", "/f/-odd name.png"]);
    assert.ok((calls[0]?.timeout ?? 0) > 0);
  });

  it("is undefined when the file cannot be read, is a folder, or the answer is not a count", async () => {
    assert.equal(await fileSize(exec(answered("0 /f/dir\n", 1)), "/f/dir"), undefined);
    assert.equal(await fileSize(exec(answered("")), "/f/a.png"), undefined);
    assert.equal(await fileSize(exec(answered("many /f/a.png\n")), "/f/a.png"), undefined);
    assert.equal(await fileSize(exec(new Error("spawn wc ENOENT")), "/f/a.png"), undefined);
  });
});
