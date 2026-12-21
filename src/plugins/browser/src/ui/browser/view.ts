// The browser pane's view: it draws the toolbar and the page area or the notice of the phase the browser is in, from the model
// alone, and sends each thing a person does as a message. It reads nothing from Herdr.
import { div, image } from "gpui-kit";
import type { Context, Element, KeyEvent, MouseButtonEvent, MouseMoveEvent, ScrollWheelEvent } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { themeHex } from "@herdr-ade/look";
import type { ViewCtx } from "@herdr-ade/view-program";
import type { BrowserState } from "#pane/controller.ts";
import type { BrowserModel, BrowserMsg, HistoryStep, Theme } from "./model.ts";
import type { BrowserHandles } from "./view/handles.ts";

type Ctx = ViewCtx<BrowserMsg, BrowserHandles>;
type Send = Ctx["dispatch"];

const BUTTON_SIZE = 26;
const MOUSE_BUTTONS = ["left", "middle", "right"] as const;

/** Where the pane's frame files are, relative to the app home, as the host's image loader takes them. */
const frameAsset = (name: string): string => `mods/browser/.frames/${name}`;

function navButton(
  id: string,
  glyph: string,
  label: string,
  enabled: boolean,
  theme: Theme,
  onClick: () => void,
): Element {
  return div()
    .id(id)
    .w(BUTTON_SIZE)
    .h(BUTTON_SIZE)
    .flex_none()
    .flex()
    .items_center()
    .justify_center()
    .rounded(6)
    .bg(themeHex(theme, "raised"))
    .text_color(themeHex(theme, enabled ? "foreground" : "dim"))
    .accessibility_label(label)
    .tooltip(label)
    .when(enabled, (el) =>
      el
        .cursor_pointer()
        .hover((style) => style.bg(themeHex(theme, "hover")))
        .on_click(() => onClick()),
    )
    .child(glyph);
}

function addressBox(model: BrowserModel, handles: BrowserHandles, send: Send): Element {
  const theme = model.theme;
  const box = div()
    .id("browser-address")
    .flex_1()
    .min_w(0)
    .h(26)
    .px(8)
    .flex()
    .items_center()
    .rounded(6)
    .border_1()
    .border_color(themeHex(theme, model.addressFocused ? "accent" : "border"))
    .bg(themeHex(theme, "input"))
    .cursor_text()
    .on_mouse_down("left", (_event, cx) => {
      send({ type: "addressClicked" });
      cx.stop_propagation();
    });
  return handles.address === undefined
    ? box
    : box.child(handles.address.element().w_full().h_full().text_size(12).text_color(themeHex(theme, "foreground")));
}

function toolbar(model: BrowserModel, handles: BrowserHandles, send: Send): Element {
  const theme = model.theme;
  const ready = model.state.phase === "ready";
  const press = (step: HistoryStep) => () => send({ type: "historyPressed", step });
  return h_flex()
    .h(40)
    .flex_none()
    .px(8)
    .gap(6)
    .items_center()
    .border_b(1)
    .border_color(themeHex(theme, "border"))
    .bg(themeHex(theme, "surface"))
    .child(navButton("browser-back", "←", "Back", ready, theme, press("back")))
    .child(navButton("browser-forward", "→", "Forward", ready, theme, press("forward")))
    .child(navButton("browser-reload", "↻", "Reload", ready, theme, press("reload")))
    .child(addressBox(model, handles, send));
}

function notice(text: string, color: `#${string}`): Element {
  return div()
    .flex_1()
    .min_h(0)
    .flex()
    .items_center()
    .justify_center()
    .p(16)
    .text_size(13)
    .text_color(color)
    .child(text);
}

/** The pointer's handlers on the page area: each button's press and release, the move and the wheel. */
function withPointerHandlers(viewport: Element, send: Send): Element {
  let el = viewport;
  for (const button of MOUSE_BUTTONS) {
    el = el
      .on_mouse_down(button, (event: MouseButtonEvent) =>
        send({ type: "pointerUsed", input: { kind: "press", event } }),
      )
      .on_mouse_up(button, (event: MouseButtonEvent) =>
        send({ type: "pointerUsed", input: { kind: "release", event } }),
      );
  }
  return el
    .on_mouse_move((event: MouseMoveEvent) => send({ type: "pointerUsed", input: { kind: "move", event } }))
    .on_scroll_wheel((event: ScrollWheelEvent, cx: Context) => {
      cx.stop_propagation();
      send({ type: "pointerUsed", input: { kind: "wheel", event } });
    });
}

function pageArea(
  ready: Extract<BrowserState, { phase: "ready" }>,
  model: BrowserModel,
  handles: BrowserHandles,
  send: Send,
): Element {
  const theme = model.theme;
  const width = model.drawn.width > 0 ? model.drawn.width : ready.deviceWidth;
  const height = model.drawn.height > 0 ? model.drawn.height : ready.deviceHeight;
  const focus = handles.viewport?.frame;
  let viewport: Element = div()
    .id("browser-viewport")
    .relative()
    .flex_1()
    .min_h(0)
    .w_full()
    .overflow_hidden()
    .bg(themeHex(theme, "background"))
    .when(focus !== undefined, (el) => el.tab_index(0).track_focus(focus!))
    .on_size_change((size) => send({ type: "viewportResized", size }))
    .on_key_down((event: KeyEvent) => send({ type: "keyUsed", input: { kind: "down", event } }))
    .on_key_up((event: KeyEvent) => send({ type: "keyUsed", input: { kind: "up", event } }));
  viewport = withPointerHandlers(viewport, send);
  if (ready.previousFrame !== undefined) {
    viewport = viewport.child(image(frameAsset(ready.previousFrame)).w(width).h(height));
  }
  if (ready.frame !== undefined) {
    viewport = viewport.child(image(frameAsset(ready.frame)).absolute().inset_0().w(width).h(height));
  }
  return viewport;
}

function body(model: BrowserModel, handles: BrowserHandles, send: Send): Element {
  const state = model.state;
  switch (state.phase) {
    case "missing":
      return notice(state.message, themeHex(model.theme, "foreground"));
    case "error":
      return notice(state.message, themeHex(model.theme, "blocked"));
    case "starting":
      return notice("Starting browser…", themeHex(model.theme, "dim"));
    case "closed":
      return div().flex_1().min_h(0);
    case "ready":
      return pageArea(state, model, handles, send);
  }
}

/**
 * Draws the browser pane: the toolbar and, under it, the page the browser shows or the notice of the phase it is in.
 *
 * @param {BrowserModel} model - What the pane knows.
 * @param {Ctx} ctx - How to send a message, and the view's handles.
 * @returns {Element} The root element, filling the pane.
 */
export function view(model: BrowserModel, ctx: Ctx): Element {
  const theme = model.theme;
  return v_flex()
    .id("browser")
    .size_full()
    .min_h(0)
    .overflow_hidden()
    .bg(themeHex(theme, "background"))
    .text_color(themeHex(theme, "foreground"))
    .text_size(13)
    .child(toolbar(model, ctx.handles, ctx.dispatch))
    .child(body(model, ctx.handles, ctx.dispatch));
}
