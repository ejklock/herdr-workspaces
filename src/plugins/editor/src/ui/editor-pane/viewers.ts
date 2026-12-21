// A diagram viewer's zoom, pan and fit applied to the model: the box it is drawn in, the size of its picture, and the steps
// `#editor/viewer.ts` decides. Pure: no Herdr, no kit.
import {
  initialViewer,
  viewerStep,
  type Size,
  type ViewerAction,
  type ViewerSizes,
  type ViewerState,
} from "#editor/viewer.ts";
import { viewerKeyOf, type EditorPaneModel, type ViewerModel, type ViewerTarget } from "./model.ts";

/** The box a viewer is taken to have until the host has measured it. */
export const DEFAULT_VIEWPORT: Size = { width: 640, height: 480 };

/** The tallest a diagram's box grows in the preview before its picture is clipped. */
const PREVIEW_MAX_HEIGHT = 480;
const PREVIEW_MIN_HEIGHT = 48;

/**
 * The box that shows the picture: as tall as the picture at its zoom up to a limit in the preview, the whole window in full screen.
 *
 * @param {ViewerModel} viewer - The viewer.
 * @param {Size} natural - The picture's size at 100%.
 * @returns {number} The box's height in pixels.
 */
function boxHeight(viewer: ViewerModel, natural: Size): number {
  if (viewer.full) return viewer.viewport.height;
  return Math.min(PREVIEW_MAX_HEIGHT, Math.max(PREVIEW_MIN_HEIGHT, natural.height * viewer.state.zoom));
}

/**
 * The picture's size is unknown until its file is read; until then it is taken to fill the box's width.
 *
 * @param {ViewerModel} viewer - The viewer.
 * @param {Size | undefined} natural - The picture's size at 100%, once read.
 * @returns {ViewerSizes} The picture and the box that shows it.
 */
export function viewerSizes(viewer: ViewerModel, natural: Size | undefined): ViewerSizes {
  const picture = natural ?? { width: viewer.viewport.width, height: viewer.viewport.width / 2 };
  return { natural: picture, viewport: { width: viewer.viewport.width, height: boxHeight(viewer, picture) } };
}

/**
 * Fit scales to the box's width in the preview and to both sides in the full screen window.
 *
 * @param {boolean} full - Whether the viewer is the full screen window's.
 * @returns {ViewerAction} The fit action.
 */
export const fitAction = (full: boolean): ViewerAction => ({ kind: "fit", both: full });

const sameState = (a: ViewerState, b: ViewerState): boolean =>
  a.zoom === b.zoom && a.x === b.x && a.y === b.y && a.drag?.x === b.drag?.x && a.drag?.y === b.drag?.y;

/**
 * The viewer fitted to its picture.
 *
 * @param {ViewerModel} viewer - The viewer.
 * @param {Size} natural - The picture's size at 100%.
 * @returns {ViewerModel} The viewer with its picture fitted to its box.
 */
export function fitted(viewer: ViewerModel, natural: Size): ViewerModel {
  return { ...viewer, state: viewerStep(viewer.state, fitAction(viewer.full), viewerSizes(viewer, natural)) };
}

/**
 * The viewer of a diagram as it is drawn: the one acted on, or a fresh one, fitted when its picture's size is known.
 *
 * @param {EditorPaneModel} model - The pane's model.
 * @param {ViewerTarget} target - What the viewer shows.
 * @returns {ViewerModel} The viewer.
 */
export function viewerOf(model: EditorPaneModel, target: ViewerTarget): ViewerModel {
  const known = model.viewers.get(viewerKeyOf(target));
  if (known) return known;
  const fresh: ViewerModel = {
    path: target.path,
    full: target.full,
    state: initialViewer(),
    viewport: DEFAULT_VIEWPORT,
    measured: false,
    wheel: 0,
  };
  const natural = model.sizes.get(target.path);
  return natural === undefined ? fresh : fitted(fresh, natural);
}

/**
 * One step of the viewer. The preview's box follows the zoom, so a zoom is stepped again with the box it ends in.
 *
 * @param {ViewerModel} viewer - The viewer.
 * @param {Size | undefined} natural - The picture's size at 100%, once read.
 * @param {ViewerAction} action - What to do.
 * @returns {ViewerModel} The viewer after the step; the same object when the step changes nothing.
 */
export function stepViewer(viewer: ViewerModel, natural: Size | undefined, action: ViewerAction): ViewerModel {
  const before = viewer.state;
  let next = viewerStep(before, action, viewerSizes(viewer, natural));
  if (!viewer.full && next.zoom !== before.zoom)
    next = viewerStep(before, action, viewerSizes({ ...viewer, state: next }, natural));
  return sameState(before, next) ? viewer : { ...viewer, state: next };
}
