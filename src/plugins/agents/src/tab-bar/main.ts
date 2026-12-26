// The tabs of the shown space, over its panes.
//
// This repository's clone of Herdr 0.1.21's shipped `tabs`, installed with the agents plugin as `tab-bar`. What it adds: a tab
// whose agent is shown as a chat keeps the agent's icon, title and status, which Herdr reads from the terminals on screen alone.
// What it leaves out: the buttons of the side panel, since the Workspaces layout has none.
import { View, div, svg } from "gpui-kit";
import type { Color, Context, Element, ScrollWheelEvent } from "gpui-kit";
import { ScrollHandle, h_flex } from "gpui-base";
import { layout, openOverlay, panes, run, settings, shared, spaces, terminals, theme, window } from "herdr";
import { CHAT_PANES_SHARED } from "@herdr-ade/kernel";
import { chatTerminals } from "#chat/chat-terminals.ts";
import { drawProgramIcon } from "#ui/program-icon.ts";
import { NO_SWIPE, swiped, type Swipe } from "./swipe.ts";
import { shownTabs, type ShownTab } from "./tabs.ts";

/** The theme colors the bar draws with. */
type BarColors = Record<
  "border" | "chrome" | "dim" | "foreground" | "hover" | "muted" | "raised" | "working" | "blocked" | "done",
  Color
>;

/** The part of a node of the layout tree the bar reads. */
type LayoutNode = {
  id?: string;
  hidden?: boolean;
  size?: { px?: number };
  traffic_lights?: readonly number[];
  children?: LayoutNode[];
};

/** The width of the macOS window buttons, and the bar's own padding. */
const LIGHTS_WIDTH = 64;
const PADDING = 10;

function find(node: LayoutNode | null | undefined, id: string): LayoutNode | undefined {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return undefined;
}

/** The room at the left for the macOS window buttons: a saved rail or a narrow sidebar can be smaller than they are. */
function lightsPadding(): number {
  const w = window();
  if (w?.platform !== "macos" || w.titlebar !== "none" || w.fullscreen) return PADDING;
  const root = layout() as LayoutNode | null;
  const from = root?.traffic_lights?.[0];
  if (from === undefined) return PADDING;
  const sidebar = find(root, "sidebar");
  const covered = sidebar?.hidden ? 0 : (sidebar?.size?.px ?? 0);
  return Math.max(PADDING, (from + LIGHTS_WIDTH) / Number(settings()["zoom"] ?? 1) - covered);
}

const stop = (_event: unknown, cx: Context): void => cx.stop_propagation();

export default class TabBar extends View {
  /** The place of the tab the left button went down on; undefined while it is up. */
  declare private pressed: number | undefined;
  declare private scroll: ScrollHandle;
  declare private swipe: Swipe;
  /** The shown tab and its place at the last draw. */
  declare private selected: string | undefined;

  override init(): void {
    this.pressed = undefined;
    this.scroll = ScrollHandle.new();
    this.swipe = NO_SWIPE;
    this.selected = undefined;
  }

  /** One tab for each notch of a wheel; a touchpad's or a smooth wheel's many small moves are read as a gesture. */
  private wheel(event: ScrollWheelEvent): void {
    if (event.delta_lines) {
      if (event.delta_lines.y) run(event.delta_lines.y > 0 ? "tab.prev" : "tab.next");
      return;
    }
    const [swipe, command] = swiped(this.swipe, event.delta.y, event.touch_phase === "started", Date.now());
    this.swipe = swipe;
    if (command !== undefined) run(command);
  }

  private button(t: BarColors, id: string, label: string | Element, action: () => void): Element {
    return div()
      .id(id)
      .size(26)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(6)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", stop)
      .on_click(action)
      .child(label);
  }

  /** The buttons of a window whose system draws none. */
  private windowButtons(t: BarColors): Element[] {
    const w = window();
    if (!w?.buttons) return [];
    const icon = (name: string) => svg(`mods/tabs/${name}.svg`).size(16);
    const windows = w.platform === "windows";
    const close = windows ? icon("win-close") : svg("mods/pane/close.svg").size(13);
    return [
      this.button(t, "minimize", windows ? icon("win-min") : "−", () => run("window.minimize")),
      this.button(t, "maximize", windows ? icon(w.maximized ? "win-restore" : "win-max") : "□", () =>
        run("window.maximize"),
      ),
      this.button(t, "close-window", close, () => run("window.close")),
    ];
  }

