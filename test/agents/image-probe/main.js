// A mod that draws `image()` for each path it is given and, for a job named in its props, measures how a mod can put an
// image file where `image()` draws it. One JSON line per record, appended to LOG; each copy tags its lines with `copy`.
//
// Props:
//   cells   [{label, path}]: one cell per entry, a label over the picture `image(path)` draws.
//   watch   an absolute path of a JSON file holding the same list; it is read every WATCH_MS and replaces `cells` when its
//           text changes, so a harness can change what the copy draws without starting another one.
//   job     "write-routes" or "pull-remote": runs once when the copy starts (see below), then logs `job-done`.
//   src, sha256         write-routes and pull-remote: the big picture's path and its SHA-256, to compare what was written.
//   medium, mediumSha   write-routes: a picture whose base64 text fits one `writeTextFile` call, and its SHA-256.
//   machine, remote, remoteMedium   pull-remote: the machine's name as `hc machine ls` gives it, and the big and the medium
//                       picture's paths on it (the SHA-256s are the same as here).
//
// Records:
//   init            props() once per copy
//   tick            the number the header shows, each time it changes (every TICK_MS the copy draws again)
//   cells           the cells the copy draws, each time they change
//   arg-size        write-routes: what `exec` did with one argument (or several) of a given size
//   write-text      write-routes: what `writeTextFile` did with a text of a given size
//   write-text-*    write-routes: relative paths, an existing file, a missing folder, and bytes outside ASCII
//   hc-file-write   write-routes: what `hc file write` does through `hc()`, which has no stdin
//   bytes-via-file  write-routes and pull-remote: the picture's bytes as base64 text, written with `writeTextFile` and
//                   decoded by a program, each step timed and the result compared to the SHA-256
//   bytes-via-chunked-files  the same, with the text split over several files and decoded together
//   bytes-via-args  write-routes: the same, with the text passed as `exec` arguments in chunks
//   job-done        the job's last record
import { View, div, image } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { appHome, checking, exec, hc, props, readTextFile, writeTextFile } from "herdr";

const LOG = "/tmp/image-probe.log";
const WATCH_MS = 400;
const TICK_MS = 500;
const CELL_WIDTH = 176;
const PICTURE_WIDTH = 160;
const PICTURE_HEIGHT = 100;
const CACHE = "cache/chat-images";
// Linux refuses one argument over 128 KiB, the NUL that ends it included.
const ARG_LIMIT = 131072;
// A multiple of 4, so each slice of a base64 text decodes on its own.
const CHUNK_CHARS = 98304;
// writeTextFile takes at most 1 MiB; a multiple of 4 under it, so each file of a base64 text decodes on its own.
const FILE_CHUNK_CHARS = 1000000;
const KIB = 1024;
const MIB = KIB * KIB;

/** One line of the log, appended with a shell so it works wherever the app runs. */
function log(copy, what, data) {
  const line = JSON.stringify({ at: Date.now(), copy, what, ...data });
  return exec("sh", ["-c", 'printf "%s\\n" "$1" >> "$2"', "sh", line, LOG]);
}

/** What a call that may reject answered: its result, or the message it was refused with. */
async function attempt(call) {
  try {
    return { ok: true, value: await call() };
  } catch (error) {
    return { ok: false, error: String(error && error.message ? error.message : error).slice(0, 300) };
  }
}

/** What an exec result shows: its code and the start of its output, on one line. */
function shown(result) {
  if (!result.ok) return { rejected: result.error };
  const { code, stdout, stderr } = result.value;
  return { code, stdout: stdout.trim().slice(0, 200), stderr: stderr.trim().slice(0, 200) };
}

/** Milliseconds since the call began. */
function since(started) {
  return Date.now() - started;
}

/** The SHA-256 of a file on this computer, or null. */
async function sha256Of(path) {
  const result = await attempt(() => exec("sha256sum", [path]));
  return result.ok && result.value.code === 0 ? result.value.stdout.split(" ")[0] : null;
}

/** The bytes a job writes, as base64 text a mod can hold: a program on `machine` (or here) prints them. */
async function readAsBase64(path, machine) {
  const options = machine ? { on: machine, timeout: 120000 } : { timeout: 120000 };
  const result = await exec("base64", ["-w0", path], options);
  if (result.code !== 0) throw new Error(`base64 exited ${result.code}: ${result.stderr.trim()}`);
  return result.stdout;
}

