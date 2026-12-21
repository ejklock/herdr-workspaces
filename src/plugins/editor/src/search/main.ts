// The search view of the Workspaces sidebar: a query box with match case, whole word, regular expression toggles, include/exclude globs,
// and expandable replace controls; it searches the focused space's folder 300 ms after the last change, previews matches or replace diffs in editor-diff,
// and replaces per match, per file, or across all results while skipping unsaved open editor files.
import { View, div, list, svg } from "gpui-kit";
import type { Context, AsyncContext, Element } from "gpui-kit";
import type { FocusHandle } from "gpui";
import { v_flex, h_flex, Button, InputState, Input, Scrollbar, Toggle } from "gpui-base";
import { runHost, hostExec, hostReadTextFile, hostWriteTextFile } from "#adapters/host.ts";
import { diffTarget, nextTargets, paneProps, renamedKey } from "../kernel/diff-pane.ts";
import type { FileToShow } from "../kernel/diff-pane.ts";
import { localMachines, machineToReach } from "@herdr-ade/kernel";
import { UNSAVED_KEY } from "../kernel/unsaved.ts";
import { TARGETS_KEY, EARLIER_TARGETS_KEY, type ReplaceQuery } from "../kernel/view-targets.ts";
import {
  RowsCache,
  Sequence,
  planOf,
  replaceQueryOf,
  requestOf,
  segmentsOf,
  summaryOf,
  toggled,
  type PanelRow,
  type ReplacePreview,
  type ResultCounts,
  type SearchInputs,
  type Shown,
} from "./panel.ts";
import {
  replaceAllCounts,
  replaceConfirmPrompt,
  replaceFiles,
  replaceSummaryNote,
  unsavedPathsOf,
  type FileToReplace,
  type ResolvedTargets,
} from "./replace-run.ts";
import { resolvePathsThroughExec } from "./resolve-paths.ts";
import { POLL_INTERVAL_MS, SearchRun, isRunning } from "./run.ts";

type Hex = `#${string}`;
type Colors = Record<string, Hex>;

const colorsOf = (t: Record<string, string>): Colors =>
  Object.fromEntries(Object.entries(t).map(([name, v]) => [name, v.startsWith("#") ? (v as Hex) : "#808080"]));

/** The arrow of a fold: a Lucide icon of this mod's folder, right while folded and down while open, drawn in `color`. */
const foldArrow = (folded: boolean, color: Hex): Element =>
  svg(`mods/editor-search/chevron-${folded ? "right" : "down"}.svg`)
    .size(12)
    .flex_none()
    .text_color(color);

/** How long after the last change the search starts, so a burst of keystrokes costs one search. */
const DEBOUNCE_MS = 300;

type Place = { root: string; on: string | null };

/** Resolves the real path of many local paths in a few batched `exec` calls. */
const resolveLocalPaths = (paths: readonly string[]) => resolvePathsThroughExec(hostExec, paths);

/** The focused space's folder and machine, none when the space has no folder. */
function place(): Place | undefined {
  const all = runHost({ verb: "spaces" }),
    id = runHost({ verb: "focused" })?.space;
  const space = all.find((s) => s.id === id) ?? all.find((s) => s.active);
  return space && space.folder ? { root: space.folder, on: space.machine } : undefined;
}

export default class Search extends View {
  private handle!: FocusHandle;
  private query!: InputState;
  private replaceInput!: InputState;
  private include!: InputState;
  private exclude!: InputState;
  private matchCase = false;
  private wholeWord = false;
  private regex = false;
  private replaceOpen = false;
  private preserveCase = false;
  private outcome: Shown | undefined;
  /** The folder and machine the outcome was searched in, which a click opens or replaces files from. */
  private searched: Place | undefined;
  /** The query that produced the current outcome, kept snapshot-stable across edits during the debounce window. */
  private searchedQuery: ReplaceQuery | undefined;
  private collapsed: ReadonlySet<string> = new Set();
  private selectedKey: string | undefined;
  /** The pending Replace All question; its counts fill in once the files are resolved, and clearing the field drops a resolution still running. */
  private confirm:
    | { counts: { occurrences: number; files: number } | undefined; targets: ResolvedTargets | undefined }
    | undefined;
  private replacing = false;
  private local: ReadonlySet<string> | undefined;
  private note: string | undefined;
  private searching = false;
  private context = "";
  private readonly runs = new Sequence();
  private readonly typing = new Sequence();
  /** The search whose rg runs now, if any. */
  private run: SearchRun | undefined;
  private readonly rowsCache = new RowsCache();
  /** The summary of the outcome last shown, so a render of the same outcome counts nothing again. */
  private summarised: { outcome: Shown | undefined; text: string | undefined } | undefined;

