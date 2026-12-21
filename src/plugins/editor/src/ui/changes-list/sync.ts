// What the three buttons of the branch line show. Pure: no Herdr, no kit.
import type { Sync } from "#list/ops.ts";

/** What each button shows: the name of its Lucide icon in the mod's folder, its tooltip and its text while it runs. */
export const SYNC_BUTTONS: readonly { kind: Sync; icon: string; label: string; busy: string }[] = [
  { kind: "fetch", icon: "refresh-cw", label: "Fetch", busy: "Fetching…" },
  { kind: "pull", icon: "arrow-down-to-line", label: "Pull", busy: "Pulling…" },
  { kind: "push", icon: "arrow-up-from-line", label: "Push", busy: "Pushing…" },
];

/** What a failed fetch, pull or push says in the note. */
export const syncFailure = (kind: Sync, error: unknown): string =>
  `${SYNC_BUTTONS.find((b) => b.kind === kind)!.label} failed: ${String(error)}`;
