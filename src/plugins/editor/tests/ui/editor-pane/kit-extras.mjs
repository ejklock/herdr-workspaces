// The kit names the editor pane draws with that the loop's stand-in has not got yet: the button, the text field and its frame, and
// the Markdown text. Each is built from the stand-in's own recording element, so the loop's `elementTree` and `findNode` read
// it, and the field's state is the stand-in's retained text state with the options it was made with and a release.
//
// A test registers it for `gpui-base` (see `rig.ts`); everything else `gpui-base` gives comes through from the loop's stand-in.
import { div } from "gpui-kit";
import { InputState } from "gpui-base";
import { elementTree } from "../diff-pane/loop.ts";

export * from "gpui-base";

/**
 * An element the stand-in records under a tag of its own, with the arguments it was built with.
 *
 * @param {string} tag - What the element is.
 * @param {unknown[]} args - What the builder was given.
 * @returns {unknown} The element, to be returned from a view.
 */
function recorded(tag, args) {
  const element = div();
  const node = elementTree(element);
  node.tag = tag;
  node.args = args;
  return element;
}

export const Button = { new: (id) => recorded("Button", [id]) };

export const TextView = {
  markdown: (id, text) => recorded("TextView", [id, text]),
  html: (id, text) => recorded("TextView", [id, text]),
};

export const Editor = { new: (state) => recorded("Editor", [state]) };

/** The retained state of the text field: the stand-in's text state, with the options it was made with and whether it was released. */
export const EditorState = {
  new: (options) => {
    const state = InputState.new({ value: options?.value ?? "" });
    state.options = options;
    state.released = false;
    state.release = () => {
      state.released = true;
      return true;
    };
    return state;
  },
};
