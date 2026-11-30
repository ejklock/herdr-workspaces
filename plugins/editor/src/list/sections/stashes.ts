import { div } from "gpui-kit";
import type { Context } from "gpui-kit";
import { h_flex, type InputState } from "gpui-base";
import { stashMenu } from "../menus.ts";
import type { Stash } from "../stashes.ts";
import type { SectionKit } from "./kit.ts";

/** What the Stashes section shows: the stashes, whether any change could be stashed, and the open message row. */
export type StashesData = { stashes: readonly Stash[]; available: boolean; stashing: boolean; input: InputState };

/** What the Stashes section triggers: the "+" button, which opens the message row. */
export type StashesActions = { openStashing: (cx: Context) => void };

const stashRow = (kit: SectionKit, s: Stash) => {
  const { t } = kit;
  return h_flex().id(`stash-${s.sha}`).h(26).flex_none().pl(26).pr(8).gap(6).items_center().rounded(7).hover(r => r.bg(t["hover"]!))
    .on_mouse_down("right", () => kit.openMenu({ kind: "stash", sha: s.sha }, stashMenu()))
    .child(div().flex_1().min_w(0).truncate().child(s.message))
    .child(div().flex_none().text_size(11).text_color(t["dim"]!).child(s.age));
};

/** The Stashes section: its fold header with the "+" button that stashes the pending changes, the message row while stashing, then one row per stash. */
export const stashesSection = (kit: SectionKit, { stashes, available, stashing, input }: StashesData, { openStashing }: StashesActions) => {
  const { t } = kit, open = !kit.isFolded("stashes");
  const add = div().id("stash-add").w(22).h(22).flex().items_center().justify_center().rounded(5).when(available, el => el.cursor_pointer().hover(s => s.bg(t["hover"]!))).text_color(available ? t["muted"]! : t["dim"]!)
    .accessibility_label("Stash changes").tooltip("Stash changes").on_click((_e, cx) => openStashing(cx)).child("+");
  return [kit.fold("stashes", "Stashes", stashes.length, 8, add)]
    .concat(open && stashing ? [kit.inputRow("stash-message", input)] : [])
    .concat(open ? stashes.map(s => stashRow(kit, s)) : []);
};
