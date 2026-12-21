import { resolveFormatter, runFormatter, type Formatter } from "#format/formatters.ts";
import { REMOTE_EDIT_LIMIT, writeRemoteText } from "#editor/remote-write.ts";
import type { Exec } from "@herdr-ade/kernel";
import { Buffer } from "buffer";

export const LIMIT = 1048576;

export type Host = {
  readTextFile(path: string, options?: { on?: string | null }): Promise<string | null>;
  writeTextFile(path: string, text: string, expected: string | null): Promise<null>;
  exec: Exec;
};

export type Status =
  | { kind: "loading" }
  | { kind: "editable" }
  | { kind: "readonly"; message: string }
  | { kind: "unavailable"; message: string };

export type Conflict = { disk: string | null };

type Opened = { status: Status; snapshot: string; target: string };

const KIND_PROBE = 'if [ -d "$1" ]; then echo dir; elif [ -e "$1" ]; then echo file; else echo missing; fi';

/**
 * Why a text read from another machine cannot be edited there, or undefined when it can: it must survive the round trip as
 * UTF-8 (a U+FFFD means bytes were lost) and fit in the arguments of one command.
 */
function remoteBlocker(text: string): string | undefined {
  if (text.includes("�")) return "Not valid UTF-8 · read-only";
  if (Buffer.from(text, "utf8").length > REMOTE_EDIT_LIMIT)
    return "File too large to edit on another machine · read-only";
  return undefined;
}

/** The text the pane should now show: what a save wrote, only when it differs from what was sent and the pane was not edited since. */
export function textToShow(sent: string, current: string, written: string | undefined): string | undefined {
  return written !== undefined && written !== sent && current === sent ? written : undefined;
}

/** One file's open, save and conflict state; the text being edited lives in the view and is passed in. */
export class EditorDocument {
  status: Status = { kind: "loading" };
  snapshot = "";
  conflict: Conflict | undefined;
  failure: string | undefined;
  /** Why the last save wrote the text as typed instead of formatted; undefined when it was formatted or no formatter applies. */
  notice: string | undefined;
  private formatter: Formatter | undefined;
  private target: string;
  private saving = false;
  private generation = 0;
  private readonly host: Host;
  private readonly path: string;
  private readonly on: string | null;

  constructor(host: Host, path: string, on: string | null = null) {
    this.host = host;
    this.path = path;
    this.on = on;
    this.target = path;
  }

  /** Dirty exactly while an editable file's text differs from the last text read or saved. */
  dirty(text: string): boolean {
    return this.status.kind === "editable" && text !== this.snapshot;
  }

  async open(): Promise<void> {
    const generation = ++this.generation;
    this.status = { kind: "loading" };
    this.snapshot = "";
    this.conflict = undefined;
    this.failure = undefined;
    this.notice = undefined;
    this.formatter = undefined;
    this.saving = false;
    const opened = await this.classify();
    if (generation !== this.generation) return;
    this.status = opened.status;
    this.snapshot = opened.snapshot;
    this.target = opened.target;
    if (opened.status.kind === "editable") {
      const formatter = await resolveFormatter(this.host, opened.target).catch(() => undefined);
      if (generation === this.generation) this.formatter = formatter;
    }
  }

  /** The text this call wrote, or undefined when nothing was written (no edits, a save already running, a failure, a conflict). */
  async save(text: string): Promise<string | undefined> {
    if (this.status.kind !== "editable" || this.saving || this.conflict) return undefined;
    return this.guarded(async (generation) => {
      if (text !== this.snapshot) return this.write(await this.format(text), this.snapshot, generation);
      const disk = await this.readDisk();
      if (generation === this.generation && disk !== undefined && disk !== this.snapshot) this.conflict = { disk };
      return undefined;
    });
  }

  /** The text this call wrote, or undefined when nothing was written. */
  async overwrite(text: string): Promise<string | undefined> {
    const conflict = this.conflict;
    if (this.status.kind !== "editable" || this.saving || !conflict) return undefined;
    return this.guarded(async (generation) => this.write(await this.format(text), conflict.disk, generation));
  }

  /**
   * Whether a file opened from another machine can be made editable: it was opened read-only only for being on another machine,
   * so its text can travel to that machine and back unchanged.
   *
   * @returns {boolean} True for a read-only document of another machine whose text fits and holds no lost bytes.
   */
  canUnlock(): boolean {
    return this.status.kind === "readonly" && !!this.on && remoteBlocker(this.snapshot) === undefined;
  }

  /**
   * Makes a file opened from another machine editable, when its text can travel to that machine and back unchanged.
   *
   * @returns {boolean} True when the document is now editable; false, with nothing changed, for any other document.
   */
  unlock(): boolean {
    if (!this.canUnlock()) return false;
    this.status = { kind: "editable" };
    return true;
  }

  /** Whether another program may be given this file: a file on this machine that is editable, or read-only and so has nothing to save. */
  canHandOff(): boolean {
    return !this.on && (this.status.kind === "editable" || this.status.kind === "readonly");
  }