  override init(_props: unknown, cx: AsyncContext): void {
    this.handle = cx.focus_handle();
    this.query = InputState.new({ placeholder: "Search" });
    this.replaceInput = InputState.new({ placeholder: "Replace" });
    this.include = InputState.new({ placeholder: "Files to include" });
    this.exclude = InputState.new({ placeholder: "Files to exclude" });
    for (const input of [this.query, this.include, this.exclude]) {
      input.on("change", (_e, cx) => this.changed(cx));
      input.on("submit", (_e, cx) => this.changed(cx, 0));
    }
    this.replaceInput.on("change", (_e, cx) => {
      this.confirm = undefined;
      this.note = undefined;
      cx.notify();
    });
    this.replaceInput.on("submit", (_e, cx) => this.askReplaceAll(cx));
  }

  private inputs(): SearchInputs {
    return {
      pattern: this.query.value(),
      matchCase: this.matchCase,
      wholeWord: this.wholeWord,
      regex: this.regex,
      include: this.include.value(),
      exclude: this.exclude.value(),
    };
  }

  /**
   * Stops the search whose rg runs and takes the next run number, so nothing it still says is kept.
   *
   * @returns {Promise<void>} Resolves once rg is stopped and its files are removed.
   */
  private halt(): Promise<void> {
    this.runs.begin();
    const run = this.run;
    this.run = undefined;
    return run === undefined ? Promise.resolve() : run.stop();
  }

  /** Stops the search when the panel closes. */
  override async close(_cx: AsyncContext): Promise<void> {
    await this.halt();
  }

  /** Shows `shown` in place of the results and drops any search still running. */
  private settle(shown: Shown | undefined, cx: Context, note?: string): void {
    void this.halt();
    this.outcome = shown;
    this.searched = undefined;
    this.searchedQuery = undefined;
    this.searching = false;
    this.note = note;
    this.confirm = undefined;
    this.selectedKey = undefined;
    cx.notify();
  }

  /** Searches after `delay` ms with nothing changed since; an emptied field clears the results at once and drops any search still running. */
  private changed(cx: Context, delay = DEBOUNCE_MS): void {
    this.confirm = undefined;
    this.selectedKey = undefined;
    const ticket = this.typing.begin();
    const plan = planOf(this.inputs(), place()?.root);
    if (plan.kind === "clear") {
      this.settle(undefined, cx);
      return;
    }
    if (plan.kind === "no-folder") {
      this.settle({ kind: "no-folder" }, cx);
      return;
    }
    cx.timer.after(delay, (timerCx) => {
      if (this.typing.accepts(ticket)) this.search(timerCx);
    });
  }

  /** Runs the search for the current fields in the focused space's folder, showing the results as rg finds them; the search before it is stopped, and what it still says is dropped. */
  private search(cx: Context, preservedNote?: string): void {
    this.confirm = undefined;
    this.selectedKey = undefined;
    const inputs = this.inputs();
    const at = place(),
      plan = planOf(inputs, at?.root);
    if (plan.kind === "clear") {
      this.settle(undefined, cx, preservedNote);
      return;
    }
    if (plan.kind === "no-folder" || at === undefined) {
      this.settle({ kind: "no-folder" }, cx, preservedNote);
      return;
    }
    void this.halt();
    const number = this.runs.begin();
    const run = new SearchRun(hostExec, at, plan.request);
    this.run = run;
    this.searching = true;
    this.note = preservedNote;
    const query = replaceQueryOf(inputs);
    cx.spawn((cx) => this.follow({ run, number, at, query }, cx));
    cx.notify();
  }

