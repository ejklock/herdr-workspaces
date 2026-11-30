// An editable text file pane: syntax colors, line numbers, folding, Cmd+S, and no silent overwrite of a file that changed on disk.
import { View, div, image } from "gpui-kit";
import type { Context, AsyncContext, Element } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState, TextView } from "gpui-base";
import { props, focused, panes, spaces, shared, setShared, run, exec, hc, appHome, readTextFile, writeTextFile, theme, settings, nextCommand } from "herdr";
import { EditorDocument, textToShow } from "./document.ts";
import { baseName, editorFontSize, initialView, isMarkdown, languageFor, syntaxColors, type FileView } from "./language.ts";
import { isImage, previewName, splitFrontmatter, splitMermaid, type Segment } from "./preview.ts";
import { createDiagramRenderer, diagramLabel, diagramNames, type DiagramResult } from "./mermaid.ts";
import { routePane, isLocalPane, localMachines, machineToReach, type Claims } from "./routing.ts";

type Colors = Record<string, string>;
type Hex = `#${string}`;
type DiagramState = { kind: "pending" } | DiagramResult;
type DiagramJob = { key: string; source: string; palette: Colors; fontFamily: string };

const hex = (t: Colors, name: string): Hex => { const v = t[name]; return v?.startsWith("#") ? (v as Hex) : "#808080"; };

/** The theme colors a diagram is drawn with; only these, so an unrelated color change never redraws. */
const DIAGRAM_COLORS = ["background", "raised", "surface", "border", "foreground", "dim"];
const diagramPalette = (t: Colors): Colors => Object.fromEntries(DIAGRAM_COLORS.flatMap(name => (t[name]?.startsWith("#") ? [[name, t[name]]] : [])));

export default class Editing extends View {
  private doc = new EditorDocument({ readTextFile, writeTextFile, exec }, "");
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
    createDiagramRenderer({ appHome: appHome(), exec, write: writeTextFile })(source, palette, fontFamily);
  private pane: string | undefined;
  private generation = 0;
  private handingOff = false;
  private readonly token = Math.random().toString(36).slice(2);

