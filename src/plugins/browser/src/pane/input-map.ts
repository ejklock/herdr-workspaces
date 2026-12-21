import { charParams, keyParams, mouseParams } from "../kernel/input.ts";
import type { Button, Modifiers, NamedKey, View } from "../kernel/input.ts";

/** A 2D coordinate or delta in logical pane pixels. */
export type GpuiPoint = { x: number; y: number };

/** Modifier flags carried by gpui pointer and keyboard events. */
export type GpuiModifiers = { shift?: boolean; control?: boolean; alt?: boolean; platform?: boolean };

/** Pointer buttons reported by gpui mouse events. */
export type GpuiMouseButton = "left" | "middle" | "right" | "back" | "forward";

/** A gpui mouse press or release payload. */
export type GpuiMouseButtonEvent = {
  button: GpuiMouseButton;
  click_count: number;
  local_position?: GpuiPoint;
  modifiers?: GpuiModifiers;
};

/** A gpui pointer move payload. */
export type GpuiMouseMoveEvent = {
  local_position: GpuiPoint;
  modifiers?: GpuiModifiers;
};

/** A gpui scroll wheel payload with pixel delta and optional line delta. */
export type GpuiScrollWheelEvent = {
  delta: GpuiPoint;
  delta_lines?: GpuiPoint;
  local_position?: GpuiPoint;
  modifiers?: GpuiModifiers;
};

/** A gpui key down or up payload. */
export type GpuiKeyEvent = {
  key: string;
  keystroke?: string;
  key_char?: string;
  modifiers?: GpuiModifiers;
  is_held?: boolean;
};

/** A tagged gpui mouse or scroll wheel action ready for mapping. */
export type GpuiMouseEvent =
  | { kind: "press" | "release"; event: GpuiMouseButtonEvent }
  | { kind: "move"; event: GpuiMouseMoveEvent }
  | { kind: "wheel"; event: GpuiScrollWheelEvent };

/** A tagged gpui keyboard action ready for mapping. */
export type GpuiKeyAction = { kind: "down" | "up"; event: GpuiKeyEvent };

/** Fallback pixel scroll distance per line when pixel delta is zero. */
const LINE_PIXELS = 40;

const NAMED_KEYS: Record<string, NamedKey> = {
  enter: "Enter",
  backspace: "Backspace",
  tab: "Tab",
  escape: "Escape",
  delete: "Delete",
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
};

const toButton = (button: GpuiMouseButton): Button | undefined =>
  button === "left" || button === "middle" || button === "right" ? button : undefined;

const negateZero = (value: number): number => (value === 0 ? 0 : -value);

/**
 * Converts gpui modifier keys to the kernel's modifier structure.
 *
 * @param {GpuiModifiers} modifiers - The gpui modifier flags, when present.
 * @returns {Modifiers} Equivalent kernel modifier flags.
 */
export function mapModifiers(modifiers?: GpuiModifiers): Modifiers {
  return {
    shift: Boolean(modifiers?.shift),
    ctrl: Boolean(modifiers?.control),
    alt: Boolean(modifiers?.alt),
    meta: Boolean(modifiers?.platform),
  };
}

function wheelDeltas(event: GpuiScrollWheelEvent): { deltaX: number; deltaY: number } | undefined {
  if (event.delta.x !== 0 || event.delta.y !== 0) {
    return { deltaX: negateZero(event.delta.x), deltaY: negateZero(event.delta.y) };
  }
  const lines = event.delta_lines;
  if (lines !== undefined && (lines.x !== 0 || lines.y !== 0)) {
    return { deltaX: negateZero(lines.x * LINE_PIXELS), deltaY: negateZero(lines.y * LINE_PIXELS) };
  }
  return undefined;
}

function mapWheel(event: GpuiScrollWheelEvent, view: View): object | undefined {
  if (event.local_position === undefined) return undefined;
  const deltas = wheelDeltas(event);
  if (deltas === undefined) return undefined;
  return mouseParams(
    {
      kind: "wheel",
      x: event.local_position.x,
      y: event.local_position.y,
      ...deltas,
      modifiers: mapModifiers(event.modifiers),
    },
    view,
  );
}

/**
 * Maps a gpui pointer press, release, move or scroll wheel event into CDP mouse parameters.
 *
 * @param {GpuiMouseEvent} input - The gpui pointer or wheel action.
 * @param {View} view - The drawn frame size and page CSS viewport size.
 * @returns {object | undefined} Parameters for `Input.dispatchMouseEvent`, or undefined when ignored.
 */
export function mapMouse(input: GpuiMouseEvent, view: View): object | undefined {
  if (input.kind === "move") {
    return mouseParams(
      {
        kind: "move",
        x: input.event.local_position.x,
        y: input.event.local_position.y,
        modifiers: mapModifiers(input.event.modifiers),
      },
      view,
    );
  }
  if (input.kind === "wheel") return mapWheel(input.event, view);
  const button = toButton(input.event.button);
  if (button === undefined || input.event.local_position === undefined) return undefined;
  return mouseParams(
    {
      kind: input.kind,
      x: input.event.local_position.x,
      y: input.event.local_position.y,
      button,
      clickCount: input.event.click_count,
      modifiers: mapModifiers(input.event.modifiers),
    },
    view,
  );
}

/**
 * Maps a gpui key down or key up event into CDP key parameters, keeping repeats for mapped keys.
 *
 * @param {GpuiKeyAction} input - The key direction and gpui key payload.
 * @returns {object | undefined} Parameters for `Input.dispatchKeyEvent`, or undefined for unmapped or empty keys.
 */
export function mapKey(input: GpuiKeyAction): object | undefined {
  const lower = input.event.key.toLowerCase();
  const named = Object.hasOwn(NAMED_KEYS, lower) ? NAMED_KEYS[lower] : undefined;
  const modifiers = mapModifiers(input.event.modifiers);
  if (named !== undefined) return keyParams({ kind: input.kind, key: named, modifiers });
  if (input.kind === "up") return undefined;
  const text = input.event.key_char;
  return typeof text === "string" && text.length > 0 ? charParams(text, modifiers) : undefined;
}
