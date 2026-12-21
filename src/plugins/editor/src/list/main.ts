// The focused pane's repository, as a window with a frame around the program in ui/changes-list/: that program loads the repository
// (its ten-second tick and its folder watch stop with the view) and draws everything inside the frame: the header, the current
// branch line with its fetch, pull and push buttons, and below them the changed files with a commit box above a draggable divider
// (its lower panel, whose height is remembered, scrolls the Branches, Commits, Stashes, Worktrees and Graph sections). A click on a
// file shows it in the diff pane, a click on a branch switches to it, a click on a commit (in Commits or Graph) turns the changed
// files list into that commit's files, each opening the diff pane with that file's change in the commit, and a Back row returns to the
// working-tree changes. A right-click on a branch, stash, worktree or commit opens a popup menu of that row's actions (switch, apply,
// pop, open, show changes, reset and the like, each with a copy of its name, path or SHA; the ones that lose work ask first), and a
// right-click on a Changes or Staged Changes file row or header opens its stage or unstage menu. With `props().role` of "confirm" the
// same mod is that confirmation dialog, and with "menu" that popup menu (both live in dialogs.ts; the `Colors` type alias in
// view-kit.ts, with the theme's colors made hex by the look's `themeHexColors`). What this view still holds is the window's chrome (the
// keyboard focus and the keys), the Branches header's "New branch…", a branch's "Rename…" and the Stashes header's "Stash changes…"
// input rows with the git flows that end in them, and the git flows of a commit's checkout, branch here, cherry-pick, revert and reset
// and of a reset or a publish a dialog confirmed; the program holds the list for each of them and the view tells it how each ended.
import { View, div } from "gpui-kit";
import type { Context, AsyncContext } from "gpui-kit";
import { v_flex, h_flex, InputState, Input } from "gpui-base";
import type { FocusHandle } from "gpui";
import type { Delegate, ProgramCopy } from "@herdr-ade/view-program";
import { runHost, hostExec } from "#adapters/host.ts";
import {
  placeKey,
  type ChangesSeam,
  type Claim,
  type InputRow,
  type Inbox,
  type Legacy,
  type LegacyDone,
  type Place,
} from "#ui/changes-list/index.ts";
import { panelLocation } from "./target.ts";
import { FOLDED_KEY, createPlan, isFolded, shortSha, toggleFolded, type ApplyKind } from "./branches.ts";
import {
  FAILED,
  applyCommit,
  branchAtBlock,
  checkoutCommit,
  createBranch,
  createBranchAt,
  renameBranch,
  noteOf,
  runRequest,
  stashChanges,
} from "./ops.ts";
import { themeHexColors } from "@herdr-ade/look";
import type { Colors } from "./view-kit.ts";
import { Confirm, Menu } from "./dialogs.ts";

/** The shared key that remembers "Always": once true, Commit with nothing staged stages all without asking. */
export const SMART_COMMIT_KEY = "[MASKED by secret-mask: original value hidden for security]";

let lastTerminal: { space: string; at: Place } | undefined;

/** Where the focus is: the folder and the machine the list shows. */
const location = (): Place => {
  const space = runHost({ verb: "spaces" }).find((s) => s.active),
    f = runHost({ verb: "focused" });
  const pane = f?.pane ? runHost({ verb: "panes" }).find((p) => p.pane === f.pane) : undefined;
  const on =
    f?.pane === null
      ? f.terminal?.includes("/")
        ? (f.terminal.split("/")[0] ?? null)
        : null
      : (space?.machine ?? null);
  const read = { cwd: pane?.cwd || f?.cwd || space?.folder, on };
  const { at, last } = panelLocation(f, read, lastTerminal);
  lastTerminal = last;
  return at;
};

/** Whether the list still shows the place named by `context`. */
const still = (context: string | undefined): boolean => placeKey(location()) === context;

/** Creates the branch at `start` when one is given (returning the reason it did not run), else from HEAD by the plan's steps. */
const makeBranch = async (
  root: string,
  on: string | null,
  name: string,
  steps: readonly (readonly string[])[],
  start: string | undefined,
): Promise<string | undefined> => {
  if (start !== undefined) return createBranchAt(hostExec, root, on, name, start);
  await createBranch(
    hostExec,
    root,
    on,
    steps.map((step) => [...step]),
  );
  return undefined;
};

/** How the note opens when git refuses a cherry-pick or a revert for a reason other than a conflict. */
const APPLY_REFUSAL: Record<ApplyKind, string> = { "cherry-pick": "Cannot cherry-pick", revert: "Cannot revert" };

/** What a flow of this view says when it ends: the note, if there is one, and that the repository changed. */
const done = (note?: string): LegacyDone => ({ reload: true, ...(note === undefined ? {} : { note }) });

