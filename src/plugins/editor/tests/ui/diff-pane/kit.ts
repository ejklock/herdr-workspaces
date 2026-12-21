// A stand-in for "gpui-base" for the diff pane's tests: the layout helpers, the virtual list and the scrollbar build recording
// elements the loop's `elementTree` reads, and the virtual list's scroll handle records each scroll it is asked for. The
// loop's own stand-in answers the other kit modules.
const testing = import.meta.resolve("@herdr-ade/view-program/testing");
const { recordedElement } = (await import(new URL("./testing/element-tree.ts", testing).href)) as {
  recordedElement: (tag: string, args?: readonly unknown[]) => unknown;
};

export const h_flex = (): unknown => recordedElement("h_flex");
export const v_flex = (): unknown => recordedElement("v_flex");
export const v_virtual_list = (...args: unknown[]): unknown => recordedElement("v_virtual_list", args);
export const Scrollbar = { vertical: (id: string): unknown => recordedElement("Scrollbar", [id]) };

/** One scroll the pane asked of its list: the row and how it is placed. */
export type Scroll = { index: number; align: string };

/** Every scroll handle the pane made, each with the scrolls it was asked for, in order. */
export const scrollHandles: { scrolls: Scroll[] }[] = [];

export const VirtualListScrollHandle = {
  new: () => {
    const handle = { scrolls: [] as Scroll[] };
    scrollHandles.push(handle);
    return {
      scroll_to_item: (index: number, align: string) => {
        handle.scrolls.push({ index, align });
      },
      release: () => true,
    };
  },
};
