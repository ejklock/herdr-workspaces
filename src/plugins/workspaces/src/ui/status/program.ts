// The status bar as a program for the shared view loop: what it reads from Herdr as subscriptions, then the program. The
// loop looks at each reading when the view is drawn and sends a message only when the value changed.
import { reading, type Program, type Sub } from "@herdr-ade/view-program";
import type { Theme } from "#ui/switcher/workspace-look.ts";
import type { StatusFacts } from "./facts.ts";
import { init, type StatusCommand, type StatusModel, type StatusMsg } from "./model.ts";
import { update } from "./update.ts";
import { view } from "./view.ts";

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
function subscriptionsOf(reads: StatusReads): () => readonly Sub<StatusMsg>[] {
  return () => [
    reading("theme", reads.theme, (theme): StatusMsg => ({ type: "themeRead", theme })),
    reading("platform", reads.platform, (platform): StatusMsg => ({ type: "platformRead", platform })),
    reading("facts", reads.facts, (facts): StatusMsg => ({ type: "factsRead", facts })),
  ];
}

/**
 * The status bar's program.
 *
 * @param {StatusReads} reads - What its readings read from Herdr.
 * @returns {Program<StatusModel, StatusMsg, StatusCommand>} The program to mount.
 */
export function statusProgram(reads: StatusReads): Program<StatusModel, StatusMsg, StatusCommand> {
  return { init, update, view, subscriptions: subscriptionsOf(reads) };
}