  /** Selects the tab the button was released on, or moves the one it was pressed on there. */
  private released(tabs: readonly ShownTab[], at: number): void {
    const from = this.pressed === undefined ? undefined : tabs[this.pressed];
    const to = tabs[at];
    const moved = this.pressed !== at;
    this.pressed = undefined;
    if (to === undefined) return;
    if (from !== undefined && moved) run("tab.move", { id: from.id, index: at + 1 });
    else run("tab.select", { id: to.id });
  }

  private tab(t: BarColors, space: string, tabs: readonly ShownTab[], at: number, active: number): Element {
    const { id, label, icon, mark, active: shown } = tabs[at] as ShownTab;
    return (
      h_flex()
        .id(`tab-${id}`)
        .h(29)
        .px(10)
        .gap(7)
        .rounded(7)
        .items_center()
        .flex_none()
        .text_size(12.8)
        // A rename or a mark on this or an earlier tab can push the active one out.
        .when(at <= active, (el) =>
          el.on_size_change((_size, cx) => {
            this.scroll.scroll_to_item(active);
            cx.notify();
          }),
        )
        .border(1)
        .border_color(shown ? t.border : t.chrome)
        .bg(shown ? t.raised : t.chrome)
        .text_color(shown ? t.foreground : t.muted)
        .hover((s) => s.bg(t.hover))
        .on_mouse_down("left", (event, cx) => {
          cx.stop_propagation();
          this.pressed = at;
          if (event.click_count === 2) run("tab.rename", { id });
        })
        .on_mouse_up("left", () => this.released(tabs, at))
        .on_mouse_down("right", (_event, cx) => {
          cx.stop_propagation();
          openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id, space } } });
        })
        .children(icon === undefined ? [] : [drawProgramIcon(icon, 14, t.muted)])
        .child(div().max_w(170).truncate().child(label))
        .children(markOf(t, mark))
        .when(shown, (el) =>
          el.child(
            div()
              .id(`close-${id}`)
              .text_color(t.dim)
              .on_mouse_down("left", stop)
              .on_click((_event, cx) => {
                cx.stop_propagation();
                run("tab.close", { id });
              })
              .child(svg("mods/pane/close.svg").size(12)),
          ),
        )
    );
  }

  render(): Element {
    // The host names every color of the theme, and the bar draws only with names it documents.
    const t = theme() as BarColors;
    const space = spaces().find((one) => one.active);
    const chats = chatTerminals(shared(CHAT_PANES_SHARED), terminals);
    const tabs = shownTabs(space?.tabs ?? [], panes(), chats, window()?.active === true);
    const active = tabs.findIndex((tab) => tab.active);
    const selected = active < 0 ? undefined : `${active} ${tabs[active]?.id}`;
    if (selected !== this.selected) {
      this.selected = selected;
      if (active >= 0) this.scroll.scroll_to_item(active);
    }
    return h_flex()
      .size_full()
      .min_w(0)
      .px(PADDING)
      .pl(lightsPadding())
      .gap(3)
      .items_center()
      .bg(t.chrome)
      .border_b(1)
      .border_color(t.border)
      .on_mouse_up("left", () => {
        this.pressed = undefined;
      })
      .on_scroll_wheel((event) => this.wheel(event))
      .child(
        h_flex()
          .id("tab-scroll")
          .flex_1()
          .min_w(0)
          .h_full()
          .items_center()
          .gap(3)
          .overflow_x_scrollbar()
          .track_scroll(this.scroll)
          .on_size_change((_size, cx) => {
            if (active < 0) return;
            this.scroll.scroll_to_item(active);
            cx.notify();
          })
          .children(tabs.map((_tab, at) => this.tab(t, space?.id ?? "", tabs, at, active))),
      )
      .child(
        this.button(t, "tab-new", "+", () => {
          openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 });
        }),
      )
      .children(this.windowButtons(t));
  }
}

/** A spinner while the tab's agent works, and a dot when it waits for the person or is done. */
function markOf(t: BarColors, mark: ShownTab["mark"]): Element[] {
  if (mark === undefined) return [];
  return mark === "working"
    ? [svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)]
    : [div().size(6).rounded(3).bg(t[mark])];
}
