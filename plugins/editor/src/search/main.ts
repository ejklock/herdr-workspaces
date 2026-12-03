// The search view of the Workspaces sidebar: a query box with match case, whole word and regular expression toggles and include and exclude globs;
// it searches the focused space's folder 300 ms after the last change and lists the matches by file; a click on a match opens it in the editor-diff pane.
import { View, div, list } from "gpui-kit";
import type { Context, AsyncContext } from "gpui-kit";
import type { FocusHandle } from "gpui";
import { v_flex, h_flex, InputState, Input, Scrollbar, Toggle } from "gpui-base";
import { spaces, panes, focused, exec, run, shared, setShared, theme } from "herdr";
import { diffTarget, nextTargets, paneProps, renamedKey } from "../kernel/diff-pane.ts";
import type { FileToShow } from "../kernel/diff-pane.ts";
import { TARGETS_KEY, EARLIER_TARGETS_KEY } from "../kernel/view-targets.ts";
import { RowsCache, Sequence, planOf, requestOf, segmentsOf, summaryOf, toggled, type PanelRow, type SearchInputs, type Shown } from "./panel.ts";
import { POLL_INTERVAL_MS, SearchRun, isRunning } from "./run.ts";

type Hex = `#${string}`;
type Colors = Record<string, Hex>;

const colorsOf = (t: Record<string, string>): Colors =>
  Object.fromEntries(Object.entries(t).map(([name, v]) => [name, v.startsWith("#") ? (v as Hex) : "#808080"]));

/** How long after the last change the search starts, so a burst of keystrokes costs one search. */
const DEBOUNCE_MS = 300;

type Place = { root: string; on: string | null };

/** The focused space's folder and machine, none when the space has no folder. */
function place(): Place | undefined {
  const all = spaces(), id = focused()?.space;
  const space = all.find(s => s.id === id) ?? all.find(s => s.active);
  return space && space.folder ? { root: space.folder, on: space.machine } : undefined;
}