export default class ImageProbe extends View {
  copy = Math.random().toString(36).slice(2, 6);
  cells = [];
  watched = "";
  tick = 0;

  init(viewProps, cx) {
    const given = props() ?? {};
    this.cells = Array.isArray(given.cells) ? given.cells : [];
    void log(this.copy, "init", { props: { ...given, cells: undefined }, cells: this.cells.length });
    void log(this.copy, "cells", { cells: this.cells });
    cx.timer.every(TICK_MS, () => {
      this.tick += 1;
      void log(this.copy, "tick", { tick: this.tick });
      cx.notify();
    });
    if (typeof given.watch === "string") cx.timer.every(WATCH_MS, () => void this.watch(given.watch, cx));
    if (typeof given.job === "string" && !checking()) cx.spawn(async () => this.runJob(given));
  }

  async watch(file, cx) {
    const text = await readTextFile(file);
    if (text === null || text === this.watched) return;
    this.watched = text;
    this.cells = JSON.parse(text).cells ?? [];
    void log(this.copy, "cells", { cells: this.cells });
    cx.notify();
  }

  async runJob(given) {
    if (given.job === "write-routes") await this.writeRoutes(given);
    else if (given.job === "pull-remote") await this.pullRemote(given);
    await log(this.copy, "job-done", { job: given.job });
  }

  /** How a mod writes a file from bytes it holds, and the sizes where each route stops. */
  async writeRoutes(given) {
    await this.argLimits();
    await this.textSizes();
    await this.textEdges();
    await this.hcFileWrite();
    await this.bytesViaFile({
      label: "medium",
      source: given.medium,
      sha256: given.mediumSha,
      dest: `${CACHE}/route-medium.png`,
    });
    await this.bytesViaFile({
      label: "big",
      source: given.src,
      sha256: given.sha256,
      dest: `${CACHE}/route-big-file.png`,
    });
    await this.bytesViaChunkedFiles({
      label: "big",
      source: given.src,
      sha256: given.sha256,
      dest: `${CACHE}/route-chunked.png`,
    });
    await this.bytesViaArgs({ label: "big", source: given.src, sha256: given.sha256, dest: `${CACHE}/route-args.png` });
  }

  /** What `exec` does with one argument of each size, and with several of the largest one that passes. */
  async argLimits() {
    const tell = (what, data) => log(this.copy, what, data);
    for (const size of [KIB, 64 * KIB, ARG_LIMIT - 1, ARG_LIMIT, ARG_LIMIT + 1, 256 * KIB, MIB]) {
      const result = await attempt(() => exec("sh", ["-c", 'printf %s "$1" | wc -c', "sh", "x".repeat(size)]));
      await tell("arg-size", { arguments: 1, size, ...shown(result) });
    }
    for (const count of [4, 16, 40]) {
      const argv = Array.from({ length: count }, () => "x".repeat(ARG_LIMIT - 1));
      const result = await attempt(() => exec("sh", ["-c", "echo $#", "sh", ...argv]));
      await tell("arg-size", {
        arguments: count,
        size: ARG_LIMIT - 1,
        total: count * (ARG_LIMIT - 1),
        ...shown(result),
      });
    }
  }

  /** What `writeTextFile` does with a text of each size. */
  async textSizes() {
    const folder = `${appHome()}/${CACHE}`;
    const tell = (what, data) => log(this.copy, what, data);
    for (const size of [KIB, MIB, 4 * MIB, 8 * MIB, 16 * MIB]) {
      const path = `${folder}/write-${size}.txt`;
      const started = Date.now();
      const written = await attempt(() => writeTextFile(path, "x".repeat(size), null));
      const ms = since(started);
      const length = written.ok ? shown(await attempt(() => exec("wc", ["-c", path]))) : null;
      await tell("write-text", { size, ms, ...(written.ok ? { written: true, length } : { rejected: written.error }) });
    }
  }

