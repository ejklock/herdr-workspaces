// A composer field for the tests of what acts on it: it keeps what it holds and says, and what it was asked to do, in order.
// Neither the kit nor Herdr is imported.
import type { ComposerField, FieldEvents } from "#ui/composer/field.ts";

/**
 * A field that keeps what it holds and says, and what it was asked to do, in order.
 *
 * @param {{ holds?: string; text?: string; placeholder?: string }} [initial] - The terminal it holds the draft of, its text and its placeholder.
 * @returns {{ field: ComposerField; told: string[]; heard: () => FieldEvents | undefined; started: () => number; typed: (next: string) => void }} The field, what it was told, the listener it was given, how often one was given, and a way to type into it that tells it nothing.
 */
export function recordingField(initial: { holds?: string; text?: string; placeholder?: string } = {}) {
  const told: string[] = [];
  let listener: FieldEvents | undefined;
  let listeners = 0;
  let holds = initial.holds;
  let text = initial.text ?? "";
  let caret = text.length;
  let says = initial.placeholder ?? "Ask anything";
  const field: ComposerField = {
    holds: () => holds,
    value: () => text,
    placeholder: () => says,
    fill: (terminal, next) => {
      holds = terminal;
      text = next;
      told.push(`fill ${terminal} ${JSON.stringify(next)}`);
    },
    caret: () => caret,
    set: (next, at) => {
      text = next;
      if (at !== undefined) caret = at;
      told.push(at === undefined ? `set ${JSON.stringify(next)}` : `set ${JSON.stringify(next)} ${at}`);
    },
    placeCaret: (at) => {
      caret = at;
      told.push(`caret ${at}`);
    },
    focus: () => void told.push("focus"),
    remake: (placeholder) => {
      says = placeholder;
      told.push(`remake ${placeholder}`);
    },
    unanswered: () => false,
    settle: (here) => void told.push(`settle ${here}`),
    listen: (events) => {
      listener = events;
      listeners += 1;
      return () => {
        listener = undefined;
      };
    },
  };
  return {
    field,
    told,
    heard: () => listener,
    started: () => listeners,
    typed: (next: string) => void (text = next),
  };
}