  /**
   * Shows what a started search finds, polling it until it ends or a newer search takes its place.
   *
   * @param {{ run: SearchRun; number: number; at: Place; query: ReplaceQuery }} task - The search run, sequence number, searched place and snapshotted query.
   * @param {AsyncContext} cx - The task's context, which redraws the panel.
   * @returns {Promise<void>} Resolves when the search ended or was replaced.
   */
  private async follow(
    task: { run: SearchRun; number: number; at: Place; query: ReplaceQuery },
    cx: AsyncContext,
  ): Promise<void> {
    let outcome = await task.run.start();
    while (this.runs.accepts(task.number)) {
      if (outcome !== this.outcome) {
        this.outcome = outcome;
        this.searched = task.at;
        this.searchedQuery = task.query;
        this.searching = isRunning(outcome);
        this.confirm = undefined;
        cx.notify();
      }
      if (!isRunning(outcome)) return;
      await cx.sleep(POLL_INTERVAL_MS);
      if (this.runs.accepts(task.number)) outcome = await task.run.poll();
    }
  }

  /** Hands the match to the diff pane through the focused space's entry in the shared targets, then opens that pane when none shows. */
  private show(target: FileToShow, cx: Context): void {
    const f = runHost({ verb: "focused" });
    if (!f) return;
    this.note = undefined;
    const targets = nextTargets(
      renamedKey(runHost({ verb: "shared", key: TARGETS_KEY }), runHost({ verb: "shared", key: EARLIER_TARGETS_KEY })),
      f.space,
      target,
      runHost({ verb: "spaces" }).map((s) => s.id),
    );
    const entry = targets[f.space]!;
    const tabs =
      runHost({ verb: "spaces" })
        .find((s) => s.id === f.space)
        ?.tabs.map((t) => t.id) ?? [];
    const action = diffTarget({ panes: runHost({ verb: "panes" }), focused: { tab: f.tab, pane: f.pane }, tabs });
    try {
      runHost({ verb: "setShared", key: TARGETS_KEY, value: targets });
      if (action?.kind === "focus") this.handle.focus();
      else if (action?.kind === "split")
        runHost({
          verb: "run",
          name: "pane.split",
          args: {
            direction: "right",
            pane: action.pane,
            mod: "editor-diff",
            props: paneProps(f.space, entry),
          },
        });
      else if (action?.kind === "tab")
        runHost({ verb: "run", name: "tab.new", args: { mod: "editor-diff", props: paneProps(f.space, entry) } });
    } catch (e) {
      this.note = `Cannot open the file: ${String(e)}`;
    }
    cx.notify();
  }

  private replacePreview(): ReplacePreview | undefined {
    if (!this.replaceOpen || this.searchedQuery === undefined) return undefined;
    return { query: this.searchedQuery, replace: this.replaceInput.value(), preserveCase: this.preserveCase };
  }

  private click(key: string, cx: Context): void {
    if (this.searched === undefined) return;
    const click = this.rowsCache.click(key, this.searched, this.replacePreview());
    if (click === undefined) return;
    this.selectedKey = key;
    if (click.kind === "toggle") {
      this.collapsed = toggled(this.collapsed, click.path);
      cx.notify();
    } else this.show(click.target, cx);
  }

  private secondaryClick(key: string, cx: Context): void {
    if (this.rowsCache.rowKind(key) === undefined) return;
    this.selectedKey = key;
    this.replaceOpen = true;
    cx.notify();
  }

  private askReplaceAll(cx: Context): void {
    if (!this.replaceOpen || this.replacing || this.rowsCache.totals().occurrences === 0) return;
    const pending: NonNullable<typeof this.confirm> = { counts: undefined, targets: undefined };
    this.confirm = pending;
    this.note = undefined;
    cx.notify();
    const targets = this.rowsCache.allTargets();
    const on = this.searched?.on ?? null;
    cx.spawn(async (acx) => {
      const local = await this.localMachinesSet();
      const resolvePaths = machineToReach(on, local) === null ? resolveLocalPaths : undefined;
      const { occurrences, files, targets: resolved } = await replaceAllCounts({ resolvePaths }, targets);
      if (this.confirm !== pending) return;
      pending.counts = { occurrences, files };
      pending.targets = resolved;
      acx.notify();
    });
  }

