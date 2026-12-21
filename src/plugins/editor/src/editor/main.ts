// An editable text file pane: syntax colors, line numbers, folding, Cmd+S, and no silent overwrite of a file that changed on disk.
import { View, div, image, svg } from "gpui-kit";
import type { Context, AsyncContext, Element, FocusHandle, KeyEvent, ScrollWheelEvent } from "gpui-kit";
import { v_flex, h_flex, Button, Editor, EditorState, TextView } from "gpui-base";
import { writeFile } from "fs/promises";
import { runHost, hostExec, hostReadTextFile, hostWriteTextFile } from "#adapters/host.ts";
import {
  initialViewer,
  svgSize,
  viewerKey,
  viewerStep,
  wheelZoom,
  type Size,
  type ViewerAction,
  type ViewerKey,
  type ViewerSizes,
  type ViewerState,
} from "./viewer.ts";
import { EditorDocument, textToShow } from "./document.ts";
import {
  baseName,
  editorFontSize,
  initialView,
  isMarkdown,
  languageFor,
  syntaxColors,
  type FileView,
} from "./language.ts";
import { isImage, previewName, splitFrontmatter, splitMermaid, type Segment } from "./preview.ts";
import { fetchRemoteImage } from "./remote-image.ts";
import { createDiagramRenderer, diagramLabel, diagramNames, type DiagramResult } from "./mermaid.ts";
import { routePane, isLocalPane, localMachines, machineToReach, type Claims } from "./routing.ts";
import { UNSAVED_KEY, nextUnsaved, type UnsavedEntry } from "../kernel/unsaved.ts";

type Colors = Record<string, string>;
type Hex = `#${string}`;
type DiagramState = { kind: "pending" } | DiagramResult;
type DiagramJob = { key: string; source: string; palette: Colors; fontFamily: string };
/** A diagram's viewer: where its picture is, how big it is, and the box that shows it. */
type Viewer = {
  state: ViewerState;
  natural: Size | undefined;
  viewport: Size;
  measured: boolean;
  focus: FocusHandle | undefined;
  wheel: number;
};
/** What a viewer draws and acts on; `full` is the full screen window; `index` is the block's place among the file's segments. */
type ViewerTarget = { index: number; path: string; source: string; label: string; full: boolean };

/** The tallest a diagram's box grows in the preview before its picture is clipped. */
const PREVIEW_MAX_HEIGHT = 480;
const PREVIEW_MIN_HEIGHT = 48;
const FULL_SCREEN_SHARE = 0.8;

const hex = (t: Colors, name: string): Hex => {
  const v = t[name];
  return v?.startsWith("#") ? (v as Hex) : "#808080";
};

/** The theme colors a diagram is drawn with; only these, so an unrelated color change never redraws. */
const DIAGRAM_COLORS = ["background", "raised", "surface", "border", "foreground", "dim"];
const diagramPalette = (t: Colors): Colors =>
  Object.fromEntries(DIAGRAM_COLORS.flatMap((name) => (t[name]?.startsWith("#") ? [[name, t[name]]] : [])));

export default class Editing extends View {
  private doc = new EditorDocument(
    { readTextFile: hostReadTextFile, writeTextFile: hostWriteTextFile, exec: hostExec },
    "",
  );
  private path = "";
  private on: string | null = null;
  /** The machines that run on this computer, once asked of herdr-core. */
  private local: ReadonlySet<string> | undefined;
  private code: EditorState | undefined;
  private view: FileView = "source";
  /** The app-home-relative copy of an opened image, once made. */
  private picture: string | undefined;
  /** Why an image is not shown. */
  private pictureNotice: string | undefined;
  /** What each diagram in the preview shows, by the name of its picture (which covers theme and source). */
  private diagrams = new Map<string, DiagramState>();
  /** Diagrams not yet drawn; only one is drawn at a time. */
  private drawQueue: DiagramJob[] = [];
  /** The picture name of the diagram being drawn. */
  private drawing: string | undefined;
  /** Set from the moment a drawing loop is started until it ends, so a second loop never starts. */
  private looping = false;
  private readonly drawDiagram = (source: string, palette: Colors, fontFamily: string): Promise<DiagramResult> =>
    createDiagramRenderer({ appHome: runHost({ verb: "appHome" }), exec: hostExec, write: hostWriteTextFile })(
      source,
      palette,
      fontFamily,
    );
  /** The viewer of each drawn diagram, by the block's place in the file and the name of its picture, so identical blocks stay apart. */
  private viewers = new Map<string, Viewer>();
  /** The full screen window's focus target, made in `init`. */
  private shownFocus: FocusHandle | undefined;
  /** The diagram a full screen window shows; set only when this copy was opened as that window. */
  private shown: { path: string; source: string; label: string } | undefined;
  /** The id of the window overlay this copy is, so it can close itself. */
  private overlay: string | undefined;
  private pane: string | undefined;
  /** The pane and entry this copy last published as unsaved (none when the pane's file was saved), so an unchanged state is never written again. */
  private published: { pane: string; entry: UnsavedEntry | undefined } | undefined;
  private generation = 0;
  private handingOff = false;
  private readonly token = Math.random().toString(36).slice(2);

