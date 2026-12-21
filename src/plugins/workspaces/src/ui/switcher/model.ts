// The workspace popup's model, its messages and its starting state. Pure: no Herdr, no kit.
import { NOT_FOLLOWING, type StoreFollow, type StoreFollowMsg } from "./store-follow.ts";
import type { HostCommand } from "./host-commands.ts";
import { UNREAD_THEME, type Theme } from "./workspace-look.ts";

/** What the popup knows: the store it lists, what the host holds that it draws from, and the overlay it closes. */
export type SwitcherModel = StoreFollow & {
  /** The id of this popup's overlay, which choosing closes. */
  readonly overlay: string;
  readonly theme: Theme;
  /** The id of the active workspace; null for Default. */
  readonly activeId: string | null;
  /** The open-in-new-window request the shared state holds now, which the next request counts up from. */
  readonly openRequest: unknown;
};

/** What happens to the popup: a reading changed, or a person chose something. */
export type SwitcherMsg =
  | StoreFollowMsg
  | { readonly type: "themeRead"; readonly theme: Theme }
  | { readonly type: "activeRead"; readonly id: unknown }
  | { readonly type: "openRequestRead"; readonly request: unknown }
  | { readonly type: "workspaceChosen"; readonly id: string | null }
  | { readonly type: "editRequested"; readonly workspace: Readonly<Record<string, unknown>> }
  | { readonly type: "windowRequested"; readonly id: string | null };

/** What the popup asks of Herdr. */
export type SwitcherCommand = HostCommand;

/**
 * The popup before any reading: the overlay id comes from the props the host gave it.
 *
 * @param {unknown} props - The props of the overlay: `{ role: "switcher", overlay }`.
 * @returns {readonly [SwitcherModel, readonly SwitcherCommand[]]} The starting model and no commands.
 */
export function init(props: unknown): readonly [SwitcherModel, readonly SwitcherCommand[]] {
  const overlay = typeof props === "object" && props !== null && "overlay" in props ? props.overlay : undefined;
  return [
    {
      ...NOT_FOLLOWING,
      overlay: typeof overlay === "string" ? overlay : "",
      theme: UNREAD_THEME,
      activeId: null,
      openRequest: undefined,
    },
    [],
  ];
}
