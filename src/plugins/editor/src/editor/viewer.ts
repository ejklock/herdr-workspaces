// Zoom and pan of a diagram inside a clipped viewport, as pure steps; the view only draws what these return.
export type Size = { width: number; height: number };
export type Point = { x: number; y: number };
/** The picture's scale and the position of its top left corner in the viewport; `drag` is where the pointer last was while a drag runs. */
export type ViewerState = { zoom: number; x: number; y: number; drag: Point | undefined };
/** `natural` is the picture at 100%; `viewport` is the clipped box that shows it. */
export type ViewerSizes = { natural: Size; viewport: Size };
export type ViewerAction =
  | { kind: "in" }
  | { kind: "out" }
  | { kind: "fit"; both?: boolean }
  | { kind: "pan"; dx: number; dy: number }
  | { kind: "dragStart"; at: Point }
  | { kind: "dragMove"; at: Point }
  | { kind: "dragEnd" };
export type ViewerKey = ViewerAction | { kind: "fullScreen" } | { kind: "copy" };

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 4;
const ZOOM_STEP = 1.25;
const KEY_PAN = 40;
/** The wheel delta, in px, that makes one zoom step. */
const WHEEL_STEP = 50;
/** How much of the picture stays inside the viewport on each axis, so it can never be lost. */
const KEEP_VISIBLE = 40;

/**
 * Adds a wheel delta to the running sum and takes whole zoom steps out of it, one per 50 px; a positive step zooms in.
 * The remainder keeps its sign across a change of direction, so a trackpad's many small events add up.
 */
export function wheelZoom(remainder: number, delta: number): { steps: number; remainder: number } {
  const sum = remainder + delta;
  const steps = Math.trunc(sum / WHEEL_STEP);
  return { steps, remainder: sum - steps * WHEEL_STEP };
}

export const initialViewer = (): ViewerState => ({ zoom: 1, x: 0, y: 0, drag: undefined });

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

const positive = (value: number): boolean => Number.isFinite(value) && value > 0;

/** The value of an attribute of the root tag, without its quotes. */
function attribute(tag: string, name: string): string | undefined {
  return new RegExp(`\\s${name}\\s*=\\s*(["'])(.*?)\\1`, "s").exec(tag)?.[2];
}

/** The picture's own size: its `viewBox`, else a `width` and `height` that are plain numbers or px. */
export function svgSize(text: string): Size | undefined {
  const root = /<svg\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/.exec(text.replace(/<!--[\s\S]*?-->/g, ""))?.[1];
  if (root === undefined) return undefined;
  const box = attribute(root, "viewBox")
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (box?.length === 4) {
    const [, , width, height] = box;
    return width !== undefined && height !== undefined && positive(width) && positive(height)
      ? { width, height }
      : undefined;
  }
  const length = (name: string): number | undefined => {
    const match = /^\s*([0-9]*\.?[0-9]+)\s*(?:px)?\s*$/.exec(attribute(root, name) ?? "");
    return match?.[1] === undefined ? undefined : Number(match[1]);
  };
  const width = length("width");
  const height = length("height");
  return width !== undefined && height !== undefined && positive(width) && positive(height)
    ? { width, height }
    : undefined;
}

/** Moves the picture, keeping at least a strip of it inside the viewport. */
function placed(state: ViewerState, x: number, y: number, sizes: ViewerSizes): ViewerState {
  const width = sizes.natural.width * state.zoom;
  const height = sizes.natural.height * state.zoom;
  return {
    ...state,
    x: clamp(x, KEEP_VISIBLE - width, sizes.viewport.width - KEEP_VISIBLE),
    y: clamp(y, KEEP_VISIBLE - height, sizes.viewport.height - KEEP_VISIBLE),
  };
}

/** Rescales around the viewport's center, so what is under the center stays under it. */
function zoomed(state: ViewerState, zoom: number, sizes: ViewerSizes): ViewerState {
  const next = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
  const centerX = sizes.viewport.width / 2;
  const centerY = sizes.viewport.height / 2;
  const x = centerX - ((centerX - state.x) / state.zoom) * next;
  // A picture that fits the box vertically sits at its top, so no strip shows above it.
  const y =
    sizes.natural.height * next <= sizes.viewport.height ? 0 : centerY - ((centerY - state.y) / state.zoom) * next;
  return placed({ ...state, zoom: next }, x, y, sizes);
}

export function viewerStep(state: ViewerState, action: ViewerAction, sizes: ViewerSizes): ViewerState {
  switch (action.kind) {
    case "in":
      return zoomed(state, state.zoom * ZOOM_STEP, sizes);
    case "out":
      return zoomed(state, state.zoom / ZOOM_STEP, sizes);
    case "fit": {
      const widthRatio = sizes.viewport.width / sizes.natural.width;
      const ratio =
        action.both === true ? Math.min(widthRatio, sizes.viewport.height / sizes.natural.height) : widthRatio;
      return { ...state, zoom: clamp(Math.min(1, ratio), MIN_ZOOM, MAX_ZOOM), x: 0, y: 0 };
    }
    case "pan":
      return placed(state, state.x + action.dx, state.y + action.dy, sizes);
    case "dragStart":
      return { ...state, drag: action.at };
    case "dragMove":
      return state.drag === undefined
        ? state
        : {
            ...placed(state, state.x + action.at.x - state.drag.x, state.y + action.at.y - state.drag.y, sizes),
            drag: action.at,
          };
    case "dragEnd":
      return { ...state, drag: undefined };
    default: {
      const unreachable: never = action;
      return unreachable;
    }
  }
}

/** The viewer action a keystroke asks for; an arrow moves the view that way, so the picture moves the other way. */
export function viewerKey(keystroke: string): ViewerKey | undefined {
  switch (keystroke) {
    case "+":
    case "=":
    case "shift-=":
      return { kind: "in" };
    case "-":
      return { kind: "out" };
    case "0":
      return { kind: "fit" };
    case "left":
      return { kind: "pan", dx: KEY_PAN, dy: 0 };
    case "right":
      return { kind: "pan", dx: -KEY_PAN, dy: 0 };
    case "up":
      return { kind: "pan", dx: 0, dy: KEY_PAN };
    case "down":
      return { kind: "pan", dx: 0, dy: -KEY_PAN };
    case "f":
      return { kind: "fullScreen" };
    case "c":
      return { kind: "copy" };
    default:
      return undefined;
  }
}