  override init(_props: unknown, cx: AsyncContext): void {
    const given = runHost({ verb: "props" }) as
      | { path?: string; on?: string | null; role?: string; overlay?: string; source?: string; label?: string }
      | undefined;
    if (given?.role === "diagram") {
      this.overlay = given.overlay;
      this.shown = { path: given.path ?? "", source: given.source ?? "", label: given.label ?? "" };
      this.shownFocus = cx.focus_handle();
      this.shownFocus.focus();
      return;
    }
    this.path = given?.path ?? "";
    this.on = given?.on ?? null;
    // Set once per pane, so a Reload keeps the view the owner chose.
    this.view = initialView(this.path);
    try {
      cx.bind_keys([{ keystroke: "cmd-s", action: "editor-save", context: "EditorPane" }]);
    } catch {
      /* another copy bound it */
    }
    this.settle();
    void this.open(cx);
    cx.spawn(async (cx) => {
      for (;;) {
        const command = await runHost({ verb: "nextCommand" });
        this.settle();
        if (!this.active()) continue;
        this.dispatch(command, cx);
      }
    });
  }

  private dispatch(command: string, cx: AsyncContext): void {
    const commands: Record<string, () => void> = {
      save: () => this.save(cx),
      overwrite: () => this.overwrite(cx),
      reload: () => {
        void this.open(cx);
      },
      fresh: () => this.openInFresh(cx),
    };
    if (Object.hasOwn(commands, command)) commands[command]?.();
  }

  private text(): string {
    return this.code?.value() ?? "";
  }

  private editorPanes(): string[] {
    return runHost({ verb: "panes" })
      .filter((p) => p.mod === "editor")
      .map((p) => p.pane);
  }

  /** The hand-off starts a terminal on the focused space's machine, so it is offered only for an editor pane on this machine. */
  private canHandOff(): boolean {
    return (
      this.doc.canHandOff() &&
      this.pane !== undefined &&
      isLocalPane(this.pane, runHost({ verb: "panes" }), runHost({ verb: "spaces" }), this.local)
    );
  }

  private claims(): Claims {
    return (runHost({ verb: "shared", key: "editor.claims" }) ?? {}) as Claims;
  }

  /** Decides which editor pane this copy owns and records the claim; a focus proof is the pane the keyboard is in. */
  private route(proof?: string): void {
    const claims = this.claims();
    const pane = routePane({
      open: this.editorPanes(),
      claims,
      token: this.token,
      path: this.path,
      current: this.pane,
      proof,
    });
    this.pane = pane;
    this.publishUnsaved();
    if (pane === undefined || claims[pane]?.token === this.token) return;
    const open = new Set(this.editorPanes());
    const live = Object.fromEntries(Object.entries(claims).filter(([p]) => open.has(p)));
    runHost({
      verb: "setShared",
      key: "editor.claims",
      value: { ...live, [pane]: { token: this.token, path: this.path } },
    });
  }

  private unsavedEntry(): UnsavedEntry | undefined {
    return this.pane !== undefined && this.code !== undefined && this.doc.dirty(this.text())
      ? { path: this.path, on: this.on }
      : undefined;
  }

  /** Publishes whether this pane's file has unsaved changes, only when that differs from what this copy last published; a pane this copy no longer owns is cleared first. */
  private publishUnsaved(released = false): void {
    const pane = this.pane;
    const entry = released ? undefined : this.unsavedEntry();
    const last = this.published;
    if (last && last.pane !== pane) this.writeUnsaved(last.pane, undefined);
    if (pane === undefined) {
      this.published = undefined;
      return;
    }
    if (last?.pane === pane && last.entry?.path === entry?.path && last.entry?.on === entry?.on) return;
    this.published = { pane, entry };
    this.writeUnsaved(pane, entry);
  }