  private replaceSelectedMatch(cx: Context): void {
    const target = this.selectedKey !== undefined ? this.rowsCache.matchTarget(this.selectedKey) : undefined;
    if (target !== undefined) this.startReplace([target], cx);
  }

  private replaceSelectedFile(cx: Context): void {
    const target = this.selectedKey !== undefined ? this.rowsCache.fileTarget(this.selectedKey) : undefined;
    if (target !== undefined) this.startReplace([target], cx);
  }

  private confirmReplaceAll(cx: Context): void {
    const targets = this.rowsCache.allTargets();
    if (targets.length > 0) this.startReplace(targets, cx, this.confirm?.targets);
  }

  private async localMachinesSet(): Promise<ReadonlySet<string>> {
    if (this.local !== undefined) return this.local;
    try {
      const result = await runHost({ verb: "hc", args: ["machine", "ls", "--json"] });
      if (result.code === 0) {
        this.local = localMachines(result.stdout);
        return this.local;
      }
    } catch {
      // Transient hc failures stay uncached so the next replace can retry.
    }
    return new Set();
  }

  private startReplace(targets: readonly FileToReplace[], cx: Context, resolved?: ResolvedTargets): void {
    const placeAt = this.searched;
    const query = this.searchedQuery;
    if (this.replacing || placeAt === undefined || query === undefined || targets.length === 0) return;
    this.replacing = true;
    this.confirm = undefined;
    cx.notify();
    const replace = this.replaceInput.value();
    const preserveCase = this.preserveCase;
    cx.spawn(async (acx) => {
      try {
        const local = await this.localMachinesSet();
        const unsaved = unsavedPathsOf(
          runHost({ verb: "shared", key: UNSAVED_KEY }),
          runHost({ verb: "panes" }),
          placeAt.on,
          local,
        );
        const summary = await replaceFiles(
          { readTextFile: hostReadTextFile, writeTextFile: hostWriteTextFile, resolvePaths: resolveLocalPaths },
          { files: targets, query, replace, preserveCase, on: placeAt.on, local, unsaved, targets: resolved },
        );
        const note = replaceSummaryNote(summary);
        this.replacing = false;
        if (summary.kind === "done") this.search(acx, note);
        else {
          this.note = note;
          acx.notify();
        }
      } finally {
        this.replacing = false;
        acx.notify();
      }
    });
  }

  private inputBox(id: string, input: InputState, t: Colors) {
    return div()
      .id(id)
      .flex_1()
      .min_w(0)
      .h(26)
      .px(8)
      .flex()
      .items_center()
      .rounded(6)
      .border_1()
      .border_color(t["border"]!)
      .cursor_text()
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .child(Input.new(input).h_full().text_size(12).text_color(t["foreground"]!));
  }

  /** A button that stays down while its option is on; `label` is its text or its icon. */
  private toggle(
    id: string,
    label: string | Element,
    title: string,
    on: boolean,
    onChange: (next: boolean, cx: Context) => void,
    t: Colors,
  ) {
    return Toggle.new(id)
      .pressed(on)
      .accessibility_label(title)
      .tooltip(title)
      .on_change(onChange)
      .w(24)
      .h(24)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(5)
      .text_size(11)
      .cursor_pointer()
      .when(on, (el) => el.bg(t["solid"]!).text_color(t["solid_foreground"]!))
      .when(!on, (el) => el.text_color(t["muted"]!))
      .child(label);
  }

  private searchToggle(id: string, label: string, title: string, on: boolean, set: (next: boolean) => void, t: Colors) {
    return this.toggle(
      id,
      label,
      title,
      on,
      (next, cx) => {
        set(next);
        this.changed(cx);
        cx.notify();
      },
      t,
    );
  }

