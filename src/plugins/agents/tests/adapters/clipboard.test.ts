import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { SystemClipboard, sweepPastedImages } from "../../src/adapters/clipboard.ts";
import type { ClipboardContent } from "../../src/chat-view/composer.ts";
import type { ExecResult } from "@herdr-ade/agent-port";

// This computer's clipboard as the chat reads it. The system's tools are the programs outside the process: on Linux they
// are fake `wl-paste` and `xclip` scripts first on a PATH that holds only them and the few programs the adapter runs, so
// the adapter's own shell step, its folder and its files are real; on macOS `osascript` is a scripted `exec`, since no
// fake can run an AppleScript.

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe, 0x00, 0x42]);
const NOW = 1_700_000_000_000;

type Call = { command: string; args: string[] };

let root = "";
let home = "";
let bin = "";
let clip = "";

/** The programs the adapter's shell step runs, linked into the PATH that holds the fake tools. */
function link(...names: string[]): void {
  for (const name of names) {
    const found = ["/bin", "/usr/bin"].map((dir) => join(dir, name)).find((candidate) => existsSync(candidate));
    assert.ok(found, `${name} is not on this system`);
    symlinkSync(found, join(bin, name));
  }
}

/** Installs a fake tool: a shell script. */
function tool(name: string, script: string): void {
  const path = join(bin, name);
  writeFileSync(path, `#!/bin/sh\n${script}\n`);
  chmodSync(path, 0o755);
}

/** The clipboard of the fake Wayland and X11 tools: the types it offers, and the bytes of each type. */
function clipboard(content: { types?: string[]; data?: Record<string, Buffer | string> }): void {
  rmSync(clip, { recursive: true, force: true });
  mkdirSync(clip, { recursive: true });
  if (content.types !== undefined) writeFileSync(join(clip, "types"), content.types.join("\n") + "\n");
  for (const [type, data] of Object.entries(content.data ?? {}))
    writeFileSync(join(clip, `data-${type.replace("/", "_")}`), data);
}

/** A `wl-paste` that answers from the clipboard folder, as the real one does: an empty clipboard is an error saying so. */
function wlPaste(): void {
  tool(
    "wl-paste",
    `dir='${clip}'
case "$1" in
  --list-types) [ -f "$dir/types" ] || { echo "Nothing is copied" >&2; exit 1; }; cat "$dir/types" ;;
  --type) f="$dir/data-\${2%%/*}_\${2##*/}"; [ -f "$f" ] || { echo "No suitable type of content copied" >&2; exit 1; }; cat "$f" ;;
  *) exit 2 ;;
esac`,
  );
}

/** An `xclip` that answers from the clipboard folder; the target is what follows -t. */
function xclip(): void {
  tool(
    "xclip",
    `dir='${clip}'
target=
while [ $# -gt 0 ]; do [ "$1" = "-t" ] && target=$2; shift; done
if [ "$target" = TARGETS ]; then
  [ -f "$dir/types" ] || { echo "Error: target TARGETS not available" >&2; exit 1; }
  cat "$dir/types"
else
  f="$dir/data-\${target%%/*}_\${target##*/}"
  [ -f "$f" ] || { echo "Error: target $target not available" >&2; exit 1; }
  cat "$f"
fi`,
  );
}

function run(command: string, args: string[]): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { env: { PATH: bin }, encoding: "utf8" }, (error, stdout, stderr) => {
      if (error === null) resolve({ code: 0, stdout, stderr });
      else if (typeof error.code === "number") resolve({ code: error.code, stdout, stderr });
      else reject(error);
    });
  });
}

/** Where the adapter on this fake Linux reads, and every program it ran. */
function onLinux(): { clipboard: SystemClipboard; calls: Call[] } {
  const calls: Call[] = [];
  const exec = (command: string, args: string[] = []): Promise<ExecResult> => {
    calls.push({ command, args });
    return run(command, args);
  };
  return {
    clipboard: new SystemClipboard({ exec, platform: () => "linux", appHome: () => home, now: () => NOW }),
    calls,
  };
}

