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

/** A focus event held back, and the draws that have ended since it was given. */
const heldBack: { age: number; readonly deliver: () => void }[] = [];

/**
 * Gives the keyboard to `next`, which the holder before it hears as a blur and `next` as a focus.
 *
 * @param {KeyboardHolder} next - What takes the keyboard.
 */
export function takeKeyboard(next: KeyboardHolder): void {
  const before = keyboard.holder;
  keyboard.holder = next;
  if (before === next) return;
  before?.lost?.();
  if (keyboard.focusIsLate) heldBack.push({ age: 0, deliver: () => next.gained?.() });
  else next.gained?.();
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