class Changes implements Delegate {
  private handle!: FocusHandle;
  private panel!: Panel;
  private mounted!: ProgramCopy;
  /** What the program lets this view ask of it, while it runs. */
  private inbox: Inbox | undefined;
  private naming = false;
  /** The full sha the open name row creates its branch at; none for the row "New branch…" opens, which branches from HEAD. */
  private startAt: string | undefined;
  /** The local branch the open name row renames; none for a row that creates one. */
  private renaming: string | undefined;
  private nameFocused = false;
  private nameInput!: InputState;
  private stashing = false;
  private stashFocused = false;
  private stashInput!: InputState;

  private readonly makePanel: PanelMaker;

  constructor(makePanel: PanelMaker) {
    this.makePanel = makePanel;
  }

  init(_props: unknown, cx: AsyncContext): void {
    this.handle = cx.focus_handle();
    this.panel = this.makePanel(this.seam(cx));
    this.mounted = this.panel.start(cx);
    this.nameInput = InputState.new({ placeholder: "New branch name" });
    this.nameInput.on("submit", (_e, cx) => this.create(cx));
    this.nameInput.on("focus", () => {
      this.nameFocused = true;
    });
    this.nameInput.on("blur", (_e, cx) => {
      this.nameFocused = false;
      if (!this.nameInput.value().trim()) this.closeNaming(cx);
    });
    this.stashInput = InputState.new({ placeholder: "Stash message (optional)" });
    this.stashInput.on("submit", () => this.inbox?.ask({ kind: "stash", message: this.stashInput.value() }));
    this.stashInput.on("focus", () => {
      this.stashFocused = true;
    });
    this.stashInput.on("blur", (_e, cx) => {
      this.stashFocused = false;
      if (!this.stashInput.value().trim()) this.closeStashing(cx);
    });
  }

  /** Stops the program, and with it the ten-second tick and the folder watch. */
  close(): void {
    this.mounted.close();
  }

  /** What the program is lent of this view: where the focus is and a folder watch, the keyboard and the clipboard, the input rows and the git flows that end in them. */
  private seam(cx: AsyncContext): ChangesSeam {
    return {
      readLocation: location,
      watchFolder: (path) => runHost({ verb: "watchFolder", path }),
      focusFrame: () => this.handle.focus(),
      copy: (text) => cx.write_to_clipboard(text),
      closeRows: () => {
        this.leaveNaming();
        this.leaveStashing();
        cx.notify();
      },
      openRow: (row) => this.openRow(row, cx),
      runLegacy: (run, at) => this.runLegacy(run, at, cx),
      connect: (inbox) => {
        this.inbox = inbox;
      },
      inputRows: (t) => (this.naming || this.stashing ? this.sectionInputs(t) : undefined),
    };
  }

  /** Runs a git flow the program started for the repository `at` names; it ends with the note it leaves, never with a failure. */
  private async runLegacy(run: Legacy, at: Claim, cx: AsyncContext): Promise<LegacyDone> {
    try {
      switch (run.kind) {
        case "action":
          return await this.runAction(run);
        case "item":
          return await this.runItem(run, at, cx);
        case "stash":
          return await this.stash(run.message, at);
        case "create":
          return await this.createNamed(run, at);
        case "rename":
          return await this.rename(run, at);
      }
    } finally {
      cx.notify();
    }
  }

  /** Runs a confirmed or chosen action; a hard reset opens its dialog instead of running. */
  private async runAction({ action, current }: Extract<Legacy, { kind: "action" }>): Promise<LegacyDone> {
    try {
      const again = await runRequest(hostExec, action, current);
      if (again !== undefined)
        runHost({
          verb: "openOverlay",
          spec: { mod: "editor-changes", kind: "dialog", modal: true, width: 420, height: 170, props: again },
        });
      return done();
    } catch (e) {
      return done(noteOf(FAILED[action.kind], e));
    }
  }

  /** Runs the git command of a commit's menu item; checkout and branch here keep the tracked changes safe, and the reason they did not run is the note. */
  private async runItem(
    { item, sha }: Extract<Legacy, { kind: "item" }>,
    at: Claim,
    cx: AsyncContext,
  ): Promise<LegacyDone> {
    const { root, on } = at;
    switch (item) {
      case "checkout":
        return this.guarded(
          async () => done(await checkoutCommit(hostExec, root, on, sha)),
          (e) => `Check out failed: ${String(e)}`,
        );
      case "cherry-pick":
      case "revert":
        return this.guarded(
          async () => done(await applyCommit(hostExec, root, on, item, sha)),
          (e) => `${APPLY_REFUSAL[item]}: ${String(e)}`,
        );
      case "branch-here":
        return this.branchHere(sha, at, cx);
    }
  }