const answered = (stdout: string, code = 0, stderr = ""): ExecResult => ({ code, stdout, stderr });

const pasted = (): string[] =>
  existsSync(join(home, "tmp/chat-paste")) ? readdirSync(join(home, "tmp/chat-paste")) : [];
const ran = (calls: Call[], command: string): Call[] =>
  calls.filter((call) => call.command === command || call.args.includes(command));
const imagePath = (content: ClipboardContent): string => {
  assert.equal(content.kind, "image", JSON.stringify(content));
  return content.kind === "image" ? content.path : "";
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "clipboard-"));
  home = join(root, "home");
  bin = join(root, "bin");
  clip = join(root, "clip");
  mkdirSync(home);
  mkdirSync(bin);
  link("sh", "mkdir", "rm", "cat", "find");
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("reading the clipboard on Linux", () => {
  it("writes an image from wl-paste, byte for byte, to a PNG file under the app's paste folder", async () => {
    wlPaste();
    clipboard({ types: ["text/plain", "image/png"], data: { "image/png": PNG } });
    const { clipboard: system, calls } = onLinux();
    const path = imagePath(await system.read());
    assert.match(path, new RegExp(`^${home}/tmp/chat-paste/[^/]+\\.png$`));
    assert.deepEqual(readFileSync(path), PNG);
    assert.ok(
      ran(calls, "wl-paste").some((call) => call.args.includes("image/png")),
      "wl-paste was not asked for image/png",
    );
    assert.deepEqual(ran(calls, "xclip"), []);
  });

  it("names each pasted image by the time and never gives two pastes of one moment the same file", async () => {
    wlPaste();
    clipboard({ types: ["image/png"], data: { "image/png": PNG } });
    const { clipboard: system } = onLinux();
    const first = imagePath(await system.read());
    const second = imagePath(await system.read());
    assert.notEqual(first, second);
    assert.ok(first.includes(String(NOW)), first);
    assert.equal(pasted().length, 2);
  });

  it("reads the image with xclip when wl-paste is not installed", async () => {
    xclip();
    clipboard({ types: ["TARGETS", "image/png"], data: { "image/png": PNG } });
    const { clipboard: system, calls } = onLinux();
    const path = imagePath(await system.read());
    assert.deepEqual(readFileSync(path), PNG);
    assert.ok(
      ran(calls, "xclip").some((call) => call.args.includes("image/png")),
      "xclip was not asked for image/png",
    );
  });

  it("falls back to xclip when wl-paste cannot reach a Wayland server", async () => {
    tool("wl-paste", 'echo "Failed to connect to a Wayland server" >&2; exit 1');
    xclip();
    clipboard({ types: ["image/png"], data: { "image/png": PNG } });
    const { clipboard: system } = onLinux();
    assert.deepEqual(readFileSync(imagePath(await system.read())), PNG);
  });

  it("returns each copied file as a plain absolute path, from a text/uri-list with spaces and percent-escapes", async () => {
    wlPaste();
    const list =
      "# copied in the file manager\r\nfile:///home/me/My%20Docs/a%20b.pdf\r\nfile://localhost/tmp/caf%C3%A9%2B1.png\r\nhttps://example.com/x.png\r\n";
    clipboard({
      types: ["text/uri-list", "text/plain", "image/png"],
      data: { "text/uri-list": list, "image/png": PNG },
    });
    const { clipboard: system } = onLinux();
    assert.deepEqual(await system.read(), { kind: "files", paths: ["/home/me/My Docs/a b.pdf", "/tmp/café+1.png"] });
    assert.deepEqual(pasted(), [], "an image file was written beside the copied files");
  });

  it("reads copied files with xclip too", async () => {
    xclip();
    clipboard({
      types: ["TARGETS", "text/uri-list"],
      data: { "text/uri-list": "file:///srv/a.txt\nfile:///srv/b%20c.txt\n" },
    });
    const { clipboard: system } = onLinux();
    assert.deepEqual(await system.read(), { kind: "files", paths: ["/srv/a.txt", "/srv/b c.txt"] });
  });

  it("is empty for a clipboard that holds only text", async () => {
    wlPaste();
    clipboard({ types: ["text/plain", "text/plain;charset=utf-8"], data: {} });
    const { clipboard: system } = onLinux();
    assert.deepEqual(await system.read(), { kind: "empty" });
    assert.deepEqual(pasted(), []);
  });

  it("is empty for a clipboard that holds nothing", async () => {
    wlPaste();
    clipboard({});
    const { clipboard: system } = onLinux();
    assert.deepEqual(await system.read(), { kind: "empty" });
  });

  it("is empty for an X11 clipboard that holds nothing", async () => {
    xclip();
    clipboard({});
    const { clipboard: system } = onLinux();
    assert.deepEqual(await system.read(), { kind: "empty" });
  });

  it("is empty for a text/uri-list that names no local file", async () => {
    wlPaste();
    clipboard({ types: ["text/uri-list"], data: { "text/uri-list": "https://example.com/a.png\n" } });
    const { clipboard: system } = onLinux();
    assert.deepEqual(await system.read(), { kind: "empty" });
  });

  it("fails naming both tools when neither is installed", async () => {
    clipboard({});
    const { clipboard: system } = onLinux();
    const content = await system.read();
    assert.deepEqual(content, { kind: "failed", reason: "Neither wl-paste nor xclip is installed" });
  });

  it("says the tool failed, with what it said, when it exits non-zero; it does not say the tool is missing", async () => {
    tool("wl-paste", 'echo "compositor said no" >&2; exit 3');
    clipboard({});
    const { clipboard: system } = onLinux();
    assert.deepEqual(await system.read(), { kind: "failed", reason: "wl-paste failed: compositor said no" });
  });

  it("says the tool failed when it starts and is rejected for a reason other than being missing, even with the other tool missing", async () => {
    const exec = async (command: string): Promise<ExecResult> => {
      if (command === "wl-paste") throw new Error("timed out after 15000 ms");
      throw new Error(`spawn ${command} ENOENT`);
    };
    const system = new SystemClipboard({ exec, platform: () => "linux", appHome: () => home, now: () => NOW });
    assert.deepEqual(await system.read(), { kind: "failed", reason: "wl-paste failed: timed out after 15000 ms" });
  });

  it("says the tool is not installed for each way Herdr says a program could not start", async () => {
    for (const message of [
      "spawn xclip ENOENT",
      "No such file or directory (os error 2)",
      "The system cannot find the file specified. (os error 2)",
      "program not found",
    ]) {
      const exec = async (): Promise<ExecResult> => {
        throw new Error(message);
      };
      const system = new SystemClipboard({ exec, platform: () => "linux", appHome: () => home, now: () => NOW });
      assert.deepEqual(
        await system.read(),
        { kind: "failed", reason: "Neither wl-paste nor xclip is installed" },
        message,
      );
    }
  });

  it("takes no picture in a format other than PNG", async () => {
    wlPaste();
    clipboard({ types: ["image/tiff", "image/jpeg"], data: { "image/tiff": PNG } });
    const { clipboard: system } = onLinux();
    assert.deepEqual(await system.read(), { kind: "empty" });
    assert.deepEqual(pasted(), []);
  });

  it("attaches no chip for a Finder file reference, and says how many files could not be located", async () => {
    wlPaste();
    clipboard({
      types: ["text/uri-list", "image/png"],
      data: {
        "text/uri-list": "file:///.file/id=6571367.4833\nfile:///srv/a.txt\n/.file/id=6571367.4834\n",
        "image/png": PNG,
      },
    });
    const { clipboard: system } = onLinux();
    assert.deepEqual(await system.read(), { kind: "files", paths: ["/srv/a.txt"], unlocated: 2 });
    assert.deepEqual(pasted(), [], "the file's icon was kept as a picture");
  });

  it("reports only unlocated files, and no picture, when every copied file is a reference", async () => {
    xclip();
    clipboard({
      types: ["TARGETS", "text/uri-list", "image/png"],
      data: { "text/uri-list": "file:///.file/id=1.2\n", "image/png": PNG },
    });
    const { clipboard: system } = onLinux();
    assert.deepEqual(await system.read(), { kind: "files", paths: [], unlocated: 1 });
    assert.deepEqual(pasted(), []);
  });

  it("fails and leaves no file when the image cannot be read after it was listed", async () => {
    wlPaste();
    clipboard({ types: ["image/png"], data: {} });
    const { clipboard: system } = onLinux();
    const content = await system.read();
    assert.equal(content.kind, "failed");
    assert.deepEqual(pasted(), []);
  });

  it("fails and leaves no file when the image comes out empty", async () => {
    wlPaste();
    clipboard({ types: ["image/png"], data: { "image/png": "" } });
    const { clipboard: system } = onLinux();
    assert.equal((await system.read()).kind, "failed");
    assert.deepEqual(pasted(), []);
  });
});

