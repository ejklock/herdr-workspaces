// Side-by-side diff of one file, HEAD against the working tree; the Changes list picks the file.
import { View, div, list, svg } from "gpui-kit";
import type { Context, AsyncContext, Element } from "gpui-kit";
import { v_flex, h_flex, Scrollbar, v_virtual_list, VirtualListScrollHandle } from "gpui-base";
import { runHost, hostExec, hostReadTextFile } from "#adapters/host.ts";
import {
  targetToShow,
  differsFrom,
  reloadsOnTick,
  displayRows,
  shownIndexOf,
  loadView,
  type ViewTarget,
  type RowMark,
  type DisplayRow,
  type View as DiffView,
} from "./rows.ts";
import {
  stops,
  step,
  currentBlock,
  rulerMarks,
  isNewFile,
  type RulerMark,
  stepsOf,
  clampCursor,
  editorTarget,
  wrapsLines,
  openButtonLabel,
  type EditorClaims,
} from "./nav.ts";
import { shortCommitOf } from "../kernel/view-targets.ts";
import type { Row, Cell } from "./diff.ts";
import { rowSpans, wrapPieces, mergeSpans, type Segment, type Span } from "./words.ts";
import { cachedSyntaxLines, syntaxLines, syntaxPalette, sideTexts, type SyntaxSpan } from "./syntax.ts";
import hljs from "@highlightjs/cdn-assets/es/highlight.js";
import { TARGETS_KEY, WRAP_KEY, EARLIER_TARGETS_KEY, EARLIER_WRAP_KEY, renamedKey } from "./rows.ts";
import { diffTints, type DiffTints, type Tint } from "./tints.ts";

type Hex = `#${string}`;
type Colors = Record<string, string>;

const CONTEXT = 3;
const ROW_HEIGHT = 20;
const BAND_WIDTH = 18;
const BUTTON_SIZE = 26;
const RULER_WIDTH = 12;

type Palette = ReturnType<typeof syntaxPalette>;
type Tokens = { old: SyntaxSpan[][]; new: SyntaxSpan[][] };

const hex = (t: Colors, name: string): Hex => {
  const v = t[name];
  return v?.startsWith("#") ? (v as Hex) : "#808080";
};

/** A Lucide icon of this mod's folder, `size` pixels square and drawn in `color`. */
const icon = (name: string, size: number, color: Hex): Element =>
  svg(`mods/editor-diff/${name}.svg`).size(size).flex_none().text_color(color);

export default class Diff extends View {
  private target: ViewTarget | undefined;
  private rows: Row[] = [];
  private shown: DisplayRow[] = [];
  private expanded = new Set<number>();
  private message: string | undefined = "No file selected";
  private watched: string | undefined;
  private generation = 0;
  private loading = false;
  private scroller: VirtualListScrollHandle | undefined;
  private cursor: number | undefined;
  private bodyHeight = 0;
  private deleted = false;
  private notice: string | undefined;
  private tokens: Tokens = { old: [], new: [] };
  private heads = new Set<string>();
  private tokensOf: string | undefined;
  private marks = new Map<number, RowMark>();
  private centerPending = false;

  override init(_props: unknown, cx: AsyncContext): void {
    this.scroller = VirtualListScrollHandle.new();
    this.follow(cx);
    cx.timer.every(10000, (cx) => {
      if (reloadsOnTick(this.target, this.loading)) this.reload(cx);
    });
  }

  private wraps(): boolean {
    return wrapsLines(
      renamedKey(runHost({ verb: "shared", key: WRAP_KEY }), runHost({ verb: "shared", key: EARLIER_WRAP_KEY })),
    );
  }
  private current(): ViewTarget | undefined {
    return targetToShow(
      renamedKey(runHost({ verb: "shared", key: TARGETS_KEY }), runHost({ verb: "shared", key: EARLIER_TARGETS_KEY })),
      runHost({ verb: "props" }),
      runHost({ verb: "focused" })?.space,
    );
  }