  /** What `writeTextFile` does with a missing folder, a relative path, an existing file and bytes outside ASCII. */
  async textEdges() {
    const home = appHome();
    const folder = `${home}/${CACHE}`;
    const tell = (what, data) => log(this.copy, what, data);
    const missing = `${home}/probe-new-folder/inside/new.txt`;
    const inMissing = await attempt(() => writeTextFile(missing, "text", null));
    const listed = await attempt(() => exec("ls", ["-la", `${home}/probe-new-folder/inside`]));
    await tell("write-text-missing-folder", {
      path: missing,
      ...(inMissing.ok ? { written: true } : { rejected: inMissing.error }),
      listing: shown(listed),
    });

    const relative = await attempt(() => writeTextFile(`${CACHE}/relative-write-probe.txt`, "relative", null));
    const found = await attempt(() =>
      exec("sh", [
        "-c",
        'cd /; find / -name relative-write-probe.txt -not -path "/proc/*" 2>/dev/null; echo "cwd of exec: $(pwd)"; echo "home: $1"',
        "sh",
        home,
      ]),
    );
    await tell(
      "write-text-relative",
      relative.ok ? { written: true, found: shown(found) } : { rejected: relative.error, found: shown(found) },
    );

    const again = `${folder}/overwrite.txt`;
    const first = await attempt(() => writeTextFile(again, "one", null));
    const second = await attempt(() => writeTextFile(again, "two", null));
    const third = await attempt(() => writeTextFile(again, "three", "one"));
    const content = await attempt(() => readTextFile(again));
    await tell("write-text-existing", {
      first: first.ok ? "written" : first.error,
      secondWithNull: second.ok ? "written" : second.error,
      thirdWithExpected: third.ok ? "written" : third.error,
      content: content.ok ? content.value : content.error,
    });

    const bytesPath = `${folder}/outside-ascii.bin`;
    const wrote = await attempt(() => writeTextFile(bytesPath, "\u00ff\u0080", null));
    const hex = await attempt(() => exec("od", ["-An", "-tx1", bytesPath]));
    await tell("write-text-bytes", {
      text: "U+00FF U+0080",
      written: wrote.ok,
      hex: shown(hex),
      ...(wrote.ok ? {} : { rejected: wrote.error }),
    });
  }

  /** What `hc file write` makes through `hc()`, which gives it no stdin. */
  async hcFileWrite() {
    const hcPath = `${appHome()}/${CACHE}/hc-file-write.bin`;
    const started = Date.now();
    const viaHc = await attempt(() => hc(["file", "write", "--json", hcPath]));
    const size = await attempt(() => exec("wc", ["-c", hcPath]));
    await log(this.copy, "hc-file-write", { ms: since(started), hc: shown(viaHc), file: shown(size) });
  }

  /**
   * The picture's bytes as base64 text in one file, then decoded by a program: the steps and what they cost.
   * `spec`: {label, source, machine?, sha256, dest}, `dest` relative to the app's folder.
   */
  async bytesViaFile(spec) {
    const home = appHome();
    const staging = `${home}/${CACHE}/staging-${this.copy}-${spec.label}.b64`;
    const tell = (data) =>
      log(this.copy, "bytes-via-file", { label: spec.label, machine: spec.machine ?? null, ...data });
    const begun = Date.now();
    let step = Date.now();
    const read = await attempt(() => readAsBase64(spec.source, spec.machine));
    if (!read.ok) return tell({ rejected: read.error });
    const readMs = since(step);
    step = Date.now();
    const written = await attempt(() => writeTextFile(staging, read.value, null));
    if (!written.ok) return tell({ text: read.value.length, readMs, rejected: written.error });
    const writeMs = since(step);
    step = Date.now();
    const decoded = await attempt(() =>
      exec("sh", ["-c", 'base64 -d "$1" > "$2" && rm "$1"', "sh", staging, `${home}/${spec.dest}`]),
    );
    const decodeMs = since(step);
    const sha = await sha256Of(`${home}/${spec.dest}`);
    return tell({
      text: read.value.length,
      readMs,
      writeMs,
      decodeMs,
      totalMs: since(begun),
      decoded: shown(decoded),
      dest: spec.dest,
      sha256: sha,
      same: sha !== null && sha === spec.sha256,
    });
  }