  private writeUnsaved(pane: string, entry: UnsavedEntry | undefined): void {
    const next = nextUnsaved(runHost({ verb: "shared", key: UNSAVED_KEY }), pane, entry, this.editorPanes());
    if (next !== undefined) runHost({ verb: "setShared", key: UNSAVED_KEY, value: next });
  }

  /** Removes this pane's entry when the host closes this copy. */
  override close(): void {
    this.publishUnsaved(true);
  }

  /** A pane the keyboard is in is this copy's pane when no other copy holds it for another file. */
  private adopt(): void {
    const pane = runHost({ verb: "focused" })?.pane;
    if (pane) this.route(pane);
  }

  private settle(): void {
    this.route();
  }

  private active(): boolean {
    return this.pane !== undefined && runHost({ verb: "focused" })?.pane === this.pane;
  }

  private async open(cx: AsyncContext): Promise<void> {
    const generation = ++this.generation;
    this.code?.release();
    this.code = undefined;
    this.publishUnsaved();
    this.picture = undefined;
    this.pictureNotice = undefined;
    this.dropPendingDiagrams();
    cx.notify();
    if (!this.path) {
      this.doc.status = { kind: "unavailable", message: "No file to open" };
      return;
    }
    if (this.local === undefined) {
      const local = await runHost({ verb: "hc", args: ["machine", "ls", "--json"] }).then(
        (r) => (r.code === 0 ? localMachines(r.stdout) : new Set<string>()),
        () => new Set<string>(),
      );
      if (generation !== this.generation) return;
      this.local = local;
      this.doc = new EditorDocument(
        { readTextFile: hostReadTextFile, writeTextFile: hostWriteTextFile, exec: hostExec },
        this.path,
        machineToReach(this.on, local),
      );
    }
    if (isImage(this.path)) {
      await this.showImage(machineToReach(this.on, this.local), generation);
      if (generation === this.generation) cx.notify();
      return;
    }
    await this.doc.open();
    if (generation !== this.generation) return;
    if (this.doc.status.kind === "editable" || this.doc.status.kind === "readonly") {
      this.code = EditorState.new({
        language: languageFor(this.path),
        value: this.doc.snapshot,
        readonly: this.doc.status.kind === "readonly",
        folding: true,
        line_numbers: true,
        font_family: String(runHost({ verb: "settings" })["font_family"] ?? ""),
        font_size: editorFontSize(runHost({ verb: "settings" })),
        syntax: syntaxColors(runHost({ verb: "theme" })),
      });
      this.code.on("change", (_e, cx) => {
        this.publishUnsaved();
        cx.notify();
      });
      this.code.on("focus", (_e, cx) => {
        this.adopt();
        cx.notify();
      });
    }
    cx.notify();
  }

  /**
   * Shows the pane's image: the host draws images only from the app's own folder, so a local image is copied there
   * and another machine's image is read there and its bytes written there.
   *
   * @param {string | null} machine - The machine that holds the file, or null when it is on this computer.
   * @param {number} generation - The open this call belongs to; a later open discards its result.
   * @returns {Promise<void>} Resolves once the picture or a notice is set.
   */
  private async showImage(machine: string | null, generation: number): Promise<void> {
    const name = previewName(this.path, machine);
    const folder = `${runHost({ verb: "appHome" })}/editor-preview`;
    const copy = async (command: string, args: string[]): Promise<string | undefined> => {
      try {
        const done = await hostExec(command, args);
        return done.code === 0
          ? undefined
          : `Could not copy the image: ${done.stderr.trim() || `${command} exited with ${done.code}`}`;
      } catch (error) {
        return `Could not copy the image: ${error instanceof Error ? error.message : String(error)}`;
      }
    };
    // Copied under a name of its own, then renamed over the final one, so another pane drawing the same image never reads a half-written file.
    // The open's generation is in the name, so a Reload during a slow fetch never shares, or removes, the earlier open's staged file.
    const staged = `${runHost({ verb: "appHome" })}/${name}.${this.token}.${generation}.tmp`;
    const stage = (): Promise<string | undefined> =>
      machine === null
        ? copy("cp", ["--", this.path, staged])
        : fetchRemoteImage({ exec: hostExec, writeFile }, { machine, path: this.path, target: staged });
    const failed =
      (await copy("mkdir", ["-p", "--", folder])) ??
      (await stage()) ??
      (await copy("mv", ["-f", "--", staged, `${runHost({ verb: "appHome" })}/${name}`]));
    // A copy that failed partway leaves no half-written file behind.
    if (failed) await hostExec("rm", ["-f", "--", staged]).catch(() => undefined);
    if (generation !== this.generation) return;
    if (failed) this.pictureNotice = failed;
    else this.picture = name;
  }

