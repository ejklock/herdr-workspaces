import { View, div, image, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, run, props, window, shared, setShared, updates, layout, openOverlay } from "herdr";
import { DEFAULT_ICON, activeWorkspace } from "#kernel/store.ts";
import {
  isNewWindowRequest,
  nextSidebarView,
  shownSidebarView,
  sidebarViews,
  tabPanelsNeedReset,
} from "#kernel/window.ts";
import { openWorkspaceWindow } from "./window.js";
import {
  ACTIVE_KEY,
  OPEN_REQUEST_KEY,
  followWorkspaceStore,
  iconPath,
  switcherHeight,
  workspaceColor,
} from "./switcher.js";
import { find, narrow, toggleSidebar } from "./sidebar.js";

const PANELS_KEY = "workspace.panels";

export default class WorkspaceChrome extends View {
  init(p, cx) {
    if (!(props() ?? p)?.header) return;
    followWorkspaceStore(this, cx);
    // A request left in shared state by an earlier run is not this header's to open.
    this.handledSeq = shared(OPEN_REQUEST_KEY)?.seq ?? 0;
  }
  // The popup closes at once, so the header, which outlives it, opens the window.
  openRequested(cx) {
    const request = shared(OPEN_REQUEST_KEY);
    if (!isNewWindowRequest(request, this.handledSeq)) return;
    this.handledSeq = request.seq;
    cx.spawn(async () => {
      await openWorkspaceWindow(request.id ?? undefined);
    });
  }
  button(id, label, action, tip) {
    const t = theme();
    return div()
      .id(id)
      .size(26)
      .flex_none()
      .flex()
      .items_center()
      .justify_center()
      .rounded(6)
      .text_color(t.muted)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click(action)
      .child(label)
      .when(Boolean(tip), (el) => el.tooltip(tip));
  }
  openSwitcher() {
    openOverlay({
      mod: "workspaces",
      kind: "popup",
      width: 260,
      height: switcherHeight(this.store),
      props: { role: "switcher" },
    });
  }
  // The wide sidebar draws every view icon; the narrow rail draws only the shown view's, which moves on to the next view.
  viewButtons(t, collapsed) {
    const stack = find(layout(), "sidebar-views");
    // The shown layout says whether the search block is installed.
    const views = sidebarViews(stack);
    // An unknown shown child would leave the rail with no icon to switch from.
    const shown = shownSidebarView(stack?.active, views);
    const select = (child) => run("layout.select", { stack: "sidebar-views", child });
    const icon = (view) => svg(`mods/workspaces/${view.icon}.svg`).size(15);
    return collapsed
      ? views
          .filter((view) => view.id === shown)
          .map((view) =>
            this.button(`view-${view.id}`, icon(view), () => select(nextSidebarView(shown, views)), view.label),
          )
      : views.map((view) =>
          this.button(`view-${view.id}`, icon(view), () => select(view.id), view.label).when(view.id === shown, (el) =>
            el.bg(t.selected).text_color(t.foreground),
          ),
        );
  }
  header(t, collapsed) {
    const active = activeWorkspace(this.store, shared(ACTIVE_KEY));
    const icon = svg(iconPath(active?.icon ?? DEFAULT_ICON))
      .size(14)
      .flex_none()
      .text_color(active ? workspaceColor(t, active.color) : t.muted);
    const frame = collapsed
      ? v_flex().gap(4).items_center().justify_center()
      : h_flex().px(8).items_center().justify_between();
    const workspace = collapsed
      ? this.button("workspace-switcher", icon, () => this.openSwitcher(), "Switch workspace")
      : h_flex()
          .id("workspace-switcher")
          .h(28)
          .px(8)
          .gap(7)
          .min_w(0)
          .items_center()
          .rounded(6)
          .text_size(13)
          .text_color(t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .cursor_pointer()
          .on_click(() => this.openSwitcher())
          .tooltip("Switch workspace")
          .child(icon)
          .child(
            div()
              .truncate()
              .child(active?.name ?? "Default"),
          )
          .child(svg("mods/workspaces/chevron-down.svg").size(14).flex_none());
    return frame
      .size_full()
      .bg(t.chrome)
      .border_b(1)
      .border_color(t.border)
      .child(workspace)
      .child(h_flex().gap(4).flex_none().items_center().children(this.viewButtons(t, collapsed)));
  }
  render(cx) {
    const t = theme();
    const collapsed = narrow();
    if (props()?.header) {
      // The sidebar's views replace the tab bar's Files and Changes buttons, which read this shared list.
      if (tabPanelsNeedReset(shared(PANELS_KEY))) setShared(PANELS_KEY, []);
      this.openRequested(cx);
      return this.header(t, collapsed);
    }
    if (props()?.footer) {
      const row = (id, icon, label, dim, action) =>
        h_flex()
          .id(id)
          .h(28)
          .px(8)
          .gap(9)
          .items_center()
          .rounded(8)
          .text_color(dim ? t.dim : t.muted)
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .cursor_pointer()
          .on_click(action)
          .child(svg(`mods/workspaces/${icon}.svg`).size(14))
          .when(!collapsed, (el) => el.child(label));
      return v_flex()
        .size_full()
        .bg(t.chrome)
        .border_t(1)
        .border_color(t.border)
        .px(8)
        .pt(6)
        .pb(8)
        .text_size(13)
        .child(
          row("settings", "settings", "Settings", false, () => run("app.settings")).when(
            Boolean(updates().app.ready),
            (el) => el.child(div().size(6).rounded_full().bg(t.accent)),
          ),
        )
        .child(row("machine", "plus", "Add machine", true, () => run("mod.open", { name: "machine-add" })));
    }
    return (
      h_flex()
        .size_full()
        .bg(t.chrome)
        .pl(collapsed ? 6 : 14)
        .pr(10)
        .gap(4)
        .items_center()
        .text_size(13.5)
        .when(window()?.platform === "macos" && !collapsed, (el) => el.pl(76))
        .when(!collapsed, (el) =>
          el.child(
            h_flex()
              .flex_1()
              .gap(8)
              .items_center()
              .child(image("frame/welcome/herdr.png").size(20).rounded(5))
              .child(div().font_semibold().text_color(t.foreground).child("Herdr")),
          ),
        )
        .when(!collapsed, (el) =>
          el.child(
            this.button("search", svg("mods/workspaces/search.svg").size(15), () =>
              run("mod.open", { name: "picker" }),
            ),
          ),
        )
        // On the macOS rail the traffic lights fill the row; the agents list's » unfolds it.
        .when(!(collapsed && window()?.platform === "macos"), (el) =>
          el.child(this.button("sidebar-toggle", svg("mods/workspaces/sidebar.svg").size(15), toggleSidebar)),
        )
    );
  }
}
