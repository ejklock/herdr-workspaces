// The rows' list as the program sees it: a position to scroll to. Pure: the kit's retained scroll handle sits behind it, in
// `view/handles.ts`, so the program and its tests never load the kit's list.

/** The rows' list, scrolled by commands. */
export type ScrollPort = {
  /**
   * Scrolls the list to a row.
   *
   * @param {number} index - The row, as an index among the rows drawn.
   * @param {"center"} align - Where the row lands: the middle of the list.
   */
  readonly scrollTo: (index: number, align: "center") => void;
};
