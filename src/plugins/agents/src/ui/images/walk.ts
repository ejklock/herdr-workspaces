// The pictures a frame of the chat shows, listed before it is built, so that they are asked for outside the drawing. It
// repeats the choices of `#ui/conversation/view/draw.ts`: which rows hold pictures that are drawn, and which folded
// rows have their content drawn. Pure: it imports no Herdr and no kit, and reads only what it is given.
import type { ImageReference } from "@herdr-ade/agent-port";
import type {
  AgentTextRow,
  ChatRow,
  ChatRows,
  Disclosure,
  EditRow,
  FoldedRow,
  NoticeRow,
  RequestRow,
  SubAgentRow,
} from "#chat-view/rows.ts";

/** What a frame is about to draw, as far as its pictures go. */
export type FramePictures = {
  /** The turns the frame draws, in order: the conversation's or a sub-agent's; empty for a frame that draws none. */
  readonly turns: ChatRows;
  /** Which folded rows are open. */
  readonly disclosure: Pick<Disclosure, "isOpen">;
  /** The folded rows drawn open before, whose content stays drawn once they are closed. */
  readonly mounted: ReadonlySet<string>;
};

/** A row whose drawing holds no picture. A kind of row left out of this list is a type error until it is placed. */
const noPictures = (
  _row: AgentTextRow | EditRow | NoticeRow | RequestRow | SubAgentRow,
): readonly ImageReference[] => [];

/** The pictures of one row in drawing order: a folded row's only while its content is drawn. */
function picturesOf(row: ChatRow | FoldedRow, frame: FramePictures): readonly ImageReference[] {
  switch (row.kind) {
    case "person":
      return row.images;
    case "tool-group":
      return contentDrawn(row, frame) ? row.calls.flatMap((call) => call.result?.images ?? []) : [];
    case "worked":
      return contentDrawn(row, frame) ? row.rows.flatMap((folded) => picturesOf(folded, frame)) : [];
    default:
      return noPictures(row);
  }
}

const contentDrawn = (row: { id: string; defaultOpen: boolean }, frame: FramePictures): boolean =>
  frame.disclosure.isOpen(row) || frame.mounted.has(row.id);

/**
 * The pictures the frame shows.
 *
 * @param {FramePictures} frame - What the frame is about to draw, read before the drawing marks what it mounts.
 * @returns {readonly ImageReference[]} Each picture in drawing order, one that is drawn twice listed twice.
 */
export function picturesShown(frame: FramePictures): readonly ImageReference[] {
  return frame.turns.flatMap((turn) => turn.rows.flatMap((row) => picturesOf(row, frame)));
}