  /** Loads again when the target to show is not the one shown. */
  private follow(cx: AsyncContext | Context): void {
    const next = this.current();
    if (!next || !differsFrom(next, this.target)) return;
    this.target = next;
    this.expanded = new Set();
    this.cursor = undefined;
    this.notice = undefined;
    this.deleted = false;
    this.marks = new Map();
    this.centerPending = next.kind === "at" || next.kind === "replace";
    this.watch(next, cx);
    this.reload(cx);
  }

  private reload(cx: AsyncContext | Context): void {
    const target = this.target;
    if (!target) return;
    const generation = ++this.generation;
    this.loading = true;
    cx.spawn(async (cx) => {
      try {
        const view = await loadView({ exec: hostExec, readTextFile: hostReadTextFile, heads: this.heads }, target);
        if (generation === this.generation) {
          this.apply(view, generation, cx);
          cx.notify();
        }
      } finally {
        if (generation === this.generation) this.loading = false;
      }
    });
  }

  /**
   * Shows the rows at once. Colors already computed are set in the same pass; otherwise the file keeps the colors
   * it had (a line whose text changed is drawn plain by `spansOf`) and a different file starts plain, and the
   * colors follow from a task that runs after a frame has painted.
   */
  private apply(view: DiffView, generation: number, cx: AsyncContext): void {
    this.deleted = view.deleted === true;
    if (view.kind === "message") {
      this.rows = [];
      this.shown = [];
      this.marks = new Map();
      this.tokens = { old: [], new: [] };
      this.tokensOf = undefined;
      this.message = view.text;
      this.cursor = undefined;
      return;
    }
    this.rows = view.rows;
    this.message = view.rows.length === 0 ? "Empty file" : undefined;
    this.fold();
    this.cursor = clampCursor(this.cursor, stops(this.shown).length);
    this.placeMatch(view, generation, cx);
    const text = this.textsOf(view.rows);
    const path = this.target?.path ?? "";
    const known = { old: cachedSyntaxLines(text.old, path), new: cachedSyntaxLines(text.new, path) };
    const of = this.target ? JSON.stringify([this.target.on ?? null, this.target.root, this.target.path]) : undefined;
    if (known.old && known.new) {
      this.tokens = { old: known.old, new: known.new };
      this.tokensOf = of;
      return;
    }
    if (this.tokensOf !== of) this.tokens = { old: [], new: [] };
    this.tokensOf = of;
    cx.timer.after(0, (cx) => {
      if (generation !== this.generation) return;
      this.tokens = { old: syntaxLines(hljs, text.old, path), new: syntaxLines(hljs, text.new, path) };
      cx.notify();
    });
  }

  /** What a file shown at a line has to colour is its one side; a diff has both. */
  private textsOf(rows: readonly Row[]): { old: string; new: string } {
    const text = sideTexts(rows);
    return this.target?.kind === "at" ? { old: "", new: text.new } : text;
  }

  /** Keeps the ranges to mark and, for a target not centred yet, schedules the centring. */
  private placeMatch(view: Extract<DiffView, { kind: "rows" }>, generation: number, cx: AsyncContext): void {
    this.marks = new Map((view.marks ?? []).map((mark) => [mark.row, mark]));
    if (this.centerPending && view.center !== undefined) this.centerOn(view.center, generation, cx);
  }

  /** Puts the change cursor on the centred block, if any, and scrolls its displayed row to the middle once after a frame has painted. */
  private centerOn(center: number, generation: number, cx: AsyncContext): void {
    const row = this.target ? shownIndexOf(this.target, this.rows, CONTEXT, this.expanded, center) : center;
    const stop = stops(this.shown).indexOf(row);
    if (stop !== -1) this.cursor = stop;
    cx.timer.after(0, (cx) => {
      if (generation !== this.generation) return;
      const shown = this.target ? shownIndexOf(this.target, this.rows, CONTEXT, this.expanded, center) : center;
      this.scroller?.scroll_to_item(shown, "center");
      this.centerPending = false;
      cx.notify();
    });
  }

  private move(direction: "previous" | "next", cx: Context): void {
    const cursor = step(this.cursor, stops(this.shown).length, direction);
    if (cursor !== undefined) this.goTo(cursor, cx);
  }

