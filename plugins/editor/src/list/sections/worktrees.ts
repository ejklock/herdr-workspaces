import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { Context } from "gpui-kit";
import { worktreeMenu } from "../menus.ts";
import { baseName, worktreeLabel, worktreeMarkers, type Worktree } from "../worktrees.ts";
import type { SectionKit } from "./kit.ts";

/** What the Worktrees section triggers: a click on a row, and the "+" button. */
export type WorktreesActions = { openWorktree: (w: Worktree, cx: Context) => void; addWorktree: (cx: Context) => void };

const worktreeRow = (kit: SectionKit, w: Worktree, openWorktree: WorktreesActions["openWorktree"]) => {
  const { t } = kit;
  return h_flex().id(`worktree-${w.path}`).h(26).flex_none().pl(26).pr(8).gap(6).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t["hover"]!))
    .on_click((_e, cx) => { kit.focus(); openWorktree(w, cx); })
    .on_mouse_down("right", () => kit.openMenu({ kind: "worktree", path: w.path }, worktreeMenu(w)))
    .child(div().flex_none().max_w(200).min_w(0).truncate().when(w.current, el => el.font_semibold()).child(baseName(w.path)))
    .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t["dim"]!).child(worktreeLabel(w)))
    .children(worktreeMarkers(w).map(m => div().flex_none().text_size(m === "●" ? 10 : 11).text_color(m === "●" ? t["accent"]! : t["muted"]!).child(m)));
};

/** The Worktrees section: its fold header with the "+" button, then one row per worktree. */
export const worktreesSection = (kit: SectionKit, worktrees: readonly Worktree[], { openWorktree, addWorktree }: WorktreesActions) => {
  const { t } = kit;
  const add = div().id("worktree-add").w(22).h(22).flex().items_center().justify_center().rounded(5).cursor_pointer().hover(s => s.bg(t["hover"]!)).text_color(t["muted"]!)
    .accessibility_label("New worktree").tooltip("New worktree").on_click((_e, cx) => addWorktree(cx)).child("+");
  return [kit.fold("worktrees", "Worktrees", worktrees.length, 8, add)]
    .concat(kit.isFolded("worktrees") ? [] : worktrees.map(w => worktreeRow(kit, w, openWorktree)));
};
