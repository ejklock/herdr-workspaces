// The loop's recording stand-in for `gpui-base`, with the two components the Changes list draws that it does not yet answer: the
// resizable group and its panel. Both are recorded like the loop's other elements. The loop's own modules are loaded from the
// folder its testing entry lives in, so the stand-in's text fields and lists are the ones the loop's scripted host knows.
const TESTING = import.meta.resolve("@herdr-ade/view-program/testing");
const folder = new URL("./testing/", TESTING);

const base = (await import(new URL("base-standin.ts", folder).href)) as Record<string, unknown>;
const { recordedElement } = (await import(new URL("element-tree.ts", folder).href)) as {
  recordedElement: (tag: string, args?: readonly unknown[]) => unknown;
};

export const { h_flex, v_flex, v_virtual_list, Scrollbar, VirtualListScrollHandle, InputState, Input } = base as Record<
  string,
  unknown
>;

export const v_resizable = (id: string): unknown => recordedElement("v_resizable", [id]);
export const resizable_panel = (): unknown => recordedElement("resizable_panel");
