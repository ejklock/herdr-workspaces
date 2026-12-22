// The sub-agent state of a chat pane, what moves it and what it asks of the host: the sub-agent whose conversation the
// chat shows, the one the pane was opened for alone, and how many turns of the one shown were drawn. Pure: it imports no
// Herdr and no kit.
import type { EarlierState } from "#chat-view/session.ts";

/** The sub-agent state. Never changed in place: the update answers the model that follows. */
export type SubAgentModel = {
  /** The call id of the sub-agent whose conversation the chat shows; undefined while it shows the main agent's. */
  readonly shown: string | undefined;
  /** The call id of the sub-agent a pane opened with Open in pane shows, alone and for its whole life. */
  readonly pinned: string | undefined;
  /** How many turns of the sub-agent shown were drawn, so the view follows its newest row as it grows; undefined before the first. */
  readonly turnsDrawn: number | undefined;
};

export const initialSubAgent: SubAgentModel = {
  shown: undefined,
  pinned: undefined,
  turnsDrawn: undefined,
};

/** What moves the state: the pane's props, a choice, a draw of the sub-agent's turns and a tick of the pinned pane's watch. */
export type SubAgentMsg =
  /** The sub-agent the pane was opened for, as its props name it; undefined for a pane opened for none. */
  | { readonly type: "pin"; readonly callId: string | undefined }
  /** A sub-agent to show, or the main agent's conversation for undefined. */
  | { readonly type: "choose"; readonly callId: string | undefined }
  | {
      readonly type: "drawn";
      /** How many turns of the sub-agent are drawn. */
      readonly turns: number;
      /** The index of the area's last child, the empty row under the conversation. */
      readonly bottom: number;
    }
  | {
      readonly type: "watch";
      /** Whether the loaded part of the main conversation names the sub-agent shown. */
      readonly found: boolean;
      readonly earlier: EarlierState;
    };

/** What the host is to do after a message. */
export type SubAgentCommand =
  /** Has the session follow this sub-agent in full, or none for undefined. */
  | { readonly type: "subAgent.open"; readonly callId: string | undefined }
  /** Gives the keyboard to what holds it now. */
  | { readonly type: "subAgent.takeKeyboard" }
  /** Takes the sub-agent's view to the child at this index. */
  | { readonly type: "subAgent.follow"; readonly bottom: number }
  | { readonly type: "subAgent.loadEarlier" };

/** The model after a message, and the commands it asks for, in order. */
export type SubAgentStep = readonly [SubAgentModel, readonly SubAgentCommand[]];
