// A diagram's viewer drawn from its model: the clipped box with the picture at its pan and zoom, and the toolbar. A drag pans, the
// wheel zooms, and the block answers the viewer's keys once it has the keyboard. Builds elements only.
import { div, image, svg } from "gpui-kit";
import type { Element } from "gpui-kit";
import { Button, h_flex, v_flex } from "gpui-base";
import { themeHex } from "@herdr-ade/look";
import { viewerKey, type ViewerKey } from "#editor/viewer.ts";
import {
  viewerKeyOf,
  type EditorPaneModel,
  type EditorPaneMsg,
  type ViewerModel,
  type ViewerTarget,
} from "../model.ts";
import { viewerOf, viewerSizes } from "../viewers.ts";
import type { ViewCtx } from "@herdr-ade/view-program";
import type { EditorPaneHandles } from "./handles.ts";

type Ctx = ViewCtx<EditorPaneMsg, EditorPaneHandles>;

/** One toolbar control: a focusable button with an accessible name and a tooltip, showing a text or an icon. */
function control(
  target: ViewerTarget,
  id: string,
  text: string | Element,
  label: string,
  key: ViewerKey,
  t: Record<string, string>,
  ctx: Ctx,
): Element {
  return Button.new(`${id}-${viewerKeyOf(target)}`)
    .px(8)
    .h(24)
    .flex()
    .items_center()
    .rounded(6)
    .cursor_pointer()
    .bg(themeHex(t, "raised"))
    .hover((s) => s.bg(themeHex(t, "hover")))
    .accessibility_label(label)
    .tooltip(label)
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click(() => ctx.dispatch({ type: "viewerToolbarPressed", target, key }))
    .child(text);
}

function toolbar(target: ViewerTarget, t: Record<string, string>, ctx: Ctx): Element {
  return h_flex()
    .absolute()
    .top(6)
    .right(6)
    .gap(4)
    .child(control(target, "viewer-out", "−", "Zoom out", { kind: "out" }, t, ctx))
    .child(control(target, "viewer-in", "+", "Zoom in", { kind: "in" }, t, ctx))
    .child(control(target, "viewer-fit", "Fit", "Fit", { kind: "fit" }, t, ctx))
    .child(
      control(
        target,
        "viewer-full",
        svg(`mods/editor/${target.full ? "minimize-2" : "maximize-2"}.svg`)
          .size(14)
          .flex_none()
          .text_color(themeHex(t, "foreground")),
        target.full ? "Exit full screen" : "Full screen",
        { kind: "fullScreen" },
        t,
        ctx,
      ),
    )
    .child(control(target, "viewer-copy", "Copy", "Copy source", { kind: "copy" }, t, ctx));
}

/** The clipped box holding the picture at its pan and zoom; a drag on it pans. */
function viewport(model: EditorPaneModel, viewer: ViewerModel, target: ViewerTarget, ctx: Ctx): Element {
  const sizes = viewerSizes(viewer, model.sizes.get(target.path));
  const { zoom, x, y, drag } = viewer.state;
  return (
    div()
      .relative()
      .w_full()
      .overflow_hidden()
      .when(target.full, (el) => el.flex_1().min_h(0))
      .when(!target.full, (el) => el.h(sizes.viewport.height))
      .when(drag === undefined, (el) => el.cursor_grab())
      .when(drag !== undefined, (el) => el.cursor_grabbing())
      .on_size_change((size) => ctx.dispatch({ type: "viewerBoxSized", target, size }))
      // The press is stopped so a full screen window is not dragged around while the picture is.
      .on_mouse_down("left", (e, cx) => {
        cx.stop_propagation();
        ctx.dispatch({ type: "viewerPressed", target, at: e.position });
      })
      .on_mouse_move((e) => {
        if (viewer.state.drag) ctx.dispatch({ type: "viewerDragged", target, at: e.position });
      })
      .on_mouse_up("left", () => ctx.dispatch({ type: "viewerReleased", target }))
      .on_hover((hovered) => {
        if (!hovered && viewer.state.drag) ctx.dispatch({ type: "viewerReleased", target });
      })
      // With Ctrl or Cmd the wheel zooms; the plain wheel is left to the page in the preview and pans in the full screen window, which has no page.
      .on_scroll_wheel((e, cx) => {
        const zooms = e.modifiers.control || e.modifiers.platform;
        if (!zooms && !target.full) return;
        cx.stop_propagation();
        ctx.dispatch({ type: "viewerWheeled", target, dx: e.delta.x, dy: e.delta.y, zoom: zooms });
      })
      .child(
        image(target.path)
          .absolute()
          .left(x)
          .top(y)
          .w(sizes.natural.width * zoom)
          .h(sizes.natural.height * zoom),
      )
  );
}

/**
 * A diagram you can zoom, fit, pan, copy and open full screen; the block takes the keyboard on a click and answers the same
 * actions by key.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @param {ViewerTarget} target - The diagram the viewer shows.
 * @param {Ctx} ctx - How to send a message, and the focus targets.
 * @returns {Element} The viewer's element.
 */
export function viewer(model: EditorPaneModel, target: ViewerTarget, ctx: Ctx): Element {
  const t = model.theme;
  const state = viewerOf(model, target);
  const handle = ctx.handles.focus.get(viewerKeyOf(target));
  const focused = handle?.is_focused() ?? false;
  return (
    v_flex()
      .id(`editor-diagram-${viewerKeyOf(target).replace(/\W/g, "-")}`)
      .relative()
      .w_full()
      .when(target.full, (el) => el.flex_1().min_h(0))
      .rounded(6)
      .border(focused ? 2 : 1)
      .border_color(themeHex(t, focused ? "foreground" : "border"))
      .bg(themeHex(t, "raised"))
      .overflow_hidden()
      .accessibility_label(target.label)
      // The block is a tab stop once its focus target was made, which a command does when the picture is drawn.
      .when(handle !== undefined, (el) => (handle ? el.tab_index(0).track_focus(handle) : el))
      .on_mouse_down("left", () => ctx.dispatch({ type: "viewerBlockPressed", target }))
      .on_key_down((e, cx) => {
        if (target.full && e.keystroke === "escape") {
          cx.stop_propagation();
          ctx.dispatch({ type: "windowClosePressed" });
          return;
        }
        if (viewerKey(e.keystroke) === undefined) return;
        cx.stop_propagation();
        ctx.dispatch({ type: "viewerKeyed", target, keystroke: e.keystroke });
      })
      .child(viewport(model, state, target, ctx))
      .child(toolbar(target, t, ctx))
  );
}
