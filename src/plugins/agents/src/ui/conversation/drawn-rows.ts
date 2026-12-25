// The rows the chat draws, kept from one draw to the next so that a row that did not change is the same object: those of the
// main conversation and those of the sub-agent shown. What reads a draw's content before it is made (the pictures it shows,
// the turns of a sub-agent's view) asks here too, so it sees the rows that draw then draws. Pure: it imports no Herdr and no
// kit.
import type { ImageReference, SubAgent, Turn } from "@herdr-ade/agent-port";
import { ConversationRows, type ChatRow, type ChatRows, type Disclosure, type TurnRows } from "#chat-view/rows.ts";
import type { ChatSession, SessionState } from "#chat-view/session.ts";
import { promptOf } from "#chat-view/subagent-lines.ts";
import { toolCallsShown } from "#kernel/options.ts";
import type { FramedPictures } from "#ui/images/model.ts";
import { picturesShown } from "#ui/images/walk.ts";
import type { SubAgentDrawn } from "#ui/sub-agent/model.ts";

/** What the rows are read from. */
export type DrawnRowsParts = {
  readonly session: Pick<ChatSession, "subAgents" | "subAgentLive">;
  /** The layout's options in Settings > Look, as they are when it is called. */
  readonly layoutOptions: () => Record<string, boolean | string>;
  /** The sub-agent the pane was opened for; undefined for a pane opened for none. */
  readonly pinnedFor: string | undefined;
};

type Options = Parameters<typeof toolCallsShown>[0];

const NO_TURNS: readonly Turn[] = [];

/** Whether a row shows a sub-agent that runs, whose line of what it does now comes and goes with its own transcript. */
const showsRunning = (row: ChatRow): boolean =>
  row.kind === "worked" ? row.rows.some(showsRunning) : row.kind === "sub-agent" && row.state === "running";

/** The rows of one copy of the chat. */
export class DrawnRows {
  /** The folded rows drawn open at least once, whose content stays drawn. */
  readonly mounted = new Set<string>();
  private readonly parts: DrawnRowsParts;
  private readonly main = new ConversationRows();
  /** The rows of the sub-agent shown, kept apart from the main conversation's so neither redraws the other's. */
  private readonly sub = new ConversationRows();
  /** Those rows with the prompt apart: the same objects while the rows are the same, by which a draw knows a turn. */
  private split: { readonly from: ChatRows; readonly content: ReturnType<typeof promptOf> } | undefined;

  /**
   * @param {DrawnRowsParts} parts - The session, the layout's options and what the pane was opened for.
   */
  constructor(parts: DrawnRowsParts) {
    this.parts = parts;
  }

  /**
   * The rows of the main conversation.
   *
   * @param {Extract<SessionState, { kind: "conversation" }>["turns"]} turns - The conversation's turns.
   * @param {Options} options - The layout's options, which say whether the tool calls are shown.
   * @returns {ChatRows} The rows; one that did not change since the last call is the same object.
   */
  mainRows(turns: Extract<SessionState, { kind: "conversation" }>["turns"], options: Options): ChatRows {
    return this.main.of(turns, toolCallsShown(options));
  }

  /** The sub-agent of that call, as the main conversation says it now; undefined while the conversation does not name it. */
  agentOf(callId: string | undefined): SubAgent | undefined {
    return callId === undefined ? undefined : this.parts.session.subAgents().find((agent) => agent.callId === callId);
  }

  /**
   * What the view of a sub-agent holds.
   *
   * @param {SubAgent} agent - The sub-agent.
   * @returns {object} Its transcript as followed now, the prompt and the turns to draw, and whether the line of a
   *   transcript not read yet is among them.
   */
  subAgentContent(agent: SubAgent) {
    const live = this.parts.session.subAgentLive(agent.callId);
    const rows = this.sub.of(live?.turns ?? NO_TURNS);
    if (this.split?.from !== rows) this.split = { from: rows, content: promptOf(rows) };
    const { prompt, turns } = this.split.content;
    return { live, prompt, turns, unread: live?.loaded !== true };
  }

  /**
   * What a draw of a state of the session shows of a sub-agent's view, which the view follows.
   *
   * @param {SessionState} state - The state about to be drawn.
   * @param {string} callId - The call id of the sub-agent shown.
   * @returns {SubAgentDrawn | undefined} How many turns it holds; undefined while its view is not drawn.
   */
  subAgentDrawn(state: SessionState, callId: string): SubAgentDrawn | undefined {
    const agent = state.kind === "conversation" ? this.agentOf(callId) : undefined;
    return agent && { turns: this.subAgentContent(agent).turns.length };
  }

  /**
   * The pictures a draw of a state of the session shows: those of the sub-agent shown while its view is drawn, else those
   * of the main conversation. It is read before the draw, so it sees the folded rows as the draw before left them.
   *
   * @param {SessionState} state - The state about to be drawn.
   * @param {string | undefined} shown - The call id of the sub-agent shown; undefined for the main conversation.
   * @param {Disclosure} open - Which rows that draw shows open.
   * @returns {FramedPictures | undefined} Where the pictures lie and each one in drawing order; undefined for a state with
   *   no conversation and for a pane opened for a sub-agent that draws none of it.
   */
  framePictures(state: SessionState, shown: string | undefined, open: Disclosure): FramedPictures | undefined {
    if (state.kind !== "conversation") return undefined;
    const agent = this.agentOf(shown);
    if (agent !== undefined) {
      const { live, turns } = this.subAgentContent(agent);
      return this.picturesOf(live?.source ?? state.source, turns, open);
    }
    if (this.parts.pinnedFor !== undefined) return undefined;
    return this.picturesOf(state.source, this.mainRows(state.turns, this.parts.layoutOptions()), open);
  }

  /**
   * Whether rows may take another height with what they are drawn from.
   *
   * @param {TurnRows["rows"]} rows - The rows of a turn, or some of them.
   * @param {Disclosure} open - Which rows are open.
   * @param {(picture: ImageReference) => boolean} loads - Whether a picture is still to come, whose size is then unknown.
   * @returns {boolean} True while they show a sub-agent that runs or such a picture.
   */
  moveByThemselves(rows: TurnRows["rows"], open: Disclosure, loads: (picture: ImageReference) => boolean): boolean {
    if (rows.some(showsRunning)) return true;
    return picturesShown({ turns: [{ id: "", rows }], disclosure: open, mounted: this.mounted }).some(loads);
  }

  private picturesOf(source: FramedPictures["source"], turns: ChatRows, disclosure: Disclosure): FramedPictures {
    return { source, references: picturesShown({ turns, disclosure, mounted: this.mounted }) };
  }
}