  private goTo(cursor: number, cx: Context): void {
    const stop = stops(this.shown)[cursor];
    if (stop === undefined) return;
    this.cursor = cursor;
    this.scroller?.scroll_to_item(stop, "center");
    cx.notify();
  }

  private resized(height: number, cx: Context): void {
    if (height === this.bodyHeight) return;
    this.bodyHeight = height;
    cx.notify();
  }

  private toggleWrap(cx: Context): void {
    runHost({ verb: "setShared", key: WRAP_KEY, value: !this.wraps() });
    cx.notify();
  }

  private openInEditor(cx: Context): void {
    const target = this.target;
    const f = runHost({ verb: "focused" });
    if (!target || !f) return;
    const path = `${target.root}/${target.path}`;
    const claims = (runHost({ verb: "shared", key: "editor.claims" }) ?? {}) as EditorClaims;
    const where = editorTarget({
      panes: runHost({ verb: "panes" }),
      claims,
      focused: { tab: f.tab, pane: f.pane },
      path,
      on: target.on,
    });
    if (!where) return;
    const open = { path, on: target.on };
    try {
      if (where.kind === "focus") runHost({ verb: "run", name: "pane.focus", args: { pane: where.pane } });
      else if (where.kind === "split")
        runHost({
          verb: "run",
          name: "pane.split",
          args: { direction: "right", pane: where.pane, mod: "editor", props: open },
        });
      else runHost({ verb: "run", name: "tab.new", args: { mod: "editor", props: open } });
      this.notice = undefined;
    } catch (e) {
      this.notice = String(e);
    }
    cx.notify();
  }

  /** A header button showing a text glyph, or the Lucide icon of this mod's folder a `{ icon }` names, in the button's color; `label`, when given, is its tooltip and accessible name. */
  private button(
    id: string,
    glyph: string | { icon: string },
    enabled: boolean,
    t: Colors,
    click: (cx: Context) => void,
    background = "raised",
    label?: string,
  ): Element {
    const color = enabled ? hex(t, "foreground") : hex(t, "dim");
    return div()
      .id(id)
      .w(BUTTON_SIZE)
      .h(BUTTON_SIZE)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(6)
      .bg(hex(t, background))
      .text_color(color)
      .when(enabled, (el) =>
        el
          .cursor_pointer()
          .hover((s) => s.bg(hex(t, "hover")))
          .on_click((_e, cx) => click(cx)),
      )
      .when(label !== undefined, (el) => el.accessibility_label(label ?? "").tooltip(label ?? ""))
      .child(typeof glyph === "string" ? glyph : icon(glyph.icon, 16, color));
  }

  /** The header button that turns long-line wrapping on and off, lit while wrapping. */
  private wrapButton(t: Colors): Element {
    return this.button(
      "diff-wrap",
      { icon: "text-wrap" },
      true,
      t,
      (cx) => this.toggleWrap(cx),
      this.wraps() ? "selected" : "raised",
      "Wrap lines",
    );
  }

  private title(t: Colors): Element {
    const path = this.target?.path ?? "Diff";
    const slash = path.lastIndexOf("/");
    const place =
      this.target?.kind === "at"
        ? `:${this.target.line + 1}`
        : this.target?.kind === "replace"
          ? " (Replace Preview)"
          : "";
    const title = h_flex().flex_1().min_w(0).overflow_hidden();
    if (slash >= 0)
      title.child(
        div()
          .min_w(0)
          .truncate()
          .text_color(hex(t, "dim"))
          .child(path.slice(0, slash + 1)),
      );
    title.child(
      div()
        .flex_none()
        .whitespace_nowrap()
        .font_bold()
        .child(path.slice(slash + 1) + place),
    );
    const commit = shortCommitOf(this.target);
    return commit === undefined
      ? title
      : title.child(
          div()
            .flex_none()
            .ml(8)
            .px(6)
            .rounded(4)
            .bg(hex(t, "raised"))
            .text_size(11)
            .text_color(hex(t, "dim"))
            .child(commit),
        );
  }

