// What the chat's view draws through: the objects one copy of the chat keeps from one draw to the next. The role makes them
// before the program starts and releases the kit's as the copy closes.
import type { Element, FocusHandle } from "gpui-kit";
import type { TextareaState } from "gpui-base";
import type { FocusWatch } from "#chat-view/scroll.ts";
import type { ChatSession } from "#chat-view/session.ts";
import type { BlockSlots } from "#ui/blocks/slots.ts";
import type { BlockEntity, BlockScrolls } from "#ui/blocks/view/block-view.ts";
import type { ClockSlots } from "#ui/clocks/slots.ts";
import type { ClockEntity } from "#ui/clocks/view/clock-text.ts";
import type { Composer } from "#ui/composer/store.ts";
import type { ComposerFieldHandle } from "#ui/composer/view/handles.ts";
import type { BetweenDraws } from "#ui/conversation/between-draws.ts";
import type { DrawnFrame } from "#ui/conversation/drawn-frame.ts";
import type { DrawnRows } from "#ui/conversation/drawn-rows.ts";
import type { MeasuredSizes } from "#ui/conversation/measured-sizes.ts";
import type { ScrollAreas } from "#ui/conversation/view/areas.ts";
import type { Presses } from "#ui/conversation/view/presses.ts";

/**
 * The places the chat's keyboard can be, made by the view that mounts the program, which releases them as it closes: the
 * input card's field, the handles of the completion menu's wrapper, of a sub-agent's view in place of the pane and of the
 * request card, and the field for the person's own words.
 */
export type KeyboardHandles = {
  readonly field: ComposerFieldHandle;
  readonly menu: FocusHandle;
  readonly pane: FocusHandle;
  readonly request: FocusHandle;
  readonly ownField: TextareaState;
};

/** What the view draws through. */
export type ChatHandles = {
  /** Takes the model of each draw and what the draw attached, for the code that runs until the next one. */
  readonly frame: DrawnFrame;
  readonly between: BetweenDraws;
  readonly keyboard: KeyboardHandles;
  readonly session: Pick<ChatSession, "folder" | "subAgents" | "subAgentLive">;
  /** The composer every chat pane shares, which keeps what a terminal's card holds after this pane closes. */
  readonly composer: Pick<Composer, "card" | "forgetAndClaimPending">;
  /** The small views of the words that move with the clock, the turn's time and the running sub-agents' times. */
  readonly clocks: ClockSlots<ClockEntity>;
  /** The small views of the tool calls, the changes to files and the shell fences, so a draw of the chat only mounts them. */
  readonly blocks: BlockSlots<BlockEntity, Element, BlockScrolls>;
  /** Where a click and the first layout are noted for the next look at the focus. */
  readonly focusWatch: Pick<FocusWatch, "noteLikely">;
  readonly rows: DrawnRows;
  readonly sizes: MeasuredSizes;
  readonly areas: ScrollAreas;
  readonly presses: Presses;
};