  /** Runs `body`, ending with `failed`'s note when it throws. */
  private async guarded(body: () => Promise<LegacyDone>, failed: (error: unknown) => string): Promise<LegacyDone> {
    try {
      return await body();
    } catch (e) {
      return done(failed(e));
    }
  }

  /** Opens the name row at the commit unless a tracked file has changes; then the reason is the note and the row stays closed. */
  private async branchHere(sha: string, at: Claim, cx: AsyncContext): Promise<LegacyDone> {
    try {
      const blocked = await branchAtBlock(hostExec, at.root, at.on, sha);
      if (!still(at.context)) return done();
      if (blocked === undefined) {
        this.openNaming(cx, sha);
        return done();
      }
      return done(this.refuseBranchHere(sha, blocked));
    } catch (e) {
      return done(still(at.context) ? this.refuseBranchHere(sha, `Cannot create the branch: ${String(e)}`) : undefined);
    }
  }

  /** Why the branch cannot start at `sha`; a name row still open at another commit closes, so the row never names a commit the note does not. */
  private refuseBranchHere(sha: string, text: string): string {
    if (this.naming && this.startAt !== sha) this.leaveNaming();
    return text;
  }

  /** Stashes every pending change, untracked files included, with the typed message; git's refusal is the note. */
  private async stash(message: string, at: Claim): Promise<LegacyDone> {
    try {
      await stashChanges(hostExec, at.root, at.on, message);
      if (still(at.context)) this.leaveStashing();
      return done();
    } catch (e) {
      return done(`Cannot stash the changes: ${String(e)}`);
    }
  }

  /** Creates the named branch (at the remembered commit, else from HEAD) and switches to it; a start commit with tracked changes keeps the row and the reason is the note; a name git rejects stays in the row with git's message. */
  private async createNamed(
    { name, steps, start }: Extract<Legacy, { kind: "create" }>,
    at: Claim,
  ): Promise<LegacyDone> {
    try {
      const blocked = await makeBranch(at.root, at.on, name, steps, start);
      return done(still(at.context) ? this.endNaming(blocked) : undefined);
    } catch (e) {
      return done(`Cannot create the branch: ${String(e)}`);
    }
  }

  /** Renames the branch the open row names; an unchanged name closes the row, a refused name stays in it with the reason. */
  private async rename({ from, name }: Extract<Legacy, { kind: "rename" }>, at: Claim): Promise<LegacyDone> {
    try {
      const reason = await renameBranch(hostExec, at.root, at.on, from, name);
      return done(still(at.context) ? this.endNaming(reason) : undefined);
    } catch (e) {
      return done(`Cannot rename the branch: ${String(e)}`);
    }
  }

  /** Opens the input row a pick asked for. */
  private openRow(row: InputRow, cx: AsyncContext): void {
    if (row.kind === "branch") this.openNaming(cx);
    else if (row.kind === "stash") this.openStashing(cx);
    else {
      this.openNaming(cx);
      this.renaming = row.name;
      this.nameInput.set_value(row.name);
    }
  }

  /** Opens the stash message row, with the Stashes section open. */
  private openStashing(cx: Context): void {
    this.stashing = true;
    this.unfold("stashes");
    this.stashInput.focus();
    cx.notify();
  }

  /** Closes the message row; when its input has focus, focus returns to the list so the arrow keys work again. */
  private leaveStashing(): void {
    this.stashing = false;
    this.stashInput.set_value("");
    if (!this.stashFocused) return;
    this.stashFocused = false;
    this.handle.focus();
  }

  private closeStashing(cx: Context): void {
    this.leaveStashing();
    cx.notify();
  }

  /** Opens the name row; with `start` the branch is created at that commit, without it from HEAD. */
  private openNaming(cx: Context, start?: string): void {
    this.naming = true;
    this.startAt = start;
    this.renaming = undefined;
    this.unfold("branches");
    this.nameInput.focus();
    cx.notify();
  }

  /** Opens a section that is folded, so the row above it has its list in sight; a refusal to keep that is the note. */
  private unfold(id: string): void {
    try {
      const stored = runHost({ verb: "shared", key: FOLDED_KEY });
      if (isFolded(stored, id)) runHost({ verb: "setShared", key: FOLDED_KEY, value: toggleFolded(stored, id) });
    } catch (e) {
      this.inbox?.say(`Cannot keep the folded state: ${String(e)}`);
    }
  }

  /** Closes the name row; when its input has focus, focus returns to the list so the arrow keys work again. */
  private leaveNaming(): void {
    this.naming = false;
    this.startAt = undefined;
    this.renaming = undefined;
    this.nameInput.set_value("");
    if (!this.nameFocused) return;
    this.nameFocused = false;
    this.handle.focus();
  }

  private closeNaming(cx: Context): void {
    this.leaveNaming();
    cx.notify();
  }

