// What the running pill holds and what moves it: the agent's status at the last look of its watch, when the chat saw the
// agent's turn end, and the mark drawn from them. Pure: it imports no Herdr and no kit.
import type { Status } from "#chat-view/state.ts";

/** What the pill draws: nothing, or the mark of its kind, which shows or has faded. */
export type PillMark =
  | { readonly kind: "hidden" }
  | { readonly kind: "working" | "blocked" | "done"; readonly visible: boolean };

/** The pill's state. Never changed in place: the update answers the model that follows. */
export type PillModel = {
  /** The agent's status at the last look; undefined when it reports none. */
  readonly status: Status | undefined;
  /** When the chat saw the agent's turn end; undefined while it has not seen that. */
  readonly doneSince: number | undefined;
  /** What the pill draws: hidden while the chat shows no conversation. */
  readonly mark: PillMark;
};

export const initialPill: PillModel = { status: undefined, doneSince: undefined, mark: { kind: "hidden" } };

/** What a tick of the pill's watch reads of the app: the shown agent's status, and the time. */
export type PillLook = { readonly status: Status | undefined; readonly at: number };

/** A look, with whether the chat then shows a conversation, without which the pill draws no mark. */
export type PillSeen = PillLook & { readonly conversation: boolean };