  private counts(t: Colors): Element[] {
    const added = this.rows.filter((row) => row.kind === "change" && row.right).length;
    const removed = this.rows.filter((row) => row.kind === "change" && row.left).length;
    return [
      div().flex_none().text_color(hex(t, "ansi2")).child(`+${added}`),
      div().flex_none().text_color(hex(t, "ansi1")).child(`\u2212${removed}`),
    ];
  }

  private position(count: number): string {
    return this.cursor === undefined ? `${count} ${count === 1 ? "change" : "changes"}` : `${this.cursor + 1}/${count}`;
  }

  private header(t: Colors): Element {
    const starts = stops(this.shown);
    const can = stepsOf(this.cursor, starts.length);
    const position = this.position(starts.length);
    const bar = h_flex()
      .h(36)
      .flex_none()
      .px(12)
      .gap(8)
      .items_center()
      .border_b(1)
      .border_color(hex(t, "border"))
      .child(this.title(t));
    if (this.message === undefined && this.target?.kind === "at") {
      bar.child(this.wrapButton(t));
    } else if (this.message === undefined) {
      if (isNewFile(this.rows)) bar.child(div().flex_none().text_color(hex(t, "ansi2")).child("New file"));
      bar
        .children(this.counts(t))
        .child(div().flex_none().text_color(hex(t, "dim")).child(position))
        .child(
          this.button(
            "diff-previous",
            { icon: "arrow-up" },
            can.previous,
            t,
            (cx) => this.move("previous", cx),
            "raised",
            "Previous change",
          ),
        )
        .child(
          this.button(
            "diff-next",
            { icon: "arrow-down" },
            can.next,
            t,
            (cx) => this.move("next", cx),
            "raised",
            "Next change",
          ),
        )
        .child(this.wrapButton(t));
    }
    if (this.target && !this.deleted)
      bar.child(
        this.button(
          "diff-open",
          { icon: "external-link" },
          true,
          t,
          (cx) => this.openInEditor(cx),
          "raised",
          openButtonLabel(this.target.path, shortCommitOf(this.target) !== undefined),
        ),
      );
    return bar;
  }

  private fold(): void {
    this.shown = this.target?.kind === "at" ? [...this.rows] : displayRows(this.rows, CONTEXT, this.expanded);
  }

  private watch(target: ViewTarget, cx: AsyncContext | Context): void {
    if (target.on) {
      this.watched = undefined;
      return;
    }
    if (this.watched === target.root) return;
    const root = (this.watched = target.root);
    cx.spawn(async (cx) => {
      try {
        while (this.watched === root) {
          await runHost({ verb: "watchFolder", path: root });
          if (this.watched === root) this.reload(cx);
        }
      } catch {
        if (this.watched === root) this.watched = undefined;
      }
    });
  }

  private expand(key: string, cx: Context): void {
    const id = key.startsWith("hidden:") ? Number(key.slice(7)) : Number.NaN;
    if (Number.isNaN(id)) return;
    this.expanded.add(id);
    this.fold();
    cx.notify();
  }

  private spansOf(cell: Cell | undefined, side: SyntaxSpan[][]): SyntaxSpan[] {
    if (!cell) return [];
    const spans = side[cell.line - 1];
    return spans && spans.map((span) => span.text).join("") === cell.text
      ? spans
      : cell.text === ""
        ? []
        : [{ text: cell.text }];
  }

  /** `wordTint` colors the changed words and defaults to `tint`, which also washes the whole line. */
  private cell(
    cell: Cell | undefined,
    side: SyntaxSpan[][],
    marker: string,
    tint: Tint | undefined,
    words: Span[] | undefined,
    t: Colors,
    palette: Palette,
    wrap: boolean,
    wordTint: Tint | undefined = tint,
  ): Element[] {
    const shade = (el: Element): Element => {
      const washed = tint && cell ? el.bg(tint.line) : el;
      return wrap ? washed.self_stretch() : washed;
    };
    const number = h_flex()
      .w(58)
      .flex_none()
      .px(6)
      .gap(4)
      .text_color(hex(t, "dim"))
      .child(
        div()
          .flex_1()
          .text_right()
          .child(cell ? String(cell.line) : ""),
      )
      .child(
        div()
          .w(8)
          .flex_none()
          .child(cell ? marker : ""),
      );
    return [
      shade(number),
      shade(
        this.segments(mergeSpans(this.spansOf(cell, side), wordTint ? words : undefined), wordTint, t, palette, wrap),
      ),
    ];
  }