export default class Search extends View {
  private handle!: FocusHandle;
  private query!: InputState;
  private include!: InputState;
  private exclude!: InputState;
  private matchCase = false;
  private wholeWord = false;
  private regex = false;
  private outcome: Shown | undefined;
  /** The folder and machine the outcome was searched in, which a click opens its file from. */
  private searched: Place | undefined;
  private collapsed: ReadonlySet<string> = new Set();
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
    this.include = InputState.new({ placeholder: "Files to include" });
    this.exclude = InputState.new({ placeholder: "Files to exclude" });
    for (const input of [this.query, this.include, this.exclude]) {
      input.on("change", (_e, cx) => this.changed(cx));
      input.on("submit", (_e, cx) => this.changed(cx, 0));
    }
  }

  private inputs(): SearchInputs {
    return { pattern: this.query.value(), matchCase: this.matchCase, wholeWord: this.wholeWord, regex: this.regex, include: this.include.value(), exclude: this.exclude.value() };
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
  private settle(shown: Shown | undefined, cx: Context): void {
    void this.halt();
    this.outcome = shown; this.searching = false; this.note = undefined;
    cx.notify();
  }

  /** Searches after `delay` ms with nothing changed since; an emptied field clears the results at once and drops any search still running. */
  private changed(cx: Context, delay = DEBOUNCE_MS): void {
    const ticket = this.typing.begin();
    const plan = planOf(this.inputs(), place()?.root);
    if (plan.kind === "clear") { this.settle(undefined, cx); return; }
    if (plan.kind === "no-folder") { this.settle({ kind: "no-folder" }, cx); return; }
    cx.timer.after(delay, timerCx => { if (this.typing.accepts(ticket)) this.search(timerCx); });
  }

  /** Runs the search for the current fields in the focused space's folder, showing the results as rg finds them; the search before it is stopped, and what it still says is dropped. */
  private search(cx: Context): void {
    const at = place(), plan = planOf(this.inputs(), at?.root);
    if (plan.kind === "clear") { this.settle(undefined, cx); return; }
    if (plan.kind === "no-folder" || at === undefined) { this.settle({ kind: "no-folder" }, cx); return; }
    void this.halt();
    const number = this.runs.begin();
    const run = new SearchRun(exec, at, plan.request);
    this.run = run;
    this.searching = true; this.note = undefined;
    cx.spawn(cx => this.follow(run, number, at, cx));
    cx.notify();
  }

  /**
   * Shows what a started search finds, polling it until it ends or a newer search takes its place.
   *
   * @param {SearchRun} run - The search to start and poll.
   * @param {number} number - The run number it was given; once a newer one begins, nothing more is shown.
   * @param {Place} at - The folder and machine it searches.
   * @param {AsyncContext} cx - The task's context, which redraws the panel.
   * @returns {Promise<void>} Resolves when the search ended or was replaced.
   */
  private async follow(run: SearchRun, number: number, at: Place, cx: AsyncContext): Promise<void> {
    let outcome = await run.start();
    while (this.runs.accepts(number)) {
      if (outcome !== this.outcome) {
        this.outcome = outcome; this.searched = at; this.searching = isRunning(outcome);
        cx.notify();
      }
      if (!isRunning(outcome)) return;
      await cx.sleep(POLL_INTERVAL_MS);
      if (this.runs.accepts(number)) outcome = await run.poll();
    }
  }

  /** Hands the match to the diff pane through the focused space's entry in the shared targets, then opens that pane when none shows. */
  private show(target: FileToShow, cx: Context): void {
    const f = focused();
    if (!f) return;
    this.note = undefined;
    const targets = nextTargets(renamedKey(shared(TARGETS_KEY), shared(EARLIER_TARGETS_KEY)), f.space, target, spaces().map(s => s.id));
    const entry = targets[f.space]!;
    const tabs = spaces().find(s => s.id === f.space)?.tabs.map(t => t.id) ?? [];
    const action = diffTarget({ panes: panes(), focused: { tab: f.tab, pane: f.pane }, tabs });
    try {
      setShared(TARGETS_KEY, targets);
      if (action?.kind === "focus") this.handle.focus();
      else if (action?.kind === "split") run("pane.split", { direction: "right", pane: action.pane, mod: "editor-diff", props: paneProps(f.space, entry) });
      else if (action?.kind === "tab") run("tab.new", { mod: "editor-diff", props: paneProps(f.space, entry) });
    } catch (e) { this.note = `Cannot open the file: ${String(e)}`; }
    cx.notify();
  }

  private click(key: string, cx: Context): void {
    if (this.searched === undefined) return;
    const click = this.rowsCache.click(key, this.searched);
    if (click === undefined) return;
    if (click.kind === "toggle") { this.collapsed = toggled(this.collapsed, click.path); cx.notify(); } else this.show(click.target, cx);
  }

  private inputBox(id: string, input: InputState, t: Colors) {
    return div().id(id).flex_1().min_w(0).h(26).px(8).flex().items_center().rounded(6).border_1().border_color(t["border"]!).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(input).h_full().text_size(12).text_color(t["foreground"]!));
  }

  /** A button that stays down while its option is on. */
  private toggle(id: string, label: string, title: string, on: boolean, set: (next: boolean) => void, t: Colors) {
    return Toggle.new(id).pressed(on).accessibility_label(title).on_change((next, cx) => { set(next); this.changed(cx); cx.notify(); })
      .w(24).h(24).flex_none().flex().items_center().justify_center().rounded(5).text_size(11).cursor_pointer()
      .when(on, el => el.bg(t["solid"]!).text_color(t["solid_foreground"]!)).when(!on, el => el.text_color(t["muted"]!)).child(label);
  }

  private row(row: PanelRow, t: Colors) {
    if (row.kind === "file") {
      return h_flex().h(26).w_full().items_center().px(8).gap(6).cursor_pointer()
        .child(div().w(12).text_size(10).text_color(t["muted"]!).child(row.collapsed ? "▸" : "▾"))
        .child(div().flex_1().min_w(0).font_semibold().truncate().child(row.path))
        .child(div().px(5).text_size(10).text_color(t["muted"]!).child(String(row.count)));
    }
    return h_flex().h(22).w_full().items_center().pl(26).pr(8).gap(8).rounded(5).cursor_pointer()
      .child(div().flex_none().text_size(11).text_color(t["dim"]!).child(String(row.line)))
      .child(h_flex().flex_1().min_w(0).overflow_hidden().text_size(12).children(segmentsOf(row.text, row.marks).map(piece =>
        piece.hit ? div().flex_none().bg(t["selection"]!).text_color(t["foreground"]!).child(piece.text) : div().flex_none().text_color(t["muted"]!).child(piece.text))));
  }

  /** The results in their own scrolling column: a virtual list drawing only the rows on screen; its one click handler reads the row's key. */
  private results(rows: readonly PanelRow[], t: Colors) {
    return v_flex().relative().flex_1().min_h(0)
      .child(list("search-list", rows.length, i => rows[i]!.key, i => this.row(rows[i]!, t))
        .on_item_click((key, cx) => this.click(key, cx))
        .size_full().p(6))
      .child(Scrollbar.vertical("search-list").absolute().inset_0());
  }

  override render(cx: Context) {
    const at = place(), where = JSON.stringify(at ?? null);
    if (where !== this.context) {
      this.context = where;
      // A render cannot notify, so the new search starts from a timer.
      if (requestOf(this.inputs()) !== undefined) cx.timer.after(0, timerCx => this.search(timerCx));
    }
    const t = colorsOf(theme());
    const rows = this.rowsCache.rows(this.outcome, this.searched?.root ?? "", this.collapsed);
    if (this.summarised === undefined || this.summarised.outcome !== this.outcome) this.summarised = { outcome: this.outcome, text: summaryOf(this.outcome) };
    const summary = this.note ?? (this.searching && this.outcome === undefined ? "Searching…" : this.summarised.text);
    return v_flex().id("search").size_full().min_h(0).rounded(10).overflow_hidden().bg(t["background"]!).border_1().border_color(t["border"]!).text_color(t["foreground"]!).text_size(13).track_focus(this.handle)
      .child(v_flex().flex_none().p(8).gap(6)
        .child(div().font_semibold().child("Search"))
        .child(h_flex().gap(4).items_center()
          .child(this.inputBox("search-query", this.query, t))
          .child(this.toggle("search-case", "Aa", "Match case", this.matchCase, v => { this.matchCase = v; }, t))
          .child(this.toggle("search-word", "ab", "Match whole word", this.wholeWord, v => { this.wholeWord = v; }, t))
          .child(this.toggle("search-regex", ".*", "Use regular expression", this.regex, v => { this.regex = v; }, t)))
        .child(h_flex().child(this.inputBox("search-include", this.include, t)))
        .child(h_flex().child(this.inputBox("search-exclude", this.exclude, t)))
        .when(summary !== undefined, el => el.child(div().text_size(11).text_color(t["muted"]!).child(summary ?? ""))))
      .child(this.results(rows, t));
  }
}
