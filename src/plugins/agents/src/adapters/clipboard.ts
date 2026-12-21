// This computer's clipboard as the chat's input card reads it: the system's own tools, run through `exec` on this
// computer, never on another machine. A picture on the clipboard is written to a file of its own under the app's folder,
// which Herdr's `exec` can do only through a tool that writes it (a mod reads and writes text alone); copied files are
// returned by their paths.
import type { Exec } from "@herdr-ade/agent-port";
import type { ClipboardContent, PasteSource } from "#chat-view/composer.ts";

/** What the adapter needs of the app. */
export type ClipboardHost = {
  /** Runs a program on this computer. */
  exec: Exec;
  /** The system the app runs on; undefined when the window cannot say. */
  platform(): "linux" | "macos" | "windows" | undefined;
  /** The app's folder, an absolute path. */
  appHome(): string;
  /** The local time, in milliseconds since the epoch. */
  now(): number;
};

/** Where the pictures read off the clipboard are kept, relative to the app's folder. */
const PASTE_FOLDER = "tmp/chat-paste";
/** How long one tool may take, in milliseconds. */
const TOOL_TIMEOUT_MS = 15_000;

/** How a rejection of `exec` says that the program could not start, as opposed to a timeout or a refusal; Herdr's text is not documented, so this is the wording the helper runner also reads. */
const PROGRAM_NOT_FOUND = /ENOENT|not found|no such file|cannot find|can't find|os error [23]\b/i;
/** The class names `clipboard info` gives a TIFF picture, which `the clipboard as «class PNGf»` converts. */
const TIFF_PICTURE = /«class TIFF»|TIFF picture/;
/** What a Finder copy stores in place of a file's path: a file reference URL, which only NSURL turns into the path. */
const FILE_REFERENCE_PREFIX = "/.file/id=";

/** The pictures this process wrote and nothing has released, which the sweep at start leaves alone. */
const heldPictures = new Set<string>();

/** What the clipboard offers that a message can carry. */
type Kinds = { files: boolean; image: boolean };

/** How a run of a tool ended: its output, that the tool could not start, or why it failed. */
type Ran = { kind: "ok"; stdout: string } | { kind: "missing" } | { kind: "failed"; reason: string };

/** The files a list names: their absolute paths, and how many entries named a file that could not be located. */
type FileList = { paths: string[]; unlocated: number };

/** The answer of one step of a tool: its value, that the tool could not start, or why it failed. */
type Got<T> = { kind: "ok"; value: T } | { kind: "missing" } | { kind: "failed"; reason: string };

/** One system tool that can read the clipboard, in the steps the adapter takes. */
interface ClipboardTool {
  /** The tool's name, for what the card says. */
  readonly name: string;
  /** What the clipboard holds. */
  kinds(): Promise<Got<Kinds>>;
  /** The absolute paths of the copied files. */
  files(): Promise<Got<FileList>>;
  /** Writes the clipboard's PNG to `dest`, whose folder exists. */
  image(dest: string): Promise<Got<undefined>>;
}

const firstLine = (text: string): string | undefined =>
  text
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line !== "");

const failure = (name: string, why: string): { kind: "failed"; reason: string } => ({
  kind: "failed",
  reason: `${name} failed: ${why}`,
});

/**
 * Runs one program of a tool.
 *
 * @param {Exec} exec - Runs a program on this computer.
 * @param {string} name - The tool's name, which starts the reason of a failure.
 * @param {string} command - The program.
 * @param {string[]} args - Its arguments.
 * @returns {Promise<Ran>} What it printed; that it could not start; or why it was rejected or exited non-zero, which starts with the tool's name and "failed".
 */