  /** Closes the name row once the branch exists; when it was not created, keeps the row and gives the reason as the note. */
  private endNaming(reason: string | undefined): string | undefined {
    if (reason === undefined) this.leaveNaming();
    return reason;
  }

  /** What Enter in the name row asks of the program: rename the branch the row names, or create the named one (at the remembered commit, else from HEAD); an empty name closes the row. */
  private create(cx: Context): void {
    if (this.renaming !== undefined) {
      this.inbox?.ask({ kind: "rename", from: this.renaming, name: this.nameInput.value() });
      return;
    }
    const name = this.nameInput.value();
    if (!name.trim()) {
      this.closeNaming(cx);
      return;
    }
    const plan = createPlan(name);
    if (plan.kind === "refused") this.inbox?.say(plan.message);
    else if (plan.kind === "run") this.inbox?.ask({ kind: "create", name, steps: plan.steps, start: this.startAt });
  }

  /** The label of the name row: the commit the branch starts at, none for a branch from HEAD. */
  private nameLabel(): string | undefined {
    if (this.renaming !== undefined) return `Rename ${this.renaming}`;
    return this.startAt === undefined ? undefined : `Branch at ${shortSha(this.startAt)}`;
  }

  /** An input row; `label` names what the input creates, drawn before it. */
  private inputRow(id: string, input: InputState, t: Colors, label?: string) {
    return h_flex()
      .flex_none()
      .h(30)
      .px(8)
      .gap(6)
      .items_center()
      .when(label !== undefined, (el) =>
        el.child(
          div()
            .flex_none()
            .text_size(11)
            .text_color(t["dim"]!)
            .child(label ?? ""),
        ),
      )
      .child(
        div()
          .id(id)
          .flex_1()
          .min_w(0)
          .h(26)
          .px(8)
          .flex()
          .items_center()
          .rounded(6)
          .border_1()
          .border_color(t["accent"]!)
          .cursor_text()
          .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
          .child(Input.new(input).h_full().text_size(12).text_color(t["foreground"]!)),
      );
  }

  /** The branch name row and the stash message row, each while open, above the sections list. */
  private sectionInputs(t: Colors) {
    return v_flex()
      .flex_none()
      .px(6)
      .pt(6)
      .when(this.naming, (el) => el.child(this.inputRow("branch-name", this.nameInput, t, this.nameLabel())))
      .when(this.stashing, (el) => el.child(this.inputRow("stash-message", this.stashInput, t)));
  }

  /** Closes the branch-name or stash-message row whose input has focus; false when neither has it. */
  private leaveInputRow(cx: Context): boolean {
    if (this.nameFocused) this.closeNaming(cx);
    else if (this.stashFocused) this.closeStashing(cx);
    else return false;
    cx.stop_propagation();
    return true;
  }

  /** Escape closes the branch-name or stash-message row whose input has focus; every other key is the program's: its arrows, its Space and Escape in the commit box. */
  private key_down(e: { key: string; keystroke: string }, cx: Context): void {
    if (e.key === "escape" && this.leaveInputRow(cx)) return;
    if (this.nameFocused || this.stashFocused) return;
    if (this.panel.press(e)) cx.stop_propagation();
  }

  render(_cx: Context) {
    const t = themeHexColors(runHost({ verb: "theme" }));
    return v_flex()
      .id("changes")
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
      .on_key_down((e, cx) => this.key_down(e, cx))
      .child(this.mounted.render());
  }
}

/** What the mod entry gives the list for one view: the way to start the program made over the seam this view lends it, and the way a key reaches it. */
export type Panel = {
  start: (cx: AsyncContext) => ProgramCopy;
  press: (press: { key: string; keystroke: string }) => boolean;
};

/** Makes the program for one view from the seam that view lends it. */
export type PanelMaker = (seam: ChangesSeam) => Panel;

/**
 * The class of the mod's view: the Changes view, or the confirmation dialog or a row's menu when an overlay opens the mod with that role.
 *
 * @param {PanelMaker} makePanel - Makes the program of a Changes view.
 * @returns {new (props?: Record<string, unknown>) => View} The class the mod entry default-exports.
 */
export function routerOf(makePanel: PanelMaker): new (props?: Record<string, unknown>) => View {
  return class Router extends View {
    private role!: Delegate;

    override init(p: unknown, cx: AsyncContext): void {
      const given = runHost({ verb: "props" }) ?? p;
      this.role =
        given?.role === "confirm" ? new Confirm() : given?.role === "menu" ? new Menu() : new Changes(makePanel);
      this.role.init?.(given, cx);
    }

    override render(cx: Context) {
      return this.role.render(cx);
    }

    override close(cx: AsyncContext): void | Promise<void> {
      this.role.close?.(cx);
    }
  };
}