  private actionButton(
    id: string,
    label: string,
    enabled: boolean,
    t: Colors,
    onClick: (cx: Context) => void,
    solid = false,
  ) {
    return Button.new(id)
      .h(24)
      .px(8)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(5)
      .text_size(11)
      .bg(solid && enabled ? t["solid"]! : t["raised"]!)
      .text_color(solid && enabled ? t["solid_foreground"]! : enabled ? t["foreground"]! : t["dim"]!)
      .disabled(!enabled)
      .when(enabled, (el) =>
        el
          .cursor_pointer()
          .hover((s) => s.opacity(0.85))
          .on_click((_e, cx) => onClick(cx)),
      )
      .child(label);
  }

  private replaceControls(totals: ResultCounts, selectedKind: "file" | "match" | undefined, t: Colors) {
    const canAct = !this.replacing;
    const counts = this.confirm?.counts;
    return v_flex()
      .gap(6)
      .child(
        h_flex()
          .gap(4)
          .items_center()
          .child(this.inputBox("search-replace", this.replaceInput, t))
          .child(
            this.toggle(
              "search-preserve-case",
              "AB",
              "Preserve case",
              this.preserveCase,
              (next, cx) => {
                this.preserveCase = next;
                this.confirm = undefined;
                cx.notify();
              },
              t,
            ),
          ),
      )
      .when(totals.occurrences > 0, (el) =>
        el.child(
          h_flex()
            .gap(4)
            .items_center()
            .child(
              this.actionButton("replace-match", "Replace match", selectedKind === "match" && canAct, t, (cx) =>
                this.replaceSelectedMatch(cx),
              ),
            )
            .child(
              this.actionButton("replace-file", "Replace in file", selectedKind !== undefined && canAct, t, (cx) =>
                this.replaceSelectedFile(cx),
              ),
            )
            .child(this.actionButton("replace-all", "Replace All", canAct, t, (cx) => this.askReplaceAll(cx))),
        ),
      )
      .when(this.confirm !== undefined, (el) =>
        el.child(
          v_flex()
            .p(6)
            .gap(6)
            .rounded(6)
            .border_1()
            .border_color(t["border"]!)
            .bg(t["surface"]!)
            .child(
              div()
                .text_size(11)
                .text_color(t["foreground"]!)
                .child(
                  counts === undefined
                    ? "Counting files…"
                    : replaceConfirmPrompt(counts.occurrences, counts.files, this.replaceInput.value()),
                ),
            )
            .child(
              h_flex()
                .gap(6)
                .justify_end()
                .child(
                  this.actionButton("replace-cancel", "Cancel", canAct, t, (cx) => {
                    this.confirm = undefined;
                    cx.notify();
                  }),
                )
                .child(
                  this.actionButton(
                    "replace-confirm",
                    "Replace",
                    canAct && counts !== undefined,
                    t,
                    (cx) => this.confirmReplaceAll(cx),
                    true,
                  ),
                ),
            ),
        ),
      );
  }

  private row(row: PanelRow, t: Colors) {
    const selected = this.selectedKey === row.key;
    if (row.kind === "file") {
      return h_flex()
        .h(26)
        .w_full()
        .items_center()
        .px(8)
        .gap(6)
        .rounded(5)
        .cursor_pointer()
        .when(selected, (el) => el.bg(t["selected"]!))
        .child(foldArrow(row.collapsed, t["muted"]!))
        .child(div().flex_1().min_w(0).font_semibold().truncate().child(row.path))
        .child(div().px(5).text_size(10).text_color(t["muted"]!).child(String(row.count)));
    }
    return h_flex()
      .h(22)
      .w_full()
      .items_center()
      .pl(26)
      .pr(8)
      .gap(8)
      .rounded(5)
      .cursor_pointer()
      .when(selected, (el) => el.bg(t["selected"]!))
      .child(div().flex_none().text_size(11).text_color(t["dim"]!).child(String(row.line)))
      .child(
        h_flex()
          .flex_1()
          .min_w(0)
          .overflow_hidden()
          .text_size(12)
          .children(
            segmentsOf(row.text, row.marks).map((piece) =>
              piece.hit
                ? div().flex_none().bg(t["selection"]!).text_color(t["foreground"]!).child(piece.text)
                : div().flex_none().text_color(t["muted"]!).child(piece.text),
            ),
          ),
      );
  }