describe("removing a pasted image", () => {
  it("removes the file the read wrote, and not one outside the paste folder", async () => {
    wlPaste();
    clipboard({ types: ["image/png"], data: { "image/png": PNG } });
    const { clipboard: system } = onLinux();
    const path = imagePath(await system.read());
    const outside = join(home, "keep.png");
    writeFileSync(outside, PNG);
    await system.discard(outside);
    assert.ok(existsSync(outside), "a file outside the paste folder was removed");
    await system.discard(path);
    assert.equal(existsSync(path), false);
    await system.discard(path);
  });
});

describe("sweeping the pictures a closed app left", () => {
  const folder = (): string => join(home, "tmp/chat-paste");
  const names = (dir: string): string[] => readdirSync(dir).sort();

  it("removes each paste-*.png under the app's paste folder and nothing else there or outside it", async () => {
    mkdirSync(folder(), { recursive: true });
    mkdirSync(join(home, "tmp/other"), { recursive: true });
    mkdirSync(join(folder(), "paste-dir.png"));
    for (const path of [
      join(folder(), "paste-1700-1.png"),
      join(folder(), "paste-1700-2.png"),
      join(folder(), "notes.txt"),
      join(folder(), "paste-1700-3.jpg"),
      join(folder(), "mine.png"),
      join(home, "tmp/paste-1.png"),
      join(home, "tmp/other/paste-1.png"),
      join(home, "paste-1.png"),
    ])
      writeFileSync(path, PNG);
    const target = join(root, "target.png");
    writeFileSync(target, PNG);
    symlinkSync(target, join(folder(), "paste-link.png"));
    await sweepPastedImages({ exec: (command, args = []) => run(command, args), appHome: () => home });
    assert.deepEqual(names(folder()), ["mine.png", "notes.txt", "paste-1700-3.jpg", "paste-dir.png", "paste-link.png"]);
    assert.ok(existsSync(target), "a file a link points to was removed");
    assert.deepEqual(
      names(join(home, "tmp")).filter((name) => name !== "chat-paste"),
      ["other", "paste-1.png"],
    );
    assert.ok(existsSync(join(home, "tmp/other/paste-1.png")));
    assert.ok(existsSync(join(home, "paste-1.png")));
  });

  it("keeps a picture this app read and that nothing has released yet, so another pane's start never removes a chip's file", async () => {
    wlPaste();
    clipboard({ types: ["image/png"], data: { "image/png": PNG } });
    const { clipboard: system } = onLinux();
    const kept = imagePath(await system.read());
    const released = imagePath(await system.read());
    writeFileSync(join(home, "tmp/chat-paste/paste-1-1.png"), PNG);
    await system.discard(released);
    await sweepPastedImages({ exec: (command, args = []) => run(command, args), appHome: () => home });
    assert.deepEqual(pasted(), [kept.slice(kept.lastIndexOf("/") + 1)]);
  });

  it("does nothing, and does not reject, when the folder is missing or the programs cannot run", async () => {
    await sweepPastedImages({ exec: (command, args = []) => run(command, args), appHome: () => home });
    await sweepPastedImages({
      exec: async () => {
        throw new Error("spawn find ENOENT");
      },
      appHome: () => home,
    });
    assert.deepEqual(pasted(), []);
  });
});