  override init(_props: unknown, cx: AsyncContext): void {
    const given = props() as { path?: string; on?: string | null } | undefined;
    this.path = given?.path ?? "";
    this.on = given?.on ?? null;
    // Set once per pane, so a Reload keeps the view the owner chose.
    this.view = initialView(this.path);
    try { cx.bind_keys([{ keystroke: "cmd-s", action: "editor-save", context: "EditorPane" }]); } catch { /* another copy bound it */ }
    this.settle();
    void this.open(cx);
    cx.spawn(async cx => {
      for (;;) {
        const command = await nextCommand();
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
      reload: () => { void this.open(cx); },
      fresh: () => this.openInFresh(cx),
    };
    if (Object.hasOwn(commands, command)) commands[command]?.();
  }

  private text(): string { return this.code?.value() ?? ""; }

  private editorPanes(): string[] { return panes().filter(p => p.mod === "editor").map(p => p.pane); }

  /** The hand-off starts a terminal on the focused space's machine, so it is offered only for an editor pane on this machine. */
  private canHandOff(): boolean {
    return this.doc.canHandOff() && this.pane !== undefined && isLocalPane(this.pane, panes(), spaces(), this.local);
  }

  private claims(): Claims { return (shared("editor.claims") ?? {}) as Claims; }

  /** Decides which editor pane this copy owns and records the claim; a focus proof is the pane the keyboard is in. */
  private route(proof?: string): void {
    const claims = this.claims();
    const pane = routePane({ open: this.editorPanes(), claims, token: this.token, path: this.path, current: this.pane, proof });
    this.pane = pane;
    if (pane === undefined || claims[pane]?.token === this.token) return;
    const open = new Set(this.editorPanes());
    const live = Object.fromEntries(Object.entries(claims).filter(([p]) => open.has(p)));
    setShared("editor.claims", { ...live, [pane]: { token: this.token, path: this.path } });
  }

  /** A pane the keyboard is in is this copy's pane when no other copy holds it for another file. */
  private adopt(): void {
    const pane = focused()?.pane;
    if (pane) this.route(pane);
  }

  private settle(): void { this.route(); }

  private active(): boolean {
    return this.pane !== undefined && focused()?.pane === this.pane;
  }

  private async open(cx: AsyncContext): Promise<void> {
    const generation = ++this.generation;
    this.code?.release();
    this.code = undefined;
    this.picture = undefined;
    this.pictureNotice = undefined;
    this.dropPendingDiagrams();
    cx.notify();
    if (!this.path) { this.doc.status = { kind: "unavailable", message: "No file to open" }; return; }
    if (this.local === undefined) {
      const local = await hc(["machine", "ls", "--json"]).then(r => (r.code === 0 ? localMachines(r.stdout) : new Set<string>()), () => new Set<string>());
      if (generation !== this.generation) return;
      this.local = local;
      this.doc = new EditorDocument({ readTextFile, writeTextFile, exec }, this.path, machineToReach(this.on, local));
    }
    if (isImage(this.path)) {
      await this.showImage(machineToReach(this.on, this.local), generation);
      if (generation === this.generation) cx.notify();
      return;
    }
    await this.doc.open();
    if (generation !== this.generation) return;
    if (this.doc.status.kind === "editable" || this.doc.status.kind === "readonly") {
      this.code = EditorState.new({ language: languageFor(this.path), value: this.doc.snapshot, readonly: this.doc.status.kind === "readonly",
        folding: true, line_numbers: true, font_family: String(settings()["font_family"] ?? ""), font_size: editorFontSize(settings()), syntax: syntaxColors(theme()) });
      this.code.on("change", (_e, cx) => cx.notify());
      this.code.on("focus", (_e, cx) => { this.adopt(); cx.notify(); });
    }
    cx.notify();
  }

  /** The host draws images only from the app's own folder, so a local image is copied there first; another machine's file cannot be. */
  private async showImage(machine: string | null, generation: number): Promise<void> {
    if (machine !== null) { this.pictureNotice = "Image preview needs a file on this computer"; return; }
    const name = previewName(this.path);
    const folder = `${appHome()}/editor-preview`;
    const copy = async (command: string, args: string[]): Promise<string | undefined> => {
      try {
        const done = await exec(command, args);
        return done.code === 0 ? undefined : `Could not copy the image: ${done.stderr.trim() || `${command} exited with ${done.code}`}`;
      } catch (error) {
        return `Could not copy the image: ${error instanceof Error ? error.message : String(error)}`;
      }
    };
    // Copied under a name of its own, then renamed over the final one, so another pane drawing the same image never reads a half-written file.
    const staged = `${appHome()}/${name}.${this.token}.tmp`;
    const failed = await copy("mkdir", ["-p", "--", folder]) ?? await copy("cp", ["--", this.path, staged]) ?? await copy("mv", ["-f", "--", staged, `${appHome()}/${name}`]);
    if (generation !== this.generation) return;
    if (failed) this.pictureNotice = failed; else this.picture = name;
  }

  private save(cx: AsyncContext): void { this.run(cx, () => this.persist(text => this.doc.save(text))); }

  private overwrite(cx: AsyncContext): void { this.run(cx, () => this.persist(text => this.doc.overwrite(text))); }

  /** Writes the pane's text; the pane's text is replaced only by text this call wrote (a formatter ran) while the pane was not edited meanwhile. */
  private async persist(write: (text: string) => Promise<string | undefined>): Promise<void> {
    const sent = this.text();
    const written = await write(sent);
    const shown = textToShow(sent, this.text(), written);
    if (this.code && shown !== undefined) this.code.set_value(shown);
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
        if (!open) return;
        const folder = this.path.slice(0, this.path.lastIndexOf("/")) || "/";
        try {
          run("pane.focus", { pane });
          run("terminal.open", { argv: ["fresh", this.path], folder, place: "right" });
        } catch (error) {
          this.doc.failure = `Could not open Fresh: ${error instanceof Error ? error.message : String(error)}`;
          return;
        }
        run("pane.close", { pane });
      } finally {
        this.handingOff = false;
      }
    });
  }

  private run(cx: AsyncContext, work: () => Promise<void>): void {
    cx.spawn(async cx => {
      try { await work(); } finally { cx.notify(); }
    });
  }

  private button(label: string, id: string, handler: (cx: Context) => void, t: Colors): Element {
    return div().id(id).px(10).h(24).flex().items_center().rounded(6).cursor_pointer().bg(hex(t, "raised")).hover(s => s.bg(hex(t, "hover"))).on_click((_e, cx) => handler(cx)).child(label);
  }

  private viewSwitch(t: Colors): Element {
    const choice = (label: string, view: FileView): Element => div().id(`editor-view-${view}`).px(10).h(24).flex().items_center().rounded(6).cursor_pointer()
      .bg(hex(t, this.view === view ? "hover" : "raised")).hover(s => s.bg(hex(t, "hover"))).on_click((_e, cx) => { this.view = view; cx.notify(); }).child(label);
    return h_flex().gap(4).child(choice("Preview", "preview")).child(choice("Source", "source"));
  }

  /** Forgets every diagram that is not drawn (waiting, missing or failed) so a reload tries it again; the one being drawn finishes, and a drawn picture stays valid for any file. */
  private dropPendingDiagrams(): void {
    this.drawQueue = [];
    for (const [key, state] of this.diagrams) if (state.kind !== "svg" && key !== this.drawing) this.diagrams.delete(key);
  }

  /** Keeps only the queued diagrams the latest preview still shows, so edited-away versions never run mmdc; the one being drawn finishes. */
  private keepQueued(wanted: Set<string>): void {
    for (const job of this.drawQueue) if (!wanted.has(job.key)) this.diagrams.delete(job.key);
    this.drawQueue = this.drawQueue.filter(job => wanted.has(job.key));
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
    cx.spawn(async acx => {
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

  private diagram(source: string, state: DiagramState, font: string, t: Colors): Element {
    if (state.kind === "svg") return div().my(8).flex().justify_center().child(image(state.path).max_w("100%").accessibility_label(diagramLabel(source)));
    if (state.kind === "pending") return div().my(8).text_color(hex(t, "dim")).child("Rendering diagram…");
    const note = state.kind === "missing" ? "Install @mermaid-js/mermaid-cli (mmdc) to draw this diagram" : state.message;
    return v_flex().my(8).gap(4)
      .child(v_flex().p(10).rounded(6).border(1).border_color(hex(t, "border")).bg(hex(t, "raised")).font_family(font).text_size(12)
        .children(source.split("\n").slice(0, -1).map(line => div().min_w(0).child(line === "" ? " " : line))))
      .child(div().text_size(12).text_color(hex(t, "dim")).child(note));
  }

  private segment(segment: Segment, index: number, font: string, t: Colors, cx: Context): Element {
    if (segment.kind === "text") return TextView.markdown(index === 0 ? "editor-markdown" : `editor-markdown-${index}`, segment.text).selectable(true);
    const palette = diagramPalette(t);
    return this.diagram(segment.source, this.want(segment.source, palette, cx.theme().typography.sans, cx), font, t);
  }

  /** The Markdown text drawn: its frontmatter box, then its text and diagrams in order. */
  private markdownPreview(t: Colors, cx: Context): Element {
    const { frontmatter, body } = splitFrontmatter(this.text());
    // The editor's code font, else the theme's mono face, as the editor itself falls back.
    const font = String(settings()["font_family"] ?? "") || cx.theme().typography.mono;
    const split = splitMermaid(body);
    const segments: Segment[] = split.length > 0 ? split : [{ kind: "text", text: body }];
    const palette = diagramPalette(t);
    const sans = cx.theme().typography.sans;
    this.keepQueued(new Set(segments.flatMap(segment => (segment.kind === "text" ? [] : [diagramNames(segment.source, palette, sans).svg]))));
    return div().id("editor-preview").flex_1().min_h(0).overflow_y_scroll().p(16).bg(hex(t, "background")).text_color(hex(t, "foreground"))
      .when(frontmatter !== undefined, el => el.child(v_flex().id("editor-frontmatter").mb(12).p(10).rounded(6).border(1).border_color(hex(t, "border")).bg(hex(t, "raised"))
        .font_family(font).text_size(12).text_color(hex(t, "dim")).children((frontmatter ?? []).map(line => div().min_w(0).child(line === "" ? " " : line)))))
      .children(segments.map((segment, index) => this.segment(segment, index, font, t, cx)));
  }

  private body(t: Colors, loading: boolean, cx: Context): Element {
    if (isImage(this.path)) {
      if (!this.picture) return div().p(14).text_color(hex(t, "dim")).child(this.pictureNotice ? "" : "Loading image…");
      return div().id("editor-image").flex_1().min_h(0).flex().items_center().justify_center().overflow_hidden().p(16).bg(hex(t, "background"))
        .child(image(this.picture).max_w("100%").max_h("100%"));
    }
    if (!this.code) return div().p(14).text_color(hex(t, "dim")).child(loading ? "Loading file…" : "");
    if (this.view === "preview" && isMarkdown(this.path)) return this.markdownPreview(t, cx);
    return Editor.new(this.code).flex_1().min_h(0);
  }

  override render(cx: Context): Element {
    const t = theme();
    if (this.pane === undefined) this.settle();
    const status = this.doc.status;
    const notice = this.pictureNotice ?? this.doc.failure ?? this.doc.notice ?? (status.kind === "readonly" || status.kind === "unavailable" ? status.message : undefined);
    const dirty = this.doc.dirty(this.text());
    return v_flex().id("editor").key_context("EditorPane").on_action("editor-save", (_e, cx) => { this.adopt(); this.save(cx); })
      .size_full().min_h(0).overflow_hidden().bg(hex(t, "background")).text_color(hex(t, "foreground")).text_size(13)
      .child(h_flex().h(42).flex_none().px(14).gap(8).items_center().border_b(1).border_color(hex(t, "border"))
        .child(div().font_semibold().truncate().child(this.path ? baseName(this.path) : "Editor"))
        .when(dirty, el => el.child(div().text_color(hex(t, "blocked")).child("●")))
        .child(div().flex_1().min_w(0).truncate().text_right().text_size(12).text_color(hex(t, "dim")).child(this.path))
        .when(isMarkdown(this.path), el => el.child(this.viewSwitch(t)))
        .when(this.canHandOff(), el => el.child(this.button("Open in Fresh", "editor-fresh", cx => { this.adopt(); cx.spawn(async acx => this.openInFresh(acx)); }, t))))
      .when(Boolean(this.doc.conflict), el => el.child(h_flex().flex_none().px(14).py(8).gap(8).items_center().border_b(1).border_color(hex(t, "border")).bg(hex(t, "surface"))
        .child(div().flex_1().min_w(0).text_size(12).text_color(hex(t, "blocked")).child("This file changed on disk since you opened it."))
        .child(this.button("Reload", "editor-reload", cx => { cx.spawn(async acx => this.open(acx)); }, t))
        .child(this.button("Overwrite", "editor-overwrite", cx => this.overwrite(cx), t))))
      .when(Boolean(notice), el => el.child(div().flex_none().px(14).py(6).text_size(12).text_color(hex(t, "dim")).child(notice ?? "")))
      .child(this.body(t, status.kind === "loading", cx));
  }
}