  /** The same, with the text split over files `writeTextFile` takes, and one program decoding them together. */
  async bytesViaChunkedFiles(spec) {
    const home = appHome();
    const tell = (data) =>
      log(this.copy, "bytes-via-chunked-files", { label: spec.label, machine: spec.machine ?? null, ...data });
    const begun = Date.now();
    const read = await attempt(() => readAsBase64(spec.source, spec.machine));
    if (!read.ok) return tell({ rejected: read.error });
    const readMs = since(begun);
    const parts = [];
    let step = Date.now();
    for (let at = 0; at < read.value.length; at += FILE_CHUNK_CHARS) {
      const part = `${home}/${CACHE}/staging-${this.copy}-${spec.label}-${parts.length}.b64`;
      const written = await attempt(() => writeTextFile(part, read.value.slice(at, at + FILE_CHUNK_CHARS), null));
      if (!written.ok) return tell({ text: read.value.length, readMs, parts: parts.length, rejected: written.error });
      parts.push(part);
    }
    const writeMs = since(step);
    step = Date.now();
    const decoded = await attempt(() =>
      exec("sh", [
        "-c",
        'dest=$1; shift; cat "$@" | base64 -d > "$dest" && rm "$@"',
        "sh",
        `${home}/${spec.dest}`,
        ...parts,
      ]),
    );
    const decodeMs = since(step);
    const sha = await sha256Of(`${home}/${spec.dest}`);
    return tell({
      text: read.value.length,
      readMs,
      writeMs,
      decodeMs,
      totalMs: since(begun),
      files: parts.length,
      chunkChars: FILE_CHUNK_CHARS,
      decoded: shown(decoded),
      dest: spec.dest,
      sha256: sha,
      same: sha !== null && sha === spec.sha256,
    });
  }

  /** The same bytes as base64 text passed to `exec` in chunks, appended to the file one program run at a time. */
  async bytesViaArgs(spec) {
    const home = appHome();
    const target = `${home}/${spec.dest}`;
    const tell = (data) => log(this.copy, "bytes-via-args", { label: spec.label, ...data });
    const begun = Date.now();
    const read = await attempt(() => readAsBase64(spec.source, null));
    if (!read.ok) return tell({ rejected: read.error });
    await exec("rm", ["-f", target]);
    let runs = 0;
    for (let at = 0; at < read.value.length; at += CHUNK_CHARS) {
      const chunk = read.value.slice(at, at + CHUNK_CHARS);
      const result = await attempt(() => exec("sh", ["-c", 'printf %s "$1" | base64 -d >> "$2"', "sh", chunk, target]));
      runs += 1;
      if (!result.ok || result.value.code !== 0) return tell({ runs, failedAt: at, ...shown(result) });
    }
    const sha = await sha256Of(target);
    return tell({
      text: read.value.length,
      chunkChars: CHUNK_CHARS,
      runs,
      totalMs: since(begun),
      dest: spec.dest,
      sha256: sha,
      same: sha !== null && sha === spec.sha256,
    });
  }

  /** A picture on a machine, read there by a program, written here by the same steps: one text file, then chunked files. */
  async pullRemote(given) {
    const where = await attempt(() =>
      exec("sh", ["-c", 'echo "home=$HOME"; ls -l "$1"', "sh", given.remote], { on: given.machine }),
    );
    await log(this.copy, "pull-remote-where", { machine: given.machine, ...shown(where) });
    await this.bytesViaFile({
      label: "remote-medium",
      source: given.remoteMedium,
      machine: given.machine,
      sha256: given.mediumSha,
      dest: `${CACHE}/remote-medium.png`,
    });
    await this.bytesViaChunkedFiles({
      label: "remote-big",
      source: given.remote,
      machine: given.machine,
      sha256: given.sha256,
      dest: `${CACHE}/remote-big.png`,
    });
  }

  cell(entry) {
    return v_flex()
      .id(`cell-${entry.label}`)
      .w(CELL_WIDTH)
      .flex_shrink_0()
      .p(6)
      .gap(4)
      .child(div().text_size(11).child(entry.label))
      .child(image(entry.path).w(PICTURE_WIDTH).h(PICTURE_HEIGHT));
  }

  render() {
    return v_flex()
      .id("image-probe")
      .size_full()
      .p(8)
      .gap(8)
      .child(div().text_size(11).child(`image probe ${this.copy}, draw ${this.tick}`))
      .child(
        h_flex()
          .flex_wrap()
          .gap(8)
          .children(this.cells.map((entry) => this.cell(entry))),
      );
  }
}