describe("reading the clipboard on macOS", () => {
  const INFO_PICTURE = "«class PNGf», 48213, TIFF picture, 91234, «class utf8», 4\n";
  const INFO_FILES = "«class furl», 112, «class PNGf», 2210, string, 9\n";
  const INFO_TEXT = "string, 12, «class utf8», 12\n";
  const INFO_FILES_WITH_ICON = "«class furl», 112, «class PNGf», 2210, TIFF picture, 8800, string, 9\n";
  const REFERENCES = ["file:///.file/id=6571367.4833", "file:///.file/id=6571367.4834"];

  type Asked = "info" | "write" | "files";
  type Reply = ExecResult | Error;
  /** A file URL Finder stored on the pasteboard, and the path it stands for, which is none once the file or its volume is gone. */
  type Stored = { url: string; path?: string };
  /** The pasteboard: the classes `clipboard info` lists and the file URLs Finder stores on it, which only NSURL turns into paths. */
  type Board = { info: string; stored: Stored[] };
  type Mac = { clipboard: SystemClipboard; calls: Call[]; board: Board; reply: Partial<Record<Asked, Reply>> };

  /** Which of the three scripts the adapter may run an `osascript` call is. */
  function askedBy(script: string): Asked {
    if (script.includes("clipboard info")) return "info";
    return script.includes("PNGf") && script.includes("write") ? "write" : "files";
  }

  function given(reply: Reply): ExecResult {
    if (reply instanceof Error) throw reply;
    return reply;
  }

  /** What the system prints for the listing script: the script itself runs, against a pasteboard that holds the stored URLs, and its last value is what `osascript` prints. */
  function listing(args: string[], board: Board): ExecResult {
    const nil = { isNil: () => true };
    const text = (value: string) => ({ isNil: () => false, value });
    const url = ({ url: stored, path }: Stored) => ({
      isNil: () => false,
      filePathURL: path === undefined ? nil : { isNil: () => false, path: text(path) },
      absoluteString: text(stored),
    });
    const items = {
      count: board.stored.length,
      objectAtIndex: (index: number) => ({ stringForType: () => text(board.stored[index]?.url ?? "") }),
    };
    const objc = {
      import: () => undefined,
      unwrap: (made: { value: string }) => made.value,
    };
    const dollar = {
      NSPasteboard: { generalPasteboard: { pasteboardItems: items } },
      NSURL: {
        URLWithString: (asked: { value: string }) =>
          url(board.stored.find((one) => one.url === asked.value) ?? { url: asked.value }),
      },
    };
    const source = args.filter((arg, at) => args[at - 1] === "-e" && arg !== "-e").join("\n");
    const printed: unknown = runInNewContext(source, { $: dollar, ObjC: objc });
    return answered(`${String(printed)}\n`);
  }

  /** What the system does for the script that writes the clipboard as a PNG: it converts a PNG or a TIFF, and fails for anything else. */
  function writing(args: string[], board: Board): ExecResult {
    const converts = args.join("\n").includes("«class PNGf»") && /«class (PNGf|TIFF)»|TIFF picture/.test(board.info);
    if (!converts) return answered("", 1, "Can't make some data into the expected type.");
    writeFileSync(args.at(-1) ?? "", PNG);
    return answered("");
  }

  /** An `osascript` that answers the three scripts the adapter may run from the pasteboard, or from `reply` where a case sets one; `mkdir` is the real one. */
  function onMac(info: string | Error): Mac {
    const calls: Call[] = [];
    const board: Board = { info: info instanceof Error ? "" : info, stored: [] };
    const reply: Mac["reply"] = info instanceof Error ? { info } : {};
    const exec = async (command: string, args: string[] = []): Promise<ExecResult> => {
      calls.push({ command, args });
      if (command === "mkdir") return run(command, args);
      assert.equal(command, "osascript");
      const script = args.join("\n");
      const asked = askedBy(script);
      const set = reply[asked];
      if (set !== undefined) return given(set);
      if (asked === "info") return answered(board.info);
      return asked === "files" ? listing(args, board) : writing(args, board);
    };
    return {
      clipboard: new SystemClipboard({ exec, platform: () => "macos", appHome: () => home, now: () => NOW }),
      calls,
      board,
      reply,
    };
  }

  const reasonOf = (content: ClipboardContent): string => (content.kind === "failed" ? content.reason : "");
  const wroteImage = (mac: Mac): boolean => mac.calls.some((call) => call.args.join("\n").includes("write"));

  it("writes the clipboard's PNG, which osascript is asked for by its class, to a file under the app's paste folder", async () => {
    const mac = onMac(INFO_PICTURE);
    const path = imagePath(await mac.clipboard.read());
    assert.match(path, new RegExp(`^${home}/tmp/chat-paste/[^/]+\\.png$`));
    assert.deepEqual(readFileSync(path), PNG);
    const writer = mac.calls.find((call) => call.args.join("\n").includes("write"));
    assert.ok(writer?.args.join("\n").includes("«class PNGf»"), "osascript was not asked for the PNG class");
    assert.equal(writer?.args.at(-1), path, "the file's path is not handed to the script as an argument");
  });

  for (const info of ["«class TIFF», 91234, string, 4\n", "TIFF picture, 91234, string, 4\n"]) {
    it(`writes a PNG for a clipboard that holds only a TIFF picture, listed as ${info.split(",")[0]}`, async () => {
      const mac = onMac(info);
      const path = imagePath(await mac.clipboard.read());
      assert.deepEqual(readFileSync(path), PNG);
      assert.match(path, new RegExp(`^${home}/tmp/chat-paste/[^/]+\\.png$`));
    });
  }

  it("returns the path each file Finder copied stands for, though Finder stores file references, and writes no image", async () => {
    const mac = onMac(INFO_FILES);
    mac.board.stored = [
      { url: REFERENCES[0] ?? "", path: "/Users/me/My Docs/a b.pdf" },
      { url: REFERENCES[1] ?? "", path: "/Users/me/c.txt" },
    ];
    assert.deepEqual(await mac.clipboard.read(), {
      kind: "files",
      paths: ["/Users/me/My Docs/a b.pdf", "/Users/me/c.txt"],
    });
    assert.deepEqual(pasted(), []);
    assert.equal(wroteImage(mac), false);
  });

  it("returns every copied file as a plain POSIX path or a file URL, and writes no image, though Finder also puts its icon on the clipboard", async () => {
    const mac = onMac(INFO_FILES);
    mac.reply.files = answered("/Users/me/My Docs/a b.pdf\nfile:///Users/me/c%20d.txt\n");
    assert.deepEqual(await mac.clipboard.read(), {
      kind: "files",
      paths: ["/Users/me/My Docs/a b.pdf", "/Users/me/c d.txt"],
    });
    assert.deepEqual(pasted(), []);
    assert.equal(wroteImage(mac), false);
  });

  it("attaches no chip and no picture for a Finder copy whose file is gone, and counts it so the notice shows, though Finder also lists its icon", async () => {
    const mac = onMac(INFO_FILES_WITH_ICON);
    mac.board.stored = [{ url: REFERENCES[0] ?? "" }];
    assert.deepEqual(await mac.clipboard.read(), { kind: "files", paths: [], unlocated: 1 });
    assert.equal(wroteImage(mac), false, "the file's icon was kept as a picture");
    assert.deepEqual(pasted(), []);
  });

  it("keeps the files a Finder copy still has, and counts the ones that are gone", async () => {
    const mac = onMac(INFO_FILES_WITH_ICON);
    mac.board.stored = [{ url: REFERENCES[0] ?? "", path: "/Users/me/a.pdf" }, { url: REFERENCES[1] ?? "" }];
    assert.deepEqual(await mac.clipboard.read(), { kind: "files", paths: ["/Users/me/a.pdf"], unlocated: 1 });
    assert.equal(wroteImage(mac), false);
  });

  it("attaches no file for a reference the listing could not resolve, counts it, and keeps the files it could", async () => {
    const mac = onMac(INFO_FILES);
    mac.reply.files = answered("/Users/me/a.pdf\nfile:///.file/id=6571367.4833\n/.file/id=6571367.4834\n");
    assert.deepEqual(await mac.clipboard.read(), { kind: "files", paths: ["/Users/me/a.pdf"], unlocated: 2 });
    assert.equal(wroteImage(mac), false, "the file's icon was kept as a picture");
  });

  it("attaches nothing when no copied file could be located, and does not fall back to the file's icon", async () => {
    const mac = onMac(INFO_FILES);
    mac.reply.files = answered(REFERENCES.join("\n") + "\n");
    assert.deepEqual(await mac.clipboard.read(), { kind: "files", paths: [], unlocated: 2 });
    assert.equal(wroteImage(mac), false);
    assert.deepEqual(pasted(), []);
  });

  it("is empty for a clipboard that holds only text", async () => {
    assert.deepEqual(await onMac(INFO_TEXT).clipboard.read(), { kind: "empty" });
  });

  it("is empty for a clipboard that holds nothing", async () => {
    assert.deepEqual(await onMac("").clipboard.read(), { kind: "empty" });
  });

  it("says osascript is not installed when it cannot start", async () => {
    const content = await onMac(new Error("spawn osascript ENOENT")).clipboard.read();
    assert.deepEqual(content, { kind: "failed", reason: "osascript is not installed" });
  });

  it("says osascript failed, with the reason, when it is rejected for a reason other than being missing", async () => {
    const content = await onMac(new Error("timed out after 15000 ms")).clipboard.read();
    assert.deepEqual(content, { kind: "failed", reason: "osascript failed: timed out after 15000 ms" });
  });

  it("says osascript failed, with what it said, when it exits non-zero", async () => {
    const mac = onMac("");
    mac.reply.info = answered("", 1, "execution error: not allowed");
    assert.deepEqual(await mac.clipboard.read(), {
      kind: "failed",
      reason: "osascript failed: execution error: not allowed",
    });
  });

  it("fails and leaves no file when writing the PNG fails", async () => {
    const mac = onMac(INFO_PICTURE);
    mac.reply.write = answered("", 1, "write failed");
    assert.equal(reasonOf(await mac.clipboard.read()), "osascript failed: write failed");
    assert.deepEqual(pasted(), []);
  });

  it("fails and leaves no file when the clipboard's picture cannot be made into a PNG", async () => {
    const mac = onMac(INFO_PICTURE);
    mac.reply.info = answered(INFO_PICTURE);
    mac.board.info = INFO_TEXT;
    assert.match(
      reasonOf(await mac.clipboard.read()),
      /^osascript failed: Can't make some data into the expected type/,
    );
    assert.deepEqual(pasted(), []);
  });

  it("fails when the copied-files script exits non-zero", async () => {
    const mac = onMac(INFO_FILES);
    mac.reply.files = answered("", 1, "no pasteboard");
    assert.equal(reasonOf(await mac.clipboard.read()), "osascript failed: no pasteboard");
  });
});

describe("reading the clipboard on a system the adapter does not know", () => {
  for (const platform of ["windows", undefined] as const) {
    it(`fails without running a program when the platform is ${String(platform)}`, async () => {
      const calls: Call[] = [];
      const exec = async (command: string, args: string[] = []): Promise<ExecResult> => {
        calls.push({ command, args });
        return { code: 0, stdout: "", stderr: "" };
      };
      const content = await new SystemClipboard({
        exec,
        platform: () => platform,
        appHome: () => home,
        now: () => NOW,
      }).read();
      assert.equal(content.kind, "failed");
      assert.deepEqual(calls, []);
    });
  }
});
