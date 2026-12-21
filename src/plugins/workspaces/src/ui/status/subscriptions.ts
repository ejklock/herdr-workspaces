// What the status bar reads from Herdr, as subscriptions: the loop looks at each reading when the view is drawn and sends a
// message only when the value changed.
import { reading, type Sub } from "@herdr-ade/view-program";
import type { Theme } from "#ui/switcher/workspace-look.ts";
import type { StatusFacts } from "./facts.ts";
import type { StatusMsg } from "./model.ts";

/** The values the status bar reads from Herdr, each a plain value. */
export type StatusReads = {
  readonly theme: () => Theme;
  readonly platform: () => string | null;
  readonly facts: () => StatusFacts;
};

/**
 * The status bar's subscriptions.
 *
 * @param {StatusReads} reads - What the readings read.
 * @returns {() => readonly Sub<StatusMsg>[]} The subscriptions wanted, which do not depend on the model.
 */
export function subscriptionsOf(reads: StatusReads): () => readonly Sub<StatusMsg>[] {
  return () => [
    reading("theme", reads.theme, (theme): StatusMsg => ({ type: "themeRead", theme })),
    reading("platform", reads.platform, (platform): StatusMsg => ({ type: "platformRead", platform })),
    reading("facts", reads.facts, (facts): StatusMsg => ({ type: "factsRead", facts })),
  ];
}
