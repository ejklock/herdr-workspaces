// The order in which the stand-ins were asked to let go of things, for a test that checks what closing a chat view does first.
export const events: string[] = [];

/** What can hold the keyboard: a field, or a focus handle a view tracks. Taking it tells the one that held it. */
export type KeyboardHolder = {
  readonly lost?: () => void;
  readonly gained?: () => void;
  readonly [other: string]: unknown;
};

/**
 * Who holds the keyboard now, as Herdr's window tracks it: the key events go to the holder's element and up from it.
 * `focusIsLate` makes the focus event of whatever takes the keyboard reach it only after the draw that follows the one
 * it was given in, as a host that sends its events a frame behind; the holder itself changes at once.
 */
export const keyboard: { holder: KeyboardHolder | undefined; focusIsLate: boolean } = {
  holder: undefined,
  focusIsLate: false,
};

/** A focus event held back for the element that took the keyboard, and the draws that have ended since it was given. */
const heldBack: { age: number; readonly holder: KeyboardHolder; readonly deliver: () => void }[] = [];

/**
 * Gives the keyboard to `next`, which the holder before it hears as a blur and `next` as a focus. A focus event still held
 * back for the holder before it is dropped: it lost the keyboard before the event arrived, so the event never reaches it.
 *
 * @param {KeyboardHolder} next - What takes the keyboard.
 */
export function takeKeyboard(next: KeyboardHolder): void {
  const before = keyboard.holder;
  keyboard.holder = next;
  if (before === next) return;
  for (let at = heldBack.length - 1; at >= 0; at -= 1) if (heldBack[at]?.holder === before) heldBack.splice(at, 1);
  before?.lost?.();
  if (keyboard.focusIsLate) heldBack.push({ age: 0, holder: next, deliver: () => next.gained?.() });
  else next.gained?.();
}

/** Leaves the keyboard with nothing: what held it was drawn no more, and hears it as a blur. */
export function loseKeyboard(): void {
  loseUntold()?.lost?.();
}

/**
 * Leaves the keyboard with nothing before what was given it was ever drawn: the window painted a frame of its own first,
 * with the chat as last drawn, so what was given it hears neither that it had it nor that it lost it (Herdr 0.1.21).
 *
 * @returns {KeyboardHolder | undefined} What held it.
 */
export function loseUntold(): KeyboardHolder | undefined {
  const before = keyboard.holder;
  keyboard.holder = undefined;
  for (let at = heldBack.length - 1; at >= 0; at -= 1) if (heldBack[at]?.holder === before) heldBack.splice(at, 1);
  return before;
}

/** Ends a draw: delivers the focus events that were held back through the draw that followed the one they were given in. */
export function endDraw(): void {
  const due = heldBack.filter((held) => (held.age += 1) >= 2);
  for (const held of due) heldBack.splice(heldBack.indexOf(held), 1);
  for (const held of due) held.deliver();
}

/** Puts the keyboard back as it starts: held by nothing, with its focus events on time and none held back. */
export function resetKeyboard(): void {
  keyboard.holder = undefined;
  keyboard.focusIsLate = false;
  heldBack.length = 0;
}