async function run(exec: Exec, name: string, command: string, args: string[]): Promise<Ran> {
  try {
    const answer = await exec(command, args, { timeout: TOOL_TIMEOUT_MS });
    if (answer.code === 0) return { kind: "ok", stdout: answer.stdout };
    return failure(name, firstLine(answer.stderr) ?? `exited with code ${answer.code}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return PROGRAM_NOT_FOUND.test(message)
      ? { kind: "missing" }
      : failure(name, firstLine(message) ?? "it was rejected");
  }
}

/**
 * The absolute local paths a list of files names, one per line: a plain path, or a `file://` URI whose escapes are
 * decoded. A comment, a blank line, a URI of another host or scheme and a path that is not absolute are left out. A
 * Finder file reference (`/.file/id=…`, which is no path on disk) is counted and not returned.
 *
 * @param {string} text - The lines, as a `text/uri-list` or a tool's printed paths.
 * @returns {FileList} The paths, in order, and the number of file references.
 */
export function filesOfList(text: string): FileList {
  const files: FileList = { paths: [], unlocated: 0 };
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (line.trim() === "" || line.startsWith("#")) continue;
    const path = line.startsWith("/") ? line : pathOfFileUri(line.trim());
    if (path?.startsWith("/") !== true || path.includes("\0")) continue;
    if (path.startsWith(FILE_REFERENCE_PREFIX)) files.unlocated += 1;
    else files.paths.push(path);
  }
  return files;
}

function pathOfFileUri(uri: string): string | undefined {
  const match = /^file:\/\/([^/]*)(\/.*)$/i.exec(uri);
  if (match === null || (match[1] !== "" && match[1]?.toLowerCase() !== "localhost")) return undefined;
  try {
    return decodeURIComponent(match[2] ?? "");
  } catch {
    return undefined;
  }
}

/** Writes the tool's output to `$1`; the rest of the arguments are the tool and its own arguments. */
const SAVE_OUTPUT = [
  'dest=$1; shift; "$@" > "$dest" || exit $?',
  '[ -s "$dest" ] || { echo "the picture on the clipboard came out empty" >&2; exit 1; }',
].join("\n");

/** `wl-paste` and `xclip`: the clipboard's MIME types, then the data of one type. */
class MimeTool implements ClipboardTool {
  readonly name: string;
  private readonly exec: Exec;
  private readonly listTypes: string[];
  private readonly readType: (mime: string) => string[];
  /** What the tool says when the clipboard holds nothing, which is an empty clipboard and not a failure. */
  private readonly nothing: RegExp;

  /**
   * @param {Exec} exec - Runs a program on this computer.
   * @param {string} name - The program.
   * @param {{ listTypes: string[], readType: (mime: string) => string[], nothing: RegExp }} how - Its arguments to list the clipboard's types and to read one type, and what it says for an empty clipboard.
   */
  constructor(
    exec: Exec,
    name: string,
    how: { listTypes: string[]; readType: (mime: string) => string[]; nothing: RegExp },
  ) {
    this.exec = exec;
    this.name = name;
    this.listTypes = how.listTypes;
    this.readType = how.readType;
    this.nothing = how.nothing;
  }

  async kinds(): Promise<Got<Kinds>> {
    const ran = await run(this.exec, this.name, this.name, this.listTypes);
    if (ran.kind === "failed" && this.nothing.test(ran.reason))
      return { kind: "ok", value: { files: false, image: false } };
    if (ran.kind !== "ok") return ran;
    const types = new Set(ran.stdout.split("\n").map((type) => type.trim()));
    return { kind: "ok", value: { files: types.has("text/uri-list"), image: types.has("image/png") } };
  }

  async files(): Promise<Got<FileList>> {
    const ran = await run(this.exec, this.name, this.name, this.readType("text/uri-list"));
    return ran.kind === "ok" ? { kind: "ok", value: filesOfList(ran.stdout) } : ran;
  }

  async image(dest: string): Promise<Got<undefined>> {
    const ran = await run(this.exec, this.name, "sh", [
      "-c",
      SAVE_OUTPUT,
      "sh",
      dest,
      this.name,
      ...this.readType("image/png"),
    ]);
    return ran.kind === "ok" ? { kind: "ok", value: undefined } : ran;
  }
}

/** The AppleScript that writes the clipboard's PNG to the file whose path is its first argument. */
const WRITE_PNG = [
  "on run argv",
  "set handle to open for access (POSIX file (item 1 of argv)) with write permission",
  "try",
  "set eof handle to 0",
  "write (the clipboard as «class PNGf») to handle",
  "close access handle",
  "on error reason",
  "try",
  "close access handle",
  "end try",
  "error reason",
  "end try",
  "end run",
];

/**
 * The script that prints the path of each file on the clipboard, one per line, whatever their number. A Finder copy
 * stores a file reference URL (`file:///.file/id=…`), so each URL is read as an NSURL and turned into the file path URL
 * it stands for; a URL with no path (its file was deleted, or its volume ejected) is printed as it is, so the count of
 * files that could not be located includes it; an item that is no file URL is skipped.
 */
const LIST_FILE_URLS = [
  'ObjC.import("AppKit");',
  "const items = $.NSPasteboard.generalPasteboard.pasteboardItems;",
  "const paths = [];",
  "for (let i = 0; items && i < items.count; i += 1) {",
  '  const text = items.objectAtIndex(i).stringForType("public.file-url");',
  "  if (text.isNil()) continue;",
  "  const url = $.NSURL.URLWithString(text);",
  "  if (url.isNil()) continue;",
  "  const located = url.filePathURL;",
  "  paths.push(ObjC.unwrap(located.isNil() ? text : located.path));",
  "}",
  'paths.join("\\n");',
];

/** `osascript`: `clipboard info` names the classes on the clipboard (`«class furl»` for copied files, `«class PNGf»` for a PNG, `«class TIFF»` for a TIFF picture, which the PNG coercion converts). */
class MacTool implements ClipboardTool {
  readonly name = "osascript";
  private readonly exec: Exec;

  /** @param {Exec} exec - Runs a program on this computer. */
  constructor(exec: Exec) {
    this.exec = exec;
  }

  async kinds(): Promise<Got<Kinds>> {
    const ran = await run(this.exec, this.name, this.name, ["-e", "clipboard info"]);
    if (ran.kind !== "ok") return ran;
    return {
      kind: "ok",
      value: {
        files: ran.stdout.includes("«class furl»"),
        image: ran.stdout.includes("«class PNGf»") || TIFF_PICTURE.test(ran.stdout),
      },
    };
  }

  async files(): Promise<Got<FileList>> {
    const ran = await run(this.exec, this.name, this.name, [
      "-l",
      "JavaScript",
      ...LIST_FILE_URLS.flatMap((line) => ["-e", line]),
    ]);
    return ran.kind === "ok" ? { kind: "ok", value: filesOfList(ran.stdout) } : ran;
  }

  async image(dest: string): Promise<Got<undefined>> {
    const ran = await run(this.exec, this.name, this.name, [...WRITE_PNG.flatMap((line) => ["-e", line]), dest]);
    return ran.kind === "ok" ? { kind: "ok", value: undefined } : ran;
  }
}

/** The clipboard of this computer, read with `osascript` on macOS and with `wl-paste` or `xclip` on Linux. */
export class SystemClipboard implements PasteSource {
  private readonly host: ClipboardHost;
  private pastes = 0;

  /** @param {ClipboardHost} host - What the adapter reaches the system through. */
  constructor(host: ClipboardHost) {
    this.host = host;
  }

  /**
   * Reads the clipboard: copied files by their paths, else a picture written to a new file under the app's paste folder.
   * Files win over a picture because a file manager puts the file's icon on the clipboard beside the file.
   *
   * @returns {Promise<ClipboardContent>} The files, the picture's path, that there is nothing to attach, or why the clipboard could not be read; never rejects.
   */
  async read(): Promise<ClipboardContent> {
    const tools = this.tools();
    if (tools.length === 0)
      return failed(`Reading the clipboard is not supported on ${this.host.platform() ?? "this system"}`);
    let failure: string | undefined;
    for (const tool of tools) {
      const kinds = await tool.kinds();
      if (kinds.kind === "ok") return this.fetch(tool, kinds.value);
      if (kinds.kind === "failed") failure ??= kinds.reason;
    }
    const names = tools.map((tool) => tool.name);
    return failed(
      failure ??
        (names.length === 1 ? notInstalled(names[0] ?? "the tool") : `Neither ${names.join(" nor ")} is installed`),
    );
  }

  /**
   * Removes a picture `read` wrote. A path outside the paste folder is left alone.
   *
   * @param {string} path - The picture's absolute path.
   * @returns {Promise<void>} Settles once the file is gone or was never there; never rejects.
   */
  async discard(path: string): Promise<void> {
    if (!path.startsWith(`${this.folder()}/`) || path.includes("/../")) return;
    heldPictures.delete(path);
    await run(this.host.exec, "rm", "rm", ["-f", "--", path]);
  }

  private folder(): string {
    return `${this.host.appHome()}/${PASTE_FOLDER}`;
  }

  /** The tools to try, in order: Wayland's before X11's, which a Wayland session's X clipboard may not mirror. */
  private tools(): ClipboardTool[] {
    const exec = this.host.exec;
    switch (this.host.platform()) {
      case "macos":
        return [new MacTool(exec)];
      case "linux":
        return [
          new MimeTool(exec, "wl-paste", {
            listTypes: ["--list-types"],
            readType: (mime) => ["--type", mime],
            nothing: /nothing is copied/i,
          }),
          new MimeTool(exec, "xclip", {
            listTypes: ["-selection", "clipboard", "-t", "TARGETS", "-o"],
            readType: (mime) => ["-selection", "clipboard", "-t", mime, "-o"],
            nothing: /target TARGETS not available/i,
          }),
        ];
      default:
        return [];
    }
  }

  private async fetch(tool: ClipboardTool, kinds: Kinds): Promise<ClipboardContent> {
    if (kinds.files) {
      const files = await tool.files();
      if (files.kind === "failed") return failed(files.reason);
      if (files.kind === "ok" && (files.value.paths.length > 0 || files.value.unlocated > 0))
        return {
          kind: "files",
          paths: files.value.paths,
          ...(files.value.unlocated > 0 ? { unlocated: files.value.unlocated } : {}),
        };
    }
    return kinds.image ? this.saveImage(tool) : { kind: "empty" };
  }

  private async saveImage(tool: ClipboardTool): Promise<ClipboardContent> {
    this.pastes += 1;
    const dest = `${this.folder()}/paste-${this.host.now()}-${this.pastes}.png`;
    const made = await run(this.host.exec, "mkdir", "mkdir", ["-p", "--", this.folder()]);
    if (made.kind !== "ok") return failed(made.kind === "failed" ? made.reason : notInstalled("mkdir"));
    heldPictures.add(dest);
    const saved = await tool.image(dest);
    if (saved.kind === "ok") return { kind: "image", path: dest };
    await this.discard(dest);
    return failed(saved.kind === "failed" ? saved.reason : notInstalled(tool.name));
  }
}

const failed = (reason: string): ClipboardContent => ({ kind: "failed", reason });

const notInstalled = (name: string): string => `${name} is not installed`;

/**
 * Removes the `paste-*.png` files under the app's paste folder that an earlier run left, once at start. A picture this
 * process wrote and nothing released yet is kept, since a chip may hold it; nothing else in the folder, and nothing
 * outside it, is touched.
 *
 * @param {Pick<ClipboardHost, "exec" | "appHome">} host - Runs a program on this computer, and its app home.
 * @returns {Promise<void>} Settles once the files are gone or could not be listed; never rejects.
 */
export async function sweepPastedImages(host: Pick<ClipboardHost, "exec" | "appHome">): Promise<void> {
  const folder = `${host.appHome()}/${PASTE_FOLDER}`;
  const listed = await run(host.exec, "find", "find", [
    folder,
    "-maxdepth",
    "1",
    "-type",
    "f",
    "-name",
    "paste-*.png",
    "-print0",
  ]);
  if (listed.kind !== "ok") return;
  const left = listed.stdout.split("\0").filter((path) => path.startsWith(`${folder}/`) && !heldPictures.has(path));
  if (left.length > 0) await run(host.exec, "rm", "rm", ["-f", "--", ...left]);
}