  private save(cx: AsyncContext): void {
    this.run(cx, () => this.persist((text) => this.doc.save(text)));
  }

  private overwrite(cx: AsyncContext): void {
    this.run(cx, () => this.persist((text) => this.doc.overwrite(text)));
  }

  /** Writes the pane's text; the pane's text is replaced only by text this call wrote (a formatter ran) while the pane was not edited meanwhile. */
  private async persist(write: (text: string) => Promise<string | undefined>): Promise<void> {
    const sent = this.text();
    const written = await write(sent);
    const shown = textToShow(sent, this.text(), written);
    if (this.code && shown !== undefined) this.code.set_value(shown);
    this.publishUnsaved();
  }

  /** Saves first; only when the disk then holds the pane's text does a Fresh terminal take this pane's place. */
  private openInFresh(cx: AsyncContext): void {
    const pane = this.pane;
    if (!pane || this.handingOff || !this.canHandOff()) return;
    this.handingOff = true;
    this.run(cx, async () => {
      try {
        const sent = this.text();
        const { open, shown } = await this.doc.handOff(sent, () => this.text());
        if (this.code && shown !== undefined) this.code.set_value(shown);
        this.publishUnsaved();
        if (!open) return;
        const folder = this.path.slice(0, this.path.lastIndexOf("/")) || "/";
        try {
          runHost({ verb: "run", name: "pane.focus", args: { pane } });
          runHost({ verb: "run", name: "terminal.open", args: { argv: ["fresh", this.path], folder, place: "right" } });
        } catch (error) {
          this.doc.failure = `Could not open Fresh: ${error instanceof Error ? error.message : String(error)}`;
          return;
        }
        runHost({ verb: "run", name: "pane.close", args: { pane } });
      } finally {
        this.handingOff = false;
      }
    });
  }

  private run(cx: AsyncContext, work: () => Promise<void>): void {
    cx.spawn(async (cx) => {
      try {
        await work();
      } finally {
        cx.notify();
      }
    });
  }

  private button(label: string, id: string, handler: (cx: Context) => void, t: Colors): Element {
    return div()
      .id(id)
      .px(10)
      .h(24)
      .flex()
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .bg(hex(t, "raised"))
      .hover((s) => s.bg(hex(t, "hover")))
      .on_click((_e, cx) => handler(cx))
      .child(label);
  }

  private viewSwitch(t: Colors): Element {
    const choice = (label: string, view: FileView): Element =>
      div()
        .id(`editor-view-${view}`)
        .px(10)
        .h(24)
        .flex()
        .items_center()
        .rounded(6)
        .cursor_pointer()
        .bg(hex(t, this.view === view ? "hover" : "raised"))
        .hover((s) => s.bg(hex(t, "hover")))
        .on_click((_e, cx) => {
          this.view = view;
          cx.notify();
        })
        .child(label);
    return h_flex().gap(4).child(choice("Preview", "preview")).child(choice("Source", "source"));
  }

  /** Forgets every diagram that is not drawn (waiting, missing or failed) so a reload tries it again; the one being drawn finishes, and a drawn picture stays valid for any file. */
  private dropPendingDiagrams(): void {
    this.drawQueue = [];
    for (const [key, state] of this.diagrams)
      if (state.kind !== "svg" && key !== this.drawing) this.diagrams.delete(key);
  }

  /** Keeps only the queued diagrams the latest preview still shows, so edited-away versions never run mmdc; the one being drawn finishes. */
  private keepQueued(wanted: Set<string>): void {
    for (const job of this.drawQueue) if (!wanted.has(job.key)) this.diagrams.delete(job.key);
    this.drawQueue = this.drawQueue.filter((job) => wanted.has(job.key));
  }

  /** Queues a diagram not seen yet and starts the drawing loop when it is idle. */
  private want(source: string, palette: Colors, fontFamily: string, cx: Context): DiagramState {
    const key = diagramNames(source, palette, fontFamily).svg;
    const known = this.diagrams.get(key);
    if (known) return known;
    this.diagrams.set(key, { kind: "pending" });
    this.drawQueue.push({ key, source, palette, fontFamily });
    this.startDrawing(cx);
    return { kind: "pending" };
  }