  /**
   * Saves the pane's text, then says whether another program may open the file: only when the disk then holds exactly the pane's text.
   * `shown` is the text the pane should now show when the save wrote a different one (formatted) and the pane was not edited meanwhile;
   * `current` reads the pane's text after the save.
   */
  async handOff(
    text: string,
    current: () => string = () => text,
  ): Promise<{ open: boolean; shown: string | undefined }> {
    const closed = { open: false, shown: undefined };
    if (!this.canHandOff()) return closed;
    if (this.status.kind === "readonly") return { open: true, shown: undefined };
    if (this.saving || this.conflict) return closed;
    const written = await this.save(text);
    if (this.conflict || this.failure !== undefined) return closed;
    const shown = textToShow(text, current(), written);
    return { open: !this.dirty(shown ?? current()), shown };
  }

  private async guarded(work: (generation: number) => Promise<string | undefined>): Promise<string | undefined> {
    const generation = this.generation;
    this.saving = true;
    this.failure = undefined;
    this.notice = undefined;
    try {
      return await work(generation);
    } finally {
      if (generation === this.generation) this.saving = false;
    }
  }

  /** The text to write: formatted when the project has a formatter and it succeeds, otherwise exactly as typed with a notice saying why. */
  private async format(text: string): Promise<string> {
    const formatter = this.formatter;
    if (!formatter) return text;
    try {
      return await runFormatter(this.host, formatter, text);
    } catch (error) {
      this.notice = `Saved without formatting (${formatter.name}): ${error instanceof Error ? error.message : String(error)}`;
      return text;
    }
  }

  /** Writes where the file lives: on its machine through exec, or here through the host's guarded write; rejects when the file is not what was expected or cannot be written. */
  private async store(text: string, expected: string | null): Promise<void> {
    if (!this.on) {
      await this.host.writeTextFile(this.target, text, expected);
      return;
    }
    const result = await writeRemoteText(this.host.exec, { machine: this.on, path: this.target, text, expected });
    if (result === "conflict") throw new Error("the file changed since it was read");
  }

  private async write(text: string, expected: string | null, generation: number): Promise<string | undefined> {
    let failure: unknown;
    try {
      await this.store(text, expected);
    } catch (error) {
      failure = error;
    }
    if (failure === undefined) return this.saved(text, generation);
    const disk = await this.readDisk();
    if (generation !== this.generation) return undefined;
    if (disk === text) return this.saved(text, generation);
    if (disk !== undefined && disk !== expected) this.conflict = { disk };
    else this.failure = `Could not save: ${failure instanceof Error ? failure.message : String(failure)}`;
    return undefined;
  }

  private saved(text: string, generation: number): string | undefined {
    if (generation !== this.generation) return undefined;
    this.snapshot = text;
    this.conflict = undefined;
    return text;
  }

  private readDisk(): Promise<string | null | undefined> {
    return this.host.readTextFile(this.target, { on: this.on }).catch(() => undefined);
  }

  /** The real path a write goes to, or undefined when a local path cannot be resolved: such a path is never written, so a link is never replaced. */
  private async resolve(): Promise<string | undefined> {
    if (this.on) return this.path;
    const real = await this.host.exec("realpath", [this.path]).catch(() => undefined);
    const resolved = real?.code === 0 ? real.stdout.replace(/\n$/, "") : "";
    return resolved || undefined;
  }

  private async classify(): Promise<Opened> {
    const resolved = await this.resolve();
    const target = resolved ?? this.path;
    const unavailable = (message: string): Opened => ({
      status: { kind: "unavailable", message },
      snapshot: "",
      target,
    });
    let text: string | null;
    try {
      text = await this.host.readTextFile(target, { on: this.on });
    } catch {
      return unavailable(await this.unreadable(target));
    }
    if (text === null) return unavailable("File not found");
    if (text.includes("\0")) return unavailable("Binary file · not editable");
    const readonly = (message: string): Opened => ({ status: { kind: "readonly", message }, snapshot: text, target });
    if (this.on) return readonly(remoteBlocker(text) ?? "File on another machine · read-only");
    if (resolved === undefined) return readonly("Could not resolve the file path · read-only");
    if (text.includes("�")) return readonly("Not valid UTF-8 · read-only");
    const size = await this.host.exec("sh", ["-c", 'wc -c < "$1"', "editor", target]).catch(() => undefined);
    const bytes = size?.code === 0 && /^\s*\d+\s*$/.test(size.stdout) ? Number(size.stdout) : Infinity;
    if (bytes >= LIMIT) return readonly("File too large to edit safely · read-only");
    return { status: { kind: "editable" }, snapshot: text, target };
  }

  private async unreadable(target: string): Promise<string> {
    if (this.on) return "Cannot open this file (too large or unreadable)";
    const probe = await this.host.exec("sh", ["-c", KIND_PROBE, "editor", target]).catch(() => undefined);
    const kind = probe?.code === 0 ? probe.stdout.trim() : "";
    if (kind === "dir") return "This path is a folder";
    if (kind === "missing") return "File not found";
    return "Cannot open this file (too large or unreadable)";
  }
}
