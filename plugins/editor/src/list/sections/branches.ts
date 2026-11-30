import { div } from "gpui-kit";
import type { Context } from "gpui-kit";
import { h_flex, type InputState } from "gpui-base";
import { groupBranches, rowCounts, type Branch, type Labeled } from "../branches.ts";
import { branchMenu } from "../menus.ts";
import type { SectionKit } from "./kit.ts";

/** What the Branches section shows: the branches, whether the name row is open with its input, and the label before that input. */
export type BranchesData = { branches: readonly Branch[]; naming: boolean; input: InputState; nameLabel: string | undefined };

/** What the Branches section triggers: a click on a branch switches to it, the "+" button opens the name row; `hasCurrent` tells, when a menu opens, whether the branch list holds a current branch then. */
export type BranchesActions = { pick: (branch: Branch, cx: Context) => void; openNaming: (cx: Context) => void; hasCurrent: () => boolean };

const branchRow = (kit: SectionKit, { label, branch }: Labeled, indent: number, { pick, hasCurrent }: BranchesActions) => {
  const { t } = kit;
  const id = branch.remote === undefined ? `local-${branch.name}` : `remote-${branch.name}`, counts = rowCounts(branch);
  return h_flex().id(`branch-${id}`).h(26).flex_none().pl(indent).pr(8).gap(6).items_center().rounded(7).cursor_pointer().hover(s => s.bg(t["hover"]!))
    .on_click((_e, cx) => { kit.focus(); pick(branch, cx); })
    .on_mouse_down("right", () => kit.openMenu({ kind: "branch", name: branch.name, ...branch.remote === undefined ? {} : { remote: branch.remote } }, branchMenu(branch, hasCurrent())))
    .child(div().w(10).text_size(10).text_color(t["accent"]!).child(branch.current ? "●" : ""))
    .child(div().flex_1().min_w(0).truncate().when(branch.current, el => el.font_semibold()).child(label))
    .when(Boolean(counts), el => el.child(div().flex_none().text_size(11).text_color(t["dim"]!).child(counts)));
};

const folder = (kit: SectionKit, id: string, name: string, entries: Labeled[], indent: number, actions: BranchesActions) =>
  [kit.fold(id, `${name}/`, entries.length, indent)]
    .concat(kit.isFolded(id) ? [] : entries.map(e => branchRow(kit, e, indent + 18, actions)));

/** The Branches section: its fold header with the "+" button, the name row while naming, the local branches, then the folders and the remotes. */
export const branchesSection = (kit: SectionKit, data: BranchesData, actions: BranchesActions) => {
  const { t } = kit, { branches, naming, input, nameLabel } = data;
  const { top, folders, remotes } = groupBranches(branches), open = !kit.isFolded("branches");
  const add = div().id("branch-add").w(22).h(22).flex().items_center().justify_center().rounded(5).cursor_pointer().hover(s => s.bg(t["hover"]!)).text_color(t["muted"]!)
    .on_click((_e, cx) => actions.openNaming(cx)).child("+");
  const remoteOpen = open && remotes.length > 0 && !kit.isFolded("branches/remote:");
  return [kit.fold("branches", "Branches", branches.length, 8, add)]
    .concat(open && naming ? [kit.inputRow("branch-name", input, nameLabel)] : [])
    .concat(open ? top.map(b => branchRow(kit, { label: b.name, branch: b }, 26, actions)) : [])
    .concat(open ? folders.flatMap(f => folder(kit, `branches/${f.name}`, f.name, f.branches, 26, actions)) : [])
    .concat(open && remotes.length ? [kit.fold("branches/remote:", "Remotes", remotes.reduce((n, r) => n + r.branches.length, 0), 26)] : [])
    .concat(remoteOpen ? remotes.flatMap(r => folder(kit, `branches/remote:${r.name}`, r.name, r.branches, 44, actions)) : []);
};