  /** Draws the queued diagrams one after another off the UI thread, repainting as each finishes. */
  private startDrawing(cx: Context): void {
    if (this.looping) return;
    this.looping = true;
    cx.spawn(async (acx) => {
      try {
        for (let job = this.drawQueue.shift(); job; job = this.drawQueue.shift()) {
          this.drawing = job.key;
          this.diagrams.set(job.key, await this.drawDiagram(job.source, job.palette, job.fontFamily));
          acx.notify();
        }
      } finally {
        this.drawing = undefined;
        this.looping = false;
      }
    });
  }

  /** The box that shows the picture: as tall as the picture at its zoom up to a limit in the preview, the whole window in full screen. */
  private boxHeight(viewer: Viewer, natural: Size, full: boolean): number {
    if (full) return viewer.viewport.height;
    return Math.min(PREVIEW_MAX_HEIGHT, Math.max(PREVIEW_MIN_HEIGHT, natural.height * viewer.state.zoom));
  }

  /** The picture's size is unknown until its file is read; until then it is taken to fill the box's width. */
  private viewerSizes(viewer: Viewer, full: boolean): ViewerSizes {
    const natural = viewer.natural ?? { width: viewer.viewport.width, height: viewer.viewport.width / 2 };
    return { natural, viewport: { width: viewer.viewport.width, height: this.boxHeight(viewer, natural, full) } };
  }

  /** Fit scales to the box's width in the preview and to both sides in the full screen window. */
  private fit(full: boolean): ViewerAction {
    return { kind: "fit", both: full };
  }

  private step(viewer: Viewer, action: ViewerAction, full: boolean, cx: Context): void {
    const before = viewer.state;
    let next = viewerStep(before, action, this.viewerSizes(viewer, full));
    // The preview's box follows the zoom, so a zoom is stepped again with the box it ends in.
    if (!full && next.zoom !== before.zoom)
      next = viewerStep(before, action, this.viewerSizes({ ...viewer, state: next }, full));
    viewer.state = next;
    cx.notify();
  }

  /** The viewer's focus target, made when an event first needs it (never in render). */
  private focusOf(viewer: Viewer, cx: Context): FocusHandle {
    viewer.focus ??= cx.focus_handle();
    return viewer.focus;
  }

  private viewerKeyOf(target: ViewerTarget): string {
    return `${target.index}:${target.path}${target.full ? ":full" : ""}`;
  }

  /** The viewer of a picture, made on first sight; the picture's own size is read off the UI thread, then it repaints. */
  private viewerFor(target: ViewerTarget, cx: Context): Viewer {
    const key = this.viewerKeyOf(target);
    const known = this.viewers.get(key);
    if (known) return known;
    const fresh: Viewer = {
      state: initialViewer(),
      natural: undefined,
      viewport: { width: 640, height: 480 },
      measured: false,
      focus: target.full ? this.shownFocus : undefined,
      wheel: 0,
    };
    this.viewers.set(key, fresh);
    cx.spawn(async (acx) => {
      try {
        const text = await hostReadTextFile(`${runHost({ verb: "appHome" })}/${target.path}`);
        const size = text === null ? undefined : svgSize(text);
        if (size) {
          fresh.natural = size;
          fresh.state = viewerStep(fresh.state, this.fit(target.full), this.viewerSizes(fresh, target.full));
        }
      } catch {
        /* the size stays unknown and the picture is drawn at the box's width */
      }
      // Made here, after the await, in the task's own context (never in render), so the block is a tab stop before any pointer reaches it.
      fresh.focus ??= acx.focus_handle();
      acx.notify();
    });
    return fresh;
  }

  private perform(viewer: Viewer, key: ViewerKey, target: ViewerTarget, cx: Context): void {
    if (key.kind === "copy") {
      cx.write_to_clipboard(target.source);
      return;
    }
    if (key.kind === "fullScreen") {
      if (target.full) {
        this.closeWindow();
        return;
      }
      runHost({
        verb: "openOverlay",
        spec: {
          mod: "editor",
          kind: "window",
          width: FULL_SCREEN_SHARE,
          height: FULL_SCREEN_SHARE,
          props: { role: "diagram", path: target.path, source: target.source, label: target.label },
        },
      });
      return;
    }
    this.step(viewer, key.kind === "fit" ? this.fit(target.full) : key, target.full, cx);
  }

  private closeWindow(): void {
    if (this.overlay) runHost({ verb: "closeOverlay", id: this.overlay });
  }

  private onViewerKey(viewer: Viewer, event: KeyEvent, target: ViewerTarget, cx: Context): void {
    if (target.full && event.keystroke === "escape") {
      cx.stop_propagation();
      this.closeWindow();
      return;
    }
    const key = viewerKey(event.keystroke);
    if (key === undefined) return;
    cx.stop_propagation();
    this.perform(viewer, key, target, cx);
  }

