// What `gpui-base` answers under test: the layout helpers, recording what a view draws. Names are added as views use them.
import { recordedElement } from "#view-program/testing/element-tree.ts";

export const h_flex = (): unknown => recordedElement("h_flex");
export const v_flex = (): unknown => recordedElement("v_flex");