  private segments(segments: Segment[], tint: Tint | undefined, t: Colors, palette: Palette, wrap: boolean): Element {
    const shown = wrap ? wrapPieces(segments) : segments;
    const row = h_flex()
      .flex_1()
      .min_w(0)
      .px(6)
      .overflow_hidden()
      .children(shown.map((segment) => this.segment(segment, tint, t, palette)));
    return wrap ? row.flex_wrap() : row;
  }

  private segment(segment: Segment, tint: Tint | undefined, t: Colors, palette: Palette): Element {
    const color = (segment.color && palette[segment.color]) ?? hex(t, "foreground");
    const el = div().flex_none().whitespace_nowrap().text_color(color).child(segment.text);
    return segment.changed && tint ? el.bg(tint.word) : el;
  }

  private hidden(row: Extract<DisplayRow, { kind: "hidden" }>, t: Colors): Element {
    return h_flex()
      .w_full()
      .h(ROW_HEIGHT)
      .flex_none()
      .px(12)
      .gap(6)
      .items_center()
      .bg(hex(t, "raised"))
      .text_color(hex(t, "dim"))
      .cursor_pointer()
      .child(icon("chevrons-up-down", 12, hex(t, "dim")))
      .child(row.label);
  }

  private band(row: DisplayRow, tints: DiffTints, wrap: boolean): Element {
    const band = wrap ? div().w(BAND_WIDTH).self_stretch().flex_none() : div().w(BAND_WIDTH).h_full().flex_none();
    if (row.kind !== "change") return band;
    return band.bg((row.right ? tints.added : tints.removed).line);
  }

  /** A line of a file shown at a line: its number and text, with the match range on it in the added words' tint. */
  private plainLine(
    row: DisplayRow,
    index: number,
    t: Colors,
    tints: DiffTints,
    palette: Palette,
    wrap: boolean,
  ): Element {
    const cell = row.kind === "same" ? row.right : undefined;
    const mark = this.marks.get(index);
    const words: Span[] | undefined =
      cell && mark
        ? [
            { text: cell.text.slice(0, mark.start), changed: false },
            { text: cell.text.slice(mark.start, mark.end), changed: true },
            { text: cell.text.slice(mark.end), changed: false },
          ]
        : undefined;
    const [no, text] = this.cell(cell, this.tokens.new, "", undefined, words, t, palette, wrap, tints.added) as [
      Element,
      Element,
    ];
    const columns = h_flex().w_full().flex_none();
    return (wrap ? columns.min_h(ROW_HEIGHT).items_start() : columns.h(ROW_HEIGHT)).child(no).child(text);
  }

  private line(
    row: DisplayRow,
    t: Colors,
    tints: DiffTints,
    palette: Palette,
    current: number | undefined,
    wrap: boolean,
    single: boolean,
  ): Element {
    if (row.kind === "hidden") return this.hidden(row, t);
    const changed = row.kind === "change";
    const words = rowSpans(row);
    const [leftNo, leftText] = this.cell(
      row.left,
      this.tokens.old,
      changed ? "\u2212" : "",
      changed ? tints.removed : undefined,
      words?.left,
      t,
      palette,
      wrap,
    ) as [Element, Element];
    const [rightNo, rightText] = this.cell(
      row.right,
      this.tokens.new,
      changed ? "+" : "",
      changed ? tints.added : undefined,
      words?.right,
      t,
      palette,
      wrap,
    ) as [Element, Element];
    const bar = wrap ? div().w(3).self_stretch().flex_none() : div().w(3).h_full().flex_none();
    const marked = changed && row.block === current;
    const columns = h_flex().w_full().flex_none();
    return (wrap ? columns.min_h(ROW_HEIGHT).items_start() : columns.h(ROW_HEIGHT))
      .child(marked ? bar.bg(hex(t, "accent")) : bar)
      .when(!single, (el) =>
        el
          .child(leftNo)
          .child(leftText)
          .child(this.band(row, tints, wrap)),
      )
      .child(rightNo)
      .child(rightText);
  }

