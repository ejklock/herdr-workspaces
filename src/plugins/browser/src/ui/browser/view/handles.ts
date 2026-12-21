// The address bar on the kit's retained text state, and the page area's focus target. This is the one place that makes the
// kit's `InputState`; the program reaches it only through the ports in `../handles.ts`.
import type { AsyncContext, Element, FocusHandle } from "gpui-kit";
import { Input, InputState } from "gpui-base";
import type { AddressEvents, AddressPort, HandlePorts, ViewportPort } from "../handles.ts";

/** What the browser view keeps for its life: the page area's focus target and the address bar with the element that draws it. */
export type BrowserHandles = HandlePorts & {
  readonly viewport: (ViewportPort & { readonly frame: FocusHandle }) | undefined;
  readonly address: (AddressPort & { readonly element: () => Element }) | undefined;
};

/** The handles of a view that keeps none: the host is only checking the mod. */
export const NO_HANDLES: BrowserHandles = { viewport: undefined, address: undefined, release: () => {} };

/**
 * Makes the address bar, holding `url`, and the page area's focus target.
 *
 * @param {AsyncContext} cx - The root context the host gave the view's `init`.
 * @param {string | undefined} url - The address the bar starts with; none for an empty bar.
 * @returns {BrowserHandles} The handles of the view.
 */
export function makeBrowserHandles(cx: AsyncContext, url: string | undefined): BrowserHandles {
  const frame = cx.focus_handle();
  const state = InputState.new({ placeholder: "Enter URL…", ...(url !== undefined ? { value: url } : {}) });
  // The kit offers no way to remove a handler, so the handlers stay and send to whoever listens now.
  let events: AddressEvents | undefined;
  state.on("focus", () => events?.focused(true));
  state.on("blur", () => events?.focused(false));
  state.on("submit", () => events?.submitted(state.value()));
  return {
    viewport: { focus: () => frame.focus(), frame },
    address: {
      set: (text) => {
        if (state.value() !== text) state.set_value(text);
      },
      focus: () => state.focus(),
      listen: (listener) => {
        events = listener;
        return () => {
          events = undefined;
        };
      },
      element: () => Input.new(state),
    },
    release: () => {
      state.release();
      frame.release();
    },
  };
}
