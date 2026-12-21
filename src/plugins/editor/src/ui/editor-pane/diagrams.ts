// Which diagrams the Markdown preview wants drawn, one at a time, and which of their pictures need a size and a focus target.
// Pure: no Herdr, no kit.
import { diagramColors } from "@herdr-ade/look";
import { diagramNames } from "#editor/mermaid.ts";
import { splitFrontmatter, splitMermaid, type Segment } from "#editor/preview.ts";
import {
  previewing,
  viewerKeyOf,
  type DiagramJob,
  type DiagramState,
  type EditorPaneCommand,
  type EditorPaneModel,
} from "./model.ts";

type Step = readonly [EditorPaneModel, readonly EditorPaneCommand[]];

/**
 * The segments the preview draws: the Markdown body split at its diagrams, or the whole body as one text.
 *
 * @param {string} text - The file's text, frontmatter included.
 * @returns {Segment[]} The text and diagram segments in order.
 */
export function previewSegments(text: string): Segment[] {
  const { body } = splitFrontmatter(text);
  const split = splitMermaid(body);
  return split.length > 0 ? split : [{ kind: "text", text: body }];
}

/**
 * Starts the next queued diagram when none is being drawn.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @returns {Step} The model drawing the next diagram and the command that draws it; the model as it is when the queue is empty or a diagram is being drawn.
 */
export function startNext(model: EditorPaneModel): Step {
  const [job, ...rest] = model.drawQueue;
  if (model.drawing !== undefined || job === undefined) return [model, []];
  return [{ ...model, drawQueue: rest, drawing: job.key }, [{ type: "drawDiagram", job }]];
}

/**
 * Forgets every diagram that is not drawn (waiting, missing or failed) so a reload tries it again; the one being drawn finishes,
 * and a drawn picture stays valid for any file.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @returns {EditorPaneModel} The model with an empty queue and only the drawn diagrams and the one being drawn.
 */
export function dropPendingDiagrams(model: EditorPaneModel): EditorPaneModel {
  const kept = [...model.diagrams].filter(([key, state]) => state.kind === "svg" || key === model.drawing);
  return { ...model, drawQueue: [], diagrams: new Map(kept) };
}

/**
 * Plans what the preview needs: queues each diagram not seen yet, drops the queued ones the text no longer shows (so edited-away
 * versions never run the renderer), starts the next drawing when none runs, and asks for the size and the focus target of each
 * drawn picture. Nothing is planned while the preview is not shown or the theme's faces are not known.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @returns {Step} The model with its diagrams planned and the commands that follow; the model itself when nothing is to do.
 */
export function planDiagrams(model: EditorPaneModel): Step {
  const { typography } = model;
  if (!previewing(model) || typography === undefined) return [model, []];
  const palette = diagramColors(model.theme);
  const wanted = previewSegments(model.text).flatMap((segment, index) =>
    segment.kind === "text"
      ? []
      : [{ index, source: segment.source, key: diagramNames(segment.source, palette, typography.sans).svg }],
  );
  const { diagrams, queue } = queueNew(model, wanted, { palette, fontFamily: typography.sans });
  const { sizes, focusAsked, asked } = askForPictures(model, wanted, diagrams);
  const unchanged =
    asked.length === 0 &&
    queue.length === model.drawQueue.length &&
    diagrams.size === model.diagrams.size &&
    [...diagrams.keys()].every((key) => model.diagrams.has(key));
  if (unchanged) return startNext(model);
  const [started, draw] = startNext({ ...model, diagrams, drawQueue: queue, sizes, focusAsked });
  return [started, [...draw, ...asked]];
}

type Wanted = { index: number; source: string; key: string };

/** The diagrams as the plan leaves them: each wanted one not seen yet is waiting and queued, and each queued one no longer wanted is forgotten. */
function queueNew(
  model: EditorPaneModel,
  wanted: readonly Wanted[],
  style: { palette: DiagramJob["palette"]; fontFamily: string },
): { diagrams: Map<string, DiagramState>; queue: DiagramJob[] } {
  const keys = new Set(wanted.map((diagram) => diagram.key));
  const diagrams = new Map<string, DiagramState>(model.diagrams);
  const queue: DiagramJob[] = model.drawQueue.filter((job) => keys.has(job.key));
  for (const job of model.drawQueue) if (!keys.has(job.key)) diagrams.delete(job.key);
  for (const { key, source } of wanted) {
    if (diagrams.has(key)) continue;
    diagrams.set(key, { kind: "pending" });
    queue.push({ key, source, ...style });
  }
  return { diagrams, queue };
}

/** The size and the focus target each drawn picture still lacks: what is recorded as asked, and the commands that ask. */
function askForPictures(
  model: EditorPaneModel,
  wanted: readonly Wanted[],
  diagrams: ReadonlyMap<string, DiagramState>,
): { sizes: EditorPaneModel["sizes"]; focusAsked: EditorPaneModel["focusAsked"]; asked: EditorPaneCommand[] } {
  const sizes = new Map(model.sizes);
  const focusAsked = new Set(model.focusAsked);
  const asked: EditorPaneCommand[] = [];
  for (const { index, key } of wanted) {
    const state = diagrams.get(key);
    if (state?.kind !== "svg") continue;
    if (!sizes.has(state.path)) {
      sizes.set(state.path, undefined);
      asked.push({ type: "readPictureSize", path: state.path });
    }
    const focusKey = viewerKeyOf({ index, path: state.path, source: "", label: "", full: false });
    if (!focusAsked.has(focusKey)) {
      focusAsked.add(focusKey);
      asked.push({ type: "viewerFocus", key: focusKey, take: false });
    }
  }
  return { sizes, focusAsked, asked };
}