  /** One toolbar control: a focusable button with an accessible name and a tooltip, showing a text or an icon. */
  private control(
    viewer: Viewer,
    target: ViewerTarget,
    id: string,
    text: string | Element,
    label: string,
    key: ViewerKey,
    t: Colors,
  ): Element {
    return Button.new(`${id}-${this.viewerKeyOf(target)}`)
      .px(8)
      .h(24)
      .flex()
      .items_center()
      .rounded(6)
      .cursor_pointer()
      .bg(hex(t, "raised"))
      .hover((s) => s.bg(hex(t, "hover")))
      .accessibility_label(label)
      .tooltip(label)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => this.perform(viewer, key, target, cx))
      .child(text);
  }

  private toolbar(viewer: Viewer, target: ViewerTarget, t: Colors): Element {
    return h_flex()
      .absolute()
      .top(6)
      .right(6)
      .gap(4)
      .child(this.control(viewer, target, "viewer-out", "−", "Zoom out", { kind: "out" }, t))
      .child(this.control(viewer, target, "viewer-in", "+", "Zoom in", { kind: "in" }, t))
      .child(this.control(viewer, target, "viewer-fit", "Fit", "Fit", { kind: "fit" }, t))
      .child(
        this.control(
          viewer,
          target,
          "viewer-full",
          svg(`mods/editor/${target.full ? "minimize-2" : "maximize-2"}.svg`)
            .size(14)
            .flex_none()
            .text_color(hex(t, "foreground")),
          target.full ? "Exit full screen" : "Full screen",
          { kind: "fullScreen" },
          t,
        ),
      )
      .child(this.control(viewer, target, "viewer-copy", "Copy", "Copy source", { kind: "copy" }, t));
  }

  /** Keeps the box's measured size; the first measure fits a picture whose size is already known. */
  private onBoxSize(viewer: Viewer, target: ViewerTarget, size: Size, cx: Context): void {
    if (viewer.measured && size.width === viewer.viewport.width && size.height === viewer.viewport.height) return;
    viewer.viewport = size;
    if (!viewer.measured && viewer.natural)
      viewer.state = viewerStep(viewer.state, this.fit(target.full), this.viewerSizes(viewer, target.full));
    viewer.measured = true;
    cx.notify();
  }

  /** With Ctrl or Cmd the wheel zooms one step per 50 px of delta; the plain wheel is left to the page in the preview and pans in the full screen window, which has no page. */
  private onWheel(viewer: Viewer, target: ViewerTarget, event: ScrollWheelEvent, cx: Context): void {
    if (!event.modifiers.control && !event.modifiers.platform) {
      if (!target.full) return;
      cx.stop_propagation();
      this.step(viewer, { kind: "pan", dx: event.delta.x, dy: event.delta.y }, true, cx);
      return;
    }
    cx.stop_propagation();
    const wheel = wheelZoom(viewer.wheel, event.delta.y);
    viewer.wheel = wheel.remainder;
    for (let done = 0; done < Math.abs(wheel.steps); done++)
      this.step(viewer, { kind: wheel.steps > 0 ? "in" : "out" }, target.full, cx);
  }

  /** The clipped box holding the picture at its pan and zoom; a drag on it pans. */
  private viewport(viewer: Viewer, target: ViewerTarget): Element {
    const sizes = this.viewerSizes(viewer, target.full);
    const { zoom, x, y, drag } = viewer.state;
    const stepTo = (action: ViewerAction, cx: Context): void => this.step(viewer, action, target.full, cx);
    return (
      div()
        .relative()
        .w_full()
        .overflow_hidden()
        .when(target.full, (el) => el.flex_1().min_h(0))
        .when(!target.full, (el) => el.h(sizes.viewport.height))
        .when(drag === undefined, (el) => el.cursor_grab())
        .when(drag !== undefined, (el) => el.cursor_grabbing())
        .on_size_change((size, cx) => this.onBoxSize(viewer, target, size, cx))
        // The press is stopped so a full screen window is not dragged around while the picture is.
        .on_mouse_down("left", (e, cx) => {
          cx.stop_propagation();
          this.focusOf(viewer, cx).focus();
          stepTo({ kind: "dragStart", at: e.position }, cx);
        })
        .on_mouse_move((e, cx) => {
          if (viewer.state.drag) stepTo({ kind: "dragMove", at: e.position }, cx);
        })
        .on_mouse_up("left", (_e, cx) => stepTo({ kind: "dragEnd" }, cx))
        .on_hover((hovered, cx) => {
          if (!hovered && viewer.state.drag) stepTo({ kind: "dragEnd" }, cx);
        })
        .on_scroll_wheel((e, cx) => this.onWheel(viewer, target, e, cx))
        .child(
          image(target.path)
            .absolute()
            .left(x)
            .top(y)
            .w(sizes.natural.width * zoom)
            .h(sizes.natural.height * zoom),
        )
    );
  }

  /** A diagram you can zoom, fit, pan, copy and open full screen; the block takes the keyboard on a click and answers the same actions by key. */
  private viewer(target: ViewerTarget, t: Colors, cx: Context): Element {
    const viewer = this.viewerFor(target, cx);
    const handle = viewer.focus;
    const focused = handle?.is_focused() ?? false;
    return (
      v_flex()
        .id(`editor-diagram-${this.viewerKeyOf(target).replace(/\W/g, "-")}`)
        .relative()
        .w_full()
        .when(target.full, (el) => el.flex_1().min_h(0))
        .rounded(6)
        .border(focused ? 2 : 1)
        .border_color(hex(t, focused ? "foreground" : "border"))
        .bg(hex(t, "raised"))
        .overflow_hidden()
        .accessibility_label(target.label)
        // The handle is made once the picture's size read ends (or at once in the full screen window, or when the pointer reaches the block first); then the block is a tab stop.
        .when(handle !== undefined, (el) => (handle ? el.tab_index(0).track_focus(handle) : el))
        .on_hover((_hovered, cx) => {
          if (viewer.focus === undefined) {
            this.focusOf(viewer, cx);
            cx.notify();
          }
        })
        .on_mouse_down("left", (_e, cx) => {
          this.focusOf(viewer, cx).focus();
          cx.notify();
        })
        .on_key_down((e, cx) => this.onViewerKey(viewer, e, target, cx))
        .child(this.viewport(viewer, target))
        .child(this.toolbar(viewer, target, t))
    );
  }

  private diagram(index: number, source: string, state: DiagramState, font: string, t: Colors, cx: Context): Element {
    if (state.kind === "svg")
      return div()
        .my(8)
        .child(this.viewer({ index, path: state.path, source, label: diagramLabel(source), full: false }, t, cx));
    if (state.kind === "pending") return div().my(8).text_color(hex(t, "dim")).child("Rendering diagram…");
    const note =
      state.kind === "missing" ? "Install @mermaid-js/mermaid-cli (mmdc) to draw this diagram" : state.message;
    return v_flex()
      .my(8)
      .gap(4)
      .child(
        v_flex()
          .p(10)
          .rounded(6)
          .border(1)
          .border_color(hex(t, "border"))
          .bg(hex(t, "raised"))
          .font_family(font)
          .text_size(12)
          .children(
            source
              .split("\n")
              .slice(0, -1)
              .map((line) =>
                div()
                  .min_w(0)
                  .child(line === "" ? " " : line),
              ),
          ),
      )
      .child(div().text_size(12).text_color(hex(t, "dim")).child(note));
  }

  private segment(segment: Segment, index: number, font: string, t: Colors, cx: Context): Element {
    if (segment.kind === "text")
      return TextView.markdown(index === 0 ? "editor-markdown" : `editor-markdown-${index}`, segment.text).selectable(
        true,
      );
    const palette = diagramPalette(t);
    return this.diagram(
      index,
      segment.source,
      this.want(segment.source, palette, cx.theme().typography.sans, cx),
      font,
      t,
      cx,
    );
  }

  /** The Markdown text drawn: its frontmatter box, then its text and diagrams in order. */
  private markdownPreview(t: Colors, cx: Context): Element {
    const { frontmatter, body } = splitFrontmatter(this.text());
    // The editor's code font, else the theme's mono face, as the editor itself falls back.
    const font = String(runHost({ verb: "settings" })["font_family"] ?? "") || cx.theme().typography.mono;
    const split = splitMermaid(body);
    const segments: Segment[] = split.length > 0 ? split : [{ kind: "text", text: body }];
    const palette = diagramPalette(t);
    const sans = cx.theme().typography.sans;
    this.keepQueued(
      new Set(
        segments.flatMap((segment) =>
          segment.kind === "text" ? [] : [diagramNames(segment.source, palette, sans).svg],
        ),
      ),
    );
    return div()
      .id("editor-preview")
      .flex_1()
      .min_h(0)
      .overflow_y_scroll()
      .p(16)
      .bg(hex(t, "background"))
      .text_color(hex(t, "foreground"))
      .when(frontmatter !== undefined, (el) =>
        el.child(
          v_flex()
            .id("editor-frontmatter")
            .mb(12)
            .p(10)
            .rounded(6)
            .border(1)
            .border_color(hex(t, "border"))
            .bg(hex(t, "raised"))
            .font_family(font)
            .text_size(12)
            .text_color(hex(t, "dim"))
            .children(
              (frontmatter ?? []).map((line) =>
                div()
                  .min_w(0)
                  .child(line === "" ? " " : line),
              ),
            ),
        ),
      )
      .children(segments.map((segment, index) => this.segment(segment, index, font, t, cx)));
  }

  private body(t: Colors, loading: boolean, cx: Context): Element {
    if (isImage(this.path)) {
      if (!this.picture)
        return div()
          .p(14)
          .text_color(hex(t, "dim"))
          .child(this.pictureNotice ? "" : "Loading image…");
      return div()
        .id("editor-image")
        .flex_1()
        .min_h(0)
        .flex()
        .items_center()
        .justify_center()
        .overflow_hidden()
        .p(16)
        .bg(hex(t, "background"))
        .child(image(this.picture).max_w("100%").max_h("100%"));
    }
    if (!this.code)
      return div()
        .p(14)
        .text_color(hex(t, "dim"))
        .child(loading ? "Loading file…" : "");
    if (this.view === "preview" && isMarkdown(this.path)) return this.markdownPreview(t, cx);
    return Editor.new(this.code).flex_1().min_h(0);
  }

  override render(cx: Context): Element {
    const t = runHost({ verb: "theme" });
    if (this.shown) {
      return v_flex()
        .id("editor-diagram-window")
        .size_full()
        .min_h(0)
        .p(8)
        .bg(hex(t, "background"))
        .text_color(hex(t, "foreground"))
        .text_size(13)
        .child(this.viewer({ index: 0, ...this.shown, full: true }, t, cx));
    }
    if (this.pane === undefined) this.settle();
    const status = this.doc.status;
    const notice =
      this.pictureNotice ??
      this.doc.failure ??
      this.doc.notice ??
      (status.kind === "readonly" || status.kind === "unavailable" ? status.message : undefined);
    const dirty = this.doc.dirty(this.text());
    return v_flex()
      .id("editor")
      .key_context("EditorPane")
      .on_action("editor-save", (_e, cx) => {
        this.adopt();
        this.save(cx);
      })
      .size_full()
      .min_h(0)
      .overflow_hidden()
      .bg(hex(t, "background"))
      .text_color(hex(t, "foreground"))
      .text_size(13)
      .child(
        h_flex()
          .h(42)
          .flex_none()
          .px(14)
          .gap(8)
          .items_center()
          .border_b(1)
          .border_color(hex(t, "border"))
          .child(
            div()
              .font_semibold()
              .truncate()
              .child(this.path ? baseName(this.path) : "Editor"),
          )
          .when(dirty, (el) => el.child(div().text_color(hex(t, "blocked")).child("●")))
          .child(
            div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(hex(t, "dim")).child(this.path),
          )
          .when(isMarkdown(this.path), (el) => el.child(this.viewSwitch(t)))
          .when(this.canHandOff(), (el) =>
            el.child(
              this.button(
                "Open in Fresh",
                "editor-fresh",
                (cx) => {
                  this.adopt();
                  cx.spawn(async (acx) => this.openInFresh(acx));
                },
                t,
              ),
            ),
          ),
      )
      .when(Boolean(this.doc.conflict), (el) =>
        el.child(
          h_flex()
            .flex_none()
            .px(14)
            .py(8)
            .gap(8)
            .items_center()
            .border_b(1)
            .border_color(hex(t, "border"))
            .bg(hex(t, "surface"))
            .child(
              div()
                .flex_1()
                .min_w(0)
                .text_size(12)
                .text_color(hex(t, "blocked"))
                .child("This file changed on disk since you opened it."),
            )
            .child(
              this.button(
                "Reload",
                "editor-reload",
                (cx) => {
                  cx.spawn(async (acx) => this.open(acx));
                },
                t,
              ),
            )
            .child(this.button("Overwrite", "editor-overwrite", (cx) => this.overwrite(cx), t)),
        ),
      )
      .when(Boolean(notice), (el) =>
        el.child(
          div()
            .flex_none()
            .px(14)
            .py(6)
            .text_size(12)
            .text_color(hex(t, "dim"))
            .child(notice ?? ""),
        ),
      )
      .child(this.body(t, status.kind === "loading", cx));
  }
}
