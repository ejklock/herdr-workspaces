// The window chrome's model, its messages and its starting state. Pure: no Herdr, no kit.
//
// One program draws the three chrome blocks of the layout: the workspace header (`header: true`), the footer (`footer: true`)
// and the brand row (neither). What each block reads from Herdr differs, so what the model holds does too.
import type {
  FocusSpaceCommand,
  HostCommand,
  SettleStoreCommand,
  ToggleSidebarCommand,
} from "#ui/switcher/host-commands.ts";
import type { Store } from "#kernel/store.ts";
import { NOT_FOLLOWING, type StoreFollow, type StoreFollowMsg } from "#ui/switcher/store-follow.ts";
import { UNREAD_THEME, type Theme } from "#ui/switcher/workspace-look.ts";
import type { OpenWindowCommand } from "#ui/window/command.ts";
import type { NeedsElsewhere } from "#kernel/focus.ts";
import type { Place } from "#kernel/project-spaces.ts";
import type { FocusFacts } from "./focus.ts";
import { railOf, type Rail } from "./rail.ts";
import { NO_LOOKS, type LookAtRepoCommand, type LooksDue, type RepoLooked, type RepoLooks } from "./repos.ts";

/** Which block of the layout this copy of the chrome draws. */
export type ChromeVariant = "header" | "footer" | "brand";

/** What the chrome knows: the store the header lists, and what the host holds that the blocks draw from. */
export type ChromeModel = StoreFollow & {
  readonly variant: ChromeVariant;
  readonly theme: Theme;
  /** `window()?.platform`; null when there is no window. */
  readonly platform: string | null;
  /** The width of the sidebar, which says whether it is the rail. */
  readonly sidebarPx: number | undefined;
  readonly rail: Rail;
  /** The project in focus and the blocks that follow it; none until they are read. */
  readonly focus: FocusFacts | undefined;
  /** The agents of other projects that need the person while a project is in focus; the footer alone reads them. */
  readonly needs: NeedsElsewhere | undefined;
  /** The repositories of the spaces, which the header alone looks up. */
  readonly repos: RepoLooks;
  /** Whether Herdr has an update staged for restart. */
  readonly updateReady: boolean;
  /** The id of the active workspace; null for Default. */
  readonly activeId: string | null;
  /** The seq of the last open-in-new-window request this header has seen; null until the first look at the host. */
  readonly handledSeq: number | null;
};

/** What happens to the chrome: a reading changed, or a person clicked something. */
export type ChromeMsg =
  | StoreFollowMsg
  | { readonly type: "themeRead"; readonly theme: Theme }
  | { readonly type: "platformRead"; readonly platform: string | null }
  | { readonly type: "layoutRead"; readonly sidebarPx: number | undefined; readonly rail: Rail }
  | { readonly type: "focusRead"; readonly focus: FocusFacts }
  | { readonly type: "needsRead"; readonly needs: NeedsElsewhere | undefined }
  /** Where the project in focus and the spaces with agents are; none out of focus. */
  | { readonly type: "placesRead"; readonly places: readonly Place[] }
  | RepoLooked
  | LooksDue
  | { readonly type: "updateReadyRead"; readonly ready: boolean }
  | { readonly type: "activeRead"; readonly id: unknown }
  | { readonly type: "openRequestRead"; readonly request: unknown }
  /** The space this window was opened for, once Herdr lists it. */
  | { readonly type: "windowSpaceRead"; readonly space: string | undefined }
  /** The button that opens the project in focus in a window of its own. */
  | { readonly type: "windowAsked"; readonly space: string }
  | { readonly type: "panelsRead"; readonly value: unknown }
  | { readonly type: "sidebarToggled" }
  | { readonly type: "searchOpened" }
  | { readonly type: "settingsOpened" }
  | { readonly type: "machineAddOpened" }
  | { readonly type: "switcherOpened" }
  | { readonly type: "viewSelected"; readonly child: string }
  | { readonly type: "nextViewSelected" }
  | { readonly type: "focusLeft" }
  | { readonly type: "keyCommand"; readonly name: string }
  | { readonly type: "storeSettled"; readonly store: Store }
  | { readonly type: "projectsOpened" }
  | { readonly type: "needsOpened"; readonly needs: NeedsElsewhere };

/** What the chrome asks of Herdr. */
export type ChromeCommand =
  | HostCommand
  | FocusSpaceCommand
  | LookAtRepoCommand
  | OpenWindowCommand
  | SettleStoreCommand
  | ToggleSidebarCommand;

const flag = (props: unknown, name: string): boolean =>
  typeof props === "object" && props !== null && name in props && Boolean((props as Record<string, unknown>)[name]);

/**
 * The chrome before any reading: which block it draws comes from the props the host gave it.
 *
 * @param {unknown} props - The props of the block in the layout: `{ header: true }`, `{ footer: true }` or neither.
 * @returns {readonly [ChromeModel, readonly ChromeCommand[]]} The starting model and no commands.
 */
export function init(props: unknown): readonly [ChromeModel, readonly ChromeCommand[]] {
  return [
    {
      ...NOT_FOLLOWING,
      variant: flag(props, "header") ? "header" : flag(props, "footer") ? "footer" : "brand",
      theme: UNREAD_THEME,
      platform: null,
      sidebarPx: undefined,
      rail: railOf(undefined),
      focus: undefined,
      needs: undefined,
      repos: NO_LOOKS,
      updateReady: false,
      activeId: null,
      handledSeq: null,
    },
    [],
  ];
}
