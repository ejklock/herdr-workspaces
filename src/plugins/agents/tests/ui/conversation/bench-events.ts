// The order in which the stand-ins were asked to let go of things, for a test that checks what closing a chat view does first.
export const events: string[] = [];

/** What can hold the keyboard: a field, or a focus handle a view tracks. Taking it tells the one that held it. */
export type KeyboardHolder = {
  readonly lost?: () => void;
  readonly gained?: () => void;
  readonly [other: string]: unknown;
};

/** Who holds the keyboard now, as Herdr's window tracks it: the key events go to the holder's element and up from it. */
export const keyboard: { holder: KeyboardHolder | undefined } = { holder: undefined };

/**
 * Gives the keyboard to `next`, which the holder before it hears as a blur and `next` as a focus.
 *
 * @param {KeyboardHolder} next - What takes the keyboard.
 */
export function takeKeyboard(next: KeyboardHolder): void {
  const before = keyboard.holder;
  keyboard.holder = next;
  if (before !== next) before?.lost?.();
  if (before !== next) next.gained?.();
}
