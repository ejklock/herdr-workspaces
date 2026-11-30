import { div } from "gpui-kit";
import type { Context } from "gpui-kit";
import { h_flex } from "gpui-base";
import type { FileChange } from "../status.ts";
import type { Colors, Hex } from "../view-kit.ts";
import { figure, type SectionKit } from "./kit.ts";

/** The three groups of the changes list, in the order they are drawn. */
export type Section = "merge" | "staged" | "changes";

/** One drawn row of the changes list: the selection key (the same path in two sections is two rows), its section and path. */
export type Entry = { key: string; section: Section; path: string };

const SECTION_TITLES: Record<Section, string> = { merge: "Merge Changes", staged: "Staged Changes", changes: "Changes" };

/** The selection key of a row: the same path in two sections is two rows. */
export const selectionKey = (section: Section, path: string): string => `${section}:${path}`;

/** What a file section shows: which section, its files, and the selection keys of the row the pointer is on and of the row shown in the diff pane. */
export type FilesData = { section: Section; files: readonly FileChange[]; hovered: string | null; selected: string | null };

/** What the file sections trigger; each reads the view's state when it runs, not when the section was drawn. */
export type FilesActions = {
  /** Moves the pointer's row: on entering a row it becomes the hovered one, on leaving it clears only if it still is. */
  hover: (selection: string, over: boolean, cx: Context) => void;
  /** Shows the row's file in the diff pane. */
  show: (entry: Entry, cx: Context) => void;
  /** Stages one file. */
  stage: (path: string, cx: Context) => void;
  /** Unstages one file. */
  unstage: (path: string, cx: Context) => void;
  /** Stages every change by the plan for the list as shown then. */
  stageAll: (cx: Context) => void;
  /** Unstages every staged file as listed then. */
  unstageAll: (cx: Context) => void;
};

const statColor = (status: string, t: Colors): Hex => (status === "A" ? t["ansi2"]! : status === "D" || status === "U" ? t["ansi1"]! : t["blocked"]!);

/** A 22px icon button: its glyph, accessible label and tooltip, dimmed and inert when `enabled` is false. */
const iconButton = (id: string, glyph: string, label: string, enabled: boolean, onClick: (cx: Context) => void, t: Colors) =>
  div().id(id).w(22).h(22).flex_none().flex().items_center().justify_center().rounded(5).when(enabled, el => el.cursor_pointer().hover(s => s.bg(t["hover"]!))).text_color(enabled ? t["muted"]! : t["dim"]!)
    .accessibility_label(label).tooltip(label).on_click((_e, cx) => { if (enabled) onClick(cx); }).child(glyph);

/** The stage button of a Changes row and the unstage button of a Staged Changes row; a Merge Changes row has none. */
const rowButton = (section: Section, path: string, t: Colors, { stage, unstage }: FilesActions) => {
  const id = `${section}-${path}`;
  if (section === "changes") return iconButton(`stage-${id}`, "+", "Stage changes", true, cx => stage(path, cx), t);
  if (section === "staged") return iconButton(`unstage-${id}`, "−", "Unstage changes", true, cx => unstage(path, cx), t);
  return undefined;
};

/** The stage-all button of the Changes header and the unstage-all button of the Staged Changes header; Merge Changes has none. */
const sectionButton = (section: Section, hasFiles: boolean, t: Colors, { stageAll, unstageAll }: FilesActions) => {
  if (section === "changes") return iconButton("stage-all", "+", "Stage all changes", hasFiles, cx => stageAll(cx), t);
  if (section === "staged") return iconButton("unstage-all", "−", "Unstage all changes", true, cx => unstageAll(cx), t);
  return undefined;
};

const row = (kit: SectionKit, { section, hovered, selected }: FilesData, f: FileChange, actions: FilesActions) => {
  const { t } = kit;
  const parts = f.path.split("/"), name = parts.pop(), selection = selectionKey(section, f.path), entry = { key: selection, section, path: f.path };
  const button = hovered === selection || selected === selection ?rowButton(section, f.path, t, actions) : undefined;
  return h_flex().id(`change-${selection}`).h(28).flex_none().px(8).gap(4).items_center().rounded(7).when(selected === selection, el => el.bg(t["selected"]!)).hover(s => s.bg(t["hover"]!))
    .on_hover((over, cx) => actions.hover(selection, over, cx))
    .child(h_flex().id(`open-${selection}`).flex_1().min_w(0).h_full().gap(8).items_center().cursor_pointer().on_click((_e, cx) => { kit.focus(); actions.show(entry, cx); })
      .child(div().w(14).text_size(11).text_color(statColor(f.status, t)).child(f.status))
      .child(h_flex().flex_1().min_w(0).child(div().text_color(t["dim"]!).truncate().child(parts.length ? parts.join("/") + "/" : "")).child(div().max_w(260).min_w(0).truncate().child(name ?? "")))
      .when(f.add > 0, el => el.child(figure(`+${f.add}`, t["ansi2"]!))).when(f.del > 0, el => el.child(figure(`−${f.del}`, t["ansi1"]!))))
    .when(button !== undefined, el => el.child(button!));
};

/** One section of the changes list: its fold header with its stage-all or unstage-all button, then its rows. */
export const filesSection = (kit: SectionKit, data: FilesData, actions: FilesActions) => {
  const { section, files } = data;
  const extra = sectionButton(section, files.length > 0, kit.t, actions);
  return [kit.fold(section, SECTION_TITLES[section], files.length, 8, extra)]
    .concat(kit.isFolded(section) ? [] : files.map(f => row(kit, data, f, actions)));
};
