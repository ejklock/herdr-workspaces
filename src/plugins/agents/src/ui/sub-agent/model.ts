// The sub-agent state of a chat pane, what moves it and what it asks of the host: the sub-agent whose conversation the
// chat shows, the one the pane was opened for alone, how many turns of the one shown were drawn, whether its
// view follows its newest row and the scroll the next draw of it makes. Pure: it imports no Herdr and no kit.
import type { EarlierState } from "#chat-view/session.ts";
import type { AreaLook, FollowAsks } from "#ui/scroll/model.ts";

/** The sub-agent state. Never changed in place: the update answers the model that follows. */
export type SubAgentModel = FollowAsks & {
  /** The call id of the sub-agent whose conversation the chat shows; undefined while it shows the main agent's. */
  readonly shown: string | undefined;
  /** The call id of the sub-agent a pane opened with Open in pane shows, alone and for its whole life. */
  readonly pinned: string | undefined;
  /**
   * How many turns of the sub-agent shown were drawn, so the view follows its newest row as it grows; undefined before
   * the first.
   */
  readonly turnsDrawn: number | undefined;
  /** Whether the view follows its newest row: until the person scrolls up, and again once they are back at the end. */
  readonly following: boolean;
  /** Whether the person unfolded the list under the card. A highlighted entry shows the list whatever this says. */
  readonly listOpen: boolean;
};

export const initialSubAgent: SubAgentModel = {
  shown: undefined,
  pinned: undefined,
  turnsDrawn: undefined,
  following: true,
  listOpen: false,
  scrollTo: undefined,
  followedAt: undefined,
};

/** What a draw of the sub-agent's view holds, which the view follows. */
export type SubAgentDrawn = {
  /** How many turns of the sub-agent are drawn. */
  readonly turns: number;
};

/** What a tick of the watch over a pane opened for a sub-agent reads. */
export type PinnedLook = {
  /** Whether the loaded part of the main conversation names the sub-agent shown. */
  readonly found: boolean;
  readonly earlier: EarlierState;
};

/**
 * What moves the state: the pane's props, a choice, a draw of the sub-agent's turns, a look at their area, a tick of the
 * pinned pane's watch, a press of the pane button and what a command answers.
 */
export type SubAgentMsg =
  /** The sub-agent the pane was opened for, as its props name it; undefined for a pane opened for none. */
  | { readonly type: "pin"; readonly callId: string | undefined }
  /** A sub-agent to show, or the main agent's conversation for undefined. */
  | { readonly type: "choose"; readonly callId: string | undefined }
  /** The person unfolded the list, or folded it. */
  | { readonly type: "list"; readonly open: boolean }
  | ({ readonly type: "drawn" } & SubAgentDrawn)
  /** What a tick of the scroll's watch read of the area of the sub-agent shown. */
  | { readonly type: "look"; readonly area: AreaLook }
  | ({ readonly type: "watch" } & PinnedLook)
  /** A press of Open in pane in the view of this sub-agent. */
  | { readonly type: "paneButton"; readonly callId: string }
  /** How a command ended: it was done, it failed, or there was nothing to do it with. */
  | {
      readonly type: "answered";
      readonly command: SubAgentCommand["type"];
      readonly outcome: "done" | "failed" | "skipped";
    };

/** What the host is to do after a message. */
export type SubAgentCommand =
  /** Has the session follow this sub-agent in full, or none for undefined. */
  | { readonly type: "subAgent.open"; readonly callId: string | undefined }
  | { readonly type: "subAgent.loadEarlier" }
  /** Opens this sub-agent in a pane beside this one, which shows it alone. */
  | { readonly type: "subAgent.openInPane"; readonly callId: string };

/** The model after a message, and the commands it asks for, in order. */
export type SubAgentStep = readonly [SubAgentModel, readonly SubAgentCommand[]];
