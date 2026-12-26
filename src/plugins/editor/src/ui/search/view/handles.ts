// The panel's four text fields on the kit's retained text state, and the frame's focus handle. This is the one place that makes the
// kit's `InputState`; the program reaches the fields only through the ports in `../ports.ts`.
import type { AsyncContext, Element, FocusHandle } from "gpui-kit";
import { Input, InputState } from "gpui-base";
import type { FieldName } from "../model.ts";
import { FIELD_NAMES, type FieldEvents, type SearchFields } from "../ports.ts";

/** What the panel keeps for its life: the frame that holds the keyboard, the fields heard by the program and the elements that draw them. */
export type SearchHandles = {
  /** The target the panel's frame tracks, so a key pressed in a field reaches the frame. */
  readonly frame: FocusHandle;
  readonly fields: SearchFields;
  /** Makes the element that draws each field. */
  readonly elements: Readonly<Record<FieldName, () => Element>>;
};

const PLACEHOLDERS: Readonly<Record<FieldName, string>> = {
  query: "Search",
  replace: "Replace",
  include: "Files to include",
  exclude: "Files to exclude",
};

/**
 * Makes the panel's fields and its frame's focus handle.
 *
 * @param {AsyncContext} cx - The root context the host gave the view's `init`.
 * @returns {SearchHandles} The handles of the view.
 */
export function makeSearchHandles(cx: AsyncContext): SearchHandles {
  const states = {
    query: InputState.new({ placeholder: PLACEHOLDERS.query }),
    replace: InputState.new({ placeholder: PLACEHOLDERS.replace }),
    include: InputState.new({ placeholder: PLACEHOLDERS.include }),
    exclude: InputState.new({ placeholder: PLACEHOLDERS.exclude }),
  };
  // The kit offers no way to remove a handler, so the handlers stay and send to whoever listens now.
  const listeners: Partial<Record<FieldName, FieldEvents>> = {};
  for (const name of FIELD_NAMES) {
    const state = states[name];
    state.on("change", () => listeners[name]?.changed(state.value()));
    state.on("submit", () => listeners[name]?.submitted());
    state.on("focus", () => listeners[name]?.focused(true));
    state.on("blur", () => listeners[name]?.focused(false));
  }
  const fieldOf = (name: FieldName) => ({
    listen: (events: FieldEvents) => {
      listeners[name] = events;
      return () => {
        if (listeners[name] === events) delete listeners[name];
      };
    },
  });
  return {
    frame: cx.focus_handle(),
    fields: {
      query: fieldOf("query"),
      replace: fieldOf("replace"),
      include: fieldOf("include"),
      exclude: fieldOf("exclude"),
    },
    elements: {
      query: () => Input.new(states.query),
      replace: () => Input.new(states.replace),
      include: () => Input.new(states.include),
      exclude: () => Input.new(states.exclude),
    },
  };
}
