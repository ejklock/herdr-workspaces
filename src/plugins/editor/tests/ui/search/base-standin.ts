// The loop's recording stand-in for `gpui-base`, with the two components the search draws that it does not yet answer: a button and
// a toggle. Both record the id they were made with, as the loop's other elements do. The loop's own modules are loaded from the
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

export const Button = { new: (id: string): unknown => recordedElement("Button", [id]) };
export const Toggle = { new: (id: string): unknown => recordedElement("Toggle", [id]) };
