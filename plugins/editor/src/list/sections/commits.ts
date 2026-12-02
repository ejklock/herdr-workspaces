import { div } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { Context } from "gpui-kit";
import type { Branch } from "../branches.ts";
import { relativeAge } from "../age.ts";
import { COMMITS_PAGE, moreNotShown, type BranchCommit } from "../commits.ts";
import { commitMenu } from "../menus.ts";
import type { BranchCommits } from "../ops.ts";
import type { SectionKit } from "./kit.ts";

/** What the Commits section shows: the current branch's commits, the branch itself for its ahead and behind counts, and the time now (Unix seconds) that the rows' ages are counted to. */
export type CommitsData = { commits: BranchCommits; current: Branch | undefined; now: number };

/** What the Commits section triggers: the "Load more" row. */
export type CommitsActions = { loadMore: (cx: Context) => void };

const commitRow = (kit: SectionKit, commit: BranchCommit, group: string, indent: number, now: number) => {
  const { t } = kit;
  return h_flex().id(`commit-${group}-${commit.sha}`).h(26).flex_none().pl(indent).pr(8).gap(8).items_center().rounded(7).hover(s => s.bg(t["hover"]!))
    .on_mouse_down("right", () => kit.openMenu({ kind: "commit", sha: commit.sha }, commitMenu(commit.sha)))
    .child(div().flex_1().min_w(0).truncate().child(commit.subject))
    .child(div().flex_none().text_size(11).text_color(t["muted"]!).child(commit.short))
    .child(div().flex_none().max_w(160).min_w(0).truncate().text_size(11).text_color(t["dim"]!).child(`${commit.author} · ${relativeAge(commit.time, now)}`));
};

/** The Commits section: Outgoing and Incoming subgroups (only with commits in them), then the history rows and "Load more". */
export const commitsSection = (kit: SectionKit, { commits: { outgoing, incoming, history, more }, current, now }: CommitsData, { loadMore: loadMoreCommits }: CommitsActions) => {
  const { t } = kit, open = !kit.isFolded("commits");
  const notShown = (id: string, count: number, shown: number) => {
    const text = moreNotShown(count, shown);
    return text === undefined ? [] : [div().id(`commits-${id}-more`).h(22).flex_none().pl(44).flex().items_center().text_size(11).text_color(t["dim"]!).child(text)];
  };
  const group = (id: string, title: string, count: number, commits: BranchCommit[]) => commits.length === 0 ? [] : [kit.fold(`commits-${id}`, title, count, 18)]
    .concat(kit.isFolded(`commits-${id}`) ? [] : [...commits.map(c => commitRow(kit, c, id, 44, now)), ...notShown(id, count, commits.length)]);
  const loadMore = div().id("commits-more").h(26).flex_none().px(8).flex().items_center().rounded(7).text_size(11).text_color(t["muted"]!)
    .when(kit.idle(), el => el.cursor_pointer().hover(s => s.bg(t["hover"]!))).on_click((_e, cx) => loadMoreCommits(cx)).child(`Load more (${COMMITS_PAGE})`);
  return [kit.fold("commits", "Commits", open ? history.length : 0, 8)]
    .concat(open ? group("outgoing", "Outgoing", current?.ahead ?? 0, outgoing) : [])
    .concat(open ? group("incoming", "Incoming", current?.behind ?? 0, incoming) : [])
    .concat(open ? history.map(c => commitRow(kit, c, "history", 26, now)) : [])
    .concat(open && more ? [loadMore] : []);
};
