/** The modifier keys held while an event happens. */
export type Modifiers = { alt?: boolean; ctrl?: boolean; meta?: boolean; shift?: boolean };

export type Button = "left" | "middle" | "right";

/**
 * How a frame sits in the pane: the size it is drawn at, in the pane's pixels, and the size of the page it shows, in
 * CSS pixels (a frame's `deviceWidth` and `deviceHeight`).
 */
export type View = { drawnWidth: number; drawnHeight: number; deviceWidth: number; deviceHeight: number };

/**
 * A mouse event at a point of the drawn frame, measured from its top left corner in the pane's pixels. A press or
 * release has the button and the click count (1 for a single click, 2 for a double); a wheel has how far it scrolled.
 */
export type MouseInput =
  | { kind: "press" | "release"; x: number; y: number; button: Button; clickCount: number; modifiers?: Modifiers }
  | { kind: "move"; x: number; y: number; modifiers?: Modifiers }
  | { kind: "wheel"; x: number; y: number; deltaX: number; deltaY: number; modifiers?: Modifiers };

/** The keys that have no text of their own, named as the DOM names them. */
export type NamedKey =
  | "Enter"
  | "Backspace"
  | "Tab"
  | "Escape"
  | "Delete"
  | "ArrowLeft"
  | "ArrowUp"
  | "ArrowRight"
  | "ArrowDown"
  | "Home"
  | "End"
  | "PageUp"
  | "PageDown";

/** A named key going down or up. */
export type KeyInput = { kind: "down" | "up"; key: NamedKey; modifiers?: Modifiers };

/** The Windows virtual key code of each named key, which CDP needs to run a key's default action. */
const VIRTUAL_KEY_CODES: Record<NamedKey, number> = {
  Backspace: 8,
  Tab: 9,
  Enter: 13,
  Escape: 27,
  PageUp: 33,
  PageDown: 34,
  End: 35,
  Home: 36,
  ArrowLeft: 37,
  ArrowUp: 38,
  ArrowRight: 39,
  ArrowDown: 40,
  Delete: 46,
};

/**
 * The bit mask CDP takes for the modifiers held.
 *
 * @param {Modifiers} modifiers - The keys held.
 * @returns {number} Alt 1, Ctrl 2, Meta (Command) 4 and Shift 8, added together.
 */
export function modifierMask(modifiers: Modifiers): number {
  return (
    (modifiers.alt === true ? 1 : 0) +
    (modifiers.ctrl === true ? 2 : 0) +
    (modifiers.meta === true ? 4 : 0) +
    (modifiers.shift === true ? 8 : 0)
  );
}

const clamp = (value: number, high: number): number => Math.min(Math.max(value, 0), high);

/** One axis of the map: a pane distance as a page distance, kept on the page; a frame not drawn yet maps to the start. */
const scaleAxis = (value: number, drawn: number, device: number): number =>
  drawn > 0 ? clamp((value * device) / drawn, device) : 0;

/**
 * Maps a point of the drawn frame to the page's CSS pixels. A point outside the frame lands on its nearest edge.
 *
 * @param {number} x - Distance from the frame's left edge, in the pane's pixels.
 * @param {number} y - Distance from the frame's top edge, in the pane's pixels.
 * @param {View} view - The drawn size and the page's size.
 * @returns {{ x: number; y: number }} The point on the page.
 */
export function mapPoint(x: number, y: number, view: View): { x: number; y: number } {
  return { x: scaleAxis(x, view.drawnWidth, view.deviceWidth), y: scaleAxis(y, view.drawnHeight, view.deviceHeight) };
}

/**
 * The parameters of `Input.dispatchMouseEvent` for a mouse event on the drawn frame.
 *
 * @param {MouseInput} input - The event, in the pane's pixels.
 * @param {View} view - The drawn size and the page's size.
 * @returns {object} The CDP parameters, at the page's coordinates.
 */
export function mouseParams(input: MouseInput, view: View): object {
  const at = mapPoint(input.x, input.y, view);
  const modifiers = modifierMask(input.modifiers ?? {});
  switch (input.kind) {
    case "press":
      return { type: "mousePressed", ...at, button: input.button, clickCount: input.clickCount, modifiers };
    case "release":
      return { type: "mouseReleased", ...at, button: input.button, clickCount: input.clickCount, modifiers };
    case "move":
      return { type: "mouseMoved", ...at, button: "none", modifiers };
    case "wheel":
      return { type: "mouseWheel", ...at, deltaX: input.deltaX, deltaY: input.deltaY, modifiers };
  }
}

/**
 * The parameters of `Input.dispatchKeyEvent` for a named key. A key going down is a raw key down, which runs the key's
 * own action (focus moves on Tab, the caret on an arrow, a character is deleted on Backspace); Enter goes down with a
 * carriage return as its text, since a form submits and a line breaks only on a character.
 *
 * @param {KeyInput} input - The key and whether it goes down or up.
 * @returns {object} The CDP parameters.
 */
export function keyParams(input: KeyInput): object {
  const { key } = input;
  const base = {
    key,
    code: key,
    windowsVirtualKeyCode: VIRTUAL_KEY_CODES[key],
    modifiers: modifierMask(input.modifiers ?? {}),
  };
  if (input.kind === "up") return { type: "keyUp", ...base };
  return key === "Enter" ? { type: "keyDown", ...base, text: "\r" } : { type: "rawKeyDown", ...base };
}

/**
 * The parameters of `Input.dispatchKeyEvent` for printable text.
 *
 * @param {string} text - What was typed, as typed: a letter with its accent, an emoji.
 * @param {Modifiers} modifiers - The keys held.
 * @returns {object} A `char` event with that text.
 */
export function charParams(text: string, modifiers: Modifiers = {}): object {
  return { type: "char", text, modifiers: modifierMask(modifiers) };
}
