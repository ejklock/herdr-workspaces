// A pane's header, for layouts that frame their panes:
//   { "tab": "active", "pane": { "header": { "content": { "mod": "pane" } } } }
// Shows the program's icon (the app's program table), the agent's name or
// the terminal's title, the folder, and the agent's status; buttons split, zoom and close
// this pane. Props from the app: { pane, terminal }. Click: focus the pane.
//
// This repository's clone of Herdr 0.1.21's shipped `pane` header, installed with the agents plugin as `pane-header`.
// It adds one button: the chat toggle's mod shares, under "chat.pane-buttons", a button for each pane that has one (a
// terminal pane whose program the chat has an adapter for, and a chat pane the toggle opened), and the header draws it
// and runs its command. Which pane gets a button, and what the command does, is the toggle's: the header only draws.
// And a chat pane's header says the icon, the name and the status of the agent it stands in for, not the mod's name.
import { View, div, svg } from "gpui-kit";
import type { Color, Context, Element } from "gpui-kit";
import { Button, h_flex } from "gpui-base";
import { panes, props, run, terminals, theme, home, layout, shared, window } from "herdr";
import type { PaneInfo } from "herdr";
import { CHAT_PANES_SHARED } from "@herdr-ade/kernel";
import { chatTerminals, statusInFront } from "#chat/chat-terminals.ts";
import { PANE_BUTTONS_SHARED, type PaneButton } from "#chat/pane-buttons.ts";
import { drawProgramIcon } from "#ui/program-icon.ts";
import { chatShown, paneShown } from "./shown.ts";

/** The theme colors the header draws with. */
type HeaderColors = Record<
  "background" | "border" | "dim" | "foreground" | "hover" | "working" | "blocked" | "done",
  Color
>;

/** The part of a tab's pane frame the header reads: where its header sits. */
type PaneFrame = { header?: { position?: string } };

/** The part of a node of the layout tree the header reads to find the frame of its tab. */
type LayoutNode = {
  hidden?: boolean;
  id?: string;
  type?: string;
  active?: string;
  content?: { tab?: unknown; pane?: PaneFrame };
  children?: LayoutNode[];
};

/**
 * Finds the first visible tab frame, including the active child of a stack.
 *
 * @param {LayoutNode | null | undefined} node - A node of the layout tree.
 * @returns {PaneFrame | null} The frame of the first visible tab under the node, or null when there is none.
 */
function paneFrame(node: LayoutNode | null | undefined): PaneFrame | null {
  if (!node || node.hidden) return null;
  if (node.content?.tab && node.content.pane) return node.content.pane;
  let children: (LayoutNode | undefined)[] = node.children ?? [];
  if (node.type === "stack") {
    const visible = (node.children ?? []).filter((child) => !child.hidden);
    children = [visible.find((child) => child.id === node.active) ?? visible[0]];
  }
  for (const child of children) {
    const frame = paneFrame(child);
    if (frame) return frame;
  }
  return null;
}

/**
 * Shortens a folder under the home folder to `~`.
 *
 * @param {string | null} cwd - The pane's folder.
 * @returns {string} The folder as shown, empty when there is none.
 */
function folder(cwd: string | null): string {
  if (!cwd) return "";
  const h = home();
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

/**
 * Tells whether the layout puts the pane headers of the first visible tab at the bottom of their panes.
 *
 * @returns {boolean} True when that tab's header position is "bottom".
 */
function headerAtBottom(): boolean {
  return paneFrame(layout() as LayoutNode | null)?.header?.position === "bottom";
}

/**
 * Finds the chat toggle's button for a pane among the buttons it shares.
 *
 * @param {string} pane - The pane's id.
 * @returns {PaneButton | undefined} The pane's button, or undefined when the toggle shared none for it.
 */
function chatButtonOf(pane: string): PaneButton | undefined {
  return (shared(PANE_BUTTONS_SHARED) as Record<string, PaneButton> | undefined)?.[pane];
}

export default class Pane extends View {
  declare private hovered: boolean;

  override init(): void {
    this.hovered = false;
  }

  private me(): PaneInfo | undefined {
    return panes().find((p) => p.pane === props()?.pane);
  }

  private button(t: HeaderColors, id: string, name: string, command: string, args: Record<string, unknown>): Element {
    return div()
      .id(id)
      .p(3)
      .rounded(4)
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run(command, args);
      })
      .child(svg(`mods/pane-header/${name}.svg`).size(14));
  }

  // The chat toggle's button for this pane: a Button, so it has an accessible name, which Herdr gives only to a Button,
  // a Link or a Checkbox.
  private chatButton(t: HeaderColors, pane: string, chat: PaneButton): Element {
    return Button.new(`ph-c-${pane}`)
      .p(3)
      .rounded(4)
      .flex_none()
      .cursor_pointer()
      .text_color(t.dim)
      .hover((s) => s.bg(t.hover).text_color(t.foreground))
      .tooltip(chat.tooltip)
      .accessibility_label(chat.label)
      .on_click((_e, cx) => {
        cx.stop_propagation();
        run(chat.command);
      })
      .child(svg(chat.icon).size(14));
  }

  render(_cx: Context): Element {
    // The host names every color of the theme, and the header draws only with names it documents.
    const t = theme() as HeaderColors;
    const p = this.me();
    if (!p) return div();
    const behind = p.mod === undefined ? undefined : chatTerminals(shared(CHAT_PANES_SHARED), terminals).get(p.pane);
    const { name, icon, status } = behind === undefined ? paneShown(p) : chatShown(p, behind);
    // A header is drawn only while its pane is on screen, so the window alone says whether the person looks at the chat.
    const st = behind === undefined ? status : statusInFront(status ?? undefined, window()?.active === true);
    const pane = p.pane;
    const bottom = headerAtBottom();
    const chat = chatButtonOf(pane);
    return (
      h_flex()
        .id(`pane-head-${pane}`)
        .size_full()
        .px(10)
        .gap(8)
        .items_center()
        .bg(t.background)
        .when(bottom, (el) => el.border_t(1))
        .when(!bottom, (el) => el.border_b(1))
        .border_color(t.border)
        .text_size(12)
        .on_hover((hovered, cx) => {
          this.hovered = hovered;
          cx.notify();
        })
        .on_click(() => run("pane.focus", { pane }))
        .when(icon !== undefined, (el) => (icon ? el.child(drawProgramIcon(icon, 14, t.dim)) : el))
        .child(div().flex_none().truncate().max_w(260).font_medium().text_color(t.foreground).child(name))
        .child(div().flex_1().truncate().text_color(t.dim).child(folder(p.cwd)))
        .when(st === "working", (el) =>
          el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)),
        )
        .when(st === "blocked", (el) =>
          el.child(
            div()
              .flex_none()
              .px(6)
              .h(18)
              .flex()
              .items_center()
              .rounded(5)
              .bg(`${t.blocked}26`)
              .text_size(10.5)
              .font_semibold()
              .text_color(t.blocked)
              .child("Needs you"),
          ),
        )
        .when(st === "done", (el) => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
        .when(this.hovered, (el) =>
          el
            .child(this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }))
            .child(this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }))
            .child(this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }))
            .child(this.button(t, `ph-x-${pane}`, "close", "pane.close", { pane })),
        )
        // Last, so the hover buttons open to its left and it stays where the pointer found it.
        .when(Boolean(chat), (el) => (chat ? el.child(this.chatButton(t, pane, chat)) : el))
    );
  }
}