  /** The results in their own scrolling column: a virtual list drawing only the rows on screen; its click and right-click handlers read the row's key. */
  private results(rows: readonly PanelRow[], t: Colors) {
    return v_flex()
      .relative()
      .flex_1()
      .min_h(0)
      .child(
        list(
          "search-list",
          rows.length,
          (i) => rows[i]!.key,
          (i) => this.row(rows[i]!, t),
        )
          .on_item_click((key, cx) => this.click(key, cx))
          .on_item_secondary_click((key, _event, cx) => this.secondaryClick(key, cx))
          .size_full()
          .p(6),
      )
      .child(Scrollbar.vertical("search-list").absolute().inset_0());
  }

  override render(cx: Context) {
    const at = place(),
      where = JSON.stringify(at ?? null);
    if (where !== this.context) {
      this.context = where;
      this.confirm = undefined;
      this.selectedKey = undefined;
      // A render cannot notify, so the new search starts from a timer.
      if (requestOf(this.inputs()) !== undefined) cx.timer.after(0, (timerCx) => this.search(timerCx));
    }
    const t = colorsOf(runHost({ verb: "theme" }));
    const rows = this.rowsCache.rows(this.outcome, this.searched?.root ?? "", this.collapsed);
    const totals = this.rowsCache.totals();
    const selectedKind = this.selectedKey !== undefined ? this.rowsCache.rowKind(this.selectedKey) : undefined;
    if (this.summarised === undefined || this.summarised.outcome !== this.outcome)
      this.summarised = { outcome: this.outcome, text: summaryOf(this.outcome) };
    const summary = this.note ?? (this.searching && this.outcome === undefined ? "Searching…" : this.summarised.text);
    return v_flex()
      .id("search")
      .size_full()
      .min_h(0)
      .rounded(10)
      .overflow_hidden()
      .bg(t["background"]!)
      .border_1()
      .border_color(t["border"]!)
      .text_color(t["foreground"]!)
      .text_size(13)
      .track_focus(this.handle)
      .child(
        v_flex()
          .flex_none()
          .p(8)
          .gap(6)
          .child(
            h_flex()
              .items_center()
              .justify_between()
              .child(div().font_semibold().child("Search"))
              .child(
                this.toggle(
                  "search-replace-toggle",
                  foldArrow(!this.replaceOpen, this.replaceOpen ? t["solid_foreground"]! : t["muted"]!),
                  "Toggle Replace",
                  this.replaceOpen,
                  (next, cx) => {
                    this.replaceOpen = next;
                    if (!next) this.confirm = undefined;
                    cx.notify();
                  },
                  t,
                ),
              ),
          )
          .child(
            h_flex()
              .gap(4)
              .items_center()
              .child(this.inputBox("search-query", this.query, t))
              .child(
                this.searchToggle(
                  "search-case",
                  "Aa",
                  "Match case",
                  this.matchCase,
                  (v) => {
                    this.matchCase = v;
                  },
                  t,
                ),
              )
              .child(
                this.searchToggle(
                  "search-word",
                  "ab",
                  "Match whole word",
                  this.wholeWord,
                  (v) => {
                    this.wholeWord = v;
                  },
                  t,
                ),
              )
              .child(
                this.searchToggle(
                  "search-regex",
                  ".*",
                  "Use regular expression",
                  this.regex,
                  (v) => {
                    this.regex = v;
                  },
                  t,
                ),
              ),
          )
          .when(this.replaceOpen, (el) => el.child(this.replaceControls(totals, selectedKind, t)))
          .child(h_flex().child(this.inputBox("search-include", this.include, t)))
          .child(h_flex().child(this.inputBox("search-exclude", this.exclude, t)))
          .when(summary !== undefined, (el) =>
            el.child(
              div()
                .text_size(11)
                .text_color(t["muted"]!)
                .child(summary ?? ""),
            ),
          ),
      )
      .child(this.results(rows, t));
  }
}