  private ruler(marks: readonly RulerMark[], current: number | undefined, t: Colors): Element {
    const color = { added: "ansi2", removed: "ansi1", changed: "blocked" } as const;
    return div()
      .w(RULER_WIDTH)
      .h_full()
      .flex_none()
      .relative()
      .bg(hex(t, "surface"))
      .border_l(1)
      .border_color(hex(t, "border"))
      .children(
        marks.map((mark) =>
          div()
            .id(`diff-mark-${mark.stop}`)
            .absolute()
            .top(mark.top)
            .left(1)
            .w(RULER_WIDTH - 2)
            .h(mark.size)
            .bg(hex(t, color[mark.kind]))
            .cursor_pointer()
            .when(mark.stop === current, (el) => el.border_1().border_color(hex(t, "foreground")))
            .on_click((_e, cx) => this.goTo(mark.stop, cx)),
        ),
      );
  }

  private keyOf(i: number): string {
    const row = this.shown[i];
    return row?.kind === "hidden" ? `hidden:${row.id}` : `row:${i}`;
  }

  override render(cx: Context) {
    this.follow(cx);
    const t = runHost({ verb: "theme" });
    const tints = diffTints(t);
    const palette = syntaxPalette(t);
    const current = currentBlock(this.shown, this.cursor);
    const wrap = this.wraps();
    const single = isNewFile(this.rows);
    const plain = this.target?.kind === "at";
    const draw = (row: DisplayRow, i: number, wrapped: boolean): Element =>
      plain
        ? this.plainLine(row, i, t, tints, palette, wrapped)
        : this.line(row, t, tints, palette, current, wrapped, single);
    const font = String(runHost({ verb: "settings" })["font_family"] ?? "JetBrains Mono");
    const marks = this.message === undefined ? rulerMarks(this.shown, this.bodyHeight) : [];
    const body =
      this.message === undefined
        ? h_flex()
            .id("diff-body")
            .flex_1()
            .min_h(0)
            .on_size_change((size, cx) => this.resized(size.height, cx))
            .child(
              div()
                .flex_1()
                .min_w(0)
                .h_full()
                .relative()
                .child(
                  wrap
                    ? list(
                        "diff-rows-wrap",
                        this.shown.length,
                        (i) => this.keyOf(i),
                        (i) => draw(this.shown[i]!, i, true),
                      )
                        .on_item_click((key, cx) => this.expand(key, cx))
                        .track_scroll(this.scroller!)
                        .size_full()
                    : v_virtual_list(
                        "diff-rows",
                        this.shown.length,
                        ROW_HEIGHT,
                        (i) => this.keyOf(i),
                        (range) =>
                          this.shown.slice(range.start, range.end).map((row, i) => draw(row, range.start + i, false)),
                      )
                        .on_item_click((key, cx) => this.expand(key, cx))
                        .track_scroll(this.scroller!)
                        .size_full(),
                )
                .child(
                  Scrollbar.vertical(wrap ? "diff-rows-wrap" : "diff-rows")
                    .viewport_from_layout()
                    .absolute()
                    .inset_0(),
                ),
            )
            .child(this.ruler(marks, this.cursor, t))
        : div().p(12).text_color(hex(t, "dim")).child(this.message);
    return v_flex()
      .id("diff")
      .size_full()
      .min_h(0)
      .overflow_hidden()
      .bg(hex(t, "background"))
      .text_color(hex(t, "foreground"))
      .text_size(12)
      .font_family(font)
      .child(this.header(t))
      .when(this.notice !== undefined, (el) =>
        el.child(
          div()
            .px(12)
            .py(6)
            .flex_none()
            .text_color(hex(t, "dim"))
            .child(this.notice ?? ""),
        ),
      )
      .child(body);
  }
}
