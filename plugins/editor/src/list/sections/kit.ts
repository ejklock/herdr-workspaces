import { div } from "gpui-kit";
import type { InputState } from "gpui-base";
import type { MenuItem, MenuTarget } from "../menus.ts";
import type { Colors, Hex } from "../view-kit.ts";

/** A small figure, such as a count of added or deleted lines, in `color`. */
export const figure = (text: string, color: Hex) => div().text_size(11).text_color(color).child(text);

/** One drawn element of a section. */
export type SectionElement = ReturnType<typeof div>;

/** What the section modules draw with, built once per render by the view that owns the state: the colors, the shared header and input rows, the fold state, and the handlers that reach the view. */
export type SectionKit = {
  t: Colors;
  /** The header row of a section or folder: a fold arrow, the title and its count, with `extra` at the right edge. */
  fold: (id: string, title: string, count: number, indent: number, extra?: SectionElement) => SectionElement;
  /** Whether the section or folder with this id is folded. */
  isFolded: (id: string) => boolean;
  /** An input row; `label` names what the input creates, drawn before it. */
  inputRow: (id: string, input: InputState, label?: string) => SectionElement;
  /** Opens the popup menu of a row's actions. */
  openMenu: (target: MenuTarget, items: MenuItem[]) => void;
  /** Gives the keyboard focus to the panel. */
  focus: () => void;
  /** Whether no read or git command is running and the panel still shows the folder it loaded. */
  idle: () => boolean;
};
